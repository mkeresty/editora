"use client";

import type { HocuspocusProvider } from "@hocuspocus/provider";
import { BubbleMenu } from "@tiptap/react/menus";
import type { Editor } from "@tiptap/core";
import {
  AtSignIcon,
  CheckIcon,
  MessageSquareTextIcon,
  RefreshCwIcon,
  SparklesIcon,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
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
import {
  InputGroup,
  InputGroupAddon,
  InputGroupTextarea,
} from "@/components/ui/input-group";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { CANCEL_COPYEDIT } from "@/lib/collaboration/copyedit";
import { useCopyeditor } from "./use-copyeditor";
import { COMMENTS_CHANGED } from "@/lib/collaboration/events";
import {
  MAX_MESSAGE_LENGTH,
  MAX_QUOTE_LENGTH,
  type CommentAnchor,
  type CommentResult,
  type Thread,
  type SuggestionDecision,
} from "@/lib/comments/types";
import { useGlobalShortcuts } from "@/lib/shortcuts/use-shortcuts";
import { cn } from "@/lib/utils";
import { formatRelativeTime } from "@/lib/utils/time";
import {
  createThreadAction,
  decideSuggestionAction,
  requestSuggestionAction,
  listMentionCandidatesAction,
  listThreadsAction,
  replyToThreadAction,
  setThreadResolvedAction,
} from "./actions";
import {
  canSuggest,
  getCommentAnchor,
  getParagraphAnchor,
  prepareSuggestion,
  selectCommentAnchor,
} from "./anchors";

type Member = { id: string; name: string };
type Props = {
  editor: Editor;
  documentId: string;
  provider: HocuspocusProvider | null;
  canEdit: boolean;
  source: boolean;
  suggestionHost?: string | null;
};

const threadFilterClass =
  "h-10 rounded-none border-b-2 border-transparent px-0 text-muted-foreground hover:bg-transparent hover:text-foreground aria-pressed:border-foreground aria-pressed:bg-transparent aria-pressed:text-foreground";

export function Discussions({
  editor,
  documentId,
  provider,
  canEdit,
  source,
  suggestionHost,
}: Props) {
  const copyeditor = useCopyeditor(provider);
  const [open, setOpen] = useState(false);
  const newComment = useRef<HTMLTextAreaElement>(null);
  const [passage, setPassage] = useState<CommentAnchor | null>(null);
  const [selected, setSelected] = useState(false);
  const [attach, setAttach] = useState(false);
  const anchor = attach ? passage : null;
  const [target, setTarget] = useState<string>();
  const [resolved, setResolved] = useState(false);
  const [threads, setThreads] = useState<Thread[]>();
  const [members, setMembers] = useState<Member[]>([]);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const sequence = useRef(0);
  const jump = useRef(false);
  const active = useRef<Editor | null>(null);
  const [manualRecovery, setManualRecovery] = useState<string>();

  useLayoutEffect(() => {
    active.current = canEdit && !source ? editor : null;
    return () => {
      active.current = null;
    };
  }, [editor, canEdit, source]);

  function editableNow() {
    return (
      active.current === editor &&
      !editor.isDestroyed &&
      editor.isEditable &&
      (!provider ||
        (provider.synced &&
          provider.isAuthenticated &&
          provider.authorizedScope === "read-write" &&
          provider.configuration.websocketProvider.webSocket?.readyState ===
            WebSocket.OPEN))
    );
  }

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
      const capture = !threadId && canEdit && !source;
      const selection = capture ? getCommentAnchor(editor) : null;
      setPassage(selection ?? (capture ? getParagraphAnchor(editor) : null));
      setSelected(!!selection);
      setAttach(!!selection);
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
      setAttach(false);
      setPassage(null);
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

  async function mutate(
    action: () => Promise<CommentResult>,
    onSuccess?: () => void,
  ) {
    if (!canEdit || pending) return false;
    setPending(true);
    try {
      const result = await action();
      if (!result.ok) {
        toast.error(result.error);
        await refresh();
        return false;
      }
      onSuccess?.();
      provider?.sendStateless(COMMENTS_CHANGED);
      await refresh();
      return true;
    } catch {
      toast.error(
        "Could not confirm this change. Refresh comments before trying again.",
      );
      return false;
    } finally {
      setPending(false);
    }
  }

  function decide(thread: Thread, decision: SuggestionDecision) {
    const proposal = thread.suggestion;
    if (
      !thread.anchor ||
      !proposal ||
      proposal.decision !== null ||
      thread.resolved
    )
      return;
    const approve = decision === "approved";
    if (approve && !editableNow()) {
      toast.error("Reconnect and return to Write mode before approving.");
      return;
    }
    const apply = approve
      ? prepareSuggestion(editor, thread.anchor, proposal.replacement)
      : null;
    if (approve && !apply) {
      toast.error(
        "The original passage changed. Select the current text and request a new copyedit.",
      );
      return;
    }
    void mutate(
      () => decideSuggestionAction(documentId, thread.id, decision),
      () => {
        // Apply synchronously after the successful claim, before refreshing
        // comments. Another reviewer or a stale editor must never write.
        if (apply && (!editableNow() || !apply())) {
          setManualRecovery(thread.id);
          toast.error(
            "Approved, but the edit could not be applied. Copy the replacement from Resolved.",
          );
        } else if (apply) {
          toast.success("Suggestion applied.");
        }
        setTarget(thread.id);
        setResolved(true);
      },
    );
  }

  const offer =
    selected &&
    anchor &&
    suggestionHost &&
    canEdit &&
    !source &&
    canSuggest(editor, anchor)
      ? {
          host: suggestionHost,
          request: async (keepDraft: boolean) => {
            if (!editableNow() || !canSuggest(editor, anchor)) {
              toast.error(
                "Reconnect and select the current passage in Write mode.",
              );
              return;
            }
            const ok = await mutate(() =>
              requestSuggestionAction(documentId, anchor, suggestionHost),
            );
            if (ok) {
              if (!keepDraft) setAttach(false);
              toast.success("Copyedit shared for review.");
            }
          },
        }
      : undefined;

  return (
    <Sheet open={open} onOpenChange={(next) => changeOpen(next)}>
      {copyeditor && (
        <Button
          variant="outline"
          size="sm"
          title={copyeditor.task.anchor.quote}
          onClick={() => changeOpen(true)}
        >
          <SparklesIcon data-icon="inline-start" />
          Copyeditor
        </Button>
      )}
      {canEdit && !source && !open && (
        <BubbleMenu
          editor={editor}
          updateDelay={100}
          options={{ placement: "top", offset: 8 }}
          shouldShow={() => editor.isFocused && !!getCommentAnchor(editor)}
        >
          <Button
            size="sm"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => changeOpen(true)}
          >
            <MessageSquareTextIcon data-icon="inline-start" />
            Add comment
          </Button>
        </BubbleMenu>
      )}
      <SheetTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            title="Comment on the document or a passage"
            data-command="comments"
            aria-label="Comments"
            onMouseDown={(event) => {
              // Preserve the editor selection until the sheet captures it.
              if (event.button === 0 && editor.isFocused)
                event.preventDefault();
            }}
          />
        }
      >
        <MessageSquareTextIcon />
        <span>Comments</span>
      </SheetTrigger>
      <SheetContent
        className="gap-0 bg-editor-background text-editor-foreground data-[side=right]:w-full data-[side=right]:sm:max-w-md"
        initialFocus={canEdit && !target ? newComment : undefined}
        finalFocus={() => (jump.current ? editor.view.dom : true)}
      >
        <SheetHeader className="gap-2 px-5 pt-5 pr-12 pb-2 sm:pl-6">
          <SheetTitle className="text-2xl tracking-tight">Comments</SheetTitle>
          <SheetDescription
            className={
              canEdit && !source && passage
                ? "sr-only"
                : "text-sm leading-relaxed"
            }
          >
            {!canEdit
              ? "You have read-only access to this discussion."
              : source
                ? "Comment on the whole document in source mode."
                : !passage &&
                    !editor.isDestroyed &&
                    !editor.state.selection.empty
                  ? `This selection can't be attached. Select up to ${MAX_QUOTE_LENGTH} characters or comment on the whole document.`
                  : "Select text in the document to comment on a passage."}
          </SheetDescription>
        </SheetHeader>
        <div className="flex items-center justify-between gap-2 px-5 sm:px-6">
          <ToggleGroup
            aria-label="Show threads"
            className="gap-5"
            value={[showResolved ? "resolved" : "open"]}
            onValueChange={([value]) => {
              if (value) {
                setTarget(undefined);
                setResolved(value === "resolved");
              }
            }}
          >
            <ToggleGroupItem className={threadFilterClass} value="open">
              Open
            </ToggleGroupItem>
            <ToggleGroupItem className={threadFilterClass} value="resolved">
              Resolved
            </ToggleGroupItem>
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
        <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-5 sm:p-6">
          {copyeditor && (
            <section
              aria-label="Active copyedit"
              className="flex flex-col gap-2"
            >
              <p
                role="status"
                className="flex items-center gap-2 text-sm font-medium"
              >
                <SparklesIcon className="size-4" /> Copyeditor is reviewing
              </p>
              <Quote text={copyeditor.task.anchor.quote} />
              <div className="flex flex-wrap gap-2">
                {!source && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      if (
                        !selectCommentAnchor(editor, copyeditor.task.anchor)
                      ) {
                        toast.error("The original selection is unavailable.");
                        return;
                      }
                      jump.current = true;
                      changeOpen(false);
                    }}
                  >
                    Show passage
                  </Button>
                )}
                {copyeditor.canCancel && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      provider?.sendStateless(
                        CANCEL_COPYEDIT + copyeditor.task.id,
                      )
                    }
                  >
                    Cancel copyedit
                  </Button>
                )}
              </div>
              {copyeditor.canCancel && (
                <p className="text-xs text-muted-foreground">
                  Cancelling discards the result. The passage has already been
                  sent.
                </p>
              )}
              <Separator />
            </section>
          )}
          {canEdit && !showResolved ? (
            <section aria-label="New comment" className="flex flex-col gap-4">
              {passage ? (
                <ToggleGroup
                  aria-label="Comment on"
                  className="max-w-full flex-wrap [&>button]:aria-pressed:font-semibold"
                  size="sm"
                  disabled={pending}
                  value={[attach ? "passage" : "document"]}
                  onValueChange={([value]) => {
                    if (value) setAttach(value === "passage");
                  }}
                >
                  <ToggleGroupItem value="document">
                    Whole document
                  </ToggleGroupItem>
                  <ToggleGroupItem value="passage">
                    {selected ? "Selected text" : "Current paragraph"}
                  </ToggleGroupItem>
                </ToggleGroup>
              ) : (
                <span className="text-xs font-medium text-muted-foreground">
                  Whole document
                </span>
              )}
              {anchor && <Quote text={anchor.quote} full={!!suggestionHost} />}
              <Composer
                inputRef={newComment}
                copyedit={offer}
                label="Add a comment"
                submit="Post comment"
                members={members}
                pending={pending}
                onPost={async (body, id) => {
                  const ok = await mutate(() =>
                    createThreadAction(documentId, anchor, body, id),
                  );
                  if (ok) setAttach(false);
                  return ok;
                }}
              />
              {visible?.length ? <Separator /> : null}
            </section>
          ) : null}
          {error ? (
            <p role="alert">{error}</p>
          ) : !visible ? (
            <p role="status">Loading comments…</p>
          ) : visible.length === 0 && (!canEdit || showResolved) ? (
            <Empty>
              <EmptyHeader>
                <EmptyTitle>
                  {showResolved ? "No resolved threads" : "No open threads"}
                </EmptyTitle>
                <EmptyDescription>
                  {showResolved
                    ? "Finished discussions will appear here."
                    : "Comments on this document appear here."}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : null}
          {visible?.map((thread) => (
            <article
              key={thread.id}
              id={"thread-" + thread.id}
              aria-label={
                thread.anchor
                  ? "Discussion on " + thread.anchor.quote
                  : "Whole document discussion"
              }
              className="flex flex-col gap-3"
            >
              {thread.suggestion && thread.anchor ? (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="secondary">
                      <SparklesIcon data-icon="inline-start" />
                      Copyedit suggestion
                    </Badge>
                    {thread.suggestion.decision ? (
                      <Badge variant="outline">
                        {thread.suggestion.decision === "approved"
                          ? "Approved"
                          : "Dismissed"}
                      </Badge>
                    ) : null}
                  </div>
                  <dl className="flex flex-col gap-2">
                    <dt className="text-xs font-medium text-muted-foreground">
                      Original
                    </dt>
                    <dd>
                      <Quote text={thread.anchor.quote} full />
                    </dd>
                    <dt className="text-xs font-medium text-muted-foreground">
                      Replacement
                    </dt>
                    <dd className="whitespace-pre-wrap wrap-anywhere">
                      {thread.suggestion.replacement}
                    </dd>
                  </dl>
                  {manualRecovery === thread.id ? (
                    <p role="alert" className="text-sm text-destructive">
                      The edit could not be applied. Check the document and copy
                      the replacement above if needed.
                    </p>
                  ) : null}
                  {canEdit &&
                  !thread.resolved &&
                  thread.suggestion.decision === null ? (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        disabled={pending || source}
                        onClick={() => decide(thread, "approved")}
                      >
                        Approve and apply
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={pending}
                        onClick={() => decide(thread, "dismissed")}
                      >
                        Dismiss
                      </Button>
                    </div>
                  ) : null}
                </>
              ) : thread.anchor ? (
                <Quote text={thread.anchor.quote} />
              ) : null}
              <div className="flex items-center justify-between">
                {thread.anchor ? (
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={source}
                    onClick={() => {
                      if (
                        !thread.anchor ||
                        !selectCommentAnchor(editor, thread.anchor)
                      ) {
                        toast.info(
                          "The original passage could not be located.",
                        );
                        return;
                      }
                      jump.current = true;
                      changeOpen(false);
                    }}
                  >
                    Show in document
                  </Button>
                ) : (
                  <Badge variant="secondary">Whole document</Badge>
                )}
                {canEdit && !thread.suggestion ? (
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
                  <p className="text-[0.9375rem] leading-relaxed whitespace-pre-wrap text-editor-prose wrap-anywhere">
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

function Quote({ text, full = false }: { text: string; full?: boolean }) {
  return (
    <blockquote
      className={cn(
        "font-heading text-lg leading-snug whitespace-pre-wrap text-editor-prose italic wrap-anywhere before:content-['“'] after:content-['”']",
        !full && "line-clamp-4",
      )}
    >
      {text}
    </blockquote>
  );
}

function Composer({
  inputRef,
  label,
  submit,
  pending,
  members,
  onPost,
  copyedit,
}: {
  inputRef?: React.RefObject<HTMLTextAreaElement | null>;
  copyedit?: { host: string; request: (keepDraft: boolean) => Promise<void> };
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
        if (!pending && body.trim() && (await onPost(body, mention?.id))) {
          setBody("");
          setMention(undefined);
        }
      }}
    >
      <FieldGroup className="gap-2">
        {copyedit ? (
          <div className="mb-2 flex flex-col items-start gap-2">
            <p className="text-xs leading-relaxed text-muted-foreground wrap-anywhere">
              Requesting a copyedit sends only the selected text and copyediting
              instructions to <strong>{copyedit.host}</strong>. Everyone in this
              workspace can see the original and the suggested edit.
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={() => void copyedit.request(!!body || !!mention)}
            >
              <SparklesIcon data-icon="inline-start" />
              Request copyedit
            </Button>
          </div>
        ) : null}
        <Field>
          <FieldLabel className="sr-only" htmlFor={id}>
            {label}
          </FieldLabel>
          <InputGroup className="bg-editor-control has-disabled:bg-editor-control has-disabled:opacity-100 has-[[data-slot=input-group-control]:focus-visible]:ring-1">
            <InputGroupTextarea
              className={cn(
                "max-h-56 px-3 pt-3 leading-relaxed",
                !inputRef && "min-h-10",
              )}
              ref={inputRef}
              id={id}
              value={body}
              placeholder={
                submit === "Post comment"
                  ? "Write a comment…"
                  : "Write a reply…"
              }
              rows={inputRef ? 2 : 1}
              maxLength={MAX_MESSAGE_LENGTH}
              disabled={pending}
              onChange={(event) => setBody(event.target.value)}
              onKeyDown={(event) => {
                if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }}
            />
            <InputGroupAddon
              align="block-end"
              className="flex-wrap justify-between gap-1 px-2"
            >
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
            </InputGroupAddon>
          </InputGroup>
        </Field>
      </FieldGroup>
    </form>
  );
}
