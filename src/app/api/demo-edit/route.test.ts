import { expect, it, vi } from "vitest";
import { POST } from "./route";

const conn = vi.hoisted(() => vi.fn());
vi.mock("@/db", () => ({ conn }));

function request(extra: Record<string, string> = {}) {
  return new Request("http://localhost/api/demo-edit", {
    method: "POST",
    headers: {
      origin: "https://editora.sh",
      host: "editora.sh",
      "sec-fetch-site": "same-origin",
      "x-demo-edit": "1",
      ...extra,
    },
  });
}

it("rejects cross-site requests, bodies and privacy opt-outs before writing", async () => {
  for (const [header, value] of Object.entries({
    origin: "https://example.com",
    "sec-fetch-site": "cross-site",
    "x-demo-edit": "",
    "content-length": "3",
    "transfer-encoding": "chunked",
    dnt: "1",
    "sec-gpc": "1",
  })) {
    expect((await POST(request({ [header]: value }))).status).toBe(403);
  }
  expect(conn).not.toHaveBeenCalled();
});

it("only writes the fixed counter and bounds anonymous traffic", async () => {
  vi.useFakeTimers();
  try {
    for (let i = 0; i < 120; i++)
      expect((await POST(request())).status).toBe(204);
    expect((await POST(request())).status).toBe(429);
    vi.advanceTimersByTime(60_000);
    expect((await POST(request())).status).toBe(204);
    expect(conn).toHaveBeenCalledTimes(121);
    expect(conn.mock.calls[0]).toHaveLength(1);
  } finally {
    vi.useRealTimers();
  }
});

it("keeps previews and deployment aliases out of production counts", async () => {
  const calls = conn.mock.calls.length;
  try {
    vi.stubEnv("VERCEL_ENV", "preview");
    expect((await POST(request())).status).toBe(403);
    vi.stubEnv("VERCEL_ENV", "production");
    expect(
      (
        await POST(
          request({
            origin: "https://editora.vercel.app",
            host: "editora.vercel.app",
          }),
        )
      ).status,
    ).toBe(403);
    expect(conn).toHaveBeenCalledTimes(calls);
  } finally {
    vi.unstubAllEnvs();
  }
});
