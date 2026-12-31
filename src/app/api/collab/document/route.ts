import {
  getDocumentRoomState,
  hasCollabSecret,
} from "@/lib/collaboration/server";
import { isUuid } from "@/lib/workspaces/access";

export async function GET(request: Request) {
  if (!hasCollabSecret(request)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  const documentId = new URL(request.url).searchParams.get("documentId");
  if (!isUuid(documentId)) {
    return Response.json({ error: "invalid_request" }, { status: 400 });
  }

  const doc = await getDocumentRoomState(documentId);
  if (!doc) return Response.json({ error: "not_found" }, { status: 404 });
  return Response.json(doc, { headers: { "Cache-Control": "no-store" } });
}
