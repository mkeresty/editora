import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import { customType } from "drizzle-orm/pg-core";

// Shared with the offline backfill. These are physical table and column names.
// Foreign keys, timestamps, membership roles and workflow flags stay queryable.
export const protectedColumns: Record<string, readonly string[]> = {
  user: ["name", "email", "image"],
  session: ["token", "ip_address", "user_agent"],
  account: ["access_token", "refresh_token", "id_token", "password"],
  verification: ["identifier", "value"],
  workspace: ["name", "slug"],
  workspace_invite: ["token"],
  folder: ["name", "github_directory", "github_sync"],
  document: ["title", "content_md", "ydoc_state"],
  document_version: ["title", "content_md"],
  comment_thread: ["quote", "start_position", "end_position", "suggestion"],
  comment_message: ["body"],
  github_source: ["identity", "repository", "commit_sha", "blob_sha"],
};

const indexed = new Set([
  "user.email",
  "workspace.slug",
  "workspace_invite.token",
  "github_source.identity",
]);

function master(value = process.env.CONTENT_ENCRYPTION_KEY) {
  const bytes = Buffer.from(value ?? "", "base64");
  if (bytes.length !== 32 || bytes.toString("base64") !== value) {
    throw new Error(
      "CONTENT_ENCRYPTION_KEY must be 32 random bytes in standard base64.",
    );
  }
  return bytes;
}

export function assertContentKey(key?: string) {
  master(key);
}

function keyFor(purpose: string, key?: string) {
  return Buffer.from(
    hkdfSync("sha256", master(key), "editora:ed1", purpose, 32),
  );
}

// Exact lookup only. Never build a plaintext search index for hosted drafts.
export function lookupDigest(field: string, value: string, key?: string) {
  if (!indexed.has(field)) throw new Error("This field has no lookup index.");
  return createHmac("sha256", keyFor("lookup:" + field, key))
    .update(value, "utf8")
    .digest("base64url");
}

// The authenticated header contains an optional keyed lookup digest. The
// field name binds each value to its schema purpose, including during rekey.
export function encryptField(field: string, value: string): string {
  const digest = indexed.has(field) ? lookupDigest(field, value) : "";
  const header = "ed1:" + digest + ":";
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFor("content"), iv);
  cipher.setAAD(Buffer.from(field + "\0" + header));
  const ciphertext = Buffer.concat([
    cipher.update(value, "utf8"),
    cipher.final(),
  ]);
  return (
    header +
    Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64url")
  );
}

export function decryptField(
  field: string,
  value: string,
  key?: string,
): string {
  const [version, digest, encoded, extra] = value.split(":");
  if (
    version !== "ed1" ||
    !encoded ||
    extra !== undefined ||
    (indexed.has(field) ? digest.length !== 43 : digest !== "")
  ) {
    throw new Error(
      "Expected an encrypted field. Check the storage migration.",
    );
  }
  const packed = Buffer.from(encoded, "base64url");
  if (packed.length < 28 || packed.toString("base64url") !== encoded) {
    throw new Error("Invalid encrypted field.");
  }
  const decipher = createDecipheriv(
    "aes-256-gcm",
    keyFor("content", key),
    packed.subarray(0, 12),
  );
  decipher.setAAD(Buffer.from(field + "\0ed1:" + digest + ":"));
  decipher.setAuthTag(packed.subarray(12, 28));
  const plaintext = Buffer.concat([
    decipher.update(packed.subarray(28)),
    decipher.final(),
  ]).toString("utf8");
  if (digest && lookupDigest(field, plaintext, key) !== digest) {
    throw new Error("Invalid encrypted lookup.");
  }
  return plaintext;
}

export function protectedText(table: string, column: string) {
  if (!protectedColumns[table]?.includes(column))
    throw new Error("Missing backfill field");
  const field = table + "." + column;
  return customType<{ data: string; driverData: string }>({
    dataType: () => "text",
    toDriver: (value) => encryptField(field, value),
    fromDriver: (value) => decryptField(field, value),
  })(column);
}
