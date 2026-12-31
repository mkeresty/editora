import { AppProviders } from "@/features/workspace/app-shell";
import { getWorkspaceContext } from "@/lib/workspaces/context";

export const dynamic = "force-dynamic";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await getWorkspaceContext();
  // Keep sidebar and focus state across navigations. The route below supplies
  // its own authorized tree, since this layout cannot see child route params.
  return <AppProviders>{children}</AppProviders>;
}
