import { NextRequest, NextResponse } from "next/server";

import { getSafeCallbackPath } from "@/lib/auth/redirects";
import { getAuth } from "@/lib/auth/server";

const OAUTH_SESSION_VERIFIER_PARAM = "neon_auth_session_verifier";

/**
 * Neon Auth validates sessions before app routes render and refreshes its
 * signed session cache. Public auth screens remain outside this matcher so a
 * new visitor can create an account with our custom UI.
 */
export async function proxy(request: NextRequest) {
  // Neon uses the provider's Referer as Origin on a GET without an Origin.
  // Let the handler check the session and consume the state cookie itself.
  // A middleware login redirect would expose the single-use GitHub code.
  if (request.nextUrl.pathname === "/api/github/callback") {
    const headers = new Headers(request.headers);
    headers.set("origin", request.nextUrl.origin);
    return NextResponse.next({ request: { headers } });
  }
  // A legacy credential must not be copied into a sign-in callback URL.
  // This GET only replaces the URL with a pending cookie. /app/join requires
  // authentication and a separate explicit confirmation.
  if (request.method === "GET" && /^\/app\/join\/[^/]+$/.test(request.nextUrl.pathname)) {
    return NextResponse.next();
  }
  // Neon Auth's middleware can interfere with Server Action POSTs (a known
  // rough edge). Actions enforce their own session checks via requireUserId,
  // so pass them straight through.
  const isServerAction =
    request.method === "POST" && request.headers.get("next-action") !== null;
  if (isServerAction) {
    return NextResponse.next();
  }

  const loginUrl = request.nextUrl.clone();
  loginUrl.pathname = "/sign-in";
  loginUrl.search = "";
  loginUrl.searchParams.set(
    "next",
    getSafeCallbackPath(`${request.nextUrl.pathname}${request.nextUrl.search}`),
  );

  const isOAuthCallback = request.nextUrl.searchParams.has(OAUTH_SESSION_VERIFIER_PARAM);
  // Browser document requests do not include an Origin header and an OAuth
  // return may carry Google or GitHub as its Referer. Neon uses that value for
  // its trusted-origin check both during the verifier exchange and during the
  // following server session lookup. Always provide the canonical app origin.
  // Preserve the browser's actual Origin on credential-changing requests.
  const authRequest = request.method === "GET" || request.method === "HEAD"
    ? requestWithApplicationOrigin(request)
    : request;

  const response = await getAuth().middleware({ loginUrl: loginUrl.toString() })(
    authRequest,
  );

  return isOAuthCallback
    ? removeVerifierFromFailedCallbackRedirect(response, request)
    : response;
}

/**
 * Forward a canonical app Origin into Neon Auth and the downstream request.
 * This prevents a provider Referer from being treated as the request Origin by
 * Neon Auth's session APIs.
 */
function requestWithApplicationOrigin(request: NextRequest): NextRequest {
  const headers = new Headers(request.headers);
  headers.set("origin", request.nextUrl.origin);
  return new NextRequest(request, { headers });
}

/** Do not leak or reuse a single-use verifier when an OAuth callback fails. */
function removeVerifierFromFailedCallbackRedirect(
  response: Response,
  request: NextRequest,
): Response {
  const location = response.headers.get("location");
  if (!location) return response;

  const redirectUrl = new URL(location, request.url);
  if (redirectUrl.pathname !== "/sign-in") return response;

  redirectUrl.searchParams.delete(OAUTH_SESSION_VERIFIER_PARAM);
  const next = redirectUrl.searchParams.get("next");
  if (next) redirectUrl.searchParams.set("next", getSafeCallbackPath(next));

  const headers = new Headers(response.headers);
  headers.set("location", redirectUrl.toString());
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export const config = {
  matcher: ["/app/:path*", "/guest/accept", "/guest/read/:path*", "/api/auth/:path*", "/api/github/callback"],
};
