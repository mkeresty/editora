/** The cookie is a preference. The membership list is the authority. */
export function selectWorkspace<T extends { id: string; role: string }>(
  memberships: T[],
  preferredId: string | undefined,
  documentWorkspaceId?: string,
): T | undefined {
  if (documentWorkspaceId !== undefined) {
    // A document in another workspace must never be paired with this user's
    // personal sidebar, creation commands or invite dialog.
    return memberships.find((item) => item.id === documentWorkspaceId);
  }
  return (
    memberships.find((item) => item.id === preferredId) ??
    memberships.find((item) => item.role === "owner") ??
    memberships[0]
  );
}
