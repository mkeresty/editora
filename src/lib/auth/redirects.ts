const DEFAULT_CALLBACK_PATH = "/app";
const OAUTH_SESSION_VERIFIER_PARAM = "neon_auth_session_verifier";

/**
 * Limits post-auth navigation to local application paths. This avoids an open
 * redirect while allowing invitations and other protected deep links to resume
 * after authentication.
 */
export function getSafeCallbackPath(next: string | null | undefined): string {
  if (
    !next ||
    !next.startsWith("/") ||
    next.startsWith("//") ||
    next.includes("\\") ||
    /[\r\n\t]/.test(next)
  ) {
    return DEFAULT_CALLBACK_PATH;
  }

  // An OAuth verifier is single-use. Never carry it into another sign-in
  // attempt, where it could be mistaken for the new provider callback.
  const url = new URL(next, "https://editora.invalid");
  // Normalizing a path such as /a/..//host can reveal a second leading slash.
  if (url.origin !== "https://editora.invalid" || url.pathname.startsWith("//")) {
    return DEFAULT_CALLBACK_PATH;
  }
  url.searchParams.delete(OAUTH_SESSION_VERIFIER_PARAM);
  return `${url.pathname}${url.search}${url.hash}`;
}

/** Creates an auth-page link without dropping a meaningful return path. */
export function getAuthPageHref(
  path: "/sign-in" | "/sign-up" | "/reset-password" | "/verify-email",
  next: string | null | undefined,
): string {
  const callbackPath = getSafeCallbackPath(next);
  return callbackPath === DEFAULT_CALLBACK_PATH
    ? path
    : `${path}?next=${encodeURIComponent(callbackPath)}`;
}
