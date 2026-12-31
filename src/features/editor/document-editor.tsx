"use client";

import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import { Selection } from "@tiptap/pm/state";
import { Markdown } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import TaskItem from "@tiptap/extension-task-item";
import TaskList from "@tiptap/extension-task-list";
import Collaboration from "@tiptap/extension-collaboration";
import CollaborationCaret from "@tiptap/extension-collaboration-caret";
import {
  BoldIcon,
  CheckIcon,
  CodeIcon,
  CopyIcon,
  FileCodeIcon,
  HashIcon,
  Heading1Icon,
  Heading2Icon,
  Heading3Icon,
  Heading4Icon,
  HeadingIcon,
  ItalicIcon,
  Link2Icon,
  ListIcon,
  ListOrderedIcon,
  ListTodoIcon,
  QuoteIcon,
  SquareCodeIcon,
  StrikethroughIcon,
  MinusIcon,
  DownloadIcon,
} from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { useRouter } from "next/navigation";
import { TITLE_CHANGED } from "@/lib/collaboration/events";

import {
  DocumentSaves,
  sourceAction,
  type SaveStatus,
  type SourceDraft,
} from "./document-saves";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { DraftRecovery } from "./draft-recovery";
import { Discussions } from "@/features/comments/discussions";
import { ShareDialog } from "@/features/guests/share-dialog";
import { HistoryDialog } from "@/features/history/history-dialog";
import { saveDocumentAction } from "@/features/documents/actions";
import { useFocusMode } from "@/features/workspace/ui-state";
import {
  presenceColor,
  presenceInitials,
} from "@/features/collaboration/presence";
import {
  useCollaboration,
  type CollabPeer,
  type CollabStatus,
} from "@/features/collaboration/use-collaboration";
import {
  MarkdownSource,
  type MarkdownSourceHandle,
} from "@/features/editor/markdown-source";
import {
  insertBlock,
  insertLink,
  setHeading,
  toggleFence,
  toggleLinePrefix,
  toggleOrderedList,
  toggleWrap,
} from "@/features/editor/markdown-commands";
import { looksLikeMarkdown } from "@/features/editor/markdown-highlight";
import { CodeBlockWithLanguage } from "@/features/editor/code-block-view";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarGroup } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import { portableMarkdown } from "@/lib/markdown/portable";
import { formatShortcut, getShortcut, matchesShortcut } from "@/lib/shortcuts/registry";
import {
  formatRelativeTime,
  readingTimeMinutes,
} from "@/lib/utils/time";

const SAVE_DEBOUNCE_MS = 900;

/**
 * Turns a multi-block selection into ONE code block holding the joined lines.
 * Tiptap's toggleCodeBlock uses setBlockType, which would convert each
 * paragraph into its own separate fence instead.
 */
function collapseIntoCodeBlock(editor: NonNullable<ReturnType<typeof useEditor>>) {
  const { from, to } = editor.state.selection;
  const text = editor.state.doc.textBetween(from, to, "\n");
  editor
    .chain()
    .focus()
    .deleteSelection()
    .insertContent({
      type: "codeBlock",
      content: text ? [{ type: "text", text }] : [],
    })
    .run();
}

/** A new list marker replaces a competing one rather than stacking onto it. */
const LIST_PREFIX = /^(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/;

type FormatCommand =
  | "bold"
  | "italic"
  | "strike"
  | "code"
  | "codeBlock"
  | "bullet"
  | "ordered"
  | "task"
  | "quote"
  | "divider";

type DocumentEditorProps = {
  recoveryKey: string | null;
  document: {
    id: string;
    title: string;
    contentMd: string;
    folderName: string | null;
    syncing?: boolean;
    authorName: string;
    updatedAt: Date;
    role: "owner" | "member" | "viewer";
    suggestionHost: string | null;
  };
  user: { id: string; name: string };
};

export function DocumentEditor(props: DocumentEditorProps) {
  const { document: doc, user } = props;
  return <Room key={JSON.stringify([doc.id, doc.role, user.id, user.name])} {...props} />;
}

function Room(props: DocumentEditorProps) {
  const collab = useCollaboration({
    documentId: props.document.id,
    user: props.user,
    canEdit: props.document.role !== "viewer",
  });
  // Wait for the server's initial fragment. Never seed or fall back to a
  // second, independent writer if the room is temporarily unavailable.
  if (collab.enabled && !collab.ready) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 bg-workspace p-6 text-center text-sm text-muted-foreground">
        <p role="status">
          {collab.status === "denied"
            ? "Could not open this document. Check your sign-in and workspace access."
            : collab.status === "offline"
              ? "Could not connect to the document. Retrying automatically…"
              : "Connecting to the document…"}
        </p>
        {collab.status !== "connecting" ? (
          <Button variant="outline" size="sm" onClick={collab.retry}>Retry connection</Button>
        ) : null}
      </div>
    );
  }
  return <ReadyEditor {...props} collab={collab} />;
}

// A source draft cannot be safely applied while disconnected. Keep it in
// memory when navigating within the app and recheck its base on return.
const interruptedDrafts = new Map<string, SourceDraft>();
const interruptedWrites = new Map<string, DocumentSaves>();

