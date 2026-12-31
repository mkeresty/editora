import { createNeonAuth, type NeonAuth } from "@neondatabase/auth/next/server";
import { authServiceUrl } from "@/lib/deploy/preflight";

/**
 * Neon hosts and operates the Better Auth server. We use its Next.js adapter
 * for the `/api/auth` proxy, signed session cache, and server-side sessions;
 * the application continues to render its own authentication UI.
 */
let auth: NeonAuth | undefined;

export function getAuth(): NeonAuth {
  if (auth) return auth;

  const baseUrl = authServiceUrl(process.env);
  const cookieSecret = process.env.NEON_AUTH_COOKIE_SECRET;
  // Neon returns session cookies from its Auth host. On production, rewrite
  // them to Editora's canonical public domain so the browser accepts and
  // returns them after the OAuth callback. Preview and local deployments keep
  // host-only cookies for their own ephemeral domains.
  const cookieDomain =
    process.env.VERCEL_ENV === "production"
      ? process.env.NEON_AUTH_COOKIE_DOMAIN || "editora.sh"
      : undefined;
  if (!baseUrl || !cookieSecret) {
    throw new Error(
      "Set a secure NEON_AUTH_BASE_URL and a separate NEON_AUTH_COOKIE_SECRET.",
    );
  }

  auth = createNeonAuth({
    baseUrl,
    cookies: {
      secret: cookieSecret,
      ...(cookieDomain ? { domain: cookieDomain } : {}),
    },
    // Do not forward upstream error objects or provider request metadata.
    logLevel: "warn",
    logger: {
      warn: () => console.warn("Authentication provider warning"),
      error: () => console.error("Authentication provider error"),
    },
  });
  return auth;
}
