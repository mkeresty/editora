type Environment = Readonly<Record<string, string | undefined>>;

function loopback(hostname: string) {
  return ["localhost", "127.0.0.1", "[::1]"].includes(hostname.toLowerCase());
}

/**
 * postgres-js treats sslmode=require as encrypted but unverified. Override
 * that behavior for every remote connection, including migrations and manual
 * backfills run outside Vercel. Only local development may use plain TCP.
 */
export function hostedDatabaseOptions(
  env: Environment,
  databaseUrl = env.DATABASE_URL,
) {
  if (databaseUrl && env.VERCEL_ENV !== "production") {
    const url = URL.canParse(databaseUrl) ? new URL(databaseUrl) : null;
    if (url && loopback(url.hostname)) return {};
  }
  return { ssl: { rejectUnauthorized: true } } as const;
}

function parseUrl(value: string | undefined) {
  if (!value || /[\s\\]/.test(value) || !URL.canParse(value)) return null;
  const url = new URL(value);
  return url.port === "0" ? null : url;
}

function remoteHost(host: string) {
  // Only accept complete DNS names or public-facing IPv4 host syntax. Reject
  // localhost aliases and shorthand numeric addresses normalized by browsers.
  return (
    host.length <= 253 &&
    host.includes(".") &&
    !/^(127\.|0\.)|\.(localhost|local)$/i.test(host) &&
    host
      .split(".")
      .every((label) =>
        /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label),
      ) &&
    URL.canParse(`https://${host}`) &&
    new URL(`https://${host}`).hostname === host.toLowerCase()
  );
}

function httpEndpoint(value: string | undefined) {
  const url = parseUrl(value);
  if (
    !url ||
    !/^https?:\/\//i.test(value ?? "") ||
    /[?#@]/.test(value ?? "") ||
    url.username ||
    url.password
  )
    return null;
  return url;
}

/** Enforce transport at the point of use, including self-hosted Next servers. */
export function authServiceUrl(env: Environment): string | null {
  const url = httpEndpoint(env.NEON_AUTH_BASE_URL);
  if (!url || env.NODE_TLS_REJECT_UNAUTHORIZED === "0") return null;
  const local = loopback(url.hostname);
  if (url.protocol !== "https:" && (!local || env.VERCEL_ENV)) return null;
  if (env.VERCEL_ENV === "production" && !remoteHost(url.hostname)) return null;
  return env.NEON_AUTH_BASE_URL ?? null;
}

// Catch short, repeated and placeholder values. Secrets should be generated
// independently with a cryptographically secure generator.
function strongSecret(value: string | undefined) {
  return (
    !!value &&
    /^[!-~]{32,}$/.test(value) &&
    new Set(value).size >= 8 &&
    !/^(?:change[-_]?me|replace[-_]?me|placeholder)|^(.{1,16})\1+$/i.test(value)
  );
}

function hostedDatabase(value: string | undefined) {
  const url = parseUrl(value);
  if (
    !url ||
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !remoteHost(url.hostname) ||
    url.pathname.length <= 1 ||
    url.hash ||
    url.searchParams.has("ssl")
  )
    return false;
  const modes = url.searchParams.getAll("sslmode");
  return (
    modes.length === 1 &&
    ["require", "verify-ca", "verify-full"].includes(modes[0])
  );
}

function hostedCollabHost(value: string | undefined) {
  if (!value || !/^[a-z0-9.-]+(:\d{1,5})?$/i.test(value)) return false;
  const url = parseUrl(`wss://${value}`);
  return !!url && remoteHost(url.hostname);
}

/** Return only setting names and requirements. Never log connection strings or keys. */
export function deploymentErrors(env: Environment): string[] {
  if (!env.VERCEL_ENV) return [];
  const problems: string[] = [];
  if (env.VERCEL_ENV !== "production") {
    if (!authServiceUrl(env) || !env.NEON_AUTH_COOKIE_SECRET)
      problems.push(
        "Neon Auth requires an HTTPS NEON_AUTH_BASE_URL and NEON_AUTH_COOKIE_SECRET.",
      );
    return problems;
  }

  if (!hostedDatabase(env.DATABASE_URL))
    problems.push(
      "DATABASE_URL must target hosted PostgreSQL with sslmode=require, verify-ca or verify-full.",
    );
  if (!authServiceUrl(env))
    problems.push("NEON_AUTH_BASE_URL must be a hosted HTTPS endpoint.");
  if (!hostedCollabHost(env.NEXT_PUBLIC_COLLAB_HOST?.replace(/^https:\/\//i, "").replace(/\/$/, "")))
    problems.push(
      "NEXT_PUBLIC_COLLAB_HOST must be a hosted hostname with an optional port.",
    );
  for (const name of ["NEON_AUTH_COOKIE_SECRET", "COLLAB_API_SECRET"]) {
    if (!strongSecret(env[name]))
      problems.push(
        `${name} must be a random secret of at least 32 printable characters.`,
      );
  }
  const contentKey = env.CONTENT_ENCRYPTION_KEY;
  const key = Buffer.from(contentKey ?? "", "base64");
  if (
    key.length !== 32 ||
    key.toString("base64") !== contentKey ||
    new Set(key).size < 8
  )
    problems.push(
      "CONTENT_ENCRYPTION_KEY must be 32 random bytes in standard base64.",
    );
  const secrets = [
    env.NEON_AUTH_COOKIE_SECRET,
    env.COLLAB_API_SECRET,
    contentKey,
  ].filter(Boolean);
  if (new Set(secrets).size !== secrets.length)
    problems.push(
      "NEON_AUTH_COOKIE_SECRET, COLLAB_API_SECRET and CONTENT_ENCRYPTION_KEY must be distinct.",
    );
  if (env.NODE_TLS_REJECT_UNAUTHORIZED === "0")
    problems.push(
      "NODE_TLS_REJECT_UNAUTHORIZED must not disable certificate verification.",
    );
  return problems;
}

/** Validate before starting the server or sending its service credential. */
export function collaborationSettings(env: Environment) {
  const url = httpEndpoint(env.APP_URL);
  if (
    !url ||
    url.pathname !== "/" ||
    (!loopback(url.hostname) &&
      (url.protocol !== "https:" || !remoteHost(url.hostname)))
  )
    throw new Error(
      "APP_URL must be an HTTPS origin. HTTP is allowed only on loopback.",
    );
  const local = loopback(url.hostname);
  if (!local && env.NODE_TLS_REJECT_UNAUTHORIZED === "0")
    throw new Error(
      "NODE_TLS_REJECT_UNAUTHORIZED must not disable certificate verification.",
    );
  const secret = env.COLLAB_API_SECRET;
  if (!secret?.trim() || (!local && !strongSecret(secret)))
    throw new Error(
      "COLLAB_API_SECRET is required. Use at least 32 random printable characters when hosted.",
    );
  return { appUrl: url.origin, secret };
}
