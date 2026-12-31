import { HocuspocusProvider } from "@hocuspocus/provider";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { createRoomServer } from "../../../server/rooms";
import { COPYEDIT_STATE, CANCEL_COPYEDIT, COPYEDIT_SYNC } from "./copyedit";
import { TITLE_CHANGED } from "./events";
import { buildGithubSnapshot, captureRoom } from "./room";
import { createCollabTicket } from "./ticket";

const secret = "isolated-test-service-secret";
const name = crypto.randomUUID();
const clients: HocuspocusProvider[] = [];
let service: ReturnType<typeof createRoomServer>;

function waitForSocket(assertion: () => unknown) {
  return vi.waitFor(assertion, { timeout: 5_000 });
}

async function start() {
  service = createRoomServer({
    port: 0,
    secret,
    appUrl: "http://127.0.0.1",
    debounce: 20,
    retryMs: 60,
    stopOnSignals: false,
  });
  await service.listen();
}

async function connect(uid: string, canWrite = true) {
  const token = await createCollabTicket({
    doc: name,
    uid,
    name: uid,
    secret,
    canWrite,
  });
  const messages: string[] = [];
  const provider = new HocuspocusProvider({
    name,
    token,
    url: service.webSocketURL,
    onStateless: ({ payload }) =>
      messages.push(
        payload.startsWith("{") ? JSON.parse(payload).type : payload,
      ),
  });
  clients.push(provider);
  provider.setAwarenessField("user", {
    name: "unverified display name",
    color: "red",
  });
  await waitForSocket(() => expect(provider.isSynced).toBe(true));
  return { provider, messages };
}

