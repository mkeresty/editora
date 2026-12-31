import {
  consumeGithubState,
  githubConfig,
  githubOwner,
  setGithubToken,
} from "@/lib/github/auth";

import { parseSyncGrant } from "@/lib/github/sync-auth";

// Keep the exchange code, state, provider diagnostics and token out of every
// redirect. Only a sealed workspace id can be used to resume the import.
export async function GET(request: Request) {
  const app = githubConfig();
  const pending = await consumeGithubState(app);
  const config =
    pending && pending.clientId !== app?.clientId ? githubConfig(true) : app;
  if (!config)
    return Response.json({ error: "authorization" }, { status: 503 });

  const destination = new URL(
    pending?.direct ? "/app/github/direct" : "/app/github",
    config.callback,
  );
  if (pending) destination.searchParams.set("workspaceId", pending.workspaceId);
  function redirect(success = false) {
    if (!success) destination.searchParams.set("error", "authorization");
    return new Response(null, {
      status: 303,
      headers: {
        Location: destination.href,
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
      },
    });
  }

  const { origin, searchParams } = new URL(request.url);
  const code = searchParams.get("code");
  if (
    !pending ||
    origin !== config.callback.origin ||
    searchParams.has("error") ||
    searchParams.getAll("state").length !== 1 ||
    searchParams.get("state") !== pending.state ||
    searchParams.getAll("code").length !== 1 ||
    !code ||
    code.length > 512
  )
    return redirect();

  try {
    const account = await githubOwner(pending.workspaceId);
    if (
      account.status !== 200 ||
      account.owner.userId !== pending.userId ||
      account.owner.sessionId !== pending.sessionId
    )
      return redirect();

    const response = await fetch(
      "https://github.com/login/oauth/access_token",
      {
        method: "POST",
        headers: { Accept: "application/json" },
        body: new URLSearchParams({
          client_id: config.clientId,
          client_secret: config.secret,
          redirect_uri: config.callback.href,
          code,
          code_verifier: pending.verifier,
        }),
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!response.ok) return redirect();
    const data = await response.json();
    if (pending.syncFolderId) {
      if (!config.publishing) return redirect();
      const { enableGithubSync } = await import("@/lib/github/sync");
      await enableGithubSync(
        pending.userId,
        pending.workspaceId,
        pending.syncFolderId,
        parseSyncGrant(data),
      );
      destination.searchParams.set("folderId", pending.syncFolderId);
      return redirect(true);
    }
    const ttl = data.expires_in === undefined ? 1800 : data.expires_in;
    if (
      data.error ||
      data.token_type !== "bearer" ||
      typeof data.access_token !== "string" ||
      !/^ghu_[a-zA-Z0-9_-]{1,1024}$/.test(data.access_token) ||
      !Number.isSafeInteger(ttl) ||
      ttl < 1
    )
      return redirect();
    // Deliberately discard any refresh token. Reauthorization is explicit.
    await setGithubToken(config, account.owner, data.access_token, ttl);
    return redirect(true);
  } catch {
    return redirect();
  }
}
