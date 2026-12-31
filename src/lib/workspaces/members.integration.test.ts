import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import { workspace, workspaceMember } from "@/db/schema";
import { workspaceFixture } from "./test-fixture";

describe.skipIf(!process.env.TEST_DATABASE_URL)("workspace member management in PostgreSQL", () => {
  const fixture = workspaceFixture();
  const { owner, editor, viewer, newcomer, outsider, workspaceId } = fixture;
  let roster: typeof import("./members");
  let invites: typeof import("./server");
  let editorId: string;
  let ownerId: string;

  beforeAll(async () => {
    roster = await import("./members");
    invites = await import("./server");
    const list = await roster.listMembersForOwner(owner, workspaceId);
    const writer = list?.find((member) => member.name === editor);
    const admin = list?.find((member) => member.name === owner);
    if (!writer || !admin) throw new Error("Missing memberships");
    editorId = writer.id;
    ownerId = admin.id;
  });

  it("only shows and changes the roster for an owner", async () => {
    const list = await roster.listMembersForOwner(owner, workspaceId);
    expect(list).toHaveLength(3);
    expect(list?.[0]).toMatchObject({ id: ownerId, role: "owner", name: owner });
    for (const actor of [editor, viewer, outsider]) {
      expect(await roster.listMembersForOwner(actor, workspaceId)).toBeNull();
      expect(await roster.manageMemberForOwner(actor, workspaceId, editorId, { kind: "role", role: "viewer" })).toBe(false);
      expect(await roster.manageMemberForOwner(actor, workspaceId, editorId, { kind: "remove" })).toBe(false);
    }
  });

  it("protects every owner, foreign grants and invalid target roles", async () => {
    const [secondOwner] = await fixture.db
      .insert(workspaceMember)
      .values({ workspaceId, userId: newcomer, role: "owner" })
      .returning();
    const otherWorkspace = crypto.randomUUID();
    await fixture.db.insert(workspace).values({ id: otherWorkspace, name: "Other", slug: otherWorkspace, createdBy: owner });
    const [foreign] = await fixture.db
      .insert(workspaceMember)
      .values({ workspaceId: otherWorkspace, userId: viewer })
      .returning();
    for (const id of [ownerId, secondOwner.id, foreign.id, "bad-id"]) {
      expect(await roster.manageMemberForOwner(owner, workspaceId, id, { kind: "role", role: "member" })).toBe(false);
      expect(await roster.manageMemberForOwner(owner, workspaceId, id, { kind: "remove" })).toBe(false);
    }
    // @ts-expect-error Untrusted action payloads can still request an owner role.
    expect(await roster.manageMemberForOwner(owner, workspaceId, editorId, { kind: "role", role: "owner" })).toBe(false);
    await fixture.db.delete(workspaceMember).where(eq(workspaceMember.id, secondOwner.id));
  });

  it("applies role changes to subsequent reads and writes", async () => {
    const documentId = await fixture.newDocument();
    const change = (role: "viewer" | "member") =>
      roster.manageMemberForOwner(owner, workspaceId, editorId, { kind: "role", role });
    expect(await change("viewer")).toBe(true);
    expect(await fixture.docs.getDocumentForUser(editor, documentId)).toMatchObject({ role: "viewer" });
    const rename = () => fixture.docs.renameDocument({ userId: editor, documentId, title: "Updated" });
    await expect(rename()).rejects.toThrow(/write access denied/i);
    expect(await change("member")).toBe(true);
    await rename();
    expect(await fixture.docs.getDocumentForUser(editor, documentId)).toMatchObject({ role: "member", title: "Updated" });
  });

  it("removes access without letting an old dialog modify a rejoined member", async () => {
    const documentId = await fixture.newDocument();
    const invite = await invites.getOrCreateWorkspaceInvite(owner, workspaceId, "viewer");
    if (!invite) throw new Error("Missing invite");
    const remove = () => roster.manageMemberForOwner(owner, workspaceId, editorId, { kind: "remove" });
    expect(await remove()).toBe(true);
    expect(await fixture.docs.getDocumentForUser(editor, documentId)).toBeNull();
    await invites.redeemWorkspaceInvite(editor, invite.token);
    expect(await remove()).toBe(false);
    expect(await fixture.docs.getDocumentForUser(editor, documentId)).toMatchObject({ role: "viewer" });
  });
});
