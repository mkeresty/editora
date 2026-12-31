import { eq, sql } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

import { workspaceFixture } from "@/lib/workspaces/test-fixture";
import { decryptField } from "./encryption";
import { document } from "./schema";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "encrypted PostgreSQL storage",
  () => {
    const fixture = workspaceFixture();

    it("stores ciphertext across the editable and historical copies, comments, profiles and invites", async () => {
      const { owner, workspaceId, db, docs } = fixture;
      const title = "Private title";
      const contentMd = "# Private draft";
      const draft = await docs.createDocument({
        userId: owner,
        workspaceId,
        title,
        contentMd,
      });
      await db
        .update(document)
        .set({ ydocState: "Private Yjs snapshot" })
        .where(eq(document.id, draft.id));
      const { createThreadForUser } = await import("@/lib/comments/server");
      await createThreadForUser(
        owner,
        draft.id,
        { quote: "Private draft", start: null, end: null },
        "Private message",
      );
      const { getOrCreateWorkspaceInvite } =
        await import("@/lib/workspaces/server");
      const invite = await getOrCreateWorkspaceInvite(owner, workspaceId);
      const [row] = await db.execute<Record<string, string>>(sql`
      select d.title, d.content_md, d.ydoc_state, v.title as old_title, v.content_md as old_content,
        t.quote, c.body, u.name, u.email, w.name as workspace, i.token
      from document d
      join document_version v on v.document_id = d.id
      join comment_thread t on t.document_id = d.id
      join comment_message c on c.thread_id = t.id
      join "user" u on u.id = d.created_by
      join workspace w on w.id = d.workspace_id
      join workspace_invite i on i.workspace_id = w.id
      where d.id = ${draft.id}`);
      for (const value of Object.values(row)) expect(value).toMatch(/^ed1:/);
      expect(row.old_title).not.toEqual(row.title);
      expect(row.old_content).not.toEqual(row.content_md);
      expect(decryptField("document.ydoc_state", row.ydoc_state)).toEqual(
        "Private Yjs snapshot",
      );
      expect(decryptField("workspace_invite.token", row.token)).toEqual(
        invite?.token,
      );
      expect(await docs.getDocumentForUser(owner, draft.id)).toMatchObject({
        title,
        contentMd,
      });
    });

    it("denies unauthenticated readiness and fails closed without a valid key", async () => {
      const { GET } = await import("@/app/api/collab/health/route");
      vi.stubEnv("COLLAB_API_SECRET", "health-test");
      const url = "http://localhost/api/collab/health";
      const authorized = new Request(url, {
        headers: { "x-collab-secret": "health-test" },
      });
      expect((await GET(new Request(url))).status).toBe(401);
      expect((await GET(authorized)).status).toBe(200);
      const original = process.env.CONTENT_ENCRYPTION_KEY;
      try {
        vi.stubEnv("CONTENT_ENCRYPTION_KEY", "");
        expect((await GET(authorized)).status).toBe(503);
      } finally {
        vi.stubEnv("CONTENT_ENCRYPTION_KEY", original);
      }
    });
  },
);
