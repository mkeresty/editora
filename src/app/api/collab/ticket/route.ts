import { canEdit, isUuid } from "@/lib/workspaces/access";
import { getAuth } from "@/lib/auth/server";
import { resolveApplicationProfile } from "@/lib/auth/profile";
import {
  createCollabTicket,
  TICKET_TTL_SECONDS,
} from "@/lib/collaboration/ticket";
import { getDocumentRole } from "@/lib/documents/server";

/**
 * Exchanges a Neon Auth session for a short-lived collaboration ticket
 * (see src/lib/collaboration/ticket.ts). The ticket is bound to one document
 * and one user, so a leaked ticket opens nothing else and expires quickly.
 */
export async function POST(request: Request) {
  const secret = process.env.COLLAB_API_SECRET;
  if (!secret) {
    return Response.json({ error: "collaboration_disabled" }, { status: 503 });
  }

  const { data: session } = await getAuth().getSession();
  if (!session?.user) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  let documentId: unknown;
  try {
    ({ documentId } = await request.json());
  } catch {
    return Response.json({ error: "invalid_request" }, { status: 400 });
  }
  if (!isUuid(documentId)) {
    return Response.json({ error: "invalid_request" }, { status: 400 });
  }

  // Membership check: only workspace members may open a room for the document.
  const profile = await resolveApplicationProfile(session.user);
  if (!profile.ok) {
    return Response.json({ error: profile.error }, { status: 403 });
  }
  const { userId } = profile;
  const role = await getDocumentRole(userId, documentId);
  if (!role) {
    return Response.json({ error: "not_found" }, { status: 404 });
  }

  const ticket = await createCollabTicket({
    doc: documentId,
    canWrite: canEdit(role),
    uid: userId,
    name: session.user.name,
    secret,
    ttlSeconds: TICKET_TTL_SECONDS,
  });
  return Response.json(
    { ticket, userId },
    { headers: { "Cache-Control": "no-store" } },
  );
}
