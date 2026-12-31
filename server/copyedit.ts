import { timingSafeEqual } from "node:crypto";
import type {
  Connection,
  Document,
  onRequestPayload,
} from "@hocuspocus/server";
import { isUuid } from "../src/lib/workspaces/access";
import { validateAnchor } from "../src/lib/comments/validation";
import {
  CANCEL_COPYEDIT,
  COPYEDIT_STATE,
  COPYEDIT_SYNC,
  TASK_TTL,
  type CopyeditTask,
} from "../src/lib/collaboration/copyedit";

type Lease = {
  requester: string;
  task: CopyeditTask;
  timer: ReturnType<typeof setTimeout>;
};

// One active request per document. The in-memory lease owns no document
// connection and cannot make a room dirty or keep it loaded.
export function copyeditLeases(secret: string) {
  const active = new WeakMap<Document, Lease>();

  function send(document: Document, connection: Connection) {
    const lease = active.get(document);
    connection.sendStateless(
      COPYEDIT_STATE +
        JSON.stringify(
          lease
            ? {
                task: lease.task,
                canCancel:
                  !connection.readOnly &&
                  connection.context.uid === lease.requester,
              }
            : null,
        ),
    );
  }

  function clear(document: Document) {
    const lease = active.get(document);
    if (!lease) return;
    clearTimeout(lease.timer);
    active.delete(document);
    for (const peer of document.getConnections()) send(document, peer);
  }

  function message(
    document: Document,
    connection: Connection,
    payload: string,
  ) {
    if (payload === COPYEDIT_SYNC) send(document, connection);
    const lease = active.get(document);
    if (
      lease &&
      !connection.readOnly &&
      connection.context.uid === lease.requester &&
      payload === CANCEL_COPYEDIT + lease.task.id
    )
      clear(document);
  }

  async function update({ request, instance }: onRequestPayload) {
    const value = request.headers["x-collab-secret"];
    if (
      request.method !== "POST" ||
      typeof value !== "string" ||
      Buffer.byteLength(value) !== Buffer.byteLength(secret) ||
      !timingSafeEqual(Buffer.from(value), Buffer.from(secret))
    )
      return 401;
    try {
      const chunks: Buffer[] = [];
      let bytes = 0;
      for await (const chunk of request) {
        bytes += chunk.length;
        if (bytes > 16384) return 413;
        chunks.push(chunk);
      }
      const { documentId, id, requester, anchor } = JSON.parse(
        Buffer.concat(chunks).toString(),
      );
      if (
        !isUuid(documentId) ||
        !isUuid(id) ||
        typeof requester !== "string" ||
        !requester
      )
        return 400;
      const document = instance.documents.get(documentId);
      if (!document) return 409;
      const lease = active.get(document);
      if (anchor === null) {
        // Finishing claims the task once. Cancelled, expired, or superseded
        // responses must never turn into proposals.
        if (lease?.task.id !== id || lease.requester !== requester) return 409;
        clear(document);
        return 204;
      }
      if (
        lease ||
        !document
          .getConnections()
          .some((peer) => !peer.readOnly && peer.context.uid === requester)
      )
        return 409;
      validateAnchor(anchor);
      const { quote, start, end } = anchor;
      if (!start || !end) return 400;
      const timer = setTimeout(() => clear(document), TASK_TTL);
      timer.unref();
      active.set(document, {
        requester,
        task: { id, anchor: { quote, start, end } },
        timer,
      });
      for (const peer of document.getConnections()) send(document, peer);
      return 204;
    } catch {
      return 400;
    }
  }

  return { message, update, clear };
}
