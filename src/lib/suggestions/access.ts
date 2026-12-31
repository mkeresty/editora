import { taskAvailable } from "./presence";
import type { WorkspaceRole } from "@/db/schema";
import { isUuid } from "@/lib/workspaces/access";
import { suggestionHost } from "./provider";

// Provisioning a personal workspace must not automatically grant access to a
// shared, potentially metered service. Only an operator can opt a workspace in.
export function copyeditHostFor(
  document: { workspaceId: string; role: WorkspaceRole } | null,
) {
  if (!document || document.role !== "owner" || !isUuid(document.workspaceId))
    return null;

  const allowed = process.env.SUGGESTION_WORKSPACE_IDS?.split(",").some(
    (id) => id.trim().toLowerCase() === document.workspaceId.toLowerCase(),
  );
  return allowed && taskAvailable() ? suggestionHost() : null;
}
