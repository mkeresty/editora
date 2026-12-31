import { protectedText } from "./encryption";
import { relations, sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * Application profiles. Neon Auth owns passwords, sessions, and accounts in
 * its `neon_auth` schema. This table keeps the app's stable profile ids and
 * bridges existing local users to their managed Neon Auth identity.
 */
export const user = pgTable("user", {
  id: text("id").primaryKey(),
  authUserId: text("auth_user_id").unique(),
  name: protectedText("user", "name").notNull(),
  email: protectedText("user", "email").notNull().unique(),
  emailLookup: text("email_lookup").generatedAlwaysAs(
    sql`case when left("email", 4) = 'ed1:' then split_part("email", ':', 2) end`,
  ).unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: protectedText("user", "image"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    token: protectedText("session", "token").notNull().unique(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    ipAddress: protectedText("session", "ip_address"),
    userAgent: protectedText("session", "user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [index("session_user_id_idx").on(table.userId)],
);

export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    issuer: text("issuer").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: protectedText("account", "access_token"),
    refreshToken: protectedText("account", "refresh_token"),
    idToken: protectedText("account", "id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
    scope: text("scope"),
    password: protectedText("account", "password"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("account_issuer_account_id_unique").on(table.issuer, table.accountId),
    index("account_user_id_idx").on(table.userId),
  ],
);

export const verification = pgTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: protectedText("verification", "identifier").notNull(),
    value: protectedText("verification", "value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("verification_identifier_idx").on(table.identifier)],
);

/* ------------------------------------------------------------------ */
/* Domain                                                              */
/* ------------------------------------------------------------------ */

export const workspaceRole = pgEnum("workspace_role", ["owner", "member", "viewer"]);

export const workspace = pgTable(
  "workspace",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: protectedText("workspace", "name").notNull(),
    slug: protectedText("workspace", "slug").notNull(),
    slugLookup: text("slug_lookup").generatedAlwaysAs(
      sql`case when left("slug", 4) = 'ed1:' then split_part("slug", ':', 2) end`,
    ).unique(),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("workspace_slug_unique").on(table.slug)],
);

export const workspaceMember = pgTable(
  "workspace_member",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: workspaceRole("role").notNull().default("member"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("workspace_member_unique").on(table.workspaceId, table.userId),
    index("workspace_member_user_idx").on(table.userId),
  ],
);

/**
 * Multi-use join links are managed by workspace owners. Link creation and
 * rotation lock the workspace row to serialize requests for each role.
 * Rotating a link revokes outstanding URLs, preserving existing memberships.
 */
export const workspaceInvite = pgTable(
  "workspace_invite",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    token: protectedText("workspace_invite", "token").notNull().unique(),
    tokenLookup: text("token_lookup").generatedAlwaysAs(
      sql`case when left("token", 4) = 'ed1:' then split_part("token", ':', 2) end`,
    ).unique(),
    role: workspaceRole("role").notNull().default("member"),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("workspace_invite_workspace_idx").on(table.workspaceId)],
);

export const folder = pgTable(
  "folder",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    parentFolderId: uuid("parent_folder_id"),
    name: protectedText("folder", "name").notNull(),
    githubDirectory: protectedText("folder", "github_directory"),
    githubSync: protectedText("folder", "github_sync"),
    position: integer("position").notNull().default(0),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("folder_workspace_idx").on(table.workspaceId)],
);

export const document = pgTable(
  "document",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    folderId: uuid("folder_id").references(() => folder.id, { onDelete: "set null" }),
    title: protectedText("document", "title").notNull().$defaultFn(() => "Untitled"),
    /** Canonical, portable Markdown. Source of truth at rest. */
    contentMd: protectedText("document", "content_md").notNull().$defaultFn(() => ""),
    /** Base64-encoded Yjs update for fast collaboration resume. Optimization only. */
    ydocState: protectedText("document", "ydoc_state"),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    updatedBy: text("updated_by")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    index("document_workspace_idx").on(table.workspaceId),
    index("document_updated_at_idx").on(table.updatedAt),
  ],
);

/** One immutable import base per document. Repository credentials never enter this table. */
export const githubSource = pgTable("github_source", {
  id: uuid("id").primaryKey().defaultRandom(),
  documentId: uuid("document_id").notNull().unique()
    .references(() => document.id, { onDelete: "cascade" }),
  // Authenticated JSON tuple of workspace ID, repository ID, branch and path.
  identity: protectedText("github_source", "identity").notNull(),
  identityLookup: text("identity_lookup").generatedAlwaysAs(
    sql`case when left("identity", 4) = 'ed1:' then split_part("identity", ':', 2) end`,
  ).unique(),
  repository: protectedText("github_source", "repository").notNull(),
  commitSha: protectedText("github_source", "commit_sha").notNull(),
  blobSha: protectedText("github_source", "blob_sha").notNull(),
});

export const documentVersion = pgTable(
  "document_version",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => document.id, { onDelete: "cascade" }),
    versionNumber: integer("version_number").notNull(),
    title: protectedText("document_version", "title").notNull(),
    contentMd: protectedText("document_version", "content_md").notNull(),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("document_version_number_unique").on(table.documentId, table.versionNumber),
  ],
);

