import { and, eq, sql } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import { commentThread, workspaceMember } from "@/db/schema";
import { workspaceFixture } from "@/lib/workspaces/test-fixture";
import { MAX_SUGGESTION_LENGTH, type SuggestionDecision } from "./types";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "shared copyedit suggestions",
  () => {
    const fixture = workspaceFixture();
    const {
      owner,
      editor,
      viewer,
      outsider,
      newcomer,
      workspaceId,
      newDocument,
    } = fixture;
    const anchor = { quote: "Original passage", start: null, end: null };
    const replacement = "An edited passage.";
    let comments: typeof import("./server");

    beforeAll(async () => {
      comments = await import("./server");
    });

    async function propose() {
      const documentId = await newDocument();
      await comments.createSuggestionForOwner(
        owner,
        documentId,
        anchor,
        replacement,
      );
      const [thread] =
        (await comments.listThreadsForUser(viewer, documentId)) ?? [];
      if (!thread) throw new Error("Missing suggestion");
      return { documentId, thread };
    }

    it("stores encrypted text, attributes both actors and leaves the live document untouched", async () => {
      const { documentId, thread } = await propose();
      expect(thread).toMatchObject({
        anchor,
        resolved: false,
        suggestion: { replacement, decision: null },
        messages: [
          {
            authorName: owner,
            body: "Requested an AI suggestion for this passage.",
          },
        ],
      });
      expect(
        await comments.listThreadsForUser(outsider, documentId),
      ).toBeNull();
      await comments.replyToThreadForUser(
        editor,
        documentId,
        thread.id,
        "Looks good.",
      );
      await comments.decideSuggestionForUser(
        editor,
        documentId,
        thread.id,
        "approved",
      );
      expect(
        await comments.listThreadsForUser(viewer, documentId),
      ).toMatchObject([
        {
          anchor,
          resolved: true,
          suggestion: { replacement, decision: "approved" },
          messages: [
            {
              authorName: owner,
              body: "Requested an AI suggestion for this passage.",
            },
            { authorName: editor, body: "Looks good." },
            { authorName: editor, body: "Approved the suggestion." },
          ],
        },
      ]);
      await expect(
      comments.replyToThreadForUser(owner, documentId, thread.id, "Late reply"),
    ).rejects.toThrow(/already been reviewed/i);
    const rows = await fixture.db.execute(sql`
      select t.quote, t.suggestion, m.body
        from comment_thread t join comment_message m on m.thread_id = t.id
        where t.id = ${thread.id}
    `);
      expect(rows).toHaveLength(3);
      for (const row of rows) {
        for (const value of Object.values(row)) expect(value).toMatch(/^ed1:/);
      }
      expect(
        await fixture.docs.getDocumentForUser(owner, documentId),
      ).toMatchObject({
        title: "Draft",
        contentMd: "",
      });
    });

    it("checks current ownership after provider work and rejects all other requesters", async () => {
      const documentId = await newDocument();
      const [grant] = await fixture.db
        .insert(workspaceMember)
        .values({ userId: newcomer, workspaceId, role: "owner" })
        .returning();
      await fixture.db
        .update(workspaceMember)
        .set({ role: "member" })
        .where(eq(workspaceMember.id, grant.id));
      for (const id of [editor, viewer, outsider, newcomer]) {
        await expect(
          comments.createSuggestionForOwner(
            id,
            documentId,
            anchor,
            replacement,
          ),
        ).rejects.toThrow(/owner|write access denied/i);
      }
      expect(await comments.listThreadsForUser(owner, documentId)).toEqual([]);
    });

    it("rejects malformed anchors, multiline or oversized replacements, and invalid decisions", async () => {
      const documentId = await newDocument();
      for (const text of [
        "",
        "  ",
        "a\0b",
        "a\rb",
        "a\nb",
        "a\u2028b",
        "x".repeat(MAX_SUGGESTION_LENGTH + 1),
      ]) {
        await expect(
          comments.createSuggestionForOwner(owner, documentId, anchor, text),
        ).rejects.toThrow(/single line/i);
      }
      await expect(
        comments.createSuggestionForOwner(
          owner,
          documentId,
          { ...anchor, quote: "" },
          replacement,
        ),
      ).rejects.toThrow(/select/i);
      expect(await comments.listThreadsForUser(owner, documentId)).toEqual([]);
      const max = "x".repeat(MAX_SUGGESTION_LENGTH);
      await comments.createSuggestionForOwner(owner, documentId, anchor, max);
      const [thread] = (await comments.listThreadsForUser(owner, documentId))!;
      expect(thread.suggestion?.replacement).toBe(max);
      await expect(
        comments.decideSuggestionForUser(
          owner,
          documentId,
          thread.id,
          "fake" as SuggestionDecision,
        ),
      ).rejects.toThrow(/approve or dismiss/i);
    });

    it("separates ordinary threads from suggestions and blocks viewer, outsider and cross-document decisions", async () => {
      const { documentId, thread } = await propose();
      const other = await newDocument();
      const disguised = {
        ...anchor,
        suggestion: replacement,
        decision: "approved",
      };
      await comments.createThreadForUser(
        editor,
        other,
        disguised,
        "Ordinary comment",
      );
      const [normal] = (await comments.listThreadsForUser(viewer, other))!;
      expect(normal).not.toHaveProperty("suggestion");
      for (const userId of [viewer, outsider]) {
        await expect(
          comments.decideSuggestionForUser(
            userId,
            documentId,
            thread.id,
            "approved",
          ),
        ).rejects.toThrow(/write access denied/i);
      }
      for (const threadId of [thread.id, normal.id]) {
        await expect(
          comments.decideSuggestionForUser(owner, other, threadId, "approved"),
        ).rejects.toThrow(/unavailable/i);
      }
      for (const resolved of [true, false]) {
        await expect(
          comments.setThreadResolvedForUser(
            owner,
            documentId,
            thread.id,
            resolved,
          ),
        ).rejects.toThrow(/unavailable/i);
      }
      expect(await comments.listThreadsForUser(viewer, documentId)).toEqual([
        thread,
      ]);
      await comments.decideSuggestionForUser(
        owner,
        documentId,
        thread.id,
        "dismissed",
      );
      await expect(
        comments.setThreadResolvedForUser(editor, documentId, thread.id, false),
      ).rejects.toThrow(/unavailable/i);
      expect(
        await comments.listThreadsForUser(viewer, documentId),
      ).toMatchObject([
        {
          resolved: true,
          suggestion: { decision: "dismissed" },
          messages: [
            { authorName: owner },
            { authorName: owner, body: "Dismissed the suggestion." },
          ],
        },
      ]);
      await expect(
        fixture.db
          .update(commentThread)
          .set({ decision: "approved", resolved: true })
          .where(
            and(
              eq(commentThread.id, normal.id),
              eq(commentThread.documentId, other),
            ),
          ),
      ).rejects.toThrow();
    });

    it("records exactly one winning reviewer across simultaneous approvals and dismissals", async () => {
      const { documentId, thread } = await propose();
      const attempts = Array.from({ length: 8 }, (_, index) =>
        index % 2
          ? { userId: owner, decision: "approved" as const }
          : { userId: editor, decision: "dismissed" as const },
      );
      const results = await Promise.allSettled(
        attempts.map(({ userId, decision }) =>
          comments.decideSuggestionForUser(
            userId,
            documentId,
            thread.id,
            decision,
          ),
        ),
      );
      expect(
        results.filter((item) => item.status === "fulfilled"),
      ).toHaveLength(1);
      const winner =
        attempts[results.findIndex((item) => item.status === "fulfilled")];
      for (const result of results) {
        if (result.status === "rejected")
          expect(result.reason.message).toMatch(/already been reviewed/);
      }
      const [reviewed] = (await comments.listThreadsForUser(
        viewer,
        documentId,
      ))!;
      expect(reviewed.suggestion).toEqual({
        replacement,
        decision: winner.decision,
      });
      expect(reviewed.resolved).toBe(true);
      expect(reviewed.messages).toHaveLength(2);
      expect(reviewed.messages[1].authorName).toBe(winner.userId);
      await expect(
        comments.decideSuggestionForUser(
          winner.userId,
          documentId,
          thread.id,
          winner.decision,
        ),
      ).rejects.toThrow(/already been reviewed/i);
    });
  },
);
