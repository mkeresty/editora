import { describe, expect, it, vi } from "vitest";
import { DocumentSaves, sourceAction } from "./document-saves";

describe("editor save queue", () => {
  it("does not post multiplayer body data or an unchanged title", async () => {
    const persist = vi.fn(async () => ({ ok: true }));
    const queue = new DocumentSaves("doc", true, persist, "Untitled");
    queue.edit({ contentMd: "body" });
    await queue.flush();
    expect(persist).not.toHaveBeenCalled();
    queue.edit({ title: "renamed", contentMd: "stale body" });
    await queue.flush();
    expect(persist).toHaveBeenCalledExactlyOnceWith({
      documentId: "doc",
      title: "renamed",
      expectedTitle: "Untitled",
    });
  });

  it("serializes overlapping requests and drains changes made while saving", async () => {
    const persist = vi.fn(async () => ({ ok: true }));
    const queue = new DocumentSaves("doc", false, persist, "Untitled");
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
    const queue = new DocumentSaves("doc", false, persist, "Untitled");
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

  it("preserves an interrupted rename and checks the winning title again on overwrite", async () => {
    const persist = vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ ok: false, currentTitle: "Theirs" })
      .mockResolvedValueOnce({ ok: false, currentTitle: "Changed again" })
      .mockResolvedValueOnce({ ok: true, savedTitle: "Mine" });
    const queue = new DocumentSaves("doc", true, persist, "First");
    queue.edit({ title: "Mine" });
    await queue.flush();
    queue.receiveTitle("Theirs");
    expect(queue.getTitle()).toBe("Mine");
    await queue.flush();
    expect(persist).toHaveBeenLastCalledWith({
      documentId: "doc",
      expectedTitle: "First",
      title: "Mine",
    });
    expect(queue.getTitleConflict()).toBe("Theirs");
    expect(queue.getStatus()).toBe("conflict");
    await queue.flush();
    expect(persist).toHaveBeenCalledTimes(2);
    await queue.resolveTitle("mine");
    expect(persist).toHaveBeenLastCalledWith({
      documentId: "doc",
      expectedTitle: "Theirs",
      title: "Mine",
    });
    expect(queue.getTitleConflict()).toBe("Changed again");
    await queue.resolveTitle("mine");
    expect(queue.dirty).toBe(false);
    expect(queue.getTitle()).toBe("Mine");
    expect(queue.getTitleConflict()).toBeNull();
  });

  it("keeps solo body changes flowing while the title awaits a decision", async () => {
    const persist = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, currentTitle: "Theirs" })
      .mockResolvedValue({ ok: true });
    const queue = new DocumentSaves("doc", false, persist, "First");
    queue.edit({ title: "Mine", contentMd: "Words" });
    await queue.flush();
    expect(persist).toHaveBeenLastCalledWith({
      documentId: "doc",
      contentMd: "Words",
    });
    expect(queue.pending).toEqual({ title: "Mine" });
    queue.edit({ contentMd: "More" });
    await queue.flush();
    expect(persist).toHaveBeenLastCalledWith({
      documentId: "doc",
      contentMd: "More",
    });
    await queue.resolveTitle("shared");
    expect(persist).toHaveBeenCalledTimes(3);
    expect(queue.getTitle()).toBe("Theirs");
    expect(queue.dirty).toBe(false);
  });

  it("uses the server's normalized title for a queued follow-up rename", async () => {
    const persist = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, savedTitle: "One" })
      .mockResolvedValueOnce({ ok: true, savedTitle: "Two" });
    const queue = new DocumentSaves("doc", true, persist, "First");
    queue.receiveTitle("Refresh");
    queue.edit({ title: "  One " });
    const request = queue.flush();
    queue.edit({ title: "Two" });
    await request;
    expect(persist.mock.calls.map(([input]) => input.expectedTitle)).toEqual([
      "Refresh",
      "One",
    ]);
    expect(queue.getTitle()).toBe("Two");
  });

  it("keeps newer edits when an in-flight request fails", async () => {
    const persist = vi
      .fn(async () => ({ ok: true }))
      .mockResolvedValueOnce({ ok: false });
    const notify = vi.fn();
    const queue = new DocumentSaves("doc", false, persist, "Untitled");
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
      expectedTitle: "Untitled",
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
