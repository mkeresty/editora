import { describe, expect, it, vi } from "vitest";
import { DocumentSaves, sourceAction } from "./document-saves";

describe("editor save queue", () => {
  it("does not post multiplayer body data or an unchanged title", async () => {
    const persist = vi.fn(async () => ({ ok: true }));
    const queue = new DocumentSaves("doc", true, persist);
    queue.edit({ contentMd: "body" });
    await queue.flush();
    expect(persist).not.toHaveBeenCalled();
    queue.edit({ title: "renamed", contentMd: "stale body" });
    await queue.flush();
    expect(persist).toHaveBeenCalledExactlyOnceWith({
      documentId: "doc",
      title: "renamed",
    });
  });

  it("serializes overlapping requests and drains changes made while saving", async () => {
    const persist = vi.fn(async () => ({ ok: true }));
    const queue = new DocumentSaves("doc", false, persist);
    queue.edit({ contentMd: "first" });
    const saving = queue.flush();
    queue.edit({ contentMd: "second" });
    queue.edit({ contentMd: "" });
    void queue.flush();
    expect(persist).toHaveBeenCalledTimes(1);
    await saving;
    expect(persist).toHaveBeenLastCalledWith({
      documentId: "doc",
      contentMd: "",
    });
    expect(queue.dirty).toBe(false);
  });

  it("retains fields across a navigation and exposes a failed save on return", async () => {
    const persist = vi
      .fn(async () => ({ ok: true }))
      .mockRejectedValueOnce(new Error("offline"));
    const queue = new DocumentSaves("doc", false, persist);
    const listener = vi.fn();
    const detach = queue.subscribe(listener);
    queue.edit({ title: "Draft", contentMd: "# Unsent" });
    const inFlight = queue.flush();
    expect(queue.flush()).toBe(inFlight);
    detach();
    expect(queue.pending).toEqual({ title: "Draft", contentMd: "# Unsent" });
    await inFlight;
    expect(listener).toHaveBeenCalledTimes(2);
    expect(queue.getStatus()).toBe("error");
    expect(queue.pending).toEqual({ title: "Draft", contentMd: "# Unsent" });
    await queue.flush();
    expect(queue.pending).toEqual({});
    expect(queue.savedAt).toBeInstanceOf(Date);
  });

  it("keeps newer edits when an in-flight request fails", async () => {
    const persist = vi
      .fn(async () => ({ ok: true }))
      .mockResolvedValueOnce({ ok: false });
    const notify = vi.fn();
    const queue = new DocumentSaves("doc", false, persist);
    queue.subscribe(() => notify(queue.getStatus()));
    queue.edit({ contentMd: "draft", title: "old" });
    const saving = queue.flush();
    queue.edit({ title: "new" });
    await saving;
    expect(queue.dirty).toBe(true);
    expect(notify).toHaveBeenLastCalledWith("error");
    await queue.flush();
    expect(persist).toHaveBeenLastCalledWith({
      documentId: "doc",
      contentMd: "draft",
      title: "new",
    });
    expect(notify).toHaveBeenLastCalledWith("saved");
  });
});

describe("shared source draft", () => {
  const draft = { base: "original", value: "draft", dirty: true };
  it("only replaces the original while synced", () => {
    expect(sourceAction(draft, "original", true)).toBe("apply");
    expect(sourceAction(draft, "original", false)).toBe("wait");
  });
  it("blocks stale rewrites, and follows remote edits while clean", () => {
    expect(sourceAction(draft, "changed", true)).toBe("conflict");
    expect(sourceAction({ ...draft, dirty: false }, "changed", true)).toBe(
      "refresh",
    );
  });
});
