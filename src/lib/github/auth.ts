import { cookies } from "next/headers";

import { assertContentKey, decryptField, encryptField } from "@/db/encryption";
import { resolveApplicationProfile } from "@/lib/auth/profile";
import { getAuth } from "@/lib/auth/server";
import { isUuid } from "@/lib/workspaces/access";
import { getUserWorkspaces } from "@/lib/workspaces/server";

const TOKEN = "github_user_access";
const STATE = "github_oauth_state";
const CALLBACK_PATH = "/api/github/callback";

export function githubConfig() {
  const clientId = process.env.GITHUB_APP_CLIENT_ID;
  const secret = process.env.GITHUB_APP_CLIENT_SECRET;
  const raw = process.env.GITHUB_APP_CALLBACK_URL;
  if (
    !clientId ||
    !secret ||
    /\s/.test(clientId + secret) ||
    !raw ||
    !URL.canParse(raw) ||
    process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0"
  )
    return null;
  const callback = new URL(raw);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(callback.hostname);
  if (
    raw !== callback.origin + CALLBACK_PATH ||
    callback.port === "0" ||
    (callback.protocol !== "https:" &&
      !(
        local &&
        callback.protocol === "http:" &&
        process.env.VERCEL_ENV !== "production"
      ))
  )
    return null;
  try {
    assertContentKey();
  } catch {
    return null;
  }
  return { clientId, secret, callback };
}

type Config = NonNullable<ReturnType<typeof githubConfig>>;

export function githubConfigured(): boolean {
  return githubConfig() !== null;
}

type Owner = { userId: string; workspaceId: string; sessionId: string };

export async function githubOwner(workspaceId: string) {
  const { data } = await getAuth().getSession();
  if (!data?.user || !data.session?.id) return { status: 401 } as const;
  const profile = await resolveApplicationProfile(data.user);
  if (!profile.ok) return { status: 403 } as const;
  const memberships = await getUserWorkspaces(profile.userId);
  if (!memberships.some((m) => m.id === workspaceId && m.role === "owner"))
    return { status: 403 } as const;
  return {
    status: 200,
    owner: { userId: profile.userId, workspaceId, sessionId: data.session.id },
  } as const;
}

type Payload = Owner & {
  clientId: string;
  callback: string;
  expiresAt: number;
};
type Pending = { state: string; verifier: string };
type Access = { token: string };

function options(name: string, maxAge: number, config: Config | null) {
  return {
    httpOnly: true,
    secure: config?.callback.protocol !== "http:",
    sameSite: "lax" as const,
    path: name === STATE ? CALLBACK_PATH : "/app/github",
    maxAge,
  };
}

function field(name: string) {
  return name === STATE ? "github.oauth_state" : "github.access_token";
}

async function seal(
  name: typeof STATE | typeof TOKEN,
  config: Config,
  owner: Owner,
  data: Pending | Access,
  maxAge: number,
) {
  const payload = {
    ...owner,
    ...data,
    clientId: config.clientId,
    callback: config.callback.href,
    expiresAt: Date.now() + maxAge * 1000,
  };
  const value = encryptField(field(name), JSON.stringify(payload));
  (await cookies()).set(name, value, options(name, maxAge, config));
}

async function read<T extends Pending | Access>(
  name: typeof STATE | typeof TOKEN,
  config: Config,
) {
  const value = (await cookies()).get(name)?.value;
  if (!value) return null;
  try {
    const data: Payload & T = JSON.parse(decryptField(field(name), value));
    if (
      data.clientId !== config.clientId ||
      data.callback !== config.callback.href ||
      !isUuid(data.workspaceId) ||
      !Number.isSafeInteger(data.expiresAt) ||
      data.expiresAt <= Date.now()
    )
      return null;
    return data;
  } catch {
    // A corrupted, expired or rekeyed cookie must never reach GitHub.
    return null;
  }
}

export async function setGithubState(
  config: Config,
  owner: Owner,
  data: Pending,
) {
  await seal(STATE, config, owner, data, 5 * 60);
}

export async function consumeGithubState(config: Config | null) {
  const pending = config && (await read<Pending>(STATE, config));
  (await cookies()).set(STATE, "", options(STATE, 0, config));
  return pending;
}

export async function setGithubToken(
  config: Config,
  owner: Owner,
  token: string,
  ttl: number,
) {
  await seal(TOKEN, config, owner, { token }, Math.min(30 * 60, ttl));
}

export async function getGithubToken(
  userId: string,
  workspaceId: string,
): Promise<string | null> {
  const config = githubConfig();
  if (!config) return null;
  const access = await read<Access>(TOKEN, config);
  if (!access || access.userId !== userId || access.workspaceId !== workspaceId)
    return null;
  // A role change, sign-out or new login invalidates a copied cookie even
  // before its own expiry. Never accept an owner id supplied by a browser.
  const current = await githubOwner(workspaceId);
  if (
    current.status !== 200 ||
    current.owner.userId !== userId ||
    current.owner.sessionId !== access.sessionId
  )
    return null;
  return access.token;
}

export async function clearGithubToken(): Promise<void> {
  (await cookies()).set(TOKEN, "", options(TOKEN, 0, githubConfig()));
}
