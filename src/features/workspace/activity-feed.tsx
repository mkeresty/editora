import { ActivityIcon, HistoryIcon, MessageSquareTextIcon } from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { getWorkspaceActivity } from "@/lib/workspaces/activity";
import { getWorkspaceContext } from "@/lib/workspaces/context";

export async function ActivityFeed({
  workspaceId,
  before,
}: {
  workspaceId: string;
  before?: string;
}) {
  const { userId } = await getWorkspaceContext();
  const { items, next } = await getWorkspaceActivity(
    userId,
    workspaceId,
    before,
  );
  return (
    <section
      id="activity"
      aria-labelledby="activity-heading"
      className="mt-9 flex flex-col gap-3"
    >
      <h2
        id="activity-heading"
        className="flex items-center gap-2 text-lg font-semibold tracking-tight"
      >
        <ActivityIcon className="size-4 text-muted-foreground" />
        Workspace activity
      </h2>
      {items.length ? (
        <ol className="flex flex-col divide-y">
          {items.map((item) => {
            const Icon = item.threadId ? MessageSquareTextIcon : HistoryIcon;
            const target = item.threadId ? `#thread-${item.threadId}` : "";
            const date = new Date(item.createdAt);
            return (
              <li key={item.id}>
                <Link
                  href={`/app/doc/${item.documentId}${target}`}
                  prefetch={false}
                  className="flex items-start gap-3 rounded-md px-2 py-3 text-sm hover:bg-accent/50"
                >
                  <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                  <span className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                    <span className="min-w-0 wrap-anywhere">
                      <strong className="font-medium">{item.authorName}</strong>
                      {item.threadId
                        ? " commented on "
                        : ` saved version ${item.versionNumber} of `}
                      <strong className="font-medium">{item.title}</strong>
                    </span>
                    <time
                      dateTime={item.createdAt}
                      title={date.toUTCString()}
                      className="shrink-0 text-xs text-muted-foreground"
                    >
                      {date.toLocaleString(undefined, {
                        month: "short",
                        day: "numeric",
                        year: "numeric",
                        hour: "numeric",
                        minute: "2-digit",
                        timeZone: "UTC",
                        timeZoneName: "short",
                      })}
                    </time>
                  </span>
                </Link>
              </li>
            );
          })}
        </ol>
      ) : (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>
              {before ? "No older activity" : "No activity yet"}
            </EmptyTitle>
            <EmptyDescription>
              Saved versions and comments appear here.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
      {before || next ? (
        <div className="flex flex-wrap justify-end gap-2">
          {before ? (
            <Button
              variant="ghost"
              size="sm"
              nativeButton={false}
              render={<Link href="/app#activity" />}
            >
              Latest activity
            </Button>
          ) : null}
          {next ? (
            <Button
              variant="outline"
              size="sm"
              nativeButton={false}
              render={
                <Link
                  href={`/app?before=${encodeURIComponent(next)}#activity`}
                />
              }
            >
              Older activity
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
