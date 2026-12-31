type Environment = Readonly<Record<string, string | undefined>>;

function loopback(hostname: string) {
  return ["localhost", "127.0.0.1", "[::1]"].includes(hostname.toLowerCase());
}

/**
 * postgres-js treats sslmode=require as encrypted but unverified. Override
 * that behavior for every remote connection, including migrations and manual
 * backfills run outside Vercel. Only local development may use plain TCP.
 */
export function hostedDatabaseOptions(env: Environment, databaseUrl = env.DATABASE_URL) {
  if (databaseUrl && env.VERCEL_ENV !== "production") {
    const url = URL.canParse(databaseUrl) ? new URL(databaseUrl) : null;
    if (url && loopback(url.hostname)) return {};
  }
  return { ssl: { rejectUnauthorized: true } } as const;
}
