import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import * as Y from "yjs";

import { commentMessage, commentThread } from "@/db/schema";
import { workspaceFixture } from "@/lib/workspaces/test-fixture";

describe.skipIf(!process.env.TEST_DATABASE_URL)("comment threads in PostgreSQL", () => {
  const fixture = workspaceFixture();
  const { owner, editor, viewer, outsider, newDocument } = fixture;
  const anchor = { quote: "a draft", start: null, end: null };
  let comments: typeof import("./server");
  beforeAll(async () => {
    comments = await import("./server");
  });

  async function startThread(documentId: string) {
    await comments.createThreadForUser(editor, documentId, anchor, "  First note  ");
    const thread = (await comments.listThreadsForUser(viewer, documentId))?.[0];
    if (!thread) throw new Error("Missing thread");
    return thread;
  }

  it("retains a selected range and fallback quote across reloads", async () => {
    const documentId = await newDocument();
    expect(await comments.listThreadsForUser(viewer, documentId)).toEqual([]);
    const doc = new Y.Doc();
    const text = doc.getText("default");
    text.insert(0, anchor.quote);
    const position = (offset: number) =>
      Buffer.from(
        Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(text, offset)),
      ).toString("base64");
    const range = { ...anchor, start: position(0), end: position(text.length) };
    await comments.createThreadForUser(editor, documentId, range, "First note");
    doc.destroy();
    const list = await comments.listThreadsForUser(viewer, documentId);
    expect(list).toMatchObject([
      {
        resolved: false,
        anchor: range,
        messages: [{ authorName: editor, body: "First note" }],
      },
    ]);
  });

  it("orders replies, blocks replies while resolved, reopens and cascades deletion", async () => {
    const documentId = await newDocument();
    const thread = await startThread(documentId);
    await comments.replyToThreadForUser(owner, documentId, thread.id, "Reply");
    await comments.setThreadResolvedForUser(editor, documentId, thread.id, true);
    await expect(
      comments.replyToThreadForUser(owner, documentId, thread.id, "Too late"),
    ).rejects.toThrow(/reopen/i);
    await comments.setThreadResolvedForUser(owner, documentId, thread.id, false);
    await comments.replyToThreadForUser(editor, documentId, thread.id, "Reopened");
    expect(await comments.listThreadsForUser(viewer, documentId)).toMatchObject([
      {
        anchor,
        resolved: false,
        messages: [
          { body: "First note", authorName: editor },
          { body: "Reply", authorName: owner },
          { body: "Reopened", authorName: editor },
        ],
      },
    ]);
    await fixture.docs.deleteDocumentForUser(owner, documentId);
    expect(
      await fixture.db.select().from(commentThread).where(eq(commentThread.id, thread.id)),
    ).toEqual([]);
    expect(
      await fixture.db
        .select()
        .from(commentMessage)
        .where(eq(commentMessage.threadId, thread.id)),
    ).toEqual([]);
  });

  it("rejects viewer, outsider and mismatched document writes", async () => {
    const documentId = await newDocument();
    const { id } = await startThread(documentId);
    expect(await comments.listThreadsForUser(outsider, documentId)).toBeNull();
    for (const userId of [viewer, outsider]) {
      await expect(
        comments.createThreadForUser(userId, documentId, anchor, "X"),
      ).rejects.toThrow(/write access denied/i);
      await expect(comments.replyToThreadForUser(userId, documentId, id, "X")).rejects.toThrow(
        /write access denied/i,
      );
      await expect(
        comments.setThreadResolvedForUser(userId, documentId, id, true),
      ).rejects.toThrow(/write access denied/i);
    }
    const otherDocument = await newDocument();
    await expect(comments.replyToThreadForUser(owner, otherDocument, id, "X")).rejects.toThrow(
      /unavailable/i,
    );
    await expect(
      comments.setThreadResolvedForUser(owner, otherDocument, id, true),
    ).rejects.toThrow(/unavailable/i);
    expect(await comments.listThreadsForUser(viewer, documentId)).toMatchObject([
      { resolved: false, messages: [{ body: "First note" }] },
    ]);
  });
});
