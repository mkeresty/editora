import { saveAlerts } from "./save-alerts";
import { refreshGithubRooms } from "./github-refresh";
import { copyeditLeases } from "./copyedit";
import { Server, type Connection, type Document } from "@hocuspocus/server";

import { presenceColor } from "../src/features/collaboration/presence";
import {
  COMMENTS_CHANGED,
  TITLE_CHANGED,
} from "../src/lib/collaboration/events";
import {
  captureRoom,
  loadRoom,
  mergeDurableRoom,
  snapshotId,
} from "../src/lib/collaboration/room";
import {
  verifyCollabTicket,
  type CollabTicketPayload,
} from "../src/lib/collaboration/ticket";
import type { RoomWrite } from "../src/lib/collaboration/server";

type PendingWrite = RoomWrite & { snapshot: string };
type Room = {
  revision: string;
  durable: string;
  lastWriter?: string;
  pending?: PendingWrite;
  beforeMergeMd?: string;
  retry?: ReturnType<typeof setTimeout>;
};

function saved(snapshot: string) {
  return JSON.stringify({ type: "saved", snapshot });
}

class StorageError extends Error {
  constructor(readonly status: number) {
    super(`Room storage returned HTTP ${status}`);
  }
}

export function createRoomServer(options: {
  appUrl: string;
  secret: string;
  port: number;
  debounce?: number;
  retryMs?: number;
  stopOnSignals?: boolean;
  saveAlertUrl?: string;
}) {
  const { appUrl, secret } = options;
  if (!secret || !appUrl)
    throw new Error("APP_URL and COLLAB_API_SECRET are required");
  const alerts = saveAlerts(options.saveAlertUrl);
  const tasks = copyeditLeases(secret);
  const rooms = new WeakMap<Document, Room>();
  let lastProbe: { until: number; result: Promise<boolean> } | undefined;

  // Keep cardinality independent of the number of rooms and retries. Never
  // include upstream messages, credentials, content, identity or room IDs.
  const nextReport = new Map<string, number>();
  function reportFailure(error: unknown, name: string) {
    const status = error instanceof StorageError ? error.status : 0;
    const reason =
      status === 401 || status === 403
        ? "denied"
        : status === 404 || status === 409
          ? "missing-or-stale"
          : "unavailable";
    if (reason === "unavailable") alerts?.failed(name);
    const now = performance.now();
    if ((nextReport.get(reason) ?? 0) > now) return;
    nextReport.set(reason, now + 60_000);
    console.error(JSON.stringify({ event: "room_save_failed", reason }));
  }

  function ready() {
    if (lastProbe && lastProbe.until > Date.now()) return lastProbe.result;
    // Coalesce public probes. Do not let the caller select the request target.
    const result = fetch(new URL("/api/collab/health", appUrl), {
      headers: { "x-collab-secret": secret },
      redirect: "error",
      signal: AbortSignal.timeout(5_000),
    })
      .then(
        async (response) =>
          response.ok && (await response.json()).protocol === 1,
      )
      .catch(() => false);
    lastProbe = { until: Date.now() + 10_000, result };
    return result;
  }
  type Client = Connection<CollabTicketPayload>;
  const leases = new WeakMap<Client, ReturnType<typeof setTimeout>>();

  // The grant also bounds an already open connection. A client that is idle,
  // offline or deliberately ignoring the renewal must still lose access.
  function renew(connection: Client, expiry: number) {
    clearTimeout(leases.get(connection));
    const remaining = expiry * 1000 - Date.now();
    const timer = setTimeout(
      () => {
        leases.set(
          connection,
          setTimeout(() => connection.close(), expiry * 1000 - Date.now()),
        );
        connection.requestToken();
      },
      Math.max(0, remaining - 30_000),
    );
    leases.set(connection, timer);
  }

  async function storage(path: string, body?: RoomWrite) {
    const response = await fetch(new URL(path, appUrl), {
      method: body ? "POST" : "GET",
      headers: {
        "content-type": "application/json",
        "x-collab-secret": secret,
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
      redirect: "error",
    });
    if (!response.ok) throw new StorageError(response.status);
    const result = await response.json();
    if (typeof result?.revision !== "string")
      throw new Error("Missing room revision");
    return result;
  }

  async function commit(write: PendingWrite) {
    const { documentId, revision, contentMd, ydocState, actorId } = write;
    const result = await storage("/api/collab/save", {
      documentId,
      revision,
      contentMd,
      ydocState,
      actorId,
      beforeMergeMd: write.beforeMergeMd,
    });
    alerts?.saved(documentId);
    return result.revision as string;
  }

  // Both callers hold saveMutex. The app sends only invalidations. Re-read
  // storage here so delayed notifications can never roll a room backwards.
  async function refresh(document: Document) {
    const room = rooms.get(document);
    if (!room) throw new StorageError(409);
    const state = await storage(
      `/api/collab/document?documentId=${encodeURIComponent(document.name)}`,
    );
    if (state.revision === room.revision) return;
    const draft =
      room.durable !== snapshotId(document)
        ? captureRoom(document).contentMd
        : undefined;
    const durable =
      typeof state.ydocState === "string"
        ? mergeDurableRoom(document, room.durable, state.ydocState)
        : null;
    if (!durable) throw new StorageError(409);
    if (durable === snapshotId(document)) room.beforeMergeMd = undefined;
    else room.beforeMergeMd ??= draft;
    room.revision = state.revision;
    room.durable = durable;
    room.pending = undefined;
    // Local edits can arrive during the read. Only acknowledge the exact
    // durable snapshot and let the normal writer persist the merged result.
    document.broadcastStateless(saved(durable));
  }

  return new Server<CollabTicketPayload>({
    port: options.port,
    address: options.port === 0 ? "127.0.0.1" : undefined,
    quiet: true,
    stopOnSignals: options.stopOnSignals ?? true,
    debounce: options.debounce ?? 900,
    maxDebounce: 5_000,

    async onListen() {
      console.info(JSON.stringify({ event: "room_started" }));
    },

    async onRequest(payload) {
      const { request, response } = payload;
      if (request.url === "/github-refresh") {
        const status = await refreshGithubRooms(payload, secret, refresh);
        response.writeHead(status, { "cache-control": "no-store" }).end();
        return Promise.reject();
      }
      if (request.url === "/copyedit") {
        response
          .writeHead(await tasks.update(payload), {
            "cache-control": "no-store",
          })
          .end();
        return Promise.reject();
      }
      if (request.url !== "/healthz") return;
      const ok = await ready();
      response.writeHead(ok ? 200 : 503, {
        "content-type": "application/json",
        "cache-control": "no-store",
      });
      response.end(JSON.stringify({ ok }));
      // A falsy rejection tells Hocuspocus the hook finished the response.
      return Promise.reject();
    },

    async onAuthenticate({ token, documentName, connectionConfig }) {
      const payload = token ? await verifyCollabTicket(token, secret) : null;
      if (!payload || payload.doc !== documentName)
        throw new Error("unauthorized");
      connectionConfig.readOnly = !payload.canWrite;
      return payload;
    },

    async beforeHandleAwareness({ states, context, connection, document }) {
      if (!context || !connection) return;
      for (const [id, state] of states) {
        // The decoder also creates an empty scratch awareness state. Ignore
        // that entry and disallow changes to another connection's presence.
        if (
          !state?.user ||
          (document.awareness.getStates().has(id) &&
            !document.getClients(connection).has(id))
        ) {
          states.delete(id);
          continue;
        }
        state.user = {
          id: context.uid,
          name: context.name,
          color: presenceColor(context.uid),
        };
      }
    },

    async onLoadDocument({ document, documentName }) {
      // Hocuspocus serializes cold loads per room. Never let an unavailable
      // backend masquerade as an empty document or expose an uncommitted seed.
      const state = await storage(
        `/api/collab/document?documentId=${encodeURIComponent(documentName)}`,
      );
      if (
        typeof state.contentMd !== "string" ||
        (state.ydocState !== null && typeof state.ydocState !== "string")
      ) {
        throw new Error("Invalid room state");
      }
      loadRoom(document, state);
      let revision = state.revision;
      if (state.ydocState === null) {
        try {
          revision = await commit({
            ...captureRoom(document),
            contentMd: state.contentMd,
            documentId: documentName,
            revision,
            actorId: null,
          });
        } catch (error) {
          reportFailure(error, documentName);
          throw new Error("Room initialization failed");
        }
      }
      rooms.set(document, { revision, durable: snapshotId(document) });
    },

    async connected({ connection, context }) {
      connection.onClose(() => {
        clearTimeout(leases.get(connection));
        leases.delete(connection);
      });
      renew(connection, context.exp);
      const room = rooms.get(connection.document);
      if (room) connection.sendStateless(saved(room.durable));
    },

    async onTokenSync({ connection, context, token, documentName }) {
      const next = await verifyCollabTicket(token, secret);
      if (!leases.has(connection)) return;
      if (
        !next ||
        next.uid !== context.uid ||
        next.doc !== documentName ||
        next.canWrite !== context.canWrite ||
        next.exp <= context.exp
      ) {
        connection.close();
        return;
      }
      renew(connection, next.exp);
      return next;
    },

    async onStateless({ connection, document, payload }) {
      tasks.message(document, connection, payload);
      // Clients can invalidate a view after a successful Server Action.
      // Never relay arbitrary JSON, especially storage acknowledgements.
      if (
        !connection.readOnly &&
        (payload === TITLE_CHANGED || payload === COMMENTS_CHANGED)
      ) {
        document.broadcastStateless(payload, (peer) => peer !== connection);
      }
    },

    async onChange({ document, context }) {
      const room = rooms.get(document);
      if (room && context.canWrite) room.lastWriter = context.uid;
    },

    async beforeUnloadDocument({ document }) {
      // Reject silently so Hocuspocus retains the retrying room without
      // duplicating the rate-limited signal on every attempted unload.
      if (rooms.get(document)?.retry) return Promise.reject();
      tasks.clear(document);
    },

    async onStoreDocument(payload) {
      const { document, documentName, instance } = payload;
      const room = rooms.get(document);
      if (!room?.lastWriter) throw new Error("Missing room writer");
      clearTimeout(room.retry);
      room.retry = undefined;
      try {
        // Hocuspocus holds the document save mutex. Replay the exact previous
        // write first if its HTTP response was lost, then capture newer edits.
        for (let pass = 0; pass < 2; pass++) {
          if (!room.pending) {
            if (room.durable === snapshotId(document)) break;
            room.pending = {
              ...captureRoom(document),
              documentId: documentName,
              revision: room.revision,
              actorId: room.lastWriter,
              beforeMergeMd: room.beforeMergeMd,
            };
          }
          try {
            room.revision = await commit(room.pending);
          } catch (error) {
            if (!(error instanceof StorageError && error.status === 409))
              throw error;
            // A pull may have won the DB lock before its notification arrived.
            // Rebase on its actual Yjs history and retry with the new revision.
            const previous = room.revision;
            await refresh(document);
            if (room.revision === previous) throw error;
            if (room.durable === snapshotId(document)) break;
            if (pass === 0) continue;
            throw new StorageError(503); // Retry outside the mutex after backoff.
          }
          room.beforeMergeMd = undefined;
          room.durable = room.pending.snapshot;
          room.pending = undefined;
          document.broadcastStateless(saved(room.durable));
        }
      } catch (error) {
        reportFailure(error, documentName);
        document.broadcastStateless(JSON.stringify({ type: "save-error" }));
        if (
          error instanceof StorageError &&
          [403, 404, 409].includes(error.status)
        ) {
          // Deleted documents and superseded rooms cannot win a later retry.
          instance.closeConnections(documentName);
          return;
        }
        room.retry = setTimeout(() => {
          void instance.storeDocumentHooks(document, payload, true);
        }, options.retryMs ?? 5_000);
        // beforeUnloadDocument retains unsaved work. Passing the raw error
        // through Hocuspocus would log its stack and message on every retry.
      }
    },
  });
}
