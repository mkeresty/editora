import { createHash, timingSafeEqual } from "node:crypto";
import { and, eq } from "drizzle-orm";

import { db } from "@/db";
import { document, workspaceMember } from "@/db/schema";
import { recordDocumentVersion } from "@/lib/history/record";
import { canEdit } from "@/lib/workspaces/access";

type RoomState = { contentMd: string; ydocState: string | null };

// Titles can change independently. A stale room must never win a late write
// after a service restart or an overlapping deployment.
function revision(state: RoomState) {
  return createHash("sha256")
    .update(JSON.stringify([state.contentMd, state.ydocState]))
    .digest("hex");
}

export async function getDocumentRoomState(documentId: string) {
  const [row] = await db
    .select({ contentMd: document.contentMd, ydocState: document.ydocState })
    .from(document)
    .where(eq(document.id, documentId))
    .limit(1);
  return row ? { ...row, revision: revision(row) } : null;
}

export type RoomWrite = {
  documentId: string;
  revision: string;
  contentMd: string;
  ydocState: string;
  // Initialization preserves the original Markdown, including whitespace.
  actorId: string | null;
  beforeMergeMd?: string;
};

export async function saveCollabSnapshot(input: RoomWrite) {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        workspaceId: document.workspaceId,
        title: document.title,
        contentMd: document.contentMd,
        ydocState: document.ydocState,
      })
      .from(document)
      .where(eq(document.id, input.documentId))
      .for("update");
    if (!row) return { error: "not_found" } as const;

    const current = revision(row);
    // A retry after a lost response is idempotent.
    if (current === revision(input)) return { revision: current };
    if (current !== input.revision) return { error: "conflict" } as const;

    if (input.actorId === null) {
      if (row.ydocState !== null || row.contentMd !== input.contentMd) {
        return { error: "conflict" } as const;
      }
    } else {
      const [actor] = await tx
        .select({ role: workspaceMember.role })
        .from(workspaceMember)
        .where(
          and(
            eq(workspaceMember.workspaceId, row.workspaceId),
            eq(workspaceMember.userId, input.actorId),
          ),
        )
        .for("share");
      if (!actor || !canEdit(actor.role))
        return { error: "forbidden" } as const;
    }

    await tx
      .update(document)
      .set({
        contentMd: input.contentMd,
        ydocState: input.ydocState,
        ...(input.actorId !== null && {
          updatedBy: input.actorId,
          updatedAt: new Date(),
        }),
      })
      .where(eq(document.id, input.documentId));
    // A remote deletion can hide concurrent typing in the deleted paragraph.
    // Preserve the draft and the merge together, even inside the usual history
    // debounce window. Both versions require the same authorized write.
    const checkpoint =
      input.beforeMergeMd !== undefined &&
      input.beforeMergeMd !== input.contentMd;
    if (input.actorId && checkpoint) {
      await recordDocumentVersion(
        tx,
        {
          documentId: input.documentId,
          title: row.title,
          contentMd: input.beforeMergeMd!,
          updatedBy: input.actorId,
        },
        true,
      );
    }
    if (input.actorId && (checkpoint || row.contentMd !== input.contentMd)) {
      await recordDocumentVersion(
        tx,
        {
          documentId: input.documentId,
          title: row.title,
          contentMd: input.contentMd,
          updatedBy: input.actorId,
        },
        checkpoint,
      );
    }
    return { revision: revision(input) };
  });
}

export function hasCollabSecret(request: Request): boolean {
  const secret = process.env.COLLAB_API_SECRET;
  const provided = request.headers.get("x-collab-secret");
  if (!secret || !provided) return false;
  const left = Buffer.from(secret);
  const right = Buffer.from(provided);
  return left.length === right.length && timingSafeEqual(left, right);
}
