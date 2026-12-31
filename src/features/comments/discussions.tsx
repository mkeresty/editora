"use client";

import type { HocuspocusProvider } from "@hocuspocus/provider";
import type { Editor } from "@tiptap/core";
import {
  AtSignIcon,
  CheckIcon,
  MessageSquareTextIcon,
  RefreshCwIcon,
} from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { COMMENTS_CHANGED } from "@/lib/collaboration/events";
import {
  MAX_MESSAGE_LENGTH,
  MAX_QUOTE_LENGTH,
  type CommentAnchor,
  type CommentResult,
  type Thread,
} from "@/lib/comments/types";
import { useGlobalShortcuts } from "@/lib/shortcuts/use-shortcuts";
import { formatRelativeTime } from "@/lib/utils/time";
import {
  createThreadAction,
  listMentionCandidatesAction,
  listThreadsAction,
  replyToThreadAction,
  setThreadResolvedAction,
} from "./actions";
import { getCommentAnchor, selectCommentAnchor } from "./anchors";

type Member = { id: string; name: string };
type Props = {
  editor: Editor;
  documentId: string;
  provider: HocuspocusProvider | null;
  canEdit: boolean;
  source: boolean;
};

export function Discussions({
  editor,
  documentId,
  provider,
  canEdit,
  source,
}: Props) {
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<CommentAnchor | null>(null);
  const [target, setTarget] = useState<string>();
  const [resolved, setResolved] = useState(false);
  const [threads, setThreads] = useState<Thread[]>();
  const [members, setMembers] = useState<Member[]>([]);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const sequence = useRef(0);
  const jump = useRef(false);

  const refresh = useCallback(async () => {
    const request = ++sequence.current;
    try {
      const result = await listThreadsAction(documentId);
      if (request !== sequence.current) return;
      if (result.ok) {
        setThreads(result.threads);
        setError(undefined);
      } else {
        setThreads([]);
        setError(result.error);
      }
    } catch {
      if (request === sequence.current)
        setError("Could not refresh comments. Try again.");
    }
  }, [documentId]);

  function changeOpen(next: boolean, threadId?: string) {
    if (next) {
      jump.current = false;
      setTarget(threadId);
      setResolved(false);
      setAnchor(
        !threadId && canEdit && !source ? getCommentAnchor(editor) : null,
      );
    } else if (window.location.hash.startsWith("#thread-")) {
      window.history.replaceState(
        null,
        "",
        window.location.pathname + window.location.search,
      );
    }
    if (!next) sequence.current++;
    setOpen(next);
  }

  useGlobalShortcuts({
    comments: () => {
      if (!open) changeOpen(true);
    },
  });
  useEffect(() => {
    function fromLink() {
      const match = /^#thread-([0-9a-f-]{36})$/i.exec(window.location.hash);
      if (!match) return;
      setAnchor(null);
      setTarget(match[1]);
      setOpen(true);
    }
    fromLink();
    window.addEventListener("hashchange", fromLink);
    return () => window.removeEventListener("hashchange", fromLink);
  }, []);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function schedule() {
      if (timer) return;
      timer = setTimeout(() => {
        timer = undefined;
        void refresh();
      }, 150);
    }
    function onMessage({ payload }: { payload: string }) {
      if (payload === COMMENTS_CHANGED) schedule();
    }
    schedule();
    if (canEdit) {
      void listMentionCandidatesAction(documentId)
        .then((result) => {
          if (!cancelled && result.ok) setMembers(result.members);
        })
        .catch(() => {
          if (!cancelled) toast.error("Could not load workspace members.");
        });
    }
    provider?.on("stateless", onMessage);
    provider?.on("synced", schedule);
    window.addEventListener("focus", schedule);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      provider?.off("stateless", onMessage);
      provider?.off("synced", schedule);
      window.removeEventListener("focus", schedule);
    };
  }, [canEdit, documentId, open, provider, refresh]);

  const linked = threads?.find((thread) => thread.id === target);
  const showResolved = linked?.resolved ?? resolved;
  const visible = threads?.filter((thread) => thread.resolved === showResolved);
  useEffect(() => {
    if (open && linked)
      document
        .getElementById("thread-" + linked.id)
        ?.scrollIntoView({ block: "nearest" });
  }, [linked, open]);

  async function mutate(action: () => Promise<CommentResult>) {
    if (!canEdit || pending) return false;
    setPending(true);
    try {
      const result = await action();
      if (!result.ok) {
        toast.error(result.error);
        return false;
      }
      provider?.sendStateless(COMMENTS_CHANGED);
      await refresh();
      return true;
    } catch {
      toast.error(
        "Could not save the comment. Check your connection and try again.",
      );
      return false;
    } finally {
      setPending(false);
    }
  }

  return (
    <Sheet open={open} onOpenChange={(next) => changeOpen(next)}>
      <SheetTrigger
        render={
          <Button
            variant="outline"
            size="icon-sm"
            title="Comments"
            aria-label="Comments"
          />
        }
      >
        <MessageSquareTextIcon />
      </SheetTrigger>
      <SheetContent
        className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-md"
        finalFocus={() => (jump.current ? editor.view.dom : true)}
      >
        <SheetHeader className="pr-12">
          <SheetTitle>Comments</SheetTitle>
          <SheetDescription>
            {source
              ? "Return to the document to select a passage."
              : canEdit
                ? `Select up to ${MAX_QUOTE_LENGTH} characters in the document to start a thread.`
                : "You have read-only access to this discussion."}
          </SheetDescription>
        </SheetHeader>
        <div className="flex items-center justify-between gap-2 px-4 pb-3">
          <ToggleGroup
            aria-label="Show threads"
            variant="outline"
            size="sm"
            spacing={0}
            value={[showResolved ? "resolved" : "open"]}
            onValueChange={([value]) => {
              if (value) {
                setTarget(undefined);
                setResolved(value === "resolved");
              }
            }}
          >
            <ToggleGroupItem value="open">Open</ToggleGroupItem>
            <ToggleGroupItem value="resolved">Resolved</ToggleGroupItem>
          </ToggleGroup>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Refresh comments"
            onClick={() => void refresh()}
          >
            <RefreshCwIcon />
          </Button>
        </div>
        <Separator />
        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-4">
          {anchor && canEdit && !showResolved ? (
            <section className="flex flex-col gap-3">
              <Quote text={anchor.quote} />
              <Composer
                label="Add a comment"
                submit="Post comment"
                members={members}
                pending={pending}
                onPost={async (body, id) => {
                  const ok = await mutate(() =>
                    createThreadAction(documentId, anchor, body, id),
                  );
                  if (ok) setAnchor(null);
                  return ok;
                }}
              />
              <Separator />
            </section>
          ) : null}
          {error ? (
            <p role="alert">{error}</p>
          ) : !visible ? (
            <p role="status">Loading comments…</p>
          ) : visible.length === 0 && (!anchor || showResolved) ? (
            <Empty>
              <EmptyHeader>
                <EmptyTitle>
                  {showResolved ? "No resolved threads" : "No open threads"}
                </EmptyTitle>
                <EmptyDescription>
                  {showResolved
                    ? "Finished discussions will appear here."
                    : "Comments on selected text appear here."}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : null}
          {visible?.map((thread) => (
            <article
              key={thread.id}
              id={"thread-" + thread.id}
              aria-label={"Discussion on " + thread.anchor.quote}
              className="flex flex-col gap-3"
            >
              <Quote text={thread.anchor.quote} />
              <div className="flex items-center justify-between">
                <Button
                  size="xs"
                  variant="outline"
                  disabled={source}
                  onClick={() => {
                    if (!selectCommentAnchor(editor, thread.anchor)) {
                      toast.info("The original passage could not be located.");
                      return;
                    }
                    jump.current = true;
                    changeOpen(false);
                  }}
                >
                  Show in document
                </Button>
                {canEdit ? (
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={pending}
                    onClick={() => {
                      setTarget(undefined);
                      void mutate(() =>
                        setThreadResolvedAction(
                          documentId,
                          thread.id,
                          !thread.resolved,
                        ),
                      );
                    }}
                  >
                    {!thread.resolved ? (
                      <CheckIcon data-icon="inline-start" />
                    ) : null}
                    {thread.resolved ? "Reopen" : "Resolve"}
                  </Button>
                ) : null}
              </div>
              {thread.messages.map((message) => (
                <div key={message.id} className="flex min-w-0 flex-col gap-1">
                  <div className="flex items-center gap-2">
                    <strong className="truncate font-medium">
                      {message.authorName}
                    </strong>
                    <time
                      title={message.createdAt.toLocaleString()}
                      dateTime={message.createdAt.toISOString()}
                      className="shrink-0 text-xs text-muted-foreground"
                    >
                      {formatRelativeTime(message.createdAt)}
                    </time>
                  </div>
                  <p className="whitespace-pre-wrap break-words">
                    {message.mentionedName ? (
                      <strong className="font-medium">
                        @{message.mentionedName}{" "}
                      </strong>
                    ) : null}
                    {message.body}
                  </p>
                </div>
              ))}
              {canEdit && !thread.resolved ? (
                <Composer
                  label="Reply"
                  submit="Post reply"
                  members={members}
                  pending={pending}
                  onPost={(body, id) =>
                    mutate(() =>
                      replyToThreadAction(documentId, thread.id, body, id),
                    )
                  }
                />
              ) : null}
              <Separator />
            </article>
          ))}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function Quote({ text }: { text: string }) {
  return (
    <blockquote className="line-clamp-4 rounded-md border-l-2 border-primary bg-comment p-3 break-words">
      {text}
    </blockquote>
  );
}

function Composer({
  label,
  submit,
  pending,
  members,
  onPost,
}: {
  label: string;
  submit: string;
  pending: boolean;
  members: Member[];
  onPost: (body: string, mention?: string) => Promise<boolean>;
}) {
  const id = useId();
  const [body, setBody] = useState("");
  const [mention, setMention] = useState<Member>();
  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        if (body.trim() && (await onPost(body, mention?.id))) {
          setBody("");
          setMention(undefined);
        }
      }}
    >
      <FieldGroup className="gap-2">
        <Field>
          <FieldLabel htmlFor={id}>{label}</FieldLabel>
          <Textarea
            id={id}
            value={body}
            rows={2}
            maxLength={MAX_MESSAGE_LENGTH}
            required
            disabled={pending}
            onChange={(event) => setBody(event.target.value)}
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}
          />
        </Field>
        <div className="flex items-center justify-between gap-2">
          {members.length ? (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size="sm"
                    type="button"
                    disabled={pending}
                  />
                }
              >
                <AtSignIcon data-icon="inline-start" />
                <span className="max-w-36 truncate">
                  {mention?.name ?? "Mention"}
                </span>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuGroup>
                  {mention ? (
                    <DropdownMenuItem onClick={() => setMention(undefined)}>
                      Remove mention
                    </DropdownMenuItem>
                  ) : null}
                  {members.map((member) => (
                    <DropdownMenuItem
                      key={member.id}
                      onClick={() => setMention(member)}
                    >
                      {member.name}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
          <Button
            type="submit"
            size="sm"
            className="ml-auto"
            disabled={pending || !body.trim()}
          >
            {submit}
          </Button>
        </div>
      </FieldGroup>
    </form>
  );
}
