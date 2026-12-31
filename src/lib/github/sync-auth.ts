import { githubConfig } from "./auth";

export type SyncGrant = {
  token: string;
  expiresAt: number | null;
  refreshToken?: string;
  refreshExpiresAt?: number;
};

function invalid(): never {
  throw new Error("Reauthorize automatic GitHub sync.");
}

function expiry(now: number, seconds: unknown) {
  if (
    typeof seconds !== "number" ||
    !Number.isSafeInteger(seconds) ||
    seconds < 1
  )
    invalid();
  const value = now + seconds * 1000;
  if (!Number.isSafeInteger(value)) invalid();
  return value;
}

// GitHub App grants either never expire or rotate the entire token pair.
export function parseSyncGrant(data: Record<string, unknown>): SyncGrant {
  const token = data.access_token;
  if (
    data.error ||
    data.token_type !== "bearer" ||
    typeof token !== "string" ||
    !/^ghu_[a-zA-Z0-9_-]{1,1024}$/.test(token)
  )
    invalid();
  if (
    data.expires_in === undefined &&
    data.refresh_token === undefined &&
    data.refresh_token_expires_in === undefined
  )
    return { token, expiresAt: null };
  const refreshToken = data.refresh_token;
  if (
    typeof refreshToken !== "string" ||
    !/^ghr_[a-zA-Z0-9_-]{1,1024}$/.test(refreshToken)
  )
    invalid();
  const now = Date.now();
  return {
    token,
    expiresAt: expiry(now, data.expires_in),
    refreshToken,
    refreshExpiresAt: expiry(now, data.refresh_token_expires_in),
  };
}

export async function refreshSyncGrant(grant: SyncGrant): Promise<SyncGrant> {
  const now = Date.now();
  if (grant.expiresAt === null || grant.expiresAt > now + 60_000) return grant;
  const config = githubConfig(true);
  if (
    !config ||
    !grant.refreshToken ||
    !grant.refreshExpiresAt ||
    grant.refreshExpiresAt <= now
  )
    invalid();
  const response = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { Accept: "application/json" },
    body: new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.secret,
      grant_type: "refresh_token",
      refresh_token: grant.refreshToken,
    }),
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) invalid();
  return parseSyncGrant(await response.json());
}
