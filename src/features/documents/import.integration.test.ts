import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { documentVersion } from "@/db/schema";
import { workspaceFixture } from "@/lib/workspaces/test-fixture";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "Markdown import in PostgreSQL",
  () => {
    const fixture = workspaceFixture();
    const { owner, editor, viewer, outsider, workspaceId } = fixture;

    it("creates distinct documents for identical filenames and attributes the original text", async () => {
      const title = "Duplicate";
      const contentMd = "# Title\r\n\r\nOwned by **Anne**.  \r\n";
      const first = await fixture.docs.createDocument({
        userId: editor,
        workspaceId,
        title,
        contentMd,
      });
      const second = await fixture.docs.createDocument({
        userId: owner,
        workspaceId,
        title,
        contentMd: "",
      });
      expect(second.id).not.toBe(first.id);
      expect(
        await fixture.docs.getDocumentForUser(viewer, first.id),
      ).toMatchObject({ title, contentMd });
      for (const doc of [first, second]) {
        const versions = await fixture.db
          .select()
          .from(documentVersion)
          .where(eq(documentVersion.documentId, doc.id));
        expect(versions).toMatchObject([
          {
            versionNumber: 1,
            createdBy: doc.createdBy,
            contentMd: doc.contentMd,
            title,
          },
        ]);
        expect(doc.ydocState).toBeNull();
      }
    });

    it("denies imports by viewers and nonmembers", async () => {
      for (const userId of [viewer, outsider]) {
        await expect(
          fixture.docs.createDocument({
            userId,
            workspaceId,
            title: "Denied",
            contentMd: "No access",
          }),
        ).rejects.toThrow("Write access denied");
      }
      const { documents } = await fixture.docs.listWorkspaceTree(
        owner,
        workspaceId,
      );
      expect(documents.some((doc) => doc.title === "Denied")).toBe(false);
    });
  },
);
