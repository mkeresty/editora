import { cookies } from "next/headers";

import { assertContentKey, decryptField, encryptField } from "@/db/encryption";
import { resolveApplicationProfile } from "@/lib/auth/profile";
import { getAuth } from "@/lib/auth/server";
import { isUuid } from "@/lib/workspaces/access";
import { canImportRepository } from "./source";

const TOKEN = "github_user_access";
const PUBLISH_TOKEN = "github_publisher_access";
const STATE = "github_oauth_state";
const CALLBACK_PATH = "/api/github/callback";

export function githubConfig(publishing = false) {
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
  if (publishing) {
    const id = process.env.GITHUB_PUBLISH_CLIENT_ID;
    const key = process.env.GITHUB_PUBLISH_CLIENT_SECRET;
    if (!id || !key || /\s/.test(id + key) || id === clientId || key === secret)
      return null;
    return { clientId: id, secret: key, callback, publishing };
  }
  return { clientId, secret, callback, publishing };
}

type Config = NonNullable<ReturnType<typeof githubConfig>>;

export function githubConfigured(workspaceId?: string): boolean {
  // Public availability never replaces the per-request owner check below.
  // Only a standalone wildcard opens the rollout. A typo in a pilot list
  // must not silently expand its audience.
  const scope = process.env.GITHUB_WORKSPACE_IDS?.trim();
  if (
    scope !== undefined &&
    scope !== "*" &&
    (!workspaceId || !scope.split(",").some((id) => id.trim() === workspaceId))
  )
    return false;
  return githubConfig() !== null;
}

type Owner = { userId: string; workspaceId: string; sessionId: string };

export async function githubOwner(workspaceId: string) {
  if (!githubConfigured(workspaceId)) return { status: 403 } as const;
  const { data } = await getAuth().getSession();
  if (!data?.user || !data.session?.id) return { status: 401 } as const;
  const profile = await resolveApplicationProfile(data.user);
  if (!profile.ok) return { status: 403 } as const;
  if (!(await canImportRepository(profile.userId, workspaceId)))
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
type Pending = {
  state: string;
  verifier: string;
  direct?: boolean;
  syncFolderId?: string;
};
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
  if (name === PUBLISH_TOKEN) return "github.publish_token";
  return name === STATE ? "github.oauth_state" : "github.access_token";
}

async function seal(
  name: typeof STATE | typeof TOKEN | typeof PUBLISH_TOKEN,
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
  name: typeof STATE | typeof TOKEN | typeof PUBLISH_TOKEN,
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
  // One in-flight OAuth challenge per browser. Its sealed client ID selects
  // the exchange credentials, never a query parameter from the callback.
  const publisher = githubConfig(true);
  const pending =
    config &&
    ((await read<Pending>(STATE, config)) ??
      (publisher && (await read<Pending>(STATE, publisher))));
  (await cookies()).set(STATE, "", options(STATE, 0, config));
  return pending;
}

export async function setGithubToken(
  config: Config,
  owner: Owner,
  token: string,
  ttl: number,
) {
  if (config.publishing) {
    await seal(PUBLISH_TOKEN, config, owner, { token }, Math.min(10 * 60, ttl));
  } else {
    await seal(TOKEN, config, owner, { token }, Math.min(30 * 60, ttl));
  }
}

export async function getGithubToken(
  userId: string,
  workspaceId: string,
  publishing = false,
): Promise<string | null> {
  const config = githubConfig(publishing);
  if (!config) return null;
  const access = await read<Access>(publishing ? PUBLISH_TOKEN : TOKEN, config);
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
  const jar = await cookies();
  for (const name of [TOKEN, PUBLISH_TOKEN, STATE])
    jar.set(name, "", options(name, 0, githubConfig()));
}
