import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import { commentMessage, workspaceMember } from "@/db/schema";
import { workspaceFixture } from "@/lib/workspaces/test-fixture";

describe.skipIf(!process.env.TEST_DATABASE_URL)("in-app mentions in PostgreSQL", () => {
  const fixture = workspaceFixture();
  const { owner, editor, viewer, outsider, newcomer, workspaceId, newDocument } = fixture;
  const anchor = { quote: "Draft", start: null, end: null };
  let comments: typeof import("@/lib/comments/server");
  let inbox: typeof import("./server");
  beforeAll(async () => {
    comments = await import("@/lib/comments/server");
    inbox = await import("./server");
  });

  it("limits selection to other members and rejects invalid mentions atomically", async () => {
    const documentId = await newDocument();
    const candidates = await comments.listMentionCandidatesForUser(editor, documentId);
    expect(candidates.map(({ id }) => id).sort()).toEqual([viewer, owner].sort());
    expect(await comments.listMentionCandidatesForUser(outsider, documentId)).toEqual([]);
    expect(await comments.listMentionCandidatesForUser(viewer, documentId)).toEqual([]);
    for (const recipient of [editor, outsider, "", "x".repeat(256)]) {
      await expect(
        comments.createThreadForUser(editor, documentId, anchor, "Review?", recipient),
      ).rejects.toThrow(/another workspace member/i);
    }
    expect(await comments.listThreadsForUser(owner, documentId)).toEqual([]);
  });

  it("notifies just the selected recipient, with recipient-only idempotent read status", async () => {
    const documentId = await newDocument();
    await comments.createThreadForUser(editor, documentId, anchor, "Review?", viewer);
    const threads = await comments.listThreadsForUser(owner, documentId);
    const thread = threads?.[0];
    if (!thread) throw new Error("Missing thread");
    const id = thread.messages[0].id;
    expect(thread.messages[0].mentionedName).toBe(viewer);
    await comments.replyToThreadForUser(owner, documentId, thread.id, "One more", viewer);
    await comments.replyToThreadForUser(owner, documentId, thread.id, "No mention");
    await expect(
      comments.replyToThreadForUser(editor, documentId, thread.id, "Invalid", outsider),
    ).rejects.toThrow(/another workspace member/i);
    const list = await inbox.listMentionsForUser(viewer, workspaceId);
    expect(list).toMatchObject([
      {
        documentId,
        threadId: thread.id,
        title: "Draft",
        body: "One more",
        authorName: owner,
        read: false,
      },
      { id, documentId, threadId: thread.id, body: "Review?", authorName: editor, read: false },
    ]);
    expect(await inbox.listMentionsForUser(viewer, crypto.randomUUID())).toEqual([]);
    for (const userId of [outsider, editor, owner]) {
      expect(await inbox.listMentionsForUser(userId, workspaceId)).toEqual([]);
      expect(await inbox.markMentionReadForUser(userId, id)).toBe(false);
    }
    expect(await inbox.markMentionReadForUser(viewer, id)).toBe(true);
    expect(await inbox.markMentionReadForUser(viewer, id)).toBe(true);
    expect(await inbox.listMentionsForUser(viewer, workspaceId)).toMatchObject([
      { read: false },
      { id, read: true },
    ]);
  });

  it("checks current membership for both listing and read receipts", async () => {
    const documentId = await newDocument();
    await fixture.db
      .insert(workspaceMember)
      .values({ userId: newcomer, workspaceId, role: "viewer" });
    await comments.createThreadForUser(owner, documentId, anchor, "Hello", newcomer);
    const [mention] = await inbox.listMentionsForUser(newcomer, workspaceId);
    expect(mention.body).toBe("Hello");
    await fixture.db
      .delete(workspaceMember)
      .where(
        and(eq(workspaceMember.userId, newcomer), eq(workspaceMember.workspaceId, workspaceId)),
      );
    expect(await inbox.listMentionsForUser(newcomer, workspaceId)).toEqual([]);
    expect(await inbox.markMentionReadForUser(newcomer, mention.id)).toBe(false);
  });

  it("returns only the newest fifty messages for a recipient", async () => {
    const documentId = await newDocument();
    await comments.createThreadForUser(owner, documentId, anchor, "A discussion");
    const [thread] = (await comments.listThreadsForUser(owner, documentId)) ?? [];
    if (!thread) throw new Error("Missing thread");
    await fixture.db.insert(commentMessage).values(
      Array.from({ length: 51 }, (_, index) => ({
        threadId: thread.id,
        body: String(index),
        createdBy: owner,
        mentionedUserId: editor,
        createdAt: new Date(1_700_000_000_000 + index * 1000),
      })),
    );
    const list = await inbox.listMentionsForUser(editor, workspaceId);
    expect(list).toHaveLength(50);
    expect(list[0].body).toBe("50");
    expect(list.at(-1)?.body).toBe("1");
  });
});
