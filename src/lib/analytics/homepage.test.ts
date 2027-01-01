import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { inject, pageview } from "@vercel/analytics";
import { recordDemoEdit, recordHomepageVisit } from "./homepage";

vi.mock("@vercel/analytics", () => ({ inject: vi.fn(), pageview: vi.fn() }));

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_VERCEL_ENV", "production");
  vi.stubGlobal("location", new URL("https://editora.sh/?code=private#token"));
  vi.stubGlobal("document", { referrer: "https://news.ycombinator.com/" });
  vi.stubGlobal("navigator", {});
  vi.stubGlobal("localStorage", { getItem: () => null });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response()));
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("sends just the homepage and suppresses later private navigations", () => {
  recordHomepageVisit();
  const opts = vi.mocked(inject).mock.calls[0][0]!;
  expect(opts.disableAutoTrack).toBe(true);
  expect(pageview).toHaveBeenCalledWith({ route: "/" });
  const event = { type: "pageview" as const, url: location.href };
  expect(opts.beforeSend!(event)).toEqual({ type: "pageview", url: "https://editora.sh/" });
  expect(opts.beforeSend!({ ...event, type: "event" })).toBeNull();
  location.pathname = "/app/join/secret";
  expect(opts.beforeSend!(event)).toBeNull();
  recordDemoEdit();
  expect(fetch).not.toHaveBeenCalled();
});

it("never loads the SDK with a potentially sensitive referrer", () => {
  for (const referrer of ["https://editora.sh/app/private", "https://another.site/?key=x", "invalid"]) {
    vi.stubGlobal("document", { referrer });
    recordHomepageVisit();
  }
  expect(inject).not.toHaveBeenCalled();
});

it("sends no content, cookies or URL parameters with the demo count", async () => {
  vi.mocked(fetch).mockRejectedValue(new Error("offline"));
  recordDemoEdit();
  expect(fetch).toHaveBeenCalledWith("/api/demo-edit", {
    method: "POST",
    headers: { "X-Demo-Edit": "1" },
    credentials: "omit",
    mode: "same-origin",
    referrerPolicy: "strict-origin",
    keepalive: true,
  });
});

it("respects privacy preferences and skips previews", () => {
  for (const prefs of [{ doNotTrack: "1" }, { globalPrivacyControl: true }, {}]) {
    if (Object.keys(prefs).length === 0) vi.stubEnv("NEXT_PUBLIC_VERCEL_ENV", "preview");
    vi.stubGlobal("navigator", prefs);
    recordHomepageVisit();
    recordDemoEdit();
  }
  expect(inject).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it("suppresses internal visits, automation and deployment aliases", () => {
  for (const url of [
    "https://editora.vercel.app/",
    "https://editora.sh.example.org/",
  ]) {
    vi.stubGlobal("location", new URL(url));
    recordHomepageVisit();
    recordDemoEdit();
  }
  vi.stubGlobal("location", new URL("https://editora.sh/"));
  vi.stubGlobal("navigator", { webdriver: true });
  recordHomepageVisit();
  recordDemoEdit();
  vi.stubGlobal("navigator", {});
  for (const getItem of [
    () => "1",
    () => {
      throw Error("blocked");
    },
  ]) {
    vi.stubGlobal("localStorage", { getItem });
    recordHomepageVisit();
    recordDemoEdit();
  }
  expect(inject).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it("rechecks a later opt-out before sending a queued event", () => {
  recordHomepageVisit();
  const opts = vi.mocked(inject).mock.calls[0][0]!;
  vi.stubGlobal("localStorage", { getItem: () => "1" });
  expect(opts.beforeSend!({ type: "pageview", url: location.href })).toBeNull();
  recordDemoEdit();
  expect(fetch).not.toHaveBeenCalled();
});
