import "server-only";
import type { CommentAnchor } from "@/lib/comments/types";

function roomEndpoint() {
  const raw = process.env.COPYEDIT_ROOM_ORIGIN;
  if (
    !raw ||
    !URL.canParse(raw) ||
    process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0"
  )
    return null;
  const url = new URL(raw);
  if (url.origin !== raw && url.origin + "/" !== raw) return null;
  // Do not send the room secret to a different host even if an operator
  // accidentally sets the service origin to the third-party adapter.
  const publicHost = process.env.NEXT_PUBLIC_COLLAB_HOST?.replace(
    /^https:\/\//i,
    "",
  ).replace(/\/$/, "");
  if (url.host !== publicHost?.toLowerCase()) return null;
  const local =
    !process.env.VERCEL_ENV &&
    ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(local && url.protocol === "http:"))
    return null;
  return new URL("/copyedit", url);
}

export function taskAvailable() {
  return (
    !process.env.NEXT_PUBLIC_COLLAB_HOST ||
    !!(roomEndpoint() && process.env.COLLAB_API_SECRET)
  );
}

export async function startTask(
  documentId: string,
  requester: string,
  selection: CommentAnchor,
) {
  if (!process.env.NEXT_PUBLIC_COLLAB_HOST) return async () => true;
  const url = roomEndpoint();
  const secret = process.env.COLLAB_API_SECRET;
  if (!url || !secret) return null;
  const id = crypto.randomUUID();
  const update = async (anchor: CommentAnchor | null) => {
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-collab-secret": secret,
        },
        body: JSON.stringify({ documentId, requester, id, anchor }),
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(3000),
      });
      return response.status === 204;
    } catch {
      return false;
    }
  };
  const { quote, start, end } = selection;
  return (await update({ quote, start, end })) ? () => update(null) : null;
}
