import { timingSafeEqual } from "node:crypto";
import type { Document, onRequestPayload } from "@hocuspocus/server";
import { isUuid } from "../src/lib/workspaces/access";

export async function refreshGithubRooms(
  { request, instance }: onRequestPayload,
  secret: string,
  refresh: (document: Document) => Promise<void>,
) {
  const key = request.headers["x-collab-secret"];
  if (
    request.method !== "POST" ||
    typeof key !== "string" ||
    Buffer.byteLength(key) !== Buffer.byteLength(secret) ||
    !timingSafeEqual(Buffer.from(key), Buffer.from(secret))
  )
    return 401;

  let ids: string[];
  try {
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of request) {
      bytes += chunk.length;
      if (bytes > 4096) return 413;
      chunks.push(chunk);
    }
    ids = JSON.parse(Buffer.concat(chunks).toString()).documentIds;
    if (!Array.isArray(ids) || ids.length > 50 || !ids.every(isUuid))
      return 400;
  } catch {
    return 400;
  }

  try {
    await Promise.all(
      [...new Set(ids)].map(async (id) => {
        // A cold load may already have fetched the old revision. Wait for it,
        // but never open an inactive room just to process a notification.
        const document =
          instance.documents.get(id) ??
          (await instance.loadingDocuments.get(id));
        if (!document) return;
        await document.saveMutex.runExclusive(async () => {
          if (instance.documents.get(id) === document) await refresh(document);
        });
        if (!document.getConnectionsCount())
          await instance.unloadDocument(document);
      }),
    );
    return 204;
  } catch {
    return 503;
  }
}