function ReadyEditor({
  document: initialDocument,
  recoveryKey,
  user,
  collab,
}: DocumentEditorProps & { collab: ReturnType<typeof useCollaboration> }) {
  const { focused } = useFocusMode();
  const collaborative = collab.enabled;
  const canEdit = !collab.readOnly;
  const draftKey = JSON.stringify([user.id, initialDocument.id]);
  const [saves] = useState(() =>
    (canEdit ? interruptedWrites.get(draftKey) : undefined) ??
    new DocumentSaves(initialDocument.id, collaborative, saveDocumentAction, initialDocument.title),
  );
  const apiStatus = useSyncExternalStore(saves.subscribe, saves.getStatus, saves.getStatus);
  const apiSavedAt = saves.savedAt;
  const title = useSyncExternalStore(saves.subscribe, saves.getTitle, saves.getTitle);
  const sharedTitle = useSyncExternalStore(
    saves.subscribe, saves.getTitleConflict, saves.getTitleConflict,
  );
  const router = useRouter();
  useLayoutEffect(() => {
    saves.receiveTitle(initialDocument.title);
  }, [saves, initialDocument.title]);
  // Only the authorized page load supplies a title. Ignore peer data, and
  // coalesce overlapping requests so an active room does not flood the app.
  useEffect(() => {
    const provider = collab.provider;
    if (!provider) return;
    let refresh: ReturnType<typeof setTimeout> | undefined;
    function receive({ payload }: { payload: string }) {
      if (payload !== TITLE_CHANGED || refresh) return;
      refresh = setTimeout(() => {
        refresh = undefined;
        router.refresh();
      }, 300);
    }
    function resync() { receive({ payload: TITLE_CHANGED }); }
    provider.on("synced", resync);
    provider.on("stateless", receive);
    return () => {
      clearTimeout(refresh);
      provider.off("synced", resync);
      provider.off("stateless", receive);
    };
  }, [collab.provider, router]);
  useEffect(() => {
    // In realtime mode the only field in the Server Action queue is title.
    if (!apiSavedAt || apiStatus !== "saved" || !collab.provider) return;
    collab.provider.sendStateless(TITLE_CHANGED);
    router.refresh();
  }, [apiSavedAt, apiStatus, collab.provider, router]);

  const [viewMode, setViewMode] = useState<"write" | "read">(canEdit ? "write" : "read");
  const [restored] = useState(() => canEdit ? interruptedDrafts.get(draftKey) : undefined);
  const [isSourceMode, setIsSourceMode] = useState(Boolean(restored));
  const [markdownDraft, setMarkdownDraft] = useState(restored?.value ?? initialDocument.contentMd);
  const draftRef = useRef<SourceDraft | null>(restored ?? null);
  const [draftDirty, setDraftDirty] = useState(Boolean(restored));
  const [conflict, setConflict] = useState(false);
  const savedAt = apiSavedAt && (!collab.savedAt || apiSavedAt > collab.savedAt)
    ? apiSavedAt : collab.savedAt;
  const status: SaveStatus =
    apiStatus === "error" || collab.saveState === "error" ? "error"
      : draftDirty || (collab.saveState === "saving" && collab.status !== "live") ? "dirty"
      : collab.saveState === "saving" ? "saving" : apiStatus;
  const [showLineNumbers, setShowLineNumbers] = useState(false);
  const [copied, setCopied] = useState(false);
  const sourceRef = useRef<MarkdownSourceHandle | null>(null);
  // handlePaste is defined while the editor is being created, so it reaches the
  // instance through a ref rather than the (not yet assigned) local.
  const editorRef = useRef<ReturnType<typeof useEditor> | null>(null);
  // 0 = top of document, 1 = title fully compacted.
  const [scrollProgress, setScrollProgress] = useState(0);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const editor = useEditor(
    {
      extensions: [
        StarterKit.configure({
          // Replaced below with a variant that renders its own language picker.
          codeBlock: false,
          paragraph: false,
          heading: { levels: [1, 2, 3, 4] },
          link: {
            openOnClick: false,
            autolink: true,
            defaultProtocol: "https",
            HTMLAttributes: { rel: "noopener noreferrer nofollow", target: "_blank" },
          },
          // Yjs owns undo/redo while collaborating; local history would
          // desync the CRDT.
          ...(collaborative ? { undoRedo: false as const } : {}),
        }),
        CodeBlockWithLanguage,
        ...portableMarkdown,
        TaskList,
        TaskItem.configure({ nested: true }),
        Markdown.configure({
          indentation: { style: "space", size: 2 },
        }),
        ...(collaborative && collab.ydoc && collab.provider
          ? [
              Collaboration.configure({ document: collab.ydoc }),
              CollaborationCaret.configure({
                provider: collab.provider,
                user: {
                  id: user.id,
                  name: user.name,
                  color: presenceColor(user.id),
                },
              }),
            ]
          : []),
      ],
      // In collaborative mode the Yjs fragment is the initial content.
      ...(collaborative
        ? {}
        : { content: saves.pending.contentMd ?? initialDocument.contentMd, contentType: "markdown" as const }),
      immediatelyRender: false,
      editable: canEdit && viewMode === "write" && !isSourceMode,
    editorProps: {
      attributes: {
        class: "tiptap-prose min-h-full outline-none",
        "aria-label": "Document content",
      },
      /**
       * Plain-text Markdown pasted from an editor or terminal arrives with no
       * HTML flavour, so ProseMirror drops it in verbatim and only the paste
       * rules (bold, autolink) fire — a half-converted mess. Parse it instead.
       */
      handlePaste: (view, event) => {
        const clipboard = event.clipboardData;
        if (!clipboard) return false;
        // A rich source supplied real HTML; let ProseMirror handle it.
        if (clipboard.types.includes("text/html")) return false;

        const text = clipboard.getData("text/plain");
        if (!text || !looksLikeMarkdown(text)) return false;

        // Inside a code block the markup is the content.
        const { $from } = view.state.selection;
        for (let depth = $from.depth; depth > 0; depth -= 1) {
          if ($from.node(depth).type.name === "codeBlock") return false;
        }

        const active = editorRef.current;
        if (!active?.isEditable) return false;

        event.preventDefault();
        active.commands.insertContent(text, { contentType: "markdown" });
        return true;
      },
    },
    onUpdate: ({ editor }) => {
      const draft = draftRef.current;
      // Normal rich-text edits flow through Yjs without serializing the full
      // document on every keystroke. Solo mode owns its Markdown autosave.
      if (collaborative && !draft) return;
      const md = editor.getMarkdown();
      if (draft) {
        if (draft.dirty) {
          if (draft.base !== md) setConflict(true);
        } else if (draft.base !== md) {
          draftRef.current = { base: md, value: md, dirty: false };
          setMarkdownDraft(md);
        }
        return;
      }
      if (canEdit) saves.edit({ contentMd: md });
    },
  }, [collab.provider]);

  useEffect(() => {
    editorRef.current = editor;
  }, [editor]);

  const applySource = useCallback(() => {
    const draft = draftRef.current;
    const active = editorRef.current;
    if (!draft?.dirty) return true;
    if (!active || !canEdit || active.isDestroyed) return false;
    const decision = sourceAction(draft, active.getMarkdown(), !collaborative || collab.status === "live");
    if (decision === "conflict") setConflict(true);
    if (decision !== "apply") return false;
    active.commands.setContent(draft.value, { contentType: "markdown", emitUpdate: false });
    draft.base = active.getMarkdown();
    draft.dirty = false;
    setDraftDirty(false);
    // Keep the raw source untouched while typing. The room serializes from
    // its own state. In solo mode, preserve the exact Markdown the user wrote.
    if (!collaborative) saves.edit({ contentMd: draft.value });
    return true;
  }, [canEdit, collaborative, collab.status, saves]);

  const flushSave = useCallback(() => {
    applySource();
    return saves.flush();
  }, [applySource, saves]);

  useEffect(() => {
    if (apiStatus !== "dirty" && !draftDirty) return;
    const timer = setTimeout(flushSave, SAVE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [apiStatus, draftDirty, markdownDraft, flushSave, editor, title]);

  // Flush buffered fields before the room is torn down during navigation.
  const flushRef = useRef(flushSave);
  useLayoutEffect(() => { flushRef.current = flushSave; }, [flushSave]);
  useLayoutEffect(() => {
    if (initialDocument.role === "viewer") return;
    interruptedDrafts.delete(draftKey);
    interruptedWrites.delete(draftKey);
    return () => {
      const request = flushRef.current();
      if (draftRef.current?.dirty) interruptedDrafts.set(draftKey, draftRef.current);
      if (saves.dirty) {
        interruptedWrites.set(draftKey, saves);
        void request.then(() => {
          if (!saves.dirty && interruptedWrites.get(draftKey) === saves) {
            interruptedWrites.delete(draftKey);
          }
        });
      }
    };
  }, [draftKey, initialDocument.role, saves]);

  useEffect(() => {
    function onBeforeUnload(event: BeforeUnloadEvent) {
      if (saves.dirty || draftRef.current?.dirty) event.preventDefault();
    }
    function retry() { void saves.flush(); }
    window.addEventListener("beforeunload", onBeforeUnload);
    window.addEventListener("online", retry);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.removeEventListener("online", retry);
    };
  }, [saves]);

  // Title compacts as the document scrolls (0 → 1 over ~140px).
  const scrollRaf = useRef(0);

  const handleScroll = useCallback(() => {
    cancelAnimationFrame(scrollRaf.current);
    scrollRaf.current = requestAnimationFrame(() => {
      const el = scrollRef.current;
      if (!el) return;
      setScrollProgress(Math.min(1, Math.max(0, el.scrollTop / 140)));
    });
  }, []);

  useEffect(() => () => cancelAnimationFrame(scrollRaf.current), []);

  const [historyOpen, setHistoryOpen] = useState(false);
  const historyMarkdown = useEditorState({
    editor,
    selector: ({ editor: active }) => historyOpen ? active?.getMarkdown() : null,
  });
  const canRestore = Boolean(
    editor && canEdit && !isSourceMode && viewMode === "write" &&
    status === "saved" && (!collaborative || collab.status === "live"),
  );
  // Confirmation involves a server round trip. Recheck current permissions,
  // title, transport and the editor itself before applying to the live room.
  const restoreGuard = useRef({ title, canRestore });
  useLayoutEffect(() => {
    restoreGuard.current = { title, canRestore };
  }, [title, canRestore]);

  const lastActivity = savedAt ?? initialDocument.updatedAt;
  const readingTime = useEditorState({
    editor,
    selector: ({ editor: active }) => active ? readingTimeMinutes(active.getText()) : null,
  });

  // The toolbar is "stuck" once its sentinel scrolls out of view.
  const [isToolbarStuck, setIsToolbarStuck] = useState(false);
  const toolbarSentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const sentinel = toolbarSentinelRef.current;
    const root = scrollRef.current;
    if (!sentinel || !root) return;
    const observer = new IntersectionObserver(
      ([entry]) => setIsToolbarStuck(!entry.isIntersecting),
      { root, threshold: 0 },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [editor, viewMode, isSourceMode]);

  const copiedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(copiedTimer.current), []);

  const handleCopyAll = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(draftRef.current?.value ?? editorRef.current?.getMarkdown() ?? "");
      setCopied(true);
      clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Could not copy to the clipboard.");
    }
  }, []);

  /**
   * One toolbar, two targets. In source mode the commands rewrite raw Markdown
   * in the textarea; otherwise they run through the rich-text editor.
   */
  const runFormatCommand = useCallback(
    (command: FormatCommand) => {
      if (isSourceMode) {
        const source = sourceRef.current;
        if (!source) return;
        switch (command) {
          case "bold":
            return source.apply((v, s, e) => toggleWrap(v, s, e, "**"));
          case "italic":
            return source.apply((v, s, e) => toggleWrap(v, s, e, "*"));
          case "strike":
            return source.apply((v, s, e) => toggleWrap(v, s, e, "~~"));
          case "code":
            // A run spanning lines cannot be an inline span, so it becomes a
            // fence — matching what the rich editor does with the same click.
            return source.apply((v, s, e) =>
              v.slice(s, e).includes("\n")
                ? toggleFence(v, s, e)
                : toggleWrap(v, s, e, "`"),
            );
          case "codeBlock":
            return source.apply((v, s, e) => toggleFence(v, s, e));
          case "bullet":
            return source.apply((v, s, e) =>
              toggleLinePrefix(v, s, e, "- ", LIST_PREFIX),
            );
          case "ordered":
            return source.apply(toggleOrderedList);
          case "task":
            return source.apply((v, s, e) =>
              toggleLinePrefix(v, s, e, "- [ ] ", LIST_PREFIX),
            );
          case "quote":
            return source.apply((v, s, e) => toggleLinePrefix(v, s, e, "> "));
          case "divider":
            return source.apply((v, s, e) => insertBlock(v, s, e, "---"));
        }
      }

      if (!editor) return;
      const chain = editor.chain().focus();
      switch (command) {
        case "bold":
          return chain.toggleBold().run();
        case "italic":
          return chain.toggleItalic().run();
        case "strike":
          return chain.toggleStrike().run();
        case "code": {
          // The code mark cannot cross block boundaries, so a selection
          // spanning blocks becomes a code block. Count textblocks rather than
          // comparing parents: a select-all yields an AllSelection whose ends
          // both resolve to the doc node, which would look like one block.
          const { from, to } = editor.state.selection;
          let blocks = 0;
          editor.state.doc.nodesBetween(from, to, (node) => {
            if (node.isTextblock) blocks += 1;
          });
          if (editor.isActive("codeBlock")) return chain.toggleCodeBlock().run();
          if (blocks > 1) return collapseIntoCodeBlock(editor);
          return chain.toggleCode().run();
        }
        case "codeBlock": {
          if (editor.isActive("codeBlock")) return chain.toggleCodeBlock().run();
          const { from, to } = editor.state.selection;
          let count = 0;
          editor.state.doc.nodesBetween(from, to, (node) => {
            if (node.isTextblock) count += 1;
          });
          if (count > 1) return collapseIntoCodeBlock(editor);
          return chain.toggleCodeBlock().run();
        }
        case "bullet":
          return chain.toggleBulletList().run();
        case "ordered":
          return chain.toggleOrderedList().run();
        case "task":
          return chain.toggleTaskList().run();
        case "quote":
          return chain.toggleBlockquote().run();
        case "divider":
          return chain.setHorizontalRule().run();
      }
    },
    [editor, isSourceMode],
  );

  const applyHeading = useCallback(
    (level: number) => {
      if (isSourceMode) {
        sourceRef.current?.apply((v, s, e) => setHeading(v, s, e, level));
        return;
      }
      const chain = editor?.chain().focus();
      if (!chain) return;
      if (level === 0) chain.setParagraph().run();
      else chain.setHeading({ level: level as 1 | 2 | 3 | 4 }).run();
    },
    [editor, isSourceMode],
  );

  const applyLink = useCallback(
    (href: string) => {
      if (isSourceMode) {
        sourceRef.current?.apply((v, s, e) => insertLink(v, s, e, href));
        return;
      }
      const chain = editor?.chain().focus().extendMarkRange("link");
      if (!chain) return;
      if (href.trim() === "") chain.unsetLink().run();
      else chain.setLink({ href: href.trim() }).run();
    },
    [editor, isSourceMode],
  );

  function markDirtyTitle(value: string) {
    if (!canEdit) return;
    saves.edit({ title: value });
  }

  useEffect(() => {
    editor?.setEditable(canEdit && viewMode === "write" && !isSourceMode, false);
  }, [canEdit, editor, isSourceMode, viewMode]);

  function leaveSourceMode() {
    if (!applySource()) {
      if (collab.status !== "live") toast.error("Reconnect before applying Markdown edits.");
      return false;
    }
    draftRef.current = null;
    setIsSourceMode(false);
    return true;
  }

  function switchViewMode(mode: "write" | "read") {
    if (mode === viewMode || !canEdit) return;
    if (isSourceMode && !leaveSourceMode()) return;
    setViewMode(mode);
  }

  function toggleSourceMode() {
    if (!editor || !canEdit) return;
    if (isSourceMode) {
      leaveSourceMode();
      return;
    }
    const md = editor.getMarkdown();
    draftRef.current = { base: md, value: md, dirty: false };
    setMarkdownDraft(md);
    setIsSourceMode(true);
  }

  function handleMarkdownChange(value: string) {
    const draft = draftRef.current;
    if (!draft || !canEdit) return;
    draft.value = value;
    draft.dirty = true;
    setMarkdownDraft(value);
    setDraftDirty(true);
  }

  async function copyAndLoadShared() {
    const draft = draftRef.current;
    if (!draft || !editor) return;
    try {
      await navigator.clipboard.writeText(draft.value);
      const md = editor.getMarkdown();
      draftRef.current = { base: md, value: md, dirty: false };
      setMarkdownDraft(md);
      setDraftDirty(false);
      setConflict(false);
      toast.success("Draft copied. Paste your changes into the shared Markdown.");
    } catch {
      toast.error("Could not copy. Keep your draft and copy it manually.");
    }
  }

  // ⌘/Ctrl+S flushes the pending save.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (matchesShortcut(event, getShortcut("save"))) {
        event.preventDefault();
        void flushSave();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [flushSave]);

  async function handleExport() {
    await flushSave();
    const blob = new Blob([draftRef.current?.value ?? editor?.getMarkdown() ?? initialDocument.contentMd], {
      type: "text/markdown;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const anchor = window.document.createElement("a");
    anchor.href = url;
    anchor.download = `${title.trim() || "untitled"}.md`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="@container flex h-full min-h-0 min-w-0 flex-col bg-workspace">
      <AlertDialog open={conflict} onOpenChange={setConflict}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>The shared document changed</AlertDialogTitle>
            <AlertDialogDescription>
              Your Markdown draft is still here. Copy it before loading the latest version,
              then paste the changes you want to keep.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep draft</AlertDialogCancel>
            <AlertDialogAction onClick={() => void copyAndLoadShared()}>
              Copy draft and load latest
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {/* Left padding reserves the gutter for the shell's sidebar toggle.
          Hidden entirely in focus mode — the document is the only chrome. */}
      {!focused ? (
      <header className="document-topbar flex min-h-[57px] shrink-0 items-center justify-between gap-3 border-b py-3 pr-3 pl-[55px] text-xs text-editor-muted-foreground sm:pr-7 sm:pl-[63px]">
        <div className="hidden min-w-0 flex-1 items-center gap-2 @3xl:flex">
          <span className="max-w-44 truncate leading-tight">
            {initialDocument.folderName ?? "Workspace"}
          </span>
          <span aria-hidden>/</span>
          <span className="truncate leading-tight">{title || "Untitled"}</span>
        </div>
        <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-x-2 gap-y-1.5">
          <div className="order-last flex w-full flex-wrap items-center justify-end gap-2 @lg:order-first @lg:w-auto">
          {canEdit ? (
            <SaveStatusIndicator status={status} savedAt={savedAt} />
          ) : <span>View only</span>}
          {sharedTitle !== null && canEdit ? (
            <Button
              variant="outline"
              size="xs"
              onClick={() => scrollRef.current?.scrollTo({ top: 0 })}
            >
              Review title
            </Button>
          ) : null}
          {apiStatus === "error" && canEdit ? (
            <Button variant="outline" size="xs" onClick={() => void flushSave()}>Retry save</Button>
          ) : null}
          {collab.enabled ? (
            <PresenceStack peers={collab.peers} status={collab.status} retry={collab.retry} />
          ) : null}
          </div>
          <Button
            variant="outline"
            size="icon-sm"
            aria-label="Export .md"
            title="Download as Markdown (.md)"
            onClick={() => void handleExport()}
          >
            <DownloadIcon />
          </Button>
          {editor ? (
            <Discussions documentId={initialDocument.id} editor={editor}
              suggestionHost={initialDocument.suggestionHost}
              provider={collab.provider} canEdit={canEdit} source={isSourceMode} />
          ) : null}
          <HistoryDialog
            documentId={initialDocument.id}
            canEdit={canEdit}
            canRestore={canRestore}
            onOpenChange={setHistoryOpen}
            current={{ title, contentMd: isSourceMode ? markdownDraft : historyMarkdown ?? "" }}
            onRestore={(version, expected) => {
              if (!editor || editor.isDestroyed || !editor.isEditable || saves.dirty ||
                  !restoreGuard.current.canRestore || restoreGuard.current.title !== expected.title ||
                  editor.getMarkdown() !== expected.contentMd) return false;
              if (!editor.commands.setContent(version.contentMd, { contentType: "markdown" })) return false;
              if (version.title !== expected.title) markDirtyTitle(version.title);
              void saves.flush();
              return true;
            }}
          />
          <ShareDialog documentId={initialDocument.id} owner={initialDocument.role === "owner"} />
          {canEdit ? <ToggleGroup
            value={[viewMode]}
            onValueChange={(values) =>
              switchViewMode((values[0] as "write" | "read") ?? "write")
            }
            aria-label="Editing view"
            spacing={2}
          >
            <ToggleGroupItem
              value="write"
              aria-label="Write mode"
              title="Write mode"
              className="rounded-md border-0 px-2 py-[7px] text-xs text-editor-muted-foreground aria-pressed:bg-accent aria-pressed:font-bold aria-pressed:text-accent-foreground"
            >
              Write
            </ToggleGroupItem>
            <ToggleGroupItem
              value="read"
              aria-label="Read mode"
              title="Read mode"
              className="rounded-md border-0 px-2 py-[7px] text-xs text-editor-muted-foreground aria-pressed:bg-accent aria-pressed:font-bold aria-pressed:text-accent-foreground"
            >
              Read
            </ToggleGroupItem>
          </ToggleGroup> : null}
        </div>
      </header>
      ) : null}

      <div
        ref={scrollRef}
        onScroll={handleScroll}
        onMouseDown={(event) => {
          if (!editor?.isEditable || editor.isDestroyed || isSourceMode ||
              event.button !== 0 || event.shiftKey || event.metaKey ||
              event.ctrlKey || event.altKey || !(event.target instanceof Element)) return;
          const root = editor.view.dom;
          // Only handle blank canvas, never a click inside text, controls or a link.
          if (!event.target.contains(root)) return;
          const y = event.clientY;
          const last = root.lastElementChild;
          if (!last || y < root.getBoundingClientRect().top) return;
          if (y >= last.getBoundingClientRect().bottom) {
            event.preventDefault();
            editor.view.dispatch(editor.state.tr.setSelection(Selection.atEnd(editor.state.doc)));
            editor.view.focus();
            return;
          }
          // A block margin belongs to the line immediately above it.
          if (event.target !== root) return;
          for (const block of root.children) {
            const rect = block.getBoundingClientRect();
            if (y < rect.top) {
              const before = editor.view.posAtDOM(block, 0) - 1;
              const selection = Selection.findFrom(editor.state.doc.resolve(before), -1, true);
              if (selection) {
                event.preventDefault();
                editor.view.dispatch(editor.state.tr.setSelection(selection));
                editor.view.focus();
              }
              break;
            }
            if (y <= rect.bottom) break;
          }
        }}
        className="min-h-0 flex-1 overflow-y-auto bg-editor-background"
      >
        <div className="mx-auto w-full max-w-[760px] px-6 pt-9 pb-15 sm:px-10">
          {/* Eyebrow above the title; save state lives in the top bar. */}
          <div className="mb-[15px] flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-editor-muted-foreground">
            <span>Updated {formatRelativeTime(lastActivity)}</span>
            {editor && canEdit && recoveryKey ? (
              <DraftRecovery
                userId={user.id}
                documentId={initialDocument.id}
                recoveryKey={recoveryKey}
                editor={editor}
                title={title}
                markdown={draftDirty ? markdownDraft : saves.pending.contentMd}
                pending={status !== "saved"}
                offline={collab.status === "offline" || status === "error"}
              />
            ) : null}
          </div>
          <input
            value={title}
            onChange={(event) => markDirtyTitle(event.target.value)}
            onBlur={() => void flushSave()}
            readOnly={!canEdit || viewMode === "read"}
            placeholder="Untitled"
            aria-label="Document title"
            style={{ fontSize: `${2.6875 - 0.95 * scrollProgress}rem` }}
            className="mb-2 block w-full bg-transparent font-heading leading-[1.35] font-medium tracking-[-0.045em] text-editor-foreground outline-none transition-[font-size] duration-75 ease-out placeholder:text-muted-foreground/60"
          />
          {sharedTitle !== null && canEdit ? (
            <div role="alert" className="mb-4 flex flex-col gap-3 rounded-lg border bg-muted p-4 text-sm">
              <p className="wrap-anywhere">
                The shared title changed to <strong>{sharedTitle}</strong>. Your title above is still unsaved.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => void saves.resolveTitle("shared")}>
                  Use shared title
                </Button>
                <Button size="sm" variant="outline" onClick={() => void saves.resolveTitle("mine")}>
                  Keep my title
                </Button>
              </div>
            </div>
          ) : null}
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 border-b pb-6 text-xs text-muted-foreground">
            {initialDocument.folderName ? (
              <span className="rounded-full bg-muted px-2 py-1 font-semibold text-secondary-foreground">
                {initialDocument.folderName}
              </span>
            ) : null}
            {initialDocument.syncing ? (
              <span title="Saved changes in this collection can be committed to GitHub automatically.">
                GitHub auto-sync enabled
              </span>
            ) : null}
            <span>Owned by {initialDocument.authorName}</span>
            {readingTime ? (
              <>
                <span aria-hidden>·</span>
                <span>{readingTime} min read</span>
              </>
            ) : null}
          </div>
          {editor && canEdit && viewMode === "write" ? (
            <>
              <div ref={toolbarSentinelRef} aria-hidden className="h-px" />
              <Toolbar
                editor={editor}
                isSourceMode={isSourceMode}
                onToggleSourceMode={toggleSourceMode}
                showLineNumbers={showLineNumbers}
                onToggleLineNumbers={() => setShowLineNumbers((on) => !on)}
                onCommand={runFormatCommand}
                onSetHeading={applyHeading}
                onApplyLink={applyLink}
                copied={copied}
                onCopyAll={() => void handleCopyAll()}
                isStuck={isToolbarStuck}
                className="sticky top-0 z-10 mb-[34px]"
              />
              {isSourceMode ? (
                <MarkdownSource
                  value={markdownDraft}
                  onChange={handleMarkdownChange}
                  onFormat={runFormatCommand}
                  onBlur={() => void flushSave()}
                  showLineNumbers={showLineNumbers}
                  handleRef={sourceRef}
                />
              ) : (
                <div className="max-w-[650px]">
                  <EditorContent editor={editor} />
                </div>
              )}
            </>
        ) : editor ? (
            <div className="max-w-[650px]">
              <EditorContent editor={editor} />
            </div>
        ) : (
          <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
            Loading editor…
          </div>
        )}
        </div>
      </div>
    </div>
  );
}

