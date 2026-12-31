import { getAuth } from "@/lib/auth/server";
import { resolveApplicationProfile } from "@/lib/auth/profile";
import { readGuest } from "@/lib/guests/server";

export async function GET(
  _request: Request,
  { params }: RouteContext<"/api/guest/[grantId]">,
) {
  const { data } = await getAuth().getSession();
  const profile = data?.user && (await resolveApplicationProfile(data.user));
  const result = profile?.ok
    ? await readGuest(profile.userId, (await params).grantId)
    : null;
  return Response.json(result, {
    status: result ? 200 : 404,
    headers: {
      "Cache-Control": "private, no-store",
      "Cross-Origin-Resource-Policy": "same-origin",
    },
  });
}
