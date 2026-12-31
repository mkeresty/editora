import { and, eq, sql } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import {
  commentMessage,
  commentThread,
  documentVersion,
  workspace,
  workspaceMember,
} from "@/db/schema";
import { workspaceFixture } from "./test-fixture";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "workspace activity in PostgreSQL",
  () => {
    const fixture = workspaceFixture();
    const { owner, editor, viewer, outsider, workspaceId } = fixture;
    let getActivity: typeof import("./activity").getWorkspaceActivity;
    beforeAll(async () => {
      getActivity = (await import("./activity")).getWorkspaceActivity;
    });

    it("projects attributed versions and thread links without content, and rechecks membership", async () => {
      const documentId = await fixture.newDocument();
      await fixture.docs.saveDocumentContent({
        userId: editor,
        documentId,
        contentMd: "Private document contents",
      });
      const comments = await import("@/lib/comments/server");
      await comments.createThreadForUser(
        owner,
        documentId,
        {
          quote: "Private quote",
          start: null,
          end: null,
        },
        "Private comment",
      );
      const { items, next } = await getActivity(viewer, workspaceId);
      expect(next).toBeNull();
      expect(items).toMatchObject([
        {
          documentId,
          title: "Draft",
          authorName: owner,
          versionNumber: null,
          threadId: expect.any(String),
        },
        {
          documentId,
          title: "Draft",
          authorName: editor,
          versionNumber: 1,
          threadId: null,
        },
      ]);
      expect(JSON.stringify(items)).not.toContain("Private");
      expect((await getActivity(outsider, workspaceId)).items).toEqual([]);

      const other = crypto.randomUUID();
      await fixture.db
        .insert(workspace)
        .values({ id: other, name: "Other", slug: other, createdBy: owner });
      await fixture.db
        .insert(workspaceMember)
        .values({ userId: viewer, workspaceId: other, role: "viewer" });
      expect((await getActivity(viewer, other)).items).toEqual([]);
      await fixture.db
        .delete(workspaceMember)
        .where(
          and(
            eq(workspaceMember.userId, viewer),
            eq(workspaceMember.workspaceId, workspaceId),
          ),
        );
      expect((await getActivity(viewer, workspaceId)).items).toEqual([]);
      await fixture.docs.deleteDocumentForUser(owner, documentId);
      expect((await getActivity(owner, workspaceId)).items).toEqual([]);
    });

    it("paginates equal timestamps and preserves microsecond precision under concurrent inserts", async () => {
      const documentId = await fixture.newDocument();
      const [thread] = await fixture.db
        .insert(commentThread)
        .values({
          documentId,
          createdBy: editor,
          quote: "Quote",
        })
        .returning({ id: commentThread.id });
      const messages = await fixture.db
        .insert(commentMessage)
        .values(
          Array.from({ length: 12 }, (_, index) => ({
            threadId: thread.id,
            createdBy: editor,
            body: "Example",
            createdAt: sql`'2026-01-01T00:00:00.000123Z'::timestamptz - ${Math.floor(index / 3)} * interval '1 microsecond'`,
          })),
        )
        .returning({ id: commentMessage.id });
      const first = await getActivity(owner, workspaceId);
      expect(first.items).toHaveLength(10);
      expect(first.next).toContain("00.000120Z~");
      if (!first.next) throw new Error("Missing activity cursor");

      await fixture.db.insert(documentVersion).values({
        documentId,
        versionNumber: 1,
        title: "New",
        contentMd: "Draft",
        createdBy: owner,
        createdAt: new Date("2026-01-02T00:00:00Z"),
      });
      const second = await getActivity(owner, workspaceId, first.next);
      expect(second.items).toHaveLength(2);
      expect(second.next).toBeNull();
      expect(
        [...first.items, ...second.items].map(({ id }) => id).sort(),
      ).toEqual(messages.map(({ id }) => id).sort());
      expect(await getActivity(owner, workspaceId, "malformed")).toEqual({
        items: [],
        next: null,
      });
      expect(await getActivity(owner, "invalid")).toEqual({
        items: [],
        next: null,
      });
      await fixture.docs.deleteDocumentForUser(owner, documentId);
    });
  },
);
