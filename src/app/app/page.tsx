import { ClockIcon, FileTextIcon } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";

import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { ActivityFeed } from "@/features/workspace/activity-feed";
import { WorkspaceStart } from "@/features/workspace/workspace-start";
import { AppShell } from "@/features/workspace/app-shell";
import { getWorkspaceShell } from "@/lib/workspaces/context";
import { canEdit } from "@/lib/workspaces/access";

export const dynamic = "force-dynamic";

export default async function AppHomePage({
  searchParams,
}: {
  searchParams: Promise<{ before?: string | string[] }>;
}) {
  const [shell, { before }] = await Promise.all([
    getWorkspaceShell(),
    searchParams,
  ]);
  return (
    <AppShell key={shell.activeWorkspace.id} {...shell}>
      <RecentDocuments
        {...shell}
        before={typeof before === "string" ? before : undefined}
      />
    </AppShell>
  );
}

function RecentDocuments({
  documents,
  activeWorkspace,
  githubEnabled,
  before,
}: Awaited<ReturnType<typeof getWorkspaceShell>> & { before?: string }) {
  // The tree is already ordered by most recent change in this workspace.
  const recent = documents.slice(0, 5);
  if (recent.length === 0) {
    const writable = canEdit(activeWorkspace.role);
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pt-12 pb-6">
        <Empty role="region" aria-label="Getting started">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FileTextIcon />
            </EmptyMedia>
            <EmptyTitle>
              {writable ? "Start your first document" : "No documents yet"}
            </EmptyTitle>
            <EmptyDescription>
              {writable
                ? "Everyone in this workspace can read documents you create or import."
                : "When your team adds a document, you can read it here and follow the discussion in Comments."}
            </EmptyDescription>
          </EmptyHeader>
          {writable && (
            <EmptyContent>
              <WorkspaceStart
                workspaceId={activeWorkspace.id}
                githubEnabled={githubEnabled}
              />
              <EmptyDescription>
                {activeWorkspace.role === "owner"
                  ? "Use Share to invite a guest to one document."
                  : "Use Share to copy a link for workspace members."}{" "}
                Open Comments to discuss a draft or mention a teammate.
              </EmptyDescription>
            </EmptyContent>
          )}
        </Empty>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-3xl px-6 py-10">
        <h1 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
          <ClockIcon className="size-4 text-muted-foreground" />
          Recent documents
        </h1>
        <ul className="mt-5 flex flex-col gap-1">
          {recent.map((doc) => (
            <li key={doc.id}>
              <Link
                href={`/app/doc/${doc.id}`}
                className="flex items-center justify-between gap-4 rounded-lg border bg-card px-4 py-3 transition-colors hover:bg-accent/50"
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <FileTextIcon className="size-4 shrink-0 text-muted-foreground" />
                  <span className="truncate font-medium">{doc.title}</span>
                </span>
                <time
                  dateTime={doc.updatedAt.toISOString()}
                  className="shrink-0 text-sm text-muted-foreground"
                >
                  {doc.updatedAt.toLocaleDateString(undefined, {
                    month: "short",
                    day: "numeric",
                  })}
                </time>
              </Link>
            </li>
          ))}
        </ul>
        <Suspense
          key={before ?? "latest"}
          fallback={<Skeleton className="mt-9 h-32" />}
        >
          <ActivityFeed workspaceId={activeWorkspace.id} before={before} />
        </Suspense>
      </div>
    </div>
  );
}
