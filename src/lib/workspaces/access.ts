import type { WorkspaceRole } from "@/db/schema";

export type InviteRole = Exclude<WorkspaceRole, "owner">;

export function isInviteRole(value: unknown): value is InviteRole {
  return value === "member" || value === "viewer";
}

export function canEdit(role: WorkspaceRole): boolean {
  return role === "owner" || role === "member";
}

export function isUuid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  );
}
