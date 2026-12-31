"use client";

import { BellDotIcon, BellIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { SidebarMenuButton, useSidebar } from "@/components/ui/sidebar";
import { Spinner } from "@/components/ui/spinner";
import type { MentionSummary } from "@/lib/notifications/types";
import { formatRelativeTime } from "@/lib/utils/time";
import { listMentionsAction, markMentionReadAction } from "./actions";

const FOCUS_REFRESH_MS = 15_000;
const unavailable =
  "Could not load mentions. Check your connection and try again.";

export function MentionsInbox({ workspaceId }: { workspaceId: string }) {
  const router = useRouter();
  const { setOpenMobile } = useSidebar();
  const [open, setOpen] = useState(false);
  const [mentions, setMentions] = useState<MentionSummary[]>([]);
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [opening, setOpening] = useState<string>();
  const lastRefresh = useRef(0);
  const inFlight = useRef(false);
  const generation = useRef(0);
  const unread = mentions.filter((item) => !item.read).length;

  const refresh = useCallback(
    async (force = false) => {
      if (
        inFlight.current ||
        (!force && Date.now() - lastRefresh.current < FOCUS_REFRESH_MS)
      )
        return;
      const request = generation.current;
      lastRefresh.current = Date.now();
      inFlight.current = true;
      setLoading(true);
      setError(undefined);
      try {
        const result = await listMentionsAction(workspaceId);
        if (request !== generation.current) return;
        if (result.ok) setMentions(result.mentions);
        else {
          setMentions([]);
          setError(result.error);
        }
      } catch {
        if (request !== generation.current) return;
        setMentions([]);
        setError(unavailable);
      } finally {
        if (request === generation.current) {
          inFlight.current = false;
          setLoading(false);
        }
      }
    },
    [workspaceId],
  );

  useEffect(() => {
    // Defer the initial read behind rendering and collapse repeated focus
    // events. Opening the inbox always requests current workspace data.
    const timer = window.setTimeout(() => void refresh(), 600);
    const onFocus = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.clearTimeout(timer);
      generation.current += 1;
      inFlight.current = false;
      lastRefresh.current = 0;
    };
  }, [refresh]);

  async function openMention(mention: MentionSummary) {
    if (opening || loading) return;
    setOpening(mention.id);
    const request = generation.current;
    // Do not navigate away from another workspace if an old action resolves
    // after the sidebar has unmounted.
    inFlight.current = true;
    try {
      if (!mention.read) {
        const result = await markMentionReadAction(mention.id);
        if (request !== generation.current) return;
        if (!result.ok) {
          toast.error(result.error);
          return;
        }
        setMentions((items) =>
          items.map((item) =>
            item.id === mention.id ? { ...item, read: true } : item,
          ),
        );
      }
      setOpen(false);
      setOpenMobile(false);
      const path = `/app/doc/${mention.documentId}`;
      const hash = `#thread-${mention.threadId}`;
      if (window.location.pathname !== path) {
        router.push(path + hash);
      } else {
        const oldURL = window.location.href;
        if (window.location.hash !== hash)
          window.history.pushState(null, "", hash);
        // pushState does not emit hashchange. Reopening an already-selected
        // discussion must notify the editor too.
        window.dispatchEvent(
          new HashChangeEvent("hashchange", {
            oldURL,
            newURL: window.location.href,
          }),
        );
      }
    } catch {
      toast.error("Could not open the discussion. Try again.");
    } finally {
      inFlight.current = false;
      setOpening(undefined);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (opening) return;
        setOpen(next);
        if (next) void refresh(true);
      }}
    >
      <DialogTrigger
        render={
          <SidebarMenuButton
            aria-label={unread ? `Mentions, ${unread} unread` : "Mentions"}
            title="Mentions"
            size="sm"
            className="gap-2 px-1"
          />
        }
      >
        {unread ? <BellDotIcon /> : <BellIcon />}
        <span className="group-data-[collapsible=icon]:hidden">Mentions</span>
        {unread ? (
          <Badge
            variant="secondary"
            className="ml-auto group-data-[collapsible=icon]:hidden"
          >
            {unread}
          </Badge>
        ) : null}
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Mentions</DialogTitle>
          <DialogDescription>
            Your 50 most recent mentions in this workspace.
          </DialogDescription>
        </DialogHeader>
        {error ? (
          <div className="flex items-center justify-between gap-3">
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void refresh(true)}
            >
              Retry
            </Button>
          </div>
        ) : loading ? (
          <p
            role="status"
            className="flex items-center justify-center gap-2 py-6 text-muted-foreground"
          >
            <Spinner /> Loading mentions…
          </p>
        ) : mentions.length ? (
          <ul className="flex max-h-[60dvh] flex-col gap-1 overflow-y-auto p-1">
            {mentions.map((item) => (
              <li key={item.id}>
                <Button
                  variant={item.read ? "ghost" : "secondary"}
                  className="h-auto w-full flex-col items-start gap-1 py-3 text-left"
                  disabled={!!opening}
                  onClick={() => void openMention(item)}
                >
                  <span className="flex w-full min-w-0 items-center gap-2">
                    <span className="truncate">{item.title}</span>
                    {!item.read ? <Badge>Unread</Badge> : null}
                    {opening === item.id ? (
                      <Spinner data-icon="inline-end" />
                    ) : null}
                    <time
                      className="ml-auto shrink-0 text-xs text-muted-foreground"
                      dateTime={item.createdAt.toISOString()}
                    >
                      {formatRelativeTime(item.createdAt)}
                    </time>
                  </span>
                  <span className="max-w-full truncate text-xs text-muted-foreground">
                    {item.authorName} mentioned you
                  </span>
                  <span className="line-clamp-2 max-w-full font-normal whitespace-normal wrap-anywhere">
                    {item.body}
                  </span>
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>No mentions yet</EmptyTitle>
              <EmptyDescription>
                When a teammate mentions you in a discussion, it will appear
                here.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
      </DialogContent>
    </Dialog>
  );
}
