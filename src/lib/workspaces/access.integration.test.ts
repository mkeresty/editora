import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { document, user, workspace, workspaceInvite, workspaceMember } from "@/db/schema";

const testUrl = process.env.TEST_DATABASE_URL;

// Run against a migrated local PostgreSQL database. Never fall back to the app's
// DATABASE_URL: a developer's normal .env.local can point at a hosted branch.
describe.skipIf(!testUrl)("workspace authorization in PostgreSQL", () => {
  let database: typeof import("@/db");
  let docs: typeof import("@/lib/documents/server");
  let invites: typeof import("./server");
  const owner = crypto.randomUUID();
  const editor = crypto.randomUUID();
  const viewer = crypto.randomUUID();
  const outsider = crypto.randomUUID();
  const newcomer = crypto.randomUUID();
  const ids = [owner, editor, viewer, outsider, newcomer];
  const workspaceId = crypto.randomUUID();
  const otherWorkspaceId = crypto.randomUUID();
  let folderId: string;
  let otherFolderId: string;
  let documentId: string;

  beforeAll(async () => {
    if (!testUrl || !["localhost", "127.0.0.1", "[::1]"].includes(new URL(testUrl).hostname)) {
      throw new Error("TEST_DATABASE_URL must point at local PostgreSQL");
    }
    vi.stubEnv("DATABASE_URL", testUrl);
    vi.stubEnv("NEXT_PUBLIC_COLLAB_HOST", "");
    database = await import("@/db");
    docs = await import("@/lib/documents/server");
    invites = await import("./server");
    const { db } = database;
    await db
      .insert(user)
      .values(ids.map((id) => ({ id, name: id, email: id + "@example.com" })));
    await db.insert(workspace).values(
      [workspaceId, otherWorkspaceId].map((id) => ({
        id,
        name: "Test workspace",
        slug: id,
        createdBy: owner,
      })),
    );
    await db.insert(workspaceMember).values([
      { userId: owner, workspaceId, role: "owner" },
      { userId: owner, workspaceId: otherWorkspaceId, role: "owner" },
      { userId: editor, workspaceId, role: "member" },
      { userId: viewer, workspaceId, role: "viewer" },
    ]);
    folderId = (await docs.createFolder({ userId: owner, workspaceId, name: "Notes" })).id;
    otherFolderId = (
      await docs.createFolder({ userId: owner, workspaceId: otherWorkspaceId, name: "Private" })
    ).id;
    documentId = (await docs.createDocument({ userId: editor, workspaceId, folderId })).id;
  });

  afterAll(async () => {
    try {
      if (database) {
        await database.db.delete(user).where(inArray(user.id, ids));
        await database.conn.end();
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("reads only member workspaces and handles malformed IDs", async () => {
    expect(await docs.getDocumentForUser(viewer, documentId)).toMatchObject({
      role: "viewer",
      folderName: "Notes",
    });
    expect(await docs.getDocumentWorkspaceId(editor, documentId)).toBe(workspaceId);
    expect(await docs.getDocumentWorkspaceId(outsider, documentId)).toBeNull();
    expect(await docs.getDocumentForUser(outsider, documentId)).toBeNull();
    expect(await docs.getDocumentForUser(owner, "bad-id")).toBeNull();
    expect(await docs.listRecentDocuments(viewer, 5, otherWorkspaceId)).toEqual([]);
    await expect(docs.listWorkspaceTree(outsider, workspaceId)).rejects.toThrow(
      /not a member/i,
    );
    await expect(docs.deleteDocumentForUser(owner, "invalid")).rejects.toThrow(
      /invalid target/i,
    );
  });

  it.each(["viewer", "outsider"])(
    "denies every %s write, including folder changes",
    async (role) => {
      const userId = role === "viewer" ? viewer : outsider;
      const doc = { userId, documentId };
      const target = { userId, folderId };
      for (const write of [
        () => docs.createDocument({ userId, workspaceId }),
        () => docs.createFolder({ userId, workspaceId, name: "Denied" }),
        () => docs.saveDocumentContent({ ...doc, contentMd: "Denied" }),
        () => docs.renameDocument({ ...doc, title: "Denied" }),
        () => docs.moveDocumentToFolder({ ...doc, folderId: null }),
        () => docs.duplicateDocument(userId, documentId),
        () => docs.renameFolderForUser({ ...target, name: "Denied" }),
        () => docs.deleteFolderForUser(userId, folderId),
        () => docs.deleteDocumentForUser(userId, documentId),
      ]) {
        await expect(write()).rejects.toThrow(/write access denied/i);
      }
    },
  );

  it("blocks cross-workspace folder placement even for a shared owner", async () => {
    const input = { userId: owner, folderId: otherFolderId };
    await expect(docs.moveDocumentToFolder({ ...input, documentId })).rejects.toThrow(
      /folder not found/i,
    );
    await expect(docs.createDocument({ ...input, workspaceId })).rejects.toThrow(
      /folder not found/i,
    );
    expect(await docs.getDocumentForUser(owner, documentId)).toMatchObject({ folderId });
  });

  it("keeps titles independent, clears stale solo snapshots, and refuses live body writes", async () => {
    const { db } = database;
    const target = { userId: editor, documentId };
    await db.update(document).set({ ydocState: "previous" }).where(eq(document.id, documentId));
    vi.stubEnv("NEXT_PUBLIC_COLLAB_HOST", "localhost:1999");
    try {
      await docs.renameDocument({ ...target, title: "Live title" });
      await expect(
        docs.saveDocumentContent({ ...target, contentMd: "Stale edit" }),
      ).rejects.toThrow(/live room/);
      const [row] = await db.select().from(document).where(eq(document.id, documentId));
      expect(row).toMatchObject({ title: "Live title", ydocState: "previous", contentMd: "" });
    } finally {
      vi.stubEnv("NEXT_PUBLIC_COLLAB_HOST", "");
    }
    await docs.saveDocumentContent({ ...target, contentMd: "Solo" });
    const [saved] = await db.select().from(document).where(eq(document.id, documentId));
    expect(saved).toMatchObject({ ydocState: null, contentMd: "Solo", updatedBy: editor });
  });

  it("only permits owners to manage links, and never grants ownership", async () => {
    for (const userId of [outsider, editor, viewer]) {
      expect(await invites.getOrCreateWorkspaceInvite(userId, workspaceId)).toBeNull();
      expect(await invites.regenerateWorkspaceInvite(userId, workspaceId)).toBeNull();
    }
    // @ts-expect-error Server actions must also validate runtime arguments.
    expect(await invites.getOrCreateWorkspaceInvite(owner, workspaceId, "owner")).toBeNull();
    expect(await invites.getOrCreateWorkspaceInvite(owner, "bad-id")).toBeNull();
  });

  it("serializes first access, rotates only the chosen role, and preserves memberships", async () => {
    const links = await Promise.all(
      Array.from({ length: 8 }, () =>
        invites.getOrCreateWorkspaceInvite(owner, workspaceId, "viewer"),
      ),
    );
    expect(new Set(links.map((link) => link?.token)).size).toBe(1);
    const view = links[0];
    const edit = await invites.getOrCreateWorkspaceInvite(owner, workspaceId);
    if (!view || !edit) throw new Error("Missing link");
    expect(view.token).not.toBe(edit.token);
    expect(await invites.getInvitePreview(view.token)).toMatchObject({
      workspaceId,
      role: "viewer",
    });
    expect(await invites.getInvitePreview(edit.token)).toMatchObject({
      workspaceId,
      role: "member",
    });
    const joins = await Promise.all(
      Array.from({ length: 4 }, () => invites.redeemWorkspaceInvite(newcomer, view.token)),
    );
    expect(joins.filter((join) => join.ok && !join.alreadyMember)).toHaveLength(1);
    expect(await invites.redeemWorkspaceInvite(newcomer, edit.token)).toMatchObject({
      alreadyMember: true,
    });
    expect(await docs.getDocumentForUser(newcomer, documentId)).toMatchObject({
      role: "viewer",
    });
    expect(await invites.redeemWorkspaceInvite(owner, view.token)).toMatchObject({
      alreadyMember: true,
    });
    expect(await docs.getDocumentForUser(owner, documentId)).toMatchObject({ role: "owner" });

    // Earlier deployments could create duplicate links. Explicitly rotating
    // that role invalidates all of them while keeping the other link intact.
    const duplicate = crypto.randomUUID().replaceAll("-", "").slice(0, 22);
    await database.db
      .insert(workspaceInvite)
      .values({ workspaceId, role: "viewer", token: duplicate, createdBy: owner });
    const fresh = await invites.regenerateWorkspaceInvite(owner, workspaceId, "viewer");
    expect(fresh?.token).not.toBe(view.token);
    for (const token of [view.token, duplicate]) {
      expect(await invites.redeemWorkspaceInvite(outsider, token)).toEqual({
        ok: false,
        error: "not_found",
      });
    }
    expect(await invites.getInvitePreview(edit.token)).toMatchObject({
      workspaceId,
      role: "member",
    });
    expect(await docs.getDocumentForUser(newcomer, documentId)).toMatchObject({
      role: "viewer",
    });
  });
});
