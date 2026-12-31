import type { NextRequest } from "next/server";

import { prepareInvitation } from "@/lib/workspaces/invite-redirect";
import { invitationToken } from "@/lib/workspaces/pending-invite";

export async function POST(request: NextRequest) {
  // no-referrer may omit Origin on native form submissions. Fetch Metadata
  // still distinguishes a same-origin form from cross-site requests.
  const site = request.headers.get("sec-fetch-site");
  const origin = request.headers.get("origin");
  if (
    (site ? site !== "same-origin" : origin !== request.nextUrl.origin) ||
    !request.headers
      .get("content-type")
      ?.startsWith("application/x-www-form-urlencoded") ||
    Number(request.headers.get("content-length")) > 2048
  ) {
    return new Response(null, { status: 400 });
  }
  const form = await request.formData().catch(() => null);
  const token = invitationToken(
    form?.get("secret") || form?.get("link"),
    request.nextUrl.origin,
  );
  return prepareInvitation(token);
}