/** Live presence: peer avatars, plus a calm indicator when the room is down. */
function PresenceStack({
  peers,
  status,
  retry,
}: {
  retry: () => void;
  peers: CollabPeer[];
  status: CollabStatus;
}) {
  return (
    <div className="flex items-center gap-2">
      {peers.length > 0 ? (
        <AvatarGroup
          aria-label={
            peers.length === 1
              ? "You are the only one here"
              : `${peers.map((peer) => peer.name).join(", ")} are collaborating`
          }
        >
          {peers.slice(0, 4).map((peer) => (
            <Avatar
              key={peer.clientId}
              className="size-[25px] border-2 border-card"
              title={peer.isSelf ? `${peer.name} (you)` : peer.name}
            >
              <AvatarFallback
                style={{ backgroundColor: peer.color }}
                className="font-mono text-[9px] font-extrabold text-white"
              >
                {presenceInitials(peer.name)}
              </AvatarFallback>
            </Avatar>
          ))}
          {peers.length > 4 ? (
            <Avatar className="size-[25px] border-2 border-card">
              <AvatarFallback className="bg-muted font-mono text-[9px] font-extrabold text-muted-foreground">
                +{peers.length - 4}
              </AvatarFallback>
            </Avatar>
          ) : null}
        </AvatarGroup>
      ) : null}
      {status !== "live" ? (
        <span
          className="inline-flex items-center gap-1.5 text-xs text-editor-muted-foreground"
          role="status"
        >
          <span aria-hidden className="size-1.5 rounded-full bg-muted-foreground/50" />
          {status === "denied" ? "Access unavailable" : status === "offline" ? "Offline" : "Reconnecting…"}
          {status !== "connecting" ? (
            <Button variant="outline" size="xs" onClick={retry}>Retry connection</Button>
          ) : null}
        </span>
      ) : null}
    </div>
  );
}

