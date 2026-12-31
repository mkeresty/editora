import type { NextRequest } from "next/server";
import { prepareInvitation } from "@/lib/workspaces/invite-redirect";
import { invitationToken } from "@/lib/workspaces/pending-invite";

/**
 * Legacy links expose the token on the initial request, which may already be
 * in access logs. Strip it before authentication or rendering any page.
 */
export async function GET(
  _request: NextRequest,
  { params }: RouteContext<"/app/join/[token]">,
) {
  const token = invitationToken((await params).token);
  return prepareInvitation(token);
}
