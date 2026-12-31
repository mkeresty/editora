import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startGithubSync } from "../../../server/github-sync";

const settings = { appUrl: "https://app.example.org", secret: "service-token" };
const request = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.useFakeTimers();
  request.mockReset();
  vi.stubGlobal("fetch", request);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("GitHub sync scheduler", () => {
  it("posts only to the configured app, with bounded runtime and no redirects", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    request.mockResolvedValueOnce(new Response(null, { status: 204 }));
    const stop = startGithubSync(settings);
    expect(request).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(timeout).toHaveBeenCalledWith(58_000);
    expect(request).toHaveBeenCalledWith(
      new URL("https://app.example.org/api/collab/github-sync"),
      {
        method: "POST",
        headers: { "x-collab-secret": settings.secret },
        redirect: "error",
        credentials: "omit",
        cache: "no-store",
        signal: expect.any(AbortSignal),
      },
    );
    stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("waits for pending requests to settle before scheduling the next poll", async () => {
    let resolve!: (r: Response) => void;
    request.mockImplementation(
      () =>
        new Promise<Response>((done) => {
          resolve = done;
        }),
    );
    const stop = startGithubSync(settings);
    await vi.advanceTimersByTimeAsync(50_000);
    expect(request).toHaveBeenCalledTimes(1);
    resolve(new Response(null));
    await vi.advanceTimersByTimeAsync(29_999);
    expect(request).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(request).toHaveBeenCalledTimes(2);
    stop();
    resolve(new Response(null));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("recovers from network and HTTP failures without logging sensitive diagnostics", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    request
      .mockRejectedValueOnce(new Error(settings.secret))
      .mockResolvedValueOnce(new Response("private response", { status: 500 }))
      .mockResolvedValueOnce(new Response(null));
    const stop = startGithubSync(settings);
    await vi.advanceTimersByTimeAsync(63_000);
    expect(request).toHaveBeenCalledTimes(3);
    const failure = JSON.stringify({ event: "github_sync_poll_failed" });
    expect(log.mock.calls).toEqual([[failure], [failure]]);
    stop();
  });
});
