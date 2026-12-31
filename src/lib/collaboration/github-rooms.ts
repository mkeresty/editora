import "server-only";

export async function notifyGithubRooms(documentIds: string[]): Promise<void> {
  const raw = process.env.NEXT_PUBLIC_COLLAB_HOST;
  if (!raw || !documentIds.length) return;
  const host = raw.replace(/^https:\/\//i, "").replace(/\/$/, "");
  const secret = process.env.COLLAB_API_SECRET;
  if (
    !secret ||
    !/^(?:[a-z0-9.-]+|\[::1\])(?::\d{1,5})?$/i.test(host) ||
    process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0"
  )
    throw new Error("Invalid collaboration configuration");
  const url = new URL(`https://${host}/github-refresh`);
  if (
    !process.env.VERCEL_ENV &&
    ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
  ) {
    url.protocol = "http:";
  }
  const ids = [...new Set(documentIds)];
  for (let index = 0; index < ids.length; index += 50) {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-collab-secret": secret,
      },
      body: JSON.stringify({ documentIds: ids.slice(index, index + 50) }),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
    });
    if (response.status !== 204) throw new Error("Room refresh failed");
  }
}