function SaveStatusIndicator({
  status,
  savedAt,
}: {
  status: SaveStatus;
  savedAt: Date | null;
}) {
  const label = {
    saving: "Saving…",
    error: "Save failed",
    conflict: "Title conflict",
    dirty: "Unsaved changes",
    saved: savedAt
      ? `Saved ${savedAt.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`
      : "Saved",
  }[status];
  return (
    <span
      className="inline-flex items-center gap-1.5 text-xs text-editor-muted-foreground"
      role="status"
    >
      <span
        aria-hidden
        className={cn(
          "size-1.5 rounded-full transition-colors",
          status === "error"
            ? "bg-destructive"
            : status === "saved"
              ? "bg-status-online"
              : "bg-muted-foreground/50 animate-pulse",
        )}
      />
      {label}
    </span>
  );
}

function ToolbarButton({
  active,
  onClick,
  label,
  children,
}: {
  active?: boolean;
  onClick: () => void;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      aria-label={label}
      title={label}
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "size-[27px] min-w-[27px] rounded-md text-editor-foreground hover:bg-secondary [&_svg:not([class*='size-'])]:size-[15px]",
        active && "bg-secondary text-foreground",
      )}
    >
      {children}
    </Button>
  );
}

function Toolbar({
  editor,
  isSourceMode,
  onToggleSourceMode,
  showLineNumbers,
  onToggleLineNumbers,
  onCommand,
  onSetHeading,
  onApplyLink,
  copied,
  onCopyAll,
  isStuck,
  className,
}: {
  editor: ReturnType<typeof useEditor>;
  isSourceMode: boolean;
  onToggleSourceMode: () => void;
  showLineNumbers: boolean;
  onToggleLineNumbers: () => void;
  onCommand: (command: FormatCommand) => void;
  onSetHeading: (level: number) => void;
  onApplyLink: (href: string) => void;
  copied: boolean;
  onCopyAll: () => void;
  isStuck?: boolean;
  className?: string;
}) {
  const state = useEditorState({
    editor,
    selector({ editor }) {
      if (!editor) return null;
      return {
        bold: editor.isActive("bold"),
        italic: editor.isActive("italic"),
        strike: editor.isActive("strike"),
        code: editor.isActive("code"),
        codeBlock: editor.isActive("codeBlock"),
        headingLevel: ([1, 2, 3, 4] as const).find((level) =>
          editor.isActive("heading", { level }),
        ) ?? 0,
        bulletList: editor.isActive("bulletList"),
        orderedList: editor.isActive("orderedList"),
        taskList: editor.isActive("taskList"),
        blockquote: editor.isActive("blockquote"),
        link: editor.isActive("link"),
      };
    },
  });
  if (!state) return null;

  return (
    <div
      role="group"
      aria-label="Document formatting"
      data-toolbar=""
      className={cn(
        // Flat rule rather than a floating pill; the background only exists so
        // scrolled content does not show through while the bar is stuck.
        "flex items-center gap-1 border-b bg-editor-background py-[13px]",
        // Too many controls to fit a phone, so the row scrolls sideways rather
        // than wrapping or pushing the page wider. Both menus are portalled,
        // so the overflow container does not clip them.
        "no-scrollbar overflow-x-auto",
        isStuck && "shadow-[0_6px_12px_-10px_var(--toolbar-border)]",
        className,
      )}
    >
      <ToolbarButton
        label={`Bold (${formatShortcut("editorBold")})`}
        active={!isSourceMode && state.bold}
        onClick={() => onCommand("bold")}
      >
        <BoldIcon />
      </ToolbarButton>
      <ToolbarButton
        label={`Italic (${formatShortcut("editorItalic")})`}
        active={!isSourceMode && state.italic}
        onClick={() => onCommand("italic")}
      >
        <ItalicIcon />
      </ToolbarButton>
      <ToolbarButton
        label={`Strikethrough (${formatShortcut("editorStrike")})`}
        active={!isSourceMode && state.strike}
        onClick={() => onCommand("strike")}
      >
        <StrikethroughIcon />
      </ToolbarButton>
      <ToolbarButton
        label={`Inline code (${formatShortcut("editorCode")})`}
        active={!isSourceMode && state.code}
        onClick={() => onCommand("code")}
      >
        <CodeIcon />
      </ToolbarButton>
      <ToolbarButton
        label="Code block"
        active={!isSourceMode && state.codeBlock}
        onClick={() => onCommand("codeBlock")}
      >
        <SquareCodeIcon />
      </ToolbarButton>

      <Separator orientation="vertical" className="mx-[5px] !h-[25px] shrink-0 !self-center" />

      <HeadingMenu
        level={isSourceMode ? 0 : state.headingLevel}
        showActive={!isSourceMode}
        onSelect={onSetHeading}
      />

      <Separator orientation="vertical" className="mx-[5px] !h-[25px] shrink-0 !self-center" />

      <ToolbarButton
        label={`Bullet list (${formatShortcut("editorBulletList")})`}
        active={!isSourceMode && state.bulletList}
        onClick={() => onCommand("bullet")}
      >
        <ListIcon />
      </ToolbarButton>
      <ToolbarButton
        label={`Numbered list (${formatShortcut("editorOrderedList")})`}
        active={!isSourceMode && state.orderedList}
        onClick={() => onCommand("ordered")}
      >
        <ListOrderedIcon />
      </ToolbarButton>
      <ToolbarButton
        label="Checklist"
        active={!isSourceMode && state.taskList}
        onClick={() => onCommand("task")}
      >
        <ListTodoIcon />
      </ToolbarButton>
      <ToolbarButton
        label="Quote"
        active={!isSourceMode && state.blockquote}
        onClick={() => onCommand("quote")}
      >
        <QuoteIcon />
      </ToolbarButton>
      <ToolbarButton
        label="Divider"
        onClick={() => onCommand("divider")}
      >
        <MinusIcon />
      </ToolbarButton>

      <LinkPopover
        active={!isSourceMode && state.link}
        currentHref={isSourceMode ? "" : (editor?.getAttributes("link").href ?? "")}
        onApply={onApplyLink}
      />

      <Separator orientation="vertical" className="mx-[5px] !h-[25px] shrink-0 !self-center" />

      <ToolbarButton
        label="Markdown source"
        active={isSourceMode}
        onClick={onToggleSourceMode}
      >
        <FileCodeIcon />
      </ToolbarButton>
      {/* Line numbers only mean anything while the source is showing. */}
      {isSourceMode ? (
        <ToolbarButton
          label="Line numbers"
          active={showLineNumbers}
          onClick={onToggleLineNumbers}
        >
          <HashIcon />
        </ToolbarButton>
      ) : null}
      <ToolbarButton
        label={copied ? "Copied" : "Copy all text"}
        onClick={onCopyAll}
      >
        {copied ? <CheckIcon /> : <CopyIcon />}
      </ToolbarButton>
    </div>
  );
}

