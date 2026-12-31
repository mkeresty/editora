import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_QUOTE_LENGTH } from "@/lib/comments/types";
import { requestCopyedit, suggestionHost } from "./provider";

vi.mock("server-only", () => ({}));

const url = "https://editor.example.org/private/adapter";
const token = "mock-dedicated-adapter-token";
const text = "The draft need edits.";
const replacement = "The draft needs edits.";
const request = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal("fetch", request);
  vi.stubEnv("SUGGESTION_URL", url);
  vi.stubEnv("SUGGESTION_TOKEN", token);
  vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "1");
  vi.stubEnv("DATABASE_URL", "postgres://app:local@localhost/test");
  request.mockImplementation(async () => Response.json({ replacement }));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  request.mockReset();
});

describe("copyediting configuration", () => {
  it("discloses only the host and accepts loopback over verified TLS", async () => {
    expect(suggestionHost()).toBe("editor.example.org");
    vi.stubEnv("SUGGESTION_URL", "https://127.0.0.1:3199/copyedit");
    expect(suggestionHost()).toBe("127.0.0.1:3199");
    expect(await requestCopyedit(text)).toBe(replacement);
  });

  it.each([
    "",
    "invalid",
    "http://127.0.0.1:3199/copyedit",
    "http://editor.example.org",
    "https:editor.example.org",
    "https:///editor.example.org",
    "https://@editor.example.org",
    "https://me:password@editor.example.org",
    "https://user@editor.example.org",
    "https://bad host/",
    "https://bad..host/",
    "https://127.0.0.1:0",
    "https://host.example:65536",
    "https://host.example\\another",
    url + "?",
    url + "#",
    url + "?token=secret",
    url + "#fragment",
    url + "/%zz",
    url + "\n",
    url + "/" + token,
  ])("disables malformed or unsafe URL %j", async (raw) => {
    vi.stubEnv("SUGGESTION_URL", raw);
    expect(suggestionHost()).toBeNull();
    await expect(requestCopyedit(text)).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    "",
    "too-short",
    "invalid bearer header",
    token + "\r\nInjected: test",
    "A".repeat(4097),
    token + "?",
    token + "é",
  ])("disables an absent or malformed bearer token", async (key) => {
    vi.stubEnv("SUGGESTION_TOKEN", key);
    expect(suggestionHost()).toBeNull();
    await expect(requestCopyedit(text)).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    "CONTENT_ENCRYPTION_KEY",
    "OLD_CONTENT_ENCRYPTION_KEY",
    "COLLAB_API_SECRET",
    "NEON_AUTH_COOKIE_SECRET",
    "GITHUB_APP_CLIENT_SECRET",
  ])("prevents reuse of %s", async (name) => {
    vi.stubEnv(name, token);
    expect(suggestionHost()).toBeNull();
    await expect(requestCopyedit(text)).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
  });

  it("prevents reuse of an encoded database password and disabling TLS checks", () => {
    vi.stubEnv(
      "DATABASE_URL",
      "postgres://db:" + token.replace("-", "%2D") + "@example.org/app",
    );
    expect(suggestionHost()).toBeNull();
    vi.stubEnv("DATABASE_URL", undefined);
    vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "0");
    expect(suggestionHost()).toBeNull();
  });
});

const invalidText = [
  "",
  " \u00A0 ",
  "\u200B",
  "first\nsecond",
  "return\r",
  "tab\there",
  "null\0byte",
  "line\u2028break",
  "paragraph\u2029break",
  "next\u0085line",
  "right\u202Eto-left",
  "unpaired\uD800",
  "\uDC00surrogate",
];

