import type { collaborationSettings } from "../src/lib/deploy/preflight";

// Schedule only after the previous request settles. The route owns durable
// claiming so a rolling deploy can briefly run two independent room hosts.
export function startGithubSync({
  appUrl,
  secret,
}: ReturnType<typeof collaborationSettings>) {
  const endpoint = new URL("/api/collab/github-sync", appUrl);
  let stopped = false;
  let timer = setTimeout(tick, 3_000).unref();

  async function tick() {
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "x-collab-secret": secret },
        redirect: "error",
        credentials: "omit",
        cache: "no-store",
        signal: AbortSignal.timeout(58_000),
      });
      await response.body?.cancel();
      if (!response.ok) throw new Error();
    } catch {
      // Never log the body, URL, headers or upstream exceptions.
      console.error(JSON.stringify({ event: "github_sync_poll_failed" }));
    } finally {
      if (!stopped) timer = setTimeout(tick, 30_000).unref();
    }
  }

  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
