import { resolveApplicationProfile } from "@/lib/auth/profile";
import { getAuth } from "@/lib/auth/server";
import { searchTerm } from "@/lib/documents/search";
import { searchDocuments } from "@/lib/documents/search-server";
import { isUuid } from "@/lib/workspaces/access";

/** Keep document search terms out of URLs and access logs. */
export async function POST(request: Request) {
  const { data: session } = await getAuth().getSession();
  if (!session?.user) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const query = searchTerm(body?.query);
  if (!isUuid(body?.workspaceId) || !query) {
    return Response.json({ error: "invalid_request" }, { status: 400 });
  }

  const profile = await resolveApplicationProfile(session.user);
  if (!profile.ok) {
    return Response.json({ error: profile.error }, { status: 403 });
  }
  const { userId } = profile;
  const matches = await searchDocuments(
    userId,
    body.workspaceId,
    query,
    request.signal,
  );
  return Response.json(
    { matches },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
