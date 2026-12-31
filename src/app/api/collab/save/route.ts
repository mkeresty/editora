import {
  hasCollabSecret,
  saveCollabSnapshot,
  type RoomWrite,
} from "@/lib/collaboration/server";
import { isUuid } from "@/lib/workspaces/access";

function isRoomWrite(value: unknown): value is RoomWrite {
  if (!value || typeof value !== "object") return false;
  const body = value as Partial<RoomWrite>;
  return (
    isUuid(body.documentId) &&
    typeof body.revision === "string" &&
    /^[0-9a-f]{64}$/.test(body.revision) &&
    typeof body.contentMd === "string" &&
    typeof body.ydocState === "string" &&
    body.ydocState.length > 0 &&
    (body.beforeMergeMd === undefined ||
      typeof body.beforeMergeMd === "string") &&
    (body.actorId === null ||
      (typeof body.actorId === "string" && body.actorId.length > 0))
  );
}

export async function POST(request: Request) {
  if (!hasCollabSecret(request)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  const body: unknown = await request.json().catch(() => null);
  if (!isRoomWrite(body)) {
    return Response.json({ error: "invalid_request" }, { status: 400 });
  }
  const result = await saveCollabSnapshot(body);
  if (result.error) {
    const status = { conflict: 409, forbidden: 403, not_found: 404 }[
      result.error
    ];
    return Response.json({ error: result.error }, { status });
  }
  return Response.json({ revision: result.revision });
}