const HEADING_ICONS = [
  HeadingIcon,
  Heading1Icon,
  Heading2Icon,
  Heading3Icon,
  Heading4Icon,
] as const;

/**
 * One control for every heading level: the trigger shows the level in play,
 * and the menu offers the rest. Replaces a row of per-level buttons that only
 * ever covered two of the four levels the schema allows.
 */
function HeadingMenu({
  level,
  showActive,
  onSelect,
}: {
  level: number;
  showActive: boolean;
  onSelect: (level: number) => void;
}) {
  const Icon = HEADING_ICONS[level] ?? HeadingIcon;
  const active = showActive && level > 0;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Heading level"
            title="Heading level"
            className={cn(
              "size-[27px] min-w-[27px] rounded-md text-editor-foreground hover:bg-secondary [&_svg:not([class*='size-'])]:size-[15px]",
              active && "bg-secondary text-foreground",
            )}
          />
        }
      >
        <Icon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-40">
        <DropdownMenuRadioGroup
          value={String(level)}
          onValueChange={(value) => onSelect(Number(value))}
        >
          <DropdownMenuRadioItem value="0">Body text</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="1">Heading 1</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="2">Heading 2</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="3">Heading 3</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="4">Heading 4</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function LinkPopover({
  active,
  currentHref,
  onApply,
}: {
  active: boolean;
  currentHref: string;
  onApply: (href: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState("");

  function openWithCurrent() {
    setUrl(currentHref);
    setOpen(true);
  }

  function apply() {
    onApply(url.trim());
    setOpen(false);
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => (next ? openWithCurrent() : setOpen(false))}
    >
      <PopoverTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Edit link"
            title="Edit link"
            className={cn(active && "bg-accent text-accent-foreground")}
          />
        }
      >
        <Link2Icon />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-2">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            apply();
          }}
          className="flex gap-1"
        >
          <Input
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            aria-label="Link URL"
            placeholder="https://example.com"
            type="url"
            autoFocus
          />
          <Button type="submit" size="icon" aria-label="Apply link">
            <CheckIcon />
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}