describe("selection-only request", () => {
  it("sends only the exact plain text and fixed task, without credentials in the URL or body", async () => {
    const selection = "  Hello 👩🏽‍💻!  ";
    expect(await requestCopyedit(selection)).toBe(replacement);
    expect(request).toHaveBeenCalledTimes(1);
    const [endpoint, init] = request.mock.calls[0];
    expect(endpoint).toBe(url);
    expect(init).toEqual({
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Authorization: "Bearer " + token,
      },
      body: JSON.stringify({ task: "copyedit", text: selection }),
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: expect.any(AbortSignal),
    });
  });

  it.each([...invalidText, "x".repeat(MAX_QUOTE_LENGTH + 1)])(
    "does not transmit an invalid selection",
    async (selection) => {
      await expect(requestCopyedit(selection)).rejects.toThrow();
      expect(request).not.toHaveBeenCalled();
    },
  );

  it("accepts the inclusive limits and preserves Unicode across stream chunks", async () => {
    const updated = "🦎".repeat(1000);
    const bytes = new TextEncoder().encode(
      JSON.stringify({ replacement: updated }),
    );
    request.mockResolvedValueOnce(
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(bytes.slice(0, 17));
            controller.enqueue(bytes.slice(17));
            controller.close();
          },
        }),
        { headers: { "Content-Type": "application/json; charset=utf-8" } },
      ),
    );
    expect(await requestCopyedit("x".repeat(MAX_QUOTE_LENGTH))).toBe(updated);
  });
});

describe("response boundaries", () => {
  it.each([
    ...invalidText,
    text,
    " " + text,
    "x".repeat(2001),
    "token " + token,
    "private URL " + url,
  ])(
    "rejects a blank, unchanged, unsafe, oversized or secret-bearing replacement",
    async (value) => {
      request.mockResolvedValueOnce(Response.json({ replacement: value }));
      await expect(requestCopyedit(text)).rejects.toThrow();
    },
  );

  it.each([
    null,
    {},
    [],
    123,
    { replacement: null },
    { replacement: { text } },
    { replacement, tools: ["unexpected"] },
  ])("rejects an invalid response shape", async (data) => {
    request.mockResolvedValueOnce(Response.json(data));
    await expect(requestCopyedit(text)).rejects.toThrow();
  });

  it("rejects redirects, non-JSON, malformed JSON, invalid UTF-8 and error responses", async () => {
    const followed = Response.json({ replacement });
    Object.defineProperty(followed, "redirected", { value: true });
    const headers = { "content-type": "application/json" };
    for (const response of [
      followed,
      Response.redirect("https://other.example.org/"),
      Response.json({ replacement }, { status: 429 }),
      new Response(null, { status: 204 }),
      new Response(JSON.stringify({ replacement })),
      new Response("{", { headers }),
      new Response(new Uint8Array([0xff]), { headers }),
    ]) {
      request.mockResolvedValueOnce(response);
      await expect(requestCopyedit(text)).rejects.toThrow();
    }
  });

  it.each([null, "15", "20000"])(
    "cancels oversized streams regardless of declared size",
    async (length) => {
      const cancel = vi.fn();
      const headers = new Headers({ "Content-Type": "application/json" });
      if (length) headers.set("Content-Length", length);
      let reads = 0;
      const oversized = new ReadableStream({
        pull(controller) {
          controller.enqueue(new Uint8Array(4096).fill(32));
          if (++reads > 8) controller.close();
        },
        cancel,
      });
      request.mockResolvedValueOnce(new Response(oversized, { headers }));
      await expect(requestCopyedit(text)).rejects.toThrow();
      expect(cancel).toHaveBeenCalledTimes(1);
      expect(reads).toBeLessThan(8);
    },
  );

  it("applies the same deadline to the exchange and the response body", async () => {
    const controller = new AbortController();
    const timeout = vi
      .spyOn(AbortSignal, "timeout")
      .mockReturnValueOnce(controller.signal);
    const cancel = vi.fn();
    request.mockImplementationOnce(
      async () =>
        new Response(
          new ReadableStream({
            pull() {
              controller.abort();
            },
            cancel,
          }),
          { headers: { "Content-Type": "application/json" } },
        ),
    );
    await expect(requestCopyedit(text)).rejects.toThrow();
    expect(timeout).toHaveBeenCalledWith(15_000);
    expect(request.mock.calls[0][1]?.signal).toBe(controller.signal);
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("redacts the URL, authorization, selection and upstream diagnostics", async () => {
    const secret = [url, token, text, "private diagnostic"].join(" ");
    request.mockRejectedValueOnce(new Error(secret));
    request.mockResolvedValueOnce(
      new Response(secret, {
        headers: { "Content-Type": "application/json" },
      }),
    );
    for (let i = 0; i < 2; i++) {
      await expect(requestCopyedit(text)).rejects.toMatchObject({
        message: "The copyediting service did not return a usable suggestion.",
      });
    }
  });
});