/** A quote remains readable when its original Yjs selection no longer exists. */
export const commentThread = pgTable(
  "comment_thread",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => document.id, { onDelete: "cascade" }),
    quote: protectedText("comment_thread", "quote").notNull(),
    start: protectedText("comment_thread", "start_position"),
    end: protectedText("comment_thread", "end_position"),
    suggestion: protectedText("comment_thread", "suggestion"),
    decision: text("decision", { enum: ["approved", "dismissed"] }),
    resolved: boolean("resolved").notNull().default(false),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("comment_thread_document_idx").on(table.documentId, table.createdAt),
    check("comment_thread_anchor_pair", sql`(${table.start} IS NULL) = (${table.end} IS NULL)`),
    check(
      "comment_thread_suggestion_state",
      sql`(${table.decision} IS NULL OR (${table.suggestion} IS NOT NULL AND ${table.decision} IN ('approved', 'dismissed')))
          AND (${table.suggestion} IS NULL OR ${table.resolved} = (${table.decision} IS NOT NULL))`,
    ),
  ],
);

export const commentMessage = pgTable(
  "comment_message",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    threadId: uuid("thread_id")
      .notNull()
      .references(() => commentThread.id, { onDelete: "cascade" }),
    body: protectedText("comment_message", "body").notNull(),
    /** One explicit in-app mention per message, delivered atomically. */
    mentionedUserId: text("mentioned_user_id").references(() => user.id, { onDelete: "set null" }),
    mentionReadAt: timestamp("mention_read_at", { withTimezone: true }),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (table) => [
    index("comment_message_thread_idx").on(table.threadId, table.createdAt),
    index("comment_message_recipient_idx").on(table.mentionedUserId, table.createdAt),
  ],
);

/* ------------------------------------------------------------------ */
/* Relations                                                           */
/* ------------------------------------------------------------------ */

export const workspaceRelations = relations(workspace, ({ many }) => ({
  members: many(workspaceMember),
  folders: many(folder),
  documents: many(document),
}));

export const workspaceMemberRelations = relations(workspaceMember, ({ one }) => ({
  workspace: one(workspace, {
    fields: [workspaceMember.workspaceId],
    references: [workspace.id],
  }),
  user: one(user, { fields: [workspaceMember.userId], references: [user.id] }),
}));

export const folderRelations = relations(folder, ({ one, many }) => ({
  workspace: one(workspace, { fields: [folder.workspaceId], references: [workspace.id] }),
  documents: many(document),
}));

export const documentRelations = relations(document, ({ one, many }) => ({
  workspace: one(workspace, { fields: [document.workspaceId], references: [workspace.id] }),
  folder: one(folder, { fields: [document.folderId], references: [folder.id] }),
  versions: many(documentVersion),
  threads: many(commentThread),
}));

export const documentVersionRelations = relations(documentVersion, ({ one }) => ({
  document: one(document, { fields: [documentVersion.documentId], references: [document.id] }),
}));

export const commentThreadRelations = relations(commentThread, ({ one, many }) => ({
  document: one(document, { fields: [commentThread.documentId], references: [document.id] }),
  messages: many(commentMessage),
}));

export const commentMessageRelations = relations(commentMessage, ({ one }) => ({
  thread: one(commentThread, { fields: [commentMessage.threadId], references: [commentThread.id] }),
}));

/* ------------------------------------------------------------------ */
/* Inferred types                                                      */
/* ------------------------------------------------------------------ */

export type User = typeof user.$inferSelect;
export type Workspace = typeof workspace.$inferSelect;
export type WorkspaceRole = (typeof workspaceRole.enumValues)[number];
export type Folder = typeof folder.$inferSelect;
export type Document = typeof document.$inferSelect;
export type DocumentVersion = typeof documentVersion.$inferSelect;

/** A one-time invitation becomes an identity-bound read grant on acceptance. */
export const documentGuest = pgTable(
  "document_guest",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    documentId: uuid("document_id").notNull()
      .references(() => document.id, { onDelete: "cascade" }),
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
    tokenDigest: text("token_digest").unique(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("guest_document_user").on(table.documentId, table.userId),
    uniqueIndex("guest_document_pending").on(table.documentId).where(sql`${table.userId} is null`),
    check("guest_invitation_or_grant", sql`(${table.userId} is null) <> (${table.tokenDigest} is null)`),
  ],
);

// One anonymous total per UTC day. There is no event log or visitor key.
export const demoEdits = pgTable("demo_edits", {
  day: date("day").primaryKey(),
  visits: integer("visits").notNull(),
});
