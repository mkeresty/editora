import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requestCopyedit, suggestionHost } from "@/lib/suggestions/provider";
import { POST } from "./route";

vi.mock("server-only", () => ({}));
const token = crypto.randomUUID();
const url = "https://app.example.org/api/copyedit";
const text = "This is teh the draft.";
const valid = { task: "copyedit", text };

function post(input: unknown, auth = token, mime = "application/json") {
  return POST(
    new Request(url, {
      method: "POST",
      headers: { "content-type": mime, authorization: "Bearer " + auth },
      body: JSON.stringify(input),
    }),
  );
}

beforeEach(() => {
  vi.stubEnv("COPYEDIT_ADAPTER_TOKEN", token);
  vi.stubEnv("SUGGESTION_TOKEN", token);
  vi.stubEnv("SUGGESTION_URL", url);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("private rules-based copyediting", () => {
  it("discloses the rules and uses the actual adapter contract", async () => {
    expect(suggestionHost()).toBe("app.example.org (rules-based proofreading)");
    vi.stubGlobal("fetch", (target: string, init: RequestInit) =>
      POST(new Request(target, init)),
    );
    expect(await requestCopyedit(text)).toBe("This is the draft.");
    expect(await requestCopyedit("This is the draft.")).toBeNull();
  });
  it.each([
    ["Teh draft ,please !", "The draft, please!"],
    [
      "I definately recieve wierd errors.",
      "I definitely receive weird errors.",
    ],
    ["We need to to seperate this.", "We need to separate this."],
    [
      "teh@example.com https://example.org/teh teh.txt teh",
      "teh@example.com https://example.org/teh teh.txt the",
    ],
  ])("proofreads %s", async (input, expected) => {
    const result = await post({ ...valid, text: input });
    expect(result.headers.get("cache-control")).toBe("no-store");
    expect(await result.json()).toEqual({ replacement: expected });
  });
  it.each([
    "TEH",
    "I had had enough.",
    "Someone said that that was fine.",
    "A receipt for 1,000.00.",
    "teh_test",
  ])("leaves %s alone", async (input) => {
    expect((await post({ ...valid, text: input })).status).toBe(204);
  });
  it.each([
    {},
    { task: "rewrite", text },
    { ...valid, doc: "private" },
    { ...valid, text: " " },
    { ...valid, text: "a\nb" },
    { ...valid, text: "a".repeat(1001) },
    { ...valid, text: "a".repeat(9000) },
  ])("rejects extra, malformed and oversized input", async (input) => {
    const result = await post(input);
    expect(result.status).toBe(400);
    expect(await result.text()).toBe("");
  });
  it("requires the dedicated credential and JSON, and stays disabled without configuration", async () => {
    expect((await post(valid, crypto.randomUUID())).status).toBe(401);
    expect((await post(valid, token, "text/plain")).status).toBe(415);
    vi.stubEnv("COPYEDIT_ADAPTER_TOKEN", "");
    expect((await post(valid)).status).toBe(404);
  });
});
