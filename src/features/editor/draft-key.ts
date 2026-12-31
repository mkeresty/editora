import "server-only";

import { hkdfSync } from "node:crypto";
import { assertContentKey } from "@/db/encryption";
import type { WorkspaceRole } from "@/db/schema";
import { canEdit } from "@/lib/workspaces/access";

// Only the authenticated document page may supply this narrow capability.
// The browser never stores the key alongside the ciphertext.
export function draftKeyFor(
  userId: string,
  documentId: string,
  role: WorkspaceRole,
) {
  if (!canEdit(role)) return null;
  const key = process.env.CONTENT_ENCRYPTION_KEY;
  assertContentKey(key);
  return Buffer.from(
    hkdfSync(
      "sha256",
      Buffer.from(key!, "base64"),
      "editora:browser-draft:v1",
      JSON.stringify([userId, documentId]),
      32,
    ),
  ).toString("base64");
}
