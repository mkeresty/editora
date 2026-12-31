import { sql } from "drizzle-orm";

import { db } from "@/db";
import { assertContentKey } from "@/db/encryption";
import { hasCollabSecret } from "@/lib/collaboration/server";

const headers = { "cache-control": "no-store" };

/** Private dependency check for the room service. Never return content or diagnostics. */
export async function GET(request: Request) {
  if (!hasCollabSecret(request))
    return new Response(null, { status: 401, headers });
  try {
    assertContentKey();
    // Resolve the launch schema and access rights without reading user rows.
    await db.execute(sql`select 'viewer'::workspace_role, d.ydoc_state,
      c.mention_read_at, u.email_lookup, g.identity_lookup, t.suggestion, t.decision
      from document d, comment_message c, "user" u, github_source g, comment_thread t limit 0`);
    return Response.json({ protocol: 1 }, { headers });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
