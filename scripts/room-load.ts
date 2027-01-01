/**
 * Bounded, loopback-only crash drill. Run with Node 22+ from the repo root:
 * LOAD_PG_PORT=55442 node --import tsx scripts/room-load.ts
 * Requires a disposable local Postgres cluster accepting postgres connections.
 * LOAD_STAGING=1 uses a production build. LOAD_SAVE_FAULT=1 additionally
 * returns one 503 on a save after seeding. Only the storage service receives
 * database access and the key. Room processes have only the capability secret.
 */
import assert from "node:assert/strict";
import { fork, type ChildProcess } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { HocuspocusProvider } from "@hocuspocus/provider";
import postgres from "postgres";
import * as Y from "yjs";
import { createRoomServer } from "../server/rooms";
import { runMigrations } from "../src/db/migrate";
import { PendingEdits } from "../src/features/collaboration/pending-edits";
import { captureRoom } from "../src/lib/collaboration/room";
import { createCollabTicket } from "../src/lib/collaboration/ticket";

const stage = process.env.LOAD_STAGING === "1";
const inject = process.env.LOAD_SAVE_FAULT === "1";
const rooms = 4;
const writers = 10;
const viewers = 2;
const range = (n: number) => Array.from({ length: n }, (_, i) => i);

async function child() {
  process.once("disconnect", () => process.exit(1));
  const server = createRoomServer({
    secret: process.env.COLLAB_API_SECRET!,
    appUrl: process.env.APP_URL!,
    port: 0,
  });
  // Pass the previous ephemeral port to listen, retaining the loopback
  // address selected by createRoomServer. Existing clients retry this URL.
  await server.listen(Number(process.env.LOAD_REBIND_PORT) || undefined);
  process.send!(server.webSocketURL);
  if (process.env.LOAD_STAGING === "1") {
    const loop = monitorEventLoopDelay({ resolution: 10 });
    loop.enable();
    setInterval(() => {
      const cpu = process.cpuUsage();
      process.send?.({
        cpuMs: (cpu.user + cpu.system) / 1000,
        rssMiB: process.memoryUsage.rss() / 2 ** 20,
        lagMs: loop.max / 1e6,
      });
    }, 200).unref();
  }
}

const callbacks: { status: number; ms: number }[] = [];

async function productionStorage(secret: string) {
  const server = fork("scripts/room-stage.ts", [], {
    env: {
      PATH: process.env.PATH,
      NODE_ENV: "production",
      DATABASE_URL: process.env.DATABASE_URL,
      CONTENT_ENCRYPTION_KEY: process.env.CONTENT_ENCRYPTION_KEY,
      COLLAB_API_SECRET: secret,
      NEXT_TELEMETRY_DISABLED: "1",
      LOAD_FAIL_SAVE_NUMBER: inject ? String(rooms + 1) : "",
    },
  });
  async function close() {
    if (server.exitCode !== null || server.signalCode !== null) return;
    const done = once(server, "exit");
    server.kill("SIGKILL");
    await done;
  }
  try {
    const [appUrl] = await once(server, "message", {
      signal: AbortSignal.timeout(15000),
    });
    assert.match(appUrl, /^http:\/\/127\.0\.0\.1:\d+$/);
    server.on("message", (result: (typeof callbacks)[number]) =>
      callbacks.push(result),
    );
    return { appUrl, close };
  } catch (error) {
    await close();
    throw error;
  }
}

