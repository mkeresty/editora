import { describe, expect, it } from "vitest";
import { workspaceFixture } from "@/lib/workspaces/test-fixture";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "document title contention",
  () => {
    const fixture = workspaceFixture();
    const { owner, editor, viewer, outsider, newDocument } = fixture;

    it("atomically accepts one rename, permits a retry and protects the winner", async () => {
      const documentId = await newDocument();
      const original = { documentId, expectedTitle: "Draft" };
      const changes = [
        { ...original, userId: owner, title: "First" },
        { ...original, userId: editor, title: "Second" },
      ];
      const results = await Promise.all(
        changes.map((change) => fixture.docs.saveDocumentContent(change)),
      );
      const winner = changes[results.findIndex((result) => result.ok)];
      expect(results.filter((result) => result.ok)).toHaveLength(1);
      expect(results).toContainEqual({
        ok: false,
        error: "Title changed",
        currentTitle: winner.title,
      });
      expect(await fixture.docs.saveDocumentContent(winner)).toMatchObject({
        ok: true,
      });
      expect(
        await fixture.docs.saveDocumentContent({
          ...original,
          userId: editor,
          title: "Stale",
          contentMd: "Stale body",
        }),
      ).toMatchObject({ ok: false, currentTitle: winner.title });
      expect(
        await fixture.docs.getDocumentForUser(owner, documentId),
      ).toMatchObject({
        title: winner.title,
        contentMd: "",
      });
      expect(
        await fixture.docs.saveDocumentContent({
          documentId,
          userId: editor,
          expectedTitle: winner.title,
          title: "  Resolved ",
        }),
      ).toEqual({ ok: true, savedTitle: "Resolved" });
    });

    it("does not disclose the current title to an unauthorized writer", async () => {
      const documentId = await newDocument();
      for (const userId of [viewer, outsider]) {
        await expect(
          fixture.docs.saveDocumentContent({
            documentId,
            userId,
            expectedTitle: "Stale",
            title: "Overwritten",
          }),
        ).rejects.toThrow(/write access denied/i);
      }
    });
  },
);
