import { createHash, randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET } from "@/app/api/github/callback/route";
import { POST } from "@/app/api/github/connect/route";
import { decryptField } from "@/db/encryption";
import { clearGithubToken, getGithubToken, githubConfigured } from "./auth";

import { parseSyncGrant, refreshSyncGrant } from "./sync-auth";

const mocks = vi.hoisted(() => ({
  enableSync: vi.fn(),
  session: vi.fn(),
  profile: vi.fn(),
  canImport: vi.fn(),
  store: new Map<string, { value: string; options: { maxAge: number } }>(),
}));
vi.mock("@/lib/github/sync", () => ({ enableGithubSync: mocks.enableSync }));
vi.mock("@/lib/auth/server", () => ({
  getAuth: () => ({ getSession: mocks.session }),
}));
vi.mock("@/lib/auth/profile", () => ({
  resolveApplicationProfile: mocks.profile,
}));
vi.mock("./source", () => ({
  canImportRepository: mocks.canImport,
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => mocks.store.get(name),
    set: (name: string, value: string, options: { maxAge: number }) =>
      mocks.store.set(name, { value, options }),
  }),
}));

const app = "https://app.example.com";
const callback = app + "/api/github/callback";
const workspace = crypto.randomUUID();
const owner = "profile-1";
const stateCookie = "github_oauth_state";
const tokenCookie = "github_user_access";
const exchange = vi.fn<typeof fetch>();
const token = "ghu_mockUserAccessToken";
const valid = {
  access_token: token,
  token_type: "bearer",
  refresh_token: "never-store",
  expires_in: 28800,
};

beforeEach(() => {
  vi.stubGlobal("fetch", exchange);
  vi.stubEnv("GITHUB_APP_CLIENT_ID", "mock-client");
  vi.stubEnv("GITHUB_APP_CLIENT_SECRET", "mock-secret");
  vi.stubEnv("GITHUB_APP_CALLBACK_URL", callback);
  vi.stubEnv("CONTENT_ENCRYPTION_KEY", randomBytes(32).toString("base64"));
  vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "1");
  vi.stubEnv("VERCEL_ENV", "production");
  mocks.session.mockResolvedValue({
    data: { user: { id: "neon-1" }, session: { id: "session-1" } },
  });
  mocks.profile.mockResolvedValue({ ok: true, userId: owner });
  mocks.canImport.mockImplementation(
    async (userId: string, workspaceId: string) =>
      userId === owner && workspaceId === workspace,
  );
  exchange.mockImplementation(async () => Response.json(valid));
});

