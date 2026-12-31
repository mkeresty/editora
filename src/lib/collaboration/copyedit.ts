import type { CommentAnchor } from "../comments/types";

// Only the room service emits task state. There is no agent awareness user,
// Yjs update permission, or reusable room ticket for the adapter.
export type CopyeditTask = {
  id: string;
  anchor: CommentAnchor;
};

export const COPYEDIT_SYNC = "copyedit-sync";
export const CANCEL_COPYEDIT = "cancel-copyedit:";
export const COPYEDIT_STATE = "copyedit-state:";
export const TASK_TTL = 22_000;
