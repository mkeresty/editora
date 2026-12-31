import { eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { documentVersion, user, workspace, workspaceMember } from "@/db/schema";

const testUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!testUrl)("document history in PostgreSQL", () => {
  let database: typeof import("@/db");
  let docs: typeof import("@/lib/documents/server");
  let history: typeof import("./server");
  const owner = crypto.randomUUID();
  const editor = crypto.randomUUID();
  const viewer = crypto.randomUUID();
  const outsider = crypto.randomUUID();
  const ids = [owner, editor, viewer, outsider];
  const workspaceId = crypto.randomUUID();

  beforeAll(async () => {
    if (!testUrl || !["localhost", "127.0.0.1", "[::1]"].includes(new URL(testUrl).hostname)) {
      throw new Error("TEST_DATABASE_URL must point at local PostgreSQL");
    }
    vi.stubEnv("DATABASE_URL", testUrl);
    vi.stubEnv("NEXT_PUBLIC_COLLAB_HOST", "");
    database = await import("@/db");
    docs = await import("@/lib/documents/server");
    history = await import("./server");
    const { db } = database;
    await db
      .insert(user)
      .values(ids.map((id) => ({ id, name: id, email: id + "@example.com" })));
    await db
      .insert(workspace)
      .values({ id: workspaceId, name: "History", slug: workspaceId, createdBy: owner });
    await db.insert(workspaceMember).values([
      { userId: owner, workspaceId, role: "owner" },
      { userId: editor, workspaceId, role: "member" },
      { userId: viewer, workspaceId, role: "viewer" },
    ]);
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

  async function newDocument() {
    return (await docs.createDocument({ userId: owner, workspaceId, title: "Draft" })).id;
  }

  it("captures the first real draft, throttles autosaves and attributes later changes", async () => {
    const documentId = await newDocument();
    const target = { userId: editor, documentId };
    await docs.saveDocumentContent({ ...target, contentMd: " " });
    expect(await history.listVersionsForUser(viewer, documentId)).toEqual({
      versions: [],
      hasMore: false,
    });
    await docs.saveDocumentContent({ ...target, contentMd: "# First" });
    await docs.saveDocumentContent({ ...target, contentMd: "# Second" });
    const first = await history.listVersionsForUser(viewer, documentId);
    expect(first?.versions).toHaveLength(1);
    expect(first?.versions[0]).toMatchObject({
      versionNumber: 1,
      authorName: editor,
      title: "Draft",
    });
    expect(first?.versions[0]).not.toHaveProperty("contentMd");
    const versionId = first?.versions[0].id;
    if (!versionId) throw new Error("Missing snapshot");
    expect(await history.getVersionForUser(viewer, documentId, versionId)).toMatchObject({
      contentMd: "# First",
    });

    await database.db
      .update(documentVersion)
      .set({ createdAt: sql`now() - interval '6 minutes'` })
      .where(eq(documentVersion.id, versionId));
    await docs.saveDocumentContent({ ...target, userId: owner, contentMd: "# Third" });
    const next = await history.listVersionsForUser(viewer, documentId);
    expect(next?.versions).toHaveLength(2);
    expect(next?.versions[0]).toMatchObject({ versionNumber: 2, authorName: owner });
    expect(await history.createCheckpointForUser(editor, documentId)).toEqual({
      ok: true,
      versionNumber: 2,
    });
  });

  it("verifies durable state under lock and deduplicates concurrent pre-restore checkpoints", async () => {
    const documentId = await newDocument();
    const target = { userId: editor, documentId };
    await docs.saveDocumentContent({ ...target, contentMd: "Initial" });
    await docs.saveDocumentContent({ ...target, contentMd: "Current" });
    const expected = { title: "Draft", contentMd: "Current" };
    for (const stale of [
      { ...expected, title: "old" },
      { ...expected, contentMd: "old" },
    ]) {
      expect(await history.createCheckpointForUser(editor, documentId, stale)).toMatchObject({
        ok: false,
      });
    }
    expect((await history.listVersionsForUser(editor, documentId))?.versions).toHaveLength(1);
    const checkpoints = await Promise.all(
      Array.from({ length: 8 }, () =>
        history.createCheckpointForUser(editor, documentId, expected),
      ),
    );
    for (const checkpoint of checkpoints)
      expect(checkpoint).toEqual({ ok: true, versionNumber: 2 });
    const list = await history.listVersionsForUser(owner, documentId);
    expect(list?.versions.map((version) => version.versionNumber)).toEqual([2, 1]);
    const versionId = list?.versions[0].id;
    if (!versionId) throw new Error("Missing checkpoint");
    expect(await history.getVersionForUser(owner, documentId, versionId)).toMatchObject(
      expected,
    );
    expect(await docs.getDocumentForUser(owner, documentId)).toMatchObject(expected);
  });

  it("authorizes every list, detail and checkpoint request against the specified document", async () => {
    const documentId = await newDocument();
    await history.createCheckpointForUser(owner, documentId);
    const list = await history.listVersionsForUser(viewer, documentId);
    const versionId = list?.versions[0].id;
    if (!versionId) throw new Error("Missing checkpoint");
    expect(await history.listVersionsForUser(outsider, documentId)).toBeNull();
    expect(await history.getVersionForUser(outsider, documentId, versionId)).toBeNull();
    expect(await history.getVersionForUser(viewer, await newDocument(), versionId)).toBeNull();
    expect(await history.getVersionForUser(viewer, documentId, "invalid")).toBeNull();
    for (const userId of [outsider, viewer]) {
      await expect(history.createCheckpointForUser(userId, documentId)).rejects.toThrow(
        /write access denied/i,
      );
    }
  });

  it("pages summaries by exclusive version number and validates cursors", async () => {
    const documentId = await newDocument();
    await database.db.insert(documentVersion).values(
      Array.from({ length: 32 }, (_, i) => ({
        documentId,
        versionNumber: i + 1,
        title: "Draft",
        contentMd: String(i),
        createdBy: editor,
      })),
    );
    const first = await history.listVersionsForUser(viewer, documentId);
    expect(first?.versions).toHaveLength(30);
    expect(first?.versions[0].versionNumber).toBe(32);
    expect(first?.hasMore).toBe(true);
    const last = await history.listVersionsForUser(viewer, documentId, 3);
    expect(last?.versions.map((version) => version.versionNumber)).toEqual([2, 1]);
    expect(last?.hasMore).toBe(false);
    expect(await history.listVersionsForUser(viewer, documentId, 1)).toEqual({
      versions: [],
      hasMore: false,
    });
    for (const value of [-1, 0, 1.2, Infinity, 2147483648]) {
      expect(await history.listVersionsForUser(viewer, documentId, value)).toBeNull();
    }
  });
});