afterEach(() => {
  mocks.store.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

function connect(origin = app, id = workspace, server = app) {
  return POST(
    new Request(server + "/api/github/connect", {
      method: "POST",
      headers: origin ? { origin } : {},
      body: new URLSearchParams({ workspaceId: id }),
    }),
  );
}

function location(response: Response) {
  expect(response.status).toBe(303);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  return new URL(response.headers.get("location")!);
}

async function start() {
  const redirect = location(await connect());
  return new URL(
    callback + "?code=mock-code&state=" + redirect.searchParams.get("state"),
  );
}

async function callbackRequest(url: URL) {
  const response = await GET(new Request(url));
  expect(mocks.store.get(stateCookie)).toMatchObject({
    value: "",
    options: { path: "/api/github/callback", maxAge: 0 },
  });
  return location(response);
}

describe("GitHub App configuration and consent", () => {
  it.each([
    ["GITHUB_APP_CLIENT_ID", ""],
    ["GITHUB_APP_CLIENT_SECRET", ""],
    ["CONTENT_ENCRYPTION_KEY", "invalid"],
    ["NODE_TLS_REJECT_UNAUTHORIZED", "0"],
    ["GITHUB_APP_CALLBACK_URL", "http://app.example.com/api/github/callback"],
    ["GITHUB_APP_CALLBACK_URL", "http://localhost:3000/api/github/callback"],
    [
      "GITHUB_APP_CALLBACK_URL",
      "https://evil@app.example.com/api/github/callback",
    ],
    ["GITHUB_APP_CALLBACK_URL", callback + "?extra=1"],
    ["GITHUB_APP_CALLBACK_URL", callback + "#fragment"],
    ["GITHUB_APP_CALLBACK_URL", app + "/wrong"],
  ])("disables invalid %s configuration", async (name, value) => {
    vi.stubEnv(name, value);
    expect(githubConfigured()).toBe(false);
    expect((await connect()).status).toBe(503);
    expect(exchange).not.toHaveBeenCalled();
  });

  it("allows loopback development without weakening hosted transport", () => {
    vi.stubEnv("VERCEL_ENV", undefined);
    vi.stubEnv(
      "GITHUB_APP_CALLBACK_URL",
      "http://127.0.0.1:3000/api/github/callback",
    );
    expect(githubConfigured()).toBe(true);
  });

  it("requires a single workspace and the configured source and destination origin", async () => {
    expect((await connect("")).status).toBe(403);
    expect((await connect("https://elsewhere.example")).status).toBe(403);
    expect(
      (await connect(app, workspace, "https://elsewhere.example")).status,
    ).toBe(403);
    expect((await connect(app, "bad")).status).toBe(400);
    const duplicate = new URLSearchParams({ workspaceId: workspace });
    duplicate.append("workspaceId", workspace);
    expect(
      (
        await POST(
          new Request(app + "/api/github/connect", {
            method: "POST",
            headers: { origin: app },
            body: duplicate,
          }),
        )
      ).status,
    ).toBe(400);
    expect(mocks.session).not.toHaveBeenCalled();
  });

  it("requires an authenticated owner of exactly this workspace", async () => {
    mocks.session.mockResolvedValueOnce({ data: null });
    expect((await connect()).status).toBe(401);
    mocks.profile.mockResolvedValueOnce({ ok: false });
    expect((await connect()).status).toBe(403);
    expect((await connect(app, crypto.randomUUID())).status).toBe(403);
    mocks.canImport.mockResolvedValueOnce(false);
    expect((await connect()).status).toBe(403);
    expect(mocks.canImport).toHaveBeenLastCalledWith(owner, workspace);
    expect(mocks.store.size).toBe(0);
    expect(exchange).not.toHaveBeenCalled();
  });

  it("exchanges S256 only once, seals the short-lived credential and discards refresh tokens", async () => {
    const authorize = location(await connect());
    expect(authorize.origin + authorize.pathname).toBe(
      "https://github.com/login/oauth/authorize",
    );
    const state = authorize.searchParams.get("state");
    expect(state).toMatch(/^[\w-]{43}$/);
    const pending = mocks.store.get(stateCookie)!;
    expect(pending.options).toMatchObject({
      httpOnly: true,
      sameSite: "lax",
      secure: true,
      path: "/api/github/callback",
      maxAge: 300,
    });
    const { verifier } = JSON.parse(
      decryptField("github.oauth_state", pending.value),
    );
    expect(Object.fromEntries(authorize.searchParams)).toEqual({
      client_id: "mock-client",
      redirect_uri: callback,
      state,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
    });
    const requestUrl = new URL(
      callback + "?state=" + state + "&code=mock-code",
    );
    expect((await callbackRequest(requestUrl)).href).toBe(
      app + "/app/github?workspaceId=" + workspace,
    );
    expect(exchange).toHaveBeenCalledWith(
      "https://github.com/login/oauth/access_token",
      expect.objectContaining({
        method: "POST",
        redirect: "error",
        cache: "no-store",
        headers: { Accept: "application/json" },
      }),
    );
    expect(
      Object.fromEntries(exchange.mock.calls[0][1]!.body as URLSearchParams),
    ).toEqual({
      client_id: "mock-client",
      client_secret: "mock-secret",
      redirect_uri: callback,
      code: "mock-code",
      code_verifier: verifier,
    });
    const access = mocks.store.get(tokenCookie)!;
    expect(access.options).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/app/github",
      maxAge: 1800,
    });
    expect(access.value).not.toContain(token);
    expect(decryptField("github.access_token", access.value)).not.toContain(
      valid.refresh_token,
    );
    expect(await getGithubToken(owner, workspace)).toBe(token);
    expect((await callbackRequest(requestUrl)).search).toBe(
      "?error=authorization",
    );
    expect(exchange).toHaveBeenCalledTimes(1);
    await clearGithubToken();
    expect(mocks.store.get(tokenCookie)).toMatchObject({
      value: "",
      options: { path: "/app/github", maxAge: 0 },
    });
    expect(await getGithubToken(owner, workspace)).toBeNull();
  });
});

