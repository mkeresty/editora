import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { draftKeyFor } from "./draft-key";
import { importDraftKey, readDraft, sealDraft } from "./local-drafts";

vi.mock("server-only", () => ({}));

describe("local recovery", () => {
  beforeEach(() => {
    vi.stubEnv("CONTENT_ENCRYPTION_KEY", randomBytes(32).toString("base64"));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });
  const header = { scope: "scope", writer: "tab-A", updated: 100 };
  const draft = { title: "A private note", contentMd: "**Not yet saved**" };
  it("does not issue recovery keys to viewers and scopes keys to the author and document", async () => {
    expect(draftKeyFor("user", "doc", "viewer")).toBeNull();
    const secret = draftKeyFor("user", "doc", "member")!;
    expect(secret).not.toBe(process.env.CONTENT_ENCRYPTION_KEY);
    expect(draftKeyFor("user", "doc", "owner")).toBe(secret);
    expect(draftKeyFor("other", "doc", "member")).not.toBe(secret);
    expect(draftKeyFor("user", "other", "member")).not.toBe(secret);
    const key = await importDraftKey(secret);
    expect(key.extractable).toBe(false);
    const entry = await sealDraft(key, header, draft);
    expect(await readDraft(key, entry)).toEqual({ ...draft, ...header });
    expect(new TextDecoder().decode(entry.sealed)).not.toContain(
      draft.contentMd,
    );
    expect((await sealDraft(key, header, draft)).iv).not.toEqual(entry.iv);
  });
  it("authenticates the account, document, page and expiration metadata", async () => {
    const key = await importDraftKey(draftKeyFor("user", "doc", "member")!);
    const other = await importDraftKey(draftKeyFor("other", "doc", "member")!);
    const entry = await sealDraft(key, header, draft);
    await expect(readDraft(other, entry)).rejects.toThrow();
    for (const change of [
      { scope: "elsewhere" },
      { writer: "tab-B" },
      { updated: 200 },
    ]) {
      await expect(readDraft(key, { ...entry, ...change })).rejects.toThrow();
    }
  });
});
