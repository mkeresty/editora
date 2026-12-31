import { AppShell } from "@/features/workspace/app-shell";
import { getWorkspaceShell } from "@/lib/workspaces/context";

export default async function DocumentLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ documentId: string }>;
}) {
  const { documentId } = await params;
  const shell = await getWorkspaceShell(documentId);
  return <AppShell {...shell}>{children}</AppShell>;
}