describe("GitHub authorization rejection", () => {
  it.each([
    "state",
    "missing",
    "duplicate",
    "denied",
    "tampered",
    "expired",
    "signed-out",
    "profile",
    "session",
    "role",
    "origin",
    "changed-client",
  ])("rejects %s before exchange", async (failure) => {
    const url = await start();
    switch (failure) {
      case "state":
        url.searchParams.set("state", "wrong");
        break;
      case "missing":
        url.searchParams.delete("code");
        break;
      case "duplicate":
        url.searchParams.append("code", "other");
        break;
      case "denied":
        url.searchParams.append("error", "private-provider-detail");
        break;
      case "tampered":
        mocks.store.get(stateCookie)!.value += "a";
        break;
      case "expired":
        vi.setSystemTime(Date.now() + 301_000);
        break;
      case "signed-out":
        mocks.session.mockResolvedValue({ data: null });
        break;
      case "profile":
        mocks.profile.mockResolvedValue({ ok: true, userId: "someone-else" });
        break;
      case "session":
        mocks.session.mockResolvedValue({
          data: { user: {}, session: { id: "new-session" } },
        });
        break;
      case "role":
        mocks.canImport.mockResolvedValue(false);
        break;
      case "origin":
        url.hostname = "elsewhere.example";
        break;
      case "changed-client":
        vi.stubEnv("GITHUB_APP_CLIENT_ID", "another-app");
        break;
    }
    const redirect = await callbackRequest(url);
    expect(redirect.origin + redirect.pathname).toBe(app + "/app/github");
    expect(redirect.searchParams.get("error")).toBe("authorization");
    expect(redirect.href).not.toMatch(
      /mock-code|private-provider-detail|state=/,
    );
    expect(exchange).not.toHaveBeenCalled();
    expect(mocks.store.has(tokenCookie)).toBe(false);
  });

  it.each([
    { error: "bad_verification_code" },
    { ...valid, token_type: "basic" },
    { ...valid, access_token: "ghr_refresh" },
    { ...valid, expires_in: 0 },
    { ...valid, expires_in: "1800" },
    { ...valid, expires_in: -1 },
  ])("never stores a rejected or malformed provider response", async (data) => {
    exchange.mockResolvedValueOnce(Response.json(data));
    expect((await callbackRequest(await start())).search).toBe(
      "?workspaceId=" + workspace + "&error=authorization",
    );
    expect(mocks.store.has(tokenCookie)).toBe(false);
  });

  it("redacts provider diagnostics on network and HTTP errors", async () => {
    exchange
      .mockRejectedValueOnce(new Error("do not echo"))
      .mockResolvedValueOnce(Response.json(valid, { status: 403 }));
    for (let attempt = 0; attempt < 2; attempt++) {
      expect((await callbackRequest(await start())).search).toBe(
        "?workspaceId=" + workspace + "&error=authorization",
      );
    }
    expect(mocks.store.has(tokenCookie)).toBe(false);
  });

  it("binds access to workspace, owner, session, current role and provider expiry", async () => {
    exchange.mockResolvedValueOnce(Response.json({ ...valid, expires_in: 15 }));
    await callbackRequest(await start());
    expect(mocks.store.get(tokenCookie)!.options.maxAge).toBe(15);
    expect(await getGithubToken(owner, crypto.randomUUID())).toBeNull();
    expect(await getGithubToken("other", workspace)).toBeNull();
    mocks.canImport.mockResolvedValueOnce(false);
    expect(await getGithubToken(owner, workspace)).toBeNull();
    mocks.session.mockResolvedValueOnce({
      data: { user: {}, session: { id: "new-session" } },
    });
    expect(await getGithubToken(owner, workspace)).toBeNull();
    expect(await getGithubToken(owner, workspace)).toBe(token);
    vi.setSystemTime(Date.now() + 16_000);
    expect(await getGithubToken(owner, workspace)).toBeNull();
  });
});