// Use the actual storage handlers without having to build or expose a Next app.
async function storage(secret: string) {
  const health = await import("../src/app/api/collab/health/route");
  const document = await import("../src/app/api/collab/document/route");
  const save = await import("../src/app/api/collab/save/route");
  const server = createServer(async (req, res) => {
    try {
      if (req.headers["x-collab-secret"] !== secret) {
        res.writeHead(401).end();
        return;
      }
      const url = new URL(req.url!, "http://127.0.0.1");
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      const request = new Request(url, {
        method: req.method,
        headers: { "x-collab-secret": secret },
        body: chunks.length ? Buffer.concat(chunks) : undefined,
      });
      const result =
        url.pathname === "/api/collab/health"
          ? await health.GET(request)
          : url.pathname === "/api/collab/document"
            ? await document.GET(request)
            : url.pathname === "/api/collab/save"
              ? await save.POST(request)
              : new Response(null, { status: 404 });
      res.writeHead(result.status).end(await result.text());
    } catch {
      res.writeHead(500).end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  return {
    appUrl: "http://127.0.0.1:" + address.port,
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}

async function wait(label: string, ready: () => boolean) {
  const started = performance.now();
  while (!ready()) {
    if (performance.now() - started > 15_000)
      throw new Error("Timed out waiting for " + label);
    await delay(20);
  }
}

function client(canWrite: boolean, uid = randomUUID()) {
  const doc = new Y.Doc();
  const pending = new PendingEdits();
  if (canWrite)
    doc.on("update", (update, _origin, _doc, tx) => {
      if (tx.local) pending.add(update);
    });
  return {
    uid,
    canWrite,
    doc,
    pending,
    provider: undefined as HocuspocusProvider | undefined,
  };
}

async function drill(secret: string) {
  const { db, conn, schema } = await import("../src/db");
  const workspaceId = randomUUID();
  const initial = (i: number) => [
    "room" + i,
    ...range(stage ? 128 : 0).map(
      (n) =>
        "Room " +
        i +
        " section " +
        n +
        ". " +
        "An example paragraph for the collaborative editing drill. "
          .repeat(4)
          .trim(),
    ),
  ];
  const groups = range(rooms).map((i) => ({
    id: randomUUID(),
    prefix: "room" + i,
    expected: initial(i),
    peers: range(writers + viewers).map((n) => client(n < writers)),
  }));
  const seedLength = groups[0].expected.length;
  const all = groups.flatMap((g) => g.peers);
  const owner = all[0].uid;
  await db.insert(schema.user).values(
    all.map(({ uid }) => ({
      id: uid,
      name: uid,
      email: uid + "@example.com",
    })),
  );
  await db.insert(schema.workspace).values({
    id: workspaceId,
    name: "Room drill",
    slug: workspaceId,
    createdBy: owner,
  });
  await db.insert(schema.workspaceMember).values(
    all.map(({ uid, canWrite }) => ({
      workspaceId,
      userId: uid,
      role:
        uid === owner
          ? ("owner" as const)
          : canWrite
            ? ("member" as const)
            : ("viewer" as const),
    })),
  );
  await db.insert(schema.document).values(
    groups.map(({ id, prefix, expected }) => ({
      workspaceId,
      id,
      title: prefix,
      contentMd: expected.join("\n\n"),
      createdBy: owner,
      updatedBy: owner,
    })),
  );
  const { close, appUrl } = await (stage
    ? productionStorage(secret)
    : storage(secret));
  let livePort = "";
  let unexpectedDisconnects = 0;
  let stopping = false;
  let peakRssMiB = 0;
  let maxLoopDelayMs = 0;
  const cpuByProcess: number[] = [];
  let room: ChildProcess | undefined;
  const failedWriters = new Set<string>();
  let saveErrors = 0;
  let unavailableLogs = 0;
  let injectedAt = 0;
  async function start() {
    room = fork(process.argv[1], [], {
      stdio: ["ignore", "inherit", "pipe", "ipc"],
      env: {
        PATH: process.env.PATH,
        NODE_ENV: "test",
        COLLAB_API_SECRET: secret,
        APP_URL: appUrl,
        LOAD_REBIND_PORT: livePort,
        LOAD_STAGING: stage ? "1" : "0",
      },
    });
    createInterface({ input: room.stderr! }).on("line", (line) => {
      if (line === '{"event":"room_save_failed","reason":"unavailable"}')
        unavailableLogs++;
      console.error(line);
    });
    const [url] = await once(room, "message", {
      signal: AbortSignal.timeout(10_000),
    });
    assert.match(url, /^ws:\/\/127\.0\.0\.1:\d+$/);
    if (stage) {
      const i = cpuByProcess.push(0) - 1;
      room.on(
        "message",
        ({
          cpuMs,
          rssMiB,
          lagMs,
        }: {
          cpuMs: number;
          rssMiB: number;
          lagMs: number;
        }) => {
          cpuByProcess[i] = Math.round(cpuMs);
          peakRssMiB = Math.max(peakRssMiB, Math.ceil(rssMiB));
          maxLoopDelayMs = Math.max(maxLoopDelayMs, Math.ceil(lagMs));
        },
      );
      livePort = new URL(url).port;
    }
    const response = await fetch(url.replace(/^ws:/, "http:") + "/healthz", {
      signal: AbortSignal.timeout(7000),
    });
    assert.equal(response.status, 200);
    stopping = false;
    for (const g of groups)
      for (const p of g.peers) {
        if (p.provider) continue;
        p.provider = new HocuspocusProvider({
          onDisconnect: () => {
            if (!stopping) unexpectedDisconnects++;
          },
          name: g.id,
          url,
          document: p.doc,
          token: () =>
            createCollabTicket({
              secret,
              doc: g.id,
              uid: p.uid,
              name: p.uid,
              canWrite: p.canWrite,
            }),
          onStateless: ({ payload }) => {
            if (p.pending.acknowledge(payload) === "error") {
              saveErrors++;
              failedWriters.add(p.uid);
            }
          },
        });
        p.provider.setAwarenessField("user", { id: p.uid, name: p.uid });
      }
    await wait("sync and presence", () =>
      all.every(
        (p) =>
          p.provider?.isSynced &&
          p.provider.awareness?.getStates().size === writers + viewers,
      ),
    );
    for (const g of groups) {
      const ids = g.peers.map((p) => p.uid).sort();
      for (const p of g.peers) {
        assert.equal(
          p.provider?.authorizedScope,
          p.canWrite ? "read-write" : "readonly",
        );
        assert.deepEqual(
          [...p.provider!.awareness!.getStates().values()]
            .map((s) => s.user?.id)
            .sort(),
          ids,
        );
      }
    }
  }

  async function crash(retainTransport = false) {
    stopping = true;
    if (room && room.exitCode === null && room.signalCode === null) {
      const exit = once(room, "exit");
      room.kill("SIGKILL");
      await exit;
    }
    if (retainTransport) {
      await wait("all disconnected", () =>
        all.every((p) => !p.provider?.isSynced),
      );
      return;
    }
    for (const p of all) {
      p.provider?.destroy();
      p.provider = undefined;
    }
  }

  async function burst(from: number, count: number) {
    for (const i of range(count)) {
      for (const g of groups)
        for (const [n, p] of g.peers.entries()) {
          if (!p.canWrite) continue;
          const marker = g.prefix + "writer" + n + "edit" + (from + i);
          g.expected.push(marker);
          p.doc.transact(() => {
            const block = new Y.XmlElement("paragraph");
            p.doc.getXmlFragment("default").push([block]);
            block.push([new Y.XmlText(marker)]);
          });
        }
      if (i < count - 1) await delay(40);
    }
  }

  async function verify() {
    await wait("all writer acknowledgements and viewer catch-up", () =>
      groups.every((g) =>
        g.peers.every(
          (p) =>
            !p.pending.dirty &&
            p.doc.getXmlFragment("default").length === g.expected.length,
        ),
      ),
    );
    assert.equal(saveErrors, inject ? writers : 0);
    assert.equal(unavailableLogs, inject ? 1 : 0);
    const rows = await db.select().from(schema.document);
    assert.equal(rows.length, rooms);
    for (const g of groups) {
      const row = rows.find((r) => r.id === g.id)!;
      assert.deepEqual(
        row.contentMd.split("\n\n").sort(),
        [...g.expected].sort(),
      );
      for (const p of g.peers) {
        const snapshot = captureRoom(p.doc);
        assert.equal(snapshot.contentMd, row.contentMd);
        assert.equal(snapshot.ydocState, row.ydocState);
        assert.equal(p.doc.getMap("forbidden").size, 0);
      }
    }
    const raw =
      await conn`select id from document where left(content_md,4)='ed1:' and left(ydoc_state,4)='ed1:'`;
    assert.equal(raw.length, rooms);
  }

  let then = performance.now();
  function mark(label: string) {
    const now = performance.now();
    console.log(label, Math.round(now - then), "ms");
    then = now;
  }
  try {
    await start();
    mark("cold start and sync");
    const waves = stage ? 4 : 1;
    for (const i of range(waves)) {
      await burst(i * 10, 10);
      if (inject && i === 0) {
        await wait(
          "failed save signal",
          () => unavailableLogs === 1 && saveErrors === writers,
        );
        injectedAt = performance.now();
        assert.equal(failedWriters.size, writers);
        assert(
          all
            .filter((p) => failedWriters.has(p.uid))
            .every((p) => p.pending.dirty),
          "A failed save cleared pending edits",
        );
        const health = await fetch(appUrl + "/api/collab/health", {
          headers: { "x-collab-secret": secret },
          signal: AbortSignal.timeout(5000),
        });
        assert.equal(health.status, 200);
      }
      await verify();
      if (inject && i === 0)
        console.log(
          "Save failure signal to verified durable recovery",
          Math.round(performance.now() - injectedAt),
          "ms",
        );
    }
    mark("initial edits and durable convergence");
    await burst(10 * waves, 1);
    // Verify the crash window is real. Every viewer saw the edits but the
    // debounced persistence operation has not acknowledged any of them yet.
    await wait("crash-window edits on every viewer", () =>
      groups.every((g) =>
        g.peers
          .filter((p) => !p.canWrite)
          .every(
            (p) => p.doc.getXmlFragment("default").length === g.expected.length,
          ),
      ),
    );
    assert(all.filter((p) => p.canWrite).every((p) => p.pending.dirty));
    await crash(stage);
    await burst(10 * waves + 1, 4);
    mark("crash and offline edits");
    await start();
    await verify();
    mark("replace process, reconnect and persist");
    for (const i of range(waves)) {
      await burst(10 * waves + 5 + i * 10, 10);
      await verify();
    }
    mark("post-restart edits and durable convergence");
    // An awareness flag on the same socket follows the rejected viewer write.
    for (const p of all.filter((p) => !p.canWrite)) {
      p.doc.getMap("forbidden").set(p.uid, true);
      p.provider!.setAwarenessField("probe", true);
    }
    await wait("all viewer probes", () =>
      groups.every((g) =>
        g.peers
          .filter((p) => p.canWrite)
          .every(
            (p) =>
              [...p.provider!.awareness!.getStates().values()].filter(
                (s) => s.probe,
              ).length === viewers,
          ),
      ),
    );
    for (const p of all.filter((p) => p.canWrite))
      assert.equal(p.doc.getMap("forbidden").size, 0);
    await crash();
    for (const p of all) {
      p.doc.destroy();
      Object.assign(p, client(p.canWrite, p.uid));
    }
    await start();
    await verify();
    mark("viewer probes, second restart and fresh clients");
    if (stage) {
      assert.equal(unexpectedDisconnects, 0);
      const failures = callbacks.filter((c) => c.status !== 200);
      assert.deepEqual(
        failures.map((c) => c.status),
        inject ? [503] : [],
      );
      const ms = callbacks
        .filter((c) => c.status === 200)
        .map((c) => c.ms)
        .sort((a, b) => a - b);
      assert(ms.length >= rooms * (waves * 2 + 2));
      console.log("Stage", {
        bytesPerSeed: Buffer.byteLength(initial(0).join("\n\n")),
        successfulSaves: ms.length,
        unavailableLogs,
        saveP95Ms: Math.ceil(ms[Math.ceil(ms.length * 0.95) - 1]),
        maxSaveMs: Math.ceil(ms[ms.length - 1]),
        peakRssMiB,
        maxLoopDelayMs,
        cpuByProcess,
        unexpectedDisconnects,
      });
    }
    return {
      rooms,
      writers: rooms * writers,
      viewers: rooms * viewers,
      edits: groups.reduce((n, g) => n + g.expected.length - seedLength, 0),
      saveErrors,
    };
  } finally {
    await crash();
    for (const p of all) p.doc.destroy();
    await close();
  }
}

async function main() {
  assert(!inject || stage, "LOAD_SAVE_FAULT=1 requires LOAD_STAGING=1");
  const port = Number(process.env.LOAD_PG_PORT);
  assert(
    Number.isInteger(port) && port > 0 && port < 65536,
    "Set LOAD_PG_PORT to a local test cluster port",
  );
  const url = "postgres://postgres@127.0.0.1:" + port + "/";
  const name = "room_load_" + randomUUID().replaceAll("-", "");
  const admin = postgres(url + "postgres", { max: 1, connect_timeout: 5 });
  const secret = randomBytes(32).toString("hex");
  process.env.DATABASE_URL = url + name;
  process.env.COLLAB_API_SECRET = secret;
  process.env.CONTENT_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  try {
    await admin`create database ${admin(name)}`;
    try {
      await runMigrations();
      const { conn } = await import("../src/db");
      try {
        return await drill(secret);
      } finally {
        await conn.end({ timeout: 3 });
      }
    } finally {
      await admin`drop database ${admin(name)}`;
    }
  } finally {
    await admin.end();
  }
}

// A forced transport shutdown can leave retry timers alive. Only exit after
// closing the sockets and SQL clients and dropping our own temporary DB.
void (
  process.send
    ? child()
    : main().then((result) => {
        console.log("PASS", result);
        process.exit(0);
      })
).catch((error) => {
  console.error(
    error instanceof Error ? error.message.slice(0, 180) : "Load drill failed",
  );
  process.exit(1);
});
