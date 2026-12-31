import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { documentGuest, workspaceMember } from "@/db/schema";
import { workspaceFixture } from "@/lib/workspaces/test-fixture";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "guest authorization in PostgreSQL",
  () => {
    const fixture = workspaceFixture();
    const { owner, editor, viewer, outsider, newcomer, workspaceId } = fixture;
    let guests: typeof import("./server");
    beforeAll(async () => {
      guests = await import("./server");
    });
    async function invite(documentId: string) {
      const result = await guests.manageGuests(owner, documentId, {
        kind: "invite",
      });
      return result!.invite!;
    }

    it("enforces owner scope, rejects stale invitations and atomically consumes one grant", async () => {
      const doc = await fixture.newDocument();
      const other = await fixture.newDocument();
      const stale = await invite(doc);
      const fresh = await invite(doc);
      const [saved] = await fixture.db
        .select()
        .from(documentGuest)
        .where(eq(documentGuest.id, fresh.id));
      expect(saved.tokenDigest).not.toContain(fresh.token);
      expect(await guests.acceptGuest(outsider, stale.token)).toBeNull();
      for (const actor of [editor, viewer, outsider]) {
        for (const kind of ["invite", "list", "remove"] as const) {
          expect(
            await guests.manageGuests(actor, doc, { kind, id: fresh.id }),
          ).toBeNull();
        }
      }
      expect(await guests.acceptGuest(editor, fresh.token)).toBeNull();
      const ids = await Promise.all(
        [outsider, newcomer].map((actor) =>
          guests.acceptGuest(actor, fresh.token),
        ),
      );
      expect(ids.filter(Boolean)).toEqual([fresh.id]);
      const [accepted, denied] = ids[0]
        ? [outsider, newcomer]
        : [newcomer, outsider];
      expect(await guests.readGuest(denied, fresh.id)).toBeNull();
      expect(await guests.acceptGuest(denied, fresh.token)).toBeNull();
      await guests.manageGuests(owner, other, { kind: "remove", id: fresh.id });
      expect(await guests.readGuest(accepted, fresh.id)).toEqual({
        title: "Draft",
        contentMd: "",
      });
      expect(await guests.readGuest(accepted, other)).toBeNull();
      expect(await fixture.docs.getDocumentRole(accepted, doc)).toBeNull();
      expect(await fixture.docs.getDocumentForUser(accepted, doc)).toBeNull();
      expect(await fixture.docs.listRecentDocuments(accepted)).toEqual([]);
      const { listThreadsForUser, listMentionCandidatesForUser } =
        await import("@/lib/comments/server");
      expect(await listThreadsForUser(accepted, doc)).toBeNull();
      expect(await listMentionCandidatesForUser(accepted, doc)).toEqual([]);
      const { listVersionsForUser } = await import("@/lib/history/server");
      expect(await listVersionsForUser(accepted, doc)).toBeNull();
      await expect(
        fixture.docs.renameDocument({
          userId: accepted,
          documentId: doc,
          title: "Denied",
        }),
      ).rejects.toThrow();
      await guests.manageGuests(owner, doc, { kind: "remove", id: fresh.id });
      expect(await guests.readGuest(accepted, fresh.id)).toBeNull();
    });

    it("expires unclaimed links and removes previous guest rights on workspace removal", async () => {
      const doc = await fixture.newDocument();
      const stale = await invite(doc);
      await fixture.db
        .update(documentGuest)
        .set({ createdAt: new Date(0) })
        .where(eq(documentGuest.id, stale.id));
      expect(await guests.acceptGuest(outsider, stale.token)).toBeNull();
      const grant = await invite(doc);
      expect(await guests.acceptGuest(outsider, grant.token)).toBe(grant.id);
      const second = await invite(doc);
      expect(await guests.acceptGuest(outsider, second.token)).toBe(grant.id);
      expect(await guests.acceptGuest(newcomer, second.token)).toBeNull();
      const [member] = await fixture.db
        .insert(workspaceMember)
        .values({ userId: outsider, workspaceId, role: "viewer" })
        .returning();
      const { manageMemberForOwner } = await import("@/lib/workspaces/members");
      expect(
        await manageMemberForOwner(owner, workspaceId, member.id, {
          kind: "remove",
        }),
      ).toBe(true);
      expect(await guests.readGuest(outsider, grant.id)).toBeNull();
    });
  },
);