describe("separate publisher authorization", () => {
  const publisher = "github_publisher_access";
  function enable() {
    vi.stubEnv("GITHUB_PUBLISH_CLIENT_ID", "writer");
    vi.stubEnv("GITHUB_PUBLISH_CLIENT_SECRET", "writer-secret");
  }
  function request() {
    return POST(
      new Request(app + "/api/github/connect", {
        method: "POST",
        headers: { origin: app },
        body: new URLSearchParams({
          workspaceId: workspace,
          purpose: "publish",
        }),
      }),
    );
  }
  it("never falls back to the reader when the publisher is disabled or shares credentials", async () => {
    vi.stubEnv("GITHUB_PUBLISH_CLIENT_ID", "");
    expect((await request()).status).toBe(503);
    enable();
    vi.stubEnv("GITHUB_PUBLISH_CLIENT_ID", "mock-client");
    expect((await request()).status).toBe(503);
    enable();
    vi.stubEnv("GITHUB_PUBLISH_CLIENT_SECRET", "mock-secret");
    expect((await request()).status).toBe(503);
    expect(mocks.store.size).toBe(0);
  });
  it("requires independent consent and isolates the short-lived publisher token", async () => {
    enable();
    await callbackRequest(await start());
    expect(await getGithubToken(owner, workspace, true)).toBeNull();
    const auth = location(await request());
    expect(auth.searchParams.get("client_id")).toBe("writer");
    const writerToken = "ghu_mockPublisher";
    exchange.mockResolvedValueOnce(
      Response.json({ ...valid, access_token: writerToken }),
    );
    await callbackRequest(
      new URL(
        callback + "?code=second&state=" + auth.searchParams.get("state"),
      ),
    );
    expect(
      (exchange.mock.calls[1][1]?.body as URLSearchParams).get("client_secret"),
    ).toBe("writer-secret");
    expect(await getGithubToken(owner, workspace)).toBe(token);
    expect(await getGithubToken(owner, workspace, true)).toBe(writerToken);
    const cookie = mocks.store.get(publisher)!;
    expect(cookie.options).toMatchObject({
      maxAge: 600,
      httpOnly: true,
      secure: true,
      path: "/app/github",
    });
    expect(cookie.value).not.toContain(writerToken);
    mocks.store.set(publisher, mocks.store.get(tokenCookie)!);
    expect(await getGithubToken(owner, workspace, true)).toBeNull();
    mocks.store.set(publisher, cookie);
    vi.setSystemTime(Date.now() + 601000);
    expect(await getGithubToken(owner, workspace, true)).toBeNull();
    expect(await getGithubToken(owner, workspace)).toBe(token);
    await clearGithubToken();
    expect(mocks.store.get(publisher)?.value).toBe("");
    expect(mocks.store.get(tokenCookie)?.value).toBe("");
  });
});

it("limits a pilot to the configured workspaces, including direct OAuth requests", async () => {
  vi.stubEnv("GITHUB_WORKSPACE_IDS", "sandbox");
  try {
    expect(githubConfigured("other")).toBe(false);
    const { githubOwner } = await import("./auth");
    expect(await githubOwner("other")).toEqual({ status: 403 });
    vi.stubEnv("GITHUB_WORKSPACE_IDS", "");
    expect(githubConfigured("sandbox")).toBe(false);
  } finally {
    vi.unstubAllEnvs();
  }
});

it("opens registration to all owners without granting access to other workspaces", async () => {
  vi.stubEnv("GITHUB_WORKSPACE_IDS", " * ");
  const other = crypto.randomUUID();
  expect(githubConfigured(workspace)).toBe(true);
  expect(githubConfigured(other)).toBe(true);
  expect((await connect(app, other)).status).toBe(403);
  expect((await connect()).status).toBe(303);
  expect(mocks.canImport).toHaveBeenCalledWith(owner, other);
  vi.stubEnv("GITHUB_APP_CLIENT_SECRET", "");
  expect(githubConfigured(workspace)).toBe(false);
});

it("requires a standalone wildcard to expand the workspace allowlist", async () => {
  const other = crypto.randomUUID();
  vi.stubEnv("GITHUB_WORKSPACE_IDS", " " + workspace + ", *");
  expect(githubConfigured(workspace)).toBe(true);
  expect(githubConfigured(other)).toBe(false);
  vi.stubEnv("GITHUB_WORKSPACE_IDS", "  ");
  expect((await connect()).status).toBe(403);
  expect(mocks.session).not.toHaveBeenCalled();
});

