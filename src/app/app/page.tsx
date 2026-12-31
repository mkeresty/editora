import { ClockIcon, FileTextIcon } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";

import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { ActivityFeed } from "@/features/workspace/activity-feed";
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
  before,
}: Awaited<ReturnType<typeof getWorkspaceShell>> & { before?: string }) {
  // The tree is already ordered by most recent change in this workspace.
  const recent = documents.slice(0, 5);
  if (recent.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center p-8">
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FileTextIcon />
            </EmptyMedia>
            <EmptyTitle>Your workspace is ready</EmptyTitle>
            <EmptyDescription>
              {canEdit(activeWorkspace.role)
                ? "Create your first document from the sidebar to start writing together."
                : "Documents will appear here when your team adds them."}
            </EmptyDescription>
          </EmptyHeader>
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