afterEach(async () => {
  for (const client of clients.splice(0)) {
    client.destroy();
    client.document.destroy();
  }
  await service.destroy();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Hocuspocus room protocol", () => {
  it("refreshes peers without echoing saves and rebases a racing write after a missed notification", async () => {
    const http = globalThis.fetch;
    const original = "# Original\n\nBody";
    let stored = {
      contentMd: original,
      ydocState: buildGithubSnapshot(
        { contentMd: original, ydocState: null },
        original,
      ),
      revision: "0",
    };
    const writes: string[] = [];
    vi.stubGlobal("fetch", async (_url: URL, request: RequestInit) => {
      if (request.method === "GET") return Response.json(stored);
      const body = JSON.parse(String(request.body));
      writes.push(body.revision);
      if (body.revision !== stored.revision)
        return new Response(null, { status: 409 });
      stored = { ...body, revision: "3" };
      return Response.json({ revision: stored.revision });
    });
    await start();
    const writer = await connect("editor");
    const viewer = await connect("viewer", false);
    const pull = (contentMd: string, revision: string) => {
      stored = {
        contentMd,
        revision,
        ydocState: buildGithubSnapshot(stored, contentMd),
      };
    };
    const notify = async (key = secret) =>
      (
        await http(new URL("/github-refresh", service.httpURL), {
          method: "POST",
          headers: { "x-collab-secret": key },
          body: JSON.stringify({ documentIds: [name, crypto.randomUUID()] }),
        })
      ).status;
    pull("# GitHub\n\nBody", "1");
    expect(await notify("incorrect")).toBe(401);
    expect(await notify()).toBe(204);
    expect(await notify()).toBe(204);
    await waitForSocket(() => {
      for (const { provider, messages } of [writer, viewer]) {
        expect(captureRoom(provider.document).contentMd).toBe(stored.contentMd);
        expect(messages).toEqual(["saved", "saved"]);
      }
    });
    expect(writes).toEqual([]);

    pull("# GitHub again\n\nBody", "2");
    const fragment = writer.provider.document.getXmlFragment("default");
    const paragraph = fragment.get(1) as Y.XmlElement;
    (paragraph.get(0) as Y.XmlText).insert(4, " from editor");
    await waitForSocket(() => {
      expect(stored.contentMd).toBe("# GitHub again\n\nBody from editor");
      expect(captureRoom(viewer.provider.document).contentMd).toBe(
        stored.contentMd,
      );
    });
    expect(stored).toMatchObject({
      beforeMergeMd: "# GitHub\n\nBody from editor",
    });
    expect(writes).toEqual(["1", "2"]);
    expect(writer.messages).not.toContain("save-error");
  });

  it("keeps agent authority separate from writers and restricts cancellation to the requester", async () => {
    const http = globalThis.fetch;
    vi.stubGlobal("fetch", async () =>
      Response.json({ contentMd: "", ydocState: null, revision: "1" }),
    );
    await start();
    const owner = await connect("owner");
    const writer = await connect("writer");
    const id = crypto.randomUUID();
    const pos = Buffer.from(
      Y.encodeRelativePosition(
        Y.createRelativePositionFromTypeIndex(
          owner.provider.document.getXmlFragment("default"),
          0,
        ),
      ),
    ).toString("base64");
    const selection = { start: pos, end: pos, quote: "A passage" };
    const update = async (anchor: typeof selection | null, key = secret) =>
      (
        await http(new URL("/copyedit", service.httpURL), {
          method: "POST",
          headers: { "x-collab-secret": key },
          body: JSON.stringify({
            documentId: name,
            requester: "owner",
            id,
            anchor,
          }),
        })
      ).status;
    expect(await update(selection, "wrong")).toBe(401);
    writer.provider.sendStateless(COPYEDIT_STATE + "forged");
    expect(await update(selection)).toBe(204);
    expect(await update(selection)).toBe(409);
    const states = () =>
      owner.messages.filter((message) => message.startsWith(COPYEDIT_STATE));
    await waitForSocket(() => expect(states()).toHaveLength(1));
    expect(states()[0]).toContain('"canCancel":true');
    writer.provider.sendStateless(CANCEL_COPYEDIT + id);
    writer.provider.sendStateless(COPYEDIT_SYNC);
    await waitForSocket(() =>
      expect(
        writer.messages.filter((m) => m.includes('"canCancel":false')),
      ).toHaveLength(2),
    );
    owner.provider.sendStateless(CANCEL_COPYEDIT + id);
    await waitForSocket(() =>
      expect(states().at(-1)).toBe(COPYEDIT_STATE + "null"),
    );
    expect(await update(null)).toBe(409);
    expect(captureRoom(owner.provider.document).contentMd).toBe("");
  });

  it("never exposes an editable blank room after a failed cold load", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const storage = vi.fn(async () => new Response(null, { status: 503 }));
    vi.stubGlobal("fetch", storage);
    await start();
    const instance = service.hocuspocus;
    await expect(
      instance.createDocument(name, new Request("http://localhost"), "socket", {
        isAuthenticated: true,
        readOnly: false,
      }),
    ).rejects.toThrow("HTTP 503");
    expect(instance.documents.has(name)).toBe(false);
    expect(storage).toHaveBeenCalledTimes(1);
  });

  it("renews live grants and disconnects the old socket on a role change", async () => {
    vi.stubGlobal("fetch", async () =>
      Response.json({
        contentMd: "",
        ydocState: null,
        revision: "1",
      }),
    );
    await start();
    let calls = 0;
    const closed = vi.fn();
    const provider = new HocuspocusProvider({
      name,
      url: service.webSocketURL,
      onClose: closed,
      token: async () => {
        calls++;
        return createCollabTicket({
          doc: name,
          uid: "writer",
          name: "Writer",
          canWrite: calls < 3,
          ttlSeconds: calls === 1 ? 20 : 120,
          secret,
        });
      },
    });
    clients.push(provider);
    await waitForSocket(() => {
      expect(calls).toBe(2);
      expect(provider.isSynced).toBe(true);
    });
    expect(closed).not.toHaveBeenCalled();
    await provider.sendToken();
    await waitForSocket(() => expect(closed).toHaveBeenCalled());
    expect(calls).toBe(3);
  });

  it("seeds once, protects viewer sockets and resumes across server restarts", async () => {
    let stored = {
      contentMd: "# Original",
      ydocState: null as string | null,
      revision: "0",
    };
    const writes: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: URL, request: RequestInit) => {
        if (request.method === "GET") return Response.json(stored);
        const body = JSON.parse(String(request.body));
        writes.push(body.actorId);
        stored = {
          contentMd: body.contentMd,
          ydocState: body.ydocState,
          revision: String(writes.length),
        };
        return Response.json({ revision: stored.revision });
      }),
    );
    await start();
    const [writer, viewer] = await Promise.all([
      connect("editor"),
      connect("reader", false),
    ]);
    expect(writes).toEqual([null]);
    expect(viewer.provider.authorizedScope).toBe("readonly");
    expect(captureRoom(writer.provider.document).contentMd).toBe("# Original");
    const peers = () =>
      Array.from(writer.provider.awareness?.getStates().values() ?? []);
    await waitForSocket(() =>
      expect(peers().some((state) => state.user?.name === "reader")).toBe(true),
    );
    viewer.provider.sendStateless(TITLE_CHANGED);
    viewer.provider.sendStateless(JSON.stringify({ type: "saved" }));
    viewer.provider.document.getMap("viewer").set("cannot", "write");
    // An awareness update follows the unauthorized change on the same socket.
    viewer.provider.setAwarenessField("check", true);
    await waitForSocket(() =>
      expect(peers().some((state) => state.check)).toBe(true),
    );
    expect(writer.provider.document.getMap("viewer").size).toBe(0);
    expect(writer.messages).toEqual(["saved"]);
    writer.provider.sendStateless(JSON.stringify({ type: "saved" }));
    writer.provider.sendStateless(TITLE_CHANGED);
    await waitForSocket(() =>
      expect(viewer.messages).toEqual(["saved", TITLE_CHANGED]),
    );
    const fragment = writer.provider.document.getXmlFragment("default");
    const paragraph = new Y.XmlElement("paragraph");
    fragment.push([paragraph]);
    paragraph.push([new Y.XmlText("Another paragraph")]);
    await waitForSocket(() =>
      expect(stored.contentMd).toBe("# Original\n\nAnother paragraph"),
    );
    expect(writes).toEqual([null, "editor"]);
    const before = captureRoom(writer.provider.document);
    for (const client of clients.splice(0)) {
      client.destroy();
      client.document.destroy();
    }
    await service.destroy();
    await start();
    const resumed = await connect("editor");
    expect(captureRoom(resumed.provider.document)).toEqual(before);
    expect(writes).toEqual([null, "editor"]);
  });

  it("reports failed writes and retries the original snapshot before acknowledging it", async () => {
    const writes: string[] = [];
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: URL, request: RequestInit) => {
        if (request.method === "GET")
          return Response.json({
            contentMd: "",
            ydocState: null,
            revision: "0",
          });
        writes.push(String(request.body));
        if (writes.length === 2) return new Response(null, { status: 503 });
        return Response.json({ revision: String(writes.length) });
      }),
    );
    await start();
    const { provider, messages } = await connect("writer");
    provider.document.getMap("test").set("key", "value");
    await waitForSocket(() =>
      expect(messages).toEqual(["saved", "save-error", "saved"]),
    );
    expect(writes[1]).toEqual(writes[2]);
  });
});
