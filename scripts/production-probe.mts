// Standalone so a monitor can run this from a clean checkout without credentials.
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const endpoints = {
  signIn: "https://editora.sh/sign-in",
  storage: "https://editora.sh/api/collab/health",
  sync: "https://editora.sh/api/collab/github-sync",
  room: "https://editora-collab.onrender.com/healthz",
};
type Check = keyof typeof endpoints;

function hsts(response: Response) {
  const policy = response.headers.get("strict-transport-security") ?? "";
  const directives = policy
    .split(";")
    .map((d) => d.trim())
    .filter((d) => /^max-age\s*=/i.test(d));
  return (
    directives.length === 1 &&
    Number(/^max-age\s*=\s*(\d+)$/i.exec(directives[0])?.[1]) >= 31536000
  );
}

async function check(name: Check, request: typeof fetch) {
  let response: Response | undefined;
  try {
    response = await request(endpoints[name], {
      method: name === "sync" ? "POST" : "GET",
      signal: AbortSignal.timeout(10_000),
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
    });
    if (name !== "room" && !hsts(response)) return "hsts";
    if (name === "sync")
      return response.status === 403 ? null : "anonymous-access";
    if (name === "storage")
      return response.status === 401 ? null : "anonymous-access";
    if (response.status !== 200) return "http";
    const type = response.headers.get("content-type") ?? "";
    if (name === "room") {
      if (
        !/^application\/json(?:;|$)/i.test(type) ||
        !/(?:^|,)\s*no-store\s*(?:,|$)/i.test(
          response.headers.get("cache-control") ?? "",
        )
      )
        return "headers";
      const body = await response.json();
      return body?.ok === true && Object.keys(body).length === 1
        ? null
        : "readiness";
    }
    if (!/^text\/html(?:;|$)/i.test(type)) return "headers";
    const html = await response.text();
    return /<form\b[^>]*\bid="sign-in-form"/i.test(html) &&
      /<input\b[^>]*\btype="password"/i.test(html)
      ? null
      : "missing-form";
  } catch {
    // Never print fetch errors, URLs, received headers or response bodies.
    return "network-or-invalid-response";
  } finally {
    if (response?.body && !response.bodyUsed)
      await response.body.cancel().catch(() => {});
  }
}

export async function runProbe(
  request = fetch,
  pause: (ms: number) => Promise<void> = sleep,
  report: (line: string) => void = console.log,
) {
  const names = Object.keys(endpoints) as Check[];
  // Wait beyond the ten-second room cache before concluding an outage.
  for (const [index, wait] of [0, 3000, 11000].entries()) {
    if (wait) await pause(wait);
    const results = await Promise.all(
      names.map(async (name) => {
        const problem = await check(name, request);
        return problem ? name + "." + problem : null;
      }),
    );
    const failures = results.filter(Boolean);
    report(
      JSON.stringify({
        event: "production_probe",
        attempt: index + 1,
        failures,
      }),
    );
    if (!failures.length) return 0;
  }
  return 1;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0") {
    console.error("TLS verification is required");
    process.exitCode = 1;
  } else {
    process.exitCode = await runProbe();
  }
}
