import { randomBytes } from "node:crypto";
import { inArray } from "drizzle-orm";
import { afterAll, beforeAll, vi } from "vitest";

import { user, workspace, workspaceMember } from "@/db/schema";

// Run only against a migrated, explicitly selected local database. In
// particular, never fall back to DATABASE_URL from a developer's .env.local.
export function workspaceFixture() {
  const owner = crypto.randomUUID();
  const editor = crypto.randomUUID();
  const viewer = crypto.randomUUID();
  const outsider = crypto.randomUUID();
  const newcomer = crypto.randomUUID();
  const ids = [owner, editor, viewer, outsider, newcomer];
  const workspaceId = crypto.randomUUID();
  let database: typeof import("@/db");
  let docs: typeof import("@/lib/documents/server");

  beforeAll(async () => {
    const url = process.env.TEST_DATABASE_URL;
    if (!url || !["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname)) {
      throw new Error("TEST_DATABASE_URL must point at local PostgreSQL");
    }
    vi.stubEnv("DATABASE_URL", url);
    vi.stubEnv("CONTENT_ENCRYPTION_KEY", randomBytes(32).toString("base64"));
    vi.stubEnv("NEXT_PUBLIC_COLLAB_HOST", "");
    database = await import("@/db");
    docs = await import("@/lib/documents/server");
    const { db } = database;
    await db
      .insert(user)
      .values(ids.map((id) => ({ id, name: id, email: id + "@example.com" })));
    await db.insert(workspace).values({
      id: workspaceId,
      name: "Test workspace",
      slug: workspaceId,
      createdBy: owner,
    });
    await db.insert(workspaceMember).values([
      { userId: owner, workspaceId, role: "owner" },
      { userId: editor, workspaceId, role: "member" },
      { userId: viewer, workspaceId, role: "viewer" },
    ]);
  });

  afterAll(async () => {
    try {
      if (database) await database.db.delete(user).where(inArray(user.id, ids));
    } finally {
      vi.unstubAllEnvs();
      if (database) await database.conn.end();
    }
  });

  return {
    owner,
    editor,
    viewer,
    outsider,
    newcomer,
    workspaceId,
    get db() {
      return database.db;
    },
    get docs() {
      return docs;
    },
    async newDocument() {
      return (await docs.createDocument({ userId: owner, workspaceId, title: "Draft" })).id;
    },
  };
}