describe("automatic folder sync consent", () => {
  const folderId = crypto.randomUUID();
  const response = {
    ...valid,
    refresh_token: "ghr_fixture",
    refresh_token_expires_in: 15897600,
  };
  const now = 1900000000000;
  beforeEach(() => {
    vi.setSystemTime(now);
    vi.stubEnv("GITHUB_PUBLISH_CLIENT_ID", "writer");
    vi.stubEnv("GITHUB_PUBLISH_CLIENT_SECRET", "writer-secret");
  });
  function request(fields: Record<string, string> = {}) {
    return POST(
      new Request(app + "/api/github/connect", {
        method: "POST",
        headers: { origin: app },
        body: new URLSearchParams({
          workspaceId: workspace,
          purpose: "sync",
          folderId,
          approveSync: "yes",
          ...fields,
        }),
      }),
    );
  }

  it("requires explicit consent and binds only the sealed folder to background authorization", async () => {
    expect((await request({ approveSync: "" })).status).toBe(400);
    expect((await request({ folderId: "invalid" })).status).toBe(400);
    const auth = location(await request());
    expect(auth.searchParams.get("client_id")).toBe("writer");
    expect(auth.href).not.toContain(folderId);
    exchange.mockResolvedValueOnce(Response.json(response));
    const url = new URL(
      callback +
        "?code=valid&state=" +
        auth.searchParams.get("state") +
        "&folderId=" +
        crypto.randomUUID(),
    );
    const result = await callbackRequest(url);
    expect(result.searchParams.get("folderId")).toBe(folderId);
    expect(mocks.enableSync).toHaveBeenCalledWith(owner, workspace, folderId, {
      token,
      expiresAt: now + 28_800_000,
      refreshToken: response.refresh_token,
      refreshExpiresAt: now + 15_897_600_000,
    });
    expect(mocks.store.has("github_publisher_access")).toBe(false);
    expect(mocks.store.has(tokenCookie)).toBe(false);
    expect((await callbackRequest(url)).searchParams.get("error")).toBe(
      "authorization",
    );
    expect(mocks.enableSync).toHaveBeenCalledTimes(1);
  });

  it("never upgrades a manual authorization from callback parameters", async () => {
    const auth = location(await request({ purpose: "publish" }));
    await callbackRequest(
      new URL(
        callback +
          "?code=valid&state=" +
          auth.searchParams.get("state") +
          "&purpose=sync&folderId=" +
          folderId,
      ),
    );
    expect(mocks.enableSync).not.toHaveBeenCalled();
    expect(await getGithubToken(owner, workspace, true)).toBe(token);
  });

  it("rotates both credentials with the publisher only when needed", async () => {
    const grant = parseSyncGrant(response);
    const perpetual = parseSyncGrant({
      access_token: token,
      token_type: "bearer",
    });
    expect(await refreshSyncGrant(perpetual)).toBe(perpetual);
    expect(await refreshSyncGrant(grant)).toBe(grant);
    expect(exchange).not.toHaveBeenCalled();
    vi.setSystemTime(grant.expiresAt! - 5000);
    const next = {
      ...response,
      access_token: "ghu_next",
      refresh_token: "ghr_next",
    };
    exchange.mockResolvedValueOnce(Response.json(next));
    expect(await refreshSyncGrant(grant)).toEqual(parseSyncGrant(next));
    expect(exchange.mock.calls[0][0]).toBe(
      "https://github.com/login/oauth/access_token",
    );
    expect(
      Object.fromEntries(exchange.mock.calls[0][1]?.body as URLSearchParams),
    ).toEqual({
      client_id: "writer",
      client_secret: "writer-secret",
      grant_type: "refresh_token",
      refresh_token: response.refresh_token,
    });
    vi.setSystemTime(grant.refreshExpiresAt!);
    await expect(refreshSyncGrant(grant)).rejects.toThrow("Reauthorize");
    expect(exchange).toHaveBeenCalledTimes(1);
  });

  it("rejects incomplete and invalid expiring credentials", () => {
    for (const patch of [
      { expires_in: -1 },
      { expires_in: undefined },
      { refresh_token: "bad" },
      { refresh_token_expires_in: 0 },
      { access_token: "wrong" },
    ])
      expect(() => parseSyncGrant({ ...response, ...patch })).toThrow(
        "Reauthorize",
      );
  });
});

it.each(["read", "publish"])(
  "returns %s consent to the private editor using only sealed state",
  async (purpose) => {
    vi.stubEnv("GITHUB_PUBLISH_CLIENT_ID", "writer");
    vi.stubEnv("GITHUB_PUBLISH_CLIENT_SECRET", "writer-secret");
    const fields = new URLSearchParams({
      workspaceId: workspace,
      direct: "yes",
    });
    if (purpose === "publish") fields.set("purpose", purpose);
    const auth = location(
      await POST(
        new Request(app + "/api/github/connect", {
          method: "POST",
          headers: { origin: app },
          body: fields,
        }),
      ),
    );
    expect(auth.searchParams.has("direct")).toBe(false);
    const url = new URL(callback);
    url.searchParams.set("code", "code");
    url.searchParams.set("state", auth.searchParams.get("state")!);
    url.searchParams.set("next", "https://untrusted.example");
    expect((await callbackRequest(url)).href).toBe(
      app + "/app/github/direct?workspaceId=" + workspace,
    );
    expect(mocks.enableSync).not.toHaveBeenCalled();
  },
);
