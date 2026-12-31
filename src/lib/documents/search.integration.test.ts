import { beforeAll, describe, expect, it } from "vitest";

import { document, workspace, workspaceMember } from "@/db/schema";
import { workspaceFixture } from "@/lib/workspaces/test-fixture";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "workspace search in PostgreSQL",
  () => {
    const fixture = workspaceFixture();
    const { owner, viewer, outsider, workspaceId } = fixture;
    let search: typeof import("./search-server").searchDocuments;

    beforeAll(async () => {
      search = (await import("./search-server")).searchDocuments;
    });

    it("matches literals, limits excerpts, and scopes even a multi-workspace member", async () => {
      const other = crypto.randomUUID();
      await fixture.db.insert(workspace).values({
        id: other,
        name: "Other",
        slug: other,
        createdBy: owner,
      });
      await fixture.db
        .insert(workspaceMember)
        .values({ workspaceId: other, userId: viewer, role: "viewer" });
      await fixture.db.insert(document).values([
        {
          workspaceId,
          title: "Reference",
          createdBy: owner,
          updatedBy: owner,
          contentMd: "x".repeat(200) + " Literal_12% " + "y".repeat(400),
        },
        {
          workspaceId: other,
          title: "Literal_12%",
          createdBy: owner,
          updatedBy: owner,
        },
      ]);

      const hits = await search(viewer, workspaceId, "LITERAL_12%");
      expect(hits).toHaveLength(1);
      expect(hits[0].title).toBe("Reference");
      expect(hits[0].excerpt).toContain("Literal_12%");
      expect(hits[0].excerpt?.length).toBeLessThanOrEqual(196);
      expect(hits[0]).not.toHaveProperty("contentMd");
      expect(await search(viewer, workspaceId, "%_")).toEqual([]);
      expect(await search(outsider, workspaceId, "literal")).toEqual([]);
      expect(await search(viewer, other, "literaL")).toMatchObject([
        { title: "Literal_12%", excerpt: null },
      ]);
    });

    it("prioritizes title matches and returns at most twenty documents", async () => {
      await fixture.db.insert(document).values(
        Array.from({ length: 23 }, (_, i) => ({
          workspaceId,
          title: i === 0 ? "Albatross" : "Draft",
          contentMd: "An albatross",
          createdBy: owner,
          updatedBy: owner,
        })),
      );
      const hits = await search(owner, workspaceId, "albatross");
      expect(hits).toHaveLength(20);
      expect(hits[0].title).toBe("Albatross");
    });
  },
);
