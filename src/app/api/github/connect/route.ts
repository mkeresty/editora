import { createHash, randomBytes } from "node:crypto";
import { githubConfig, githubOwner, setGithubState } from "@/lib/github/auth";
import { isUuid } from "@/lib/workspaces/access";

function denied(status: number) {
  return Response.json(
    { error: "authorization" },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: Request) {
  const app = githubConfig();
  if (!app) return denied(503);
  if (
    request.headers.get("origin") !== app.callback.origin ||
    new URL(request.url).origin !== app.callback.origin
  )
    return denied(403);

  const form = await request.formData().catch(() => null);
  const purposes = form?.getAll("purpose") ?? [];
  const sync = purposes[0] === "sync";
  if (
    purposes.length > 1 ||
    (purposes.length && purposes[0] !== "publish" && !sync)
  )
    return denied(400);
  const folders = form?.getAll("folderId") ?? [];
  const consent = form?.getAll("approveSync") ?? [];
  let syncFolderId: string | undefined;
  if (sync) {
    if (
      folders.length !== 1 ||
      !isUuid(folders[0]) ||
      consent.length !== 1 ||
      consent[0] !== "yes"
    )
      return denied(400);
    syncFolderId = folders[0];
  }
  const config = purposes.length ? githubConfig(true) : app;
  if (!config) return denied(503);
  const ids = form?.getAll("workspaceId");
  if (!ids || ids.length !== 1 || !isUuid(ids[0])) return denied(400);
  try {
    const account = await githubOwner(ids[0]);
    if (account.status !== 200) return denied(account.status);
    const state = randomBytes(32).toString("base64url");
    const verifier = randomBytes(32).toString("base64url");
    await setGithubState(config, account.owner, {
      state,
      verifier,
      syncFolderId,
      direct: !sync && form?.get("direct") === "yes",
    });

    const authorize = new URL("https://github.com/login/oauth/authorize");
    authorize.search = new URLSearchParams({
      client_id: config.clientId,
      redirect_uri: config.callback.href,
      state,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
    }).toString();
    // A 303 converts the form POST to GET, keeping workspace data local.
    return new Response(null, {
      status: 303,
      headers: {
        Location: authorize.href,
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
      },
    });
  } catch {
    return denied(503);
  }
}
