import { expect, it, vi } from "vitest";
import { runProbe } from "../../../scripts/production-probe.mjs";

const headers = {
  "strict-transport-security": "max-age=31536000; includeSubDomains",
};
function healthy(url: string) {
  if (url.endsWith("/sign-in"))
    return new Response(
      '<form id="sign-in-form"><input type="password"></form>',
      { headers: { ...headers, "content-type": "text/html; charset=utf-8" } },
    );
  if (url.endsWith("/github-sync"))
    return new Response(null, { status: 403, headers });
  if (url.endsWith("/healthz"))
    return Response.json(
      { ok: true },
      { headers: { "cache-control": "no-store" } },
    );
  return new Response(null, { status: 401, headers });
}

it("requires a healthy set of anonymous checks in a single attempt", async () => {
  const pause = vi.fn(async () => {});
  const request = vi.fn<typeof fetch>(async (url) => healthy(String(url)));
  request.mockRejectedValueOnce(new Error("secret response"));
  const report = vi.fn();
  expect(await runProbe(request, pause, report)).toBe(0);
  expect(request).toHaveBeenCalledTimes(8);
  expect(pause.mock.calls).toEqual([[3000]]);
  expect(JSON.stringify(report.mock.calls)).not.toContain("secret");
  for (const [url, init] of request.mock.calls) {
    expect(init?.method).toBe(
      String(url).endsWith("/github-sync") ? "POST" : "GET",
    );
    expect(init).toMatchObject({
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      signal: expect.any(AbortSignal),
    });
  }
});

it.each([
  [
    "/api/collab/github-sync",
    () => new Response(null, { status: 204, headers }),
  ],
  ["/healthz", () => new Response("private", { status: 503 })],
  [
    "/healthz",
    () =>
      Response.json(
        { ok: false },
        { headers: { "cache-control": "no-store" } },
      ),
  ],
  ["/healthz", () => Response.json({ ok: true })],
  [
    "/sign-in",
    () =>
      new Response("private", {
        headers: { ...headers, "content-type": "text/html" },
      }),
  ],
  [
    "/sign-in",
    () => {
      throw new Error("private");
    },
  ],
  [
    "/api/collab/health",
    () => new Response("private", { status: 200, headers }),
  ],
  [
    "/api/collab/health",
    () =>
      new Response(null, {
        status: 401,
        headers: { "strict-transport-security": "max-age=0" },
      }),
  ],
] as const)("fails the run when %s remains unhealthy", async (path, bad) => {
  const report = vi.fn();
  const pause = vi.fn(async () => {});
  const request = vi.fn<typeof fetch>(async (input) =>
    String(input).endsWith(path) ? bad() : healthy(String(input)),
  );
  expect(await runProbe(request, pause, report)).toBe(1);
  expect(request).toHaveBeenCalledTimes(12);
  expect(pause.mock.calls).toEqual([[3000], [11000]]);
  expect(report).toHaveBeenCalledTimes(3);
  expect(JSON.stringify(report.mock.calls)).not.toContain("private");
});
