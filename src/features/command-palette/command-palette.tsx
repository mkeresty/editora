"use client";

import {
  FileTextIcon,
  GitBranchIcon,
  KeyboardIcon,
  UsersIcon,
  TypeIcon,
  PanelLeftIcon,
  FilesIcon,
  FilePlus,
  FolderPlus,
  FileUp,
  Download,
  Share,
  History,
  Pencil,
  Copy,
  FolderInput,
  Trash2,
  MessageSquare,
  MessageSquarePlus,
  Bold,
  Italic,
  Strikethrough,
  Code,
  Link,
  Undo,
  Redo,
  Bell,
  Home,
  UserPlus,
  LogOut,
  Moon,
  Sun,
  Monitor,
} from "lucide-react";
import { defaultFilter } from "cmdk";
import { useGlobalShortcuts } from "@/lib/shortcuts/use-shortcuts";
import { useImportMarkdown } from "@/features/documents/import-markdown";
import { SHORTCUTS, type ShortcutGroup } from "@/lib/shortcuts/registry";
import { useRouter } from "next/navigation";
import { useState, useRef } from "react";
import { useTheme } from "next-themes";
import { toast } from "sonner";

import { authClient } from "@/lib/auth/client";
import { createDocumentAction } from "@/features/documents/actions";
import { useCommandPalette } from "@/features/command-palette/command-palette-provider";
import { useFocusMode } from "@/features/workspace/ui-state";
import { useSidebar } from "@/components/ui/sidebar";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command";
import {
  mergeDocumentMatches,
  MAX_SEARCH_LENGTH,
} from "@/lib/documents/search";
import { useWorkspaceSearch } from "./use-workspace-search";
import { formatShortcut } from "@/lib/shortcuts/registry";

export type PaletteDocument = { id: string; title: string };

type Props = {
  workspaceId: string;
  writable: boolean;
  githubEnabled: boolean;
  emailVerified: boolean;
  onFeedback: () => void;
  onShowHelp: () => void;
  onHome: () => void;
  documents: PaletteDocument[];
  onInvite?: () => void;
};

const actionIcons: Record<string, typeof FilesIcon> = {
  newDocument: FilePlus,
  newCollection: FolderPlus,
  importMarkdown: FileUp,
  exportMarkdown: Download,
  share: Share,
  history: History,
  renameDocument: Pencil,
  duplicateDocument: Copy,
  moveDocument: FolderInput,
  deleteDocument: Trash2,
  comments: MessageSquare,
  feedback: MessageSquarePlus,
  editorBold: Bold,
  editorItalic: Italic,
  editorStrike: Strikethrough,
  editorCode: Code,
  editorLink: Link,
  editorUndo: Undo,
  editorRedo: Redo,
  mentions: Bell,
  home: Home,
  invite: UserPlus,
  signOut: LogOut,
  themeLight: Sun,
  themeDark: Moon,
  themeSystem: Monitor,
};

const icons = {
  Documents: FilesIcon,
  Editor: TypeIcon,
  GitHub: GitBranchIcon,
  General: KeyboardIcon,
  Workspace: UsersIcon,
  View: PanelLeftIcon,
} satisfies Record<ShortcutGroup, typeof FilesIcon>;

// Keep fuzzy document search, but never let a weak fuzzy match run an
// unrelated command. Stable keywords also work while typing codes one key at a time.
function rankResult(value: string, input: string, keywords?: string[]) {
  if (keywords?.[0] !== "action")
    return defaultFilter(value, input, keywords?.slice(1));
  const [, id, key, ...aliases] = keywords;
  const query = input.trim().toLowerCase();
  if (query.startsWith(":")) return key.startsWith(query) ? 1 : 0;
  const label = value.toLowerCase();
  if (label === query) return 1;
  if (label.startsWith(query)) return 0.95;
  const text = [label, id, ...aliases].join(" ").toLowerCase();
  return query.split(/\s+/).every((word) => text.includes(word)) ? 0.8 : 0;
}

const aliases: Record<string, string[]> = {
  editorTaskList: ["checklist"],
  editorCopy: ["copy all text"],
  editorLink: ["edit link"],
  editorParagraph: ["body text"],
  focusMode: ["enter exit"],
  history: ["versions"],
  mentions: ["notifications"],
  invite: ["invite people"],
  exportMarkdown: ["download .md"],
  github: ["repository", "sync"],
  feedback: ["report a bug", "feature request", "contact support", "suggestion"],
  shortcutsHelp: ["hotkeys", "key bindings"],
};

function control(id: string) {
  return document.querySelector<HTMLElement>(
    `[data-command="${id}"]:not(:disabled):not([aria-disabled="true"])`,
  );
}

const editorEvents = new Set([
  "save",
  "editorUndo",
  "editorRedo",
  "editorHeading1",
  "editorHeading2",
  "editorHeading3",
  "editorHeading4",
  "editorParagraph",
]);
type Action = () => void;

function contextualAction(id: string): Action | undefined {
  if (editorEvents.has(id)) {
    if (!control("editorSource")) return;
    return () =>
      window.dispatchEvent(
        new CustomEvent("editora:editor-action", { detail: id }),
      );
  }
  const target = control(id);
  if (!target) return;
  return () => {
    if (!target.isConnected) return;
    if (
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement ||
      [
        "githubEnd",
        "githubStop",
        "githubAdd",
        "githubSave",
        "githubCompare",
        "githubConnectFolder",
      ].includes(id)
    ) {
      target.focus();
      if (id === "renameDocument" && target instanceof HTMLInputElement)
        target.select();
    } else {
      target.click();
    }
  };
}

export function CommandPalette({
  emailVerified,
  workspaceId,
  writable,
  githubEnabled,
  onInvite,
  onHome,
  documents,
  onFeedback,
  onShowHelp,
}: Props) {
  const router = useRouter();
  const { isOpen, setOpen, open } = useCommandPalette();
  const { setTheme } = useTheme();
  const { toggleSidebar } = useSidebar();
  const { focused, toggle } = useFocusMode();
  const chooseFile = useImportMarkdown(workspaceId);
  const pending = useRef<Action | null>(null);

  async function handleNewDocument(folderId: string | null = null) {
    const result = await createDocumentAction(workspaceId, folderId);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    setOpen(false);
    router.push(`/app/doc/${result.documentId}`);
    router.refresh();
  }

  function handleSignOut() {
    void (async () => {
      const { error } = await authClient.signOut();
      if (error) {
        toast.error("Could not sign out. Please try again.");
        return;
      }
      setOpen(false);
      router.replace("/sign-in");
      router.refresh();
    })();
  }

  const actions: Record<string, Action | undefined> = {
    palette: () => open("all"),
    quickOpen: () => open("documents"),
    feedback: onFeedback,
    shortcutsHelp: onShowHelp,
    verifyEmail: emailVerified ? undefined : () => router.push("/verify-email"),
    home: onHome,
    invite: onInvite,
    signOut: handleSignOut,
    focusMode: toggle,
    toggleSidebar,
    themeDark: () => setTheme("dark"),
    themeLight: () => setTheme("light"),
    themeSystem: () => setTheme("system"),
    ...(writable && {
      newDocument: () => void handleNewDocument(),
      newCollection: () =>
        window.dispatchEvent(new CustomEvent("editora:new-collection")),
      importMarkdown: chooseFile,
    }),
    ...(githubEnabled && {
      github: () => router.push(`/app/github?workspaceId=${workspaceId}`),
      githubDirect: () =>
        router.push(`/app/github/direct?workspaceId=${workspaceId}`),
    }),
  };

  function resolve(id: string) {
    return actions[id] ?? contextualAction(id);
  }

  // Save and comments already have document-scoped listeners.
  useGlobalShortcuts(
    Object.fromEntries(
      SHORTCUTS.filter(
        ({ id, keys, displayOnly }) =>
          !displayOnly &&
          !keys.key.startsWith(":") &&
          id !== "comments" &&
          id !== "save",
      ).map(({ id }) => [
        id,
        () => {
          if (isOpen) return false;
          const action = resolve(id);
          if (!action) return false;
          action();
          return true;
        },
      ]),
    ),
  );

  function select(id: string) {
    const action = resolve(id);
    if (!action) return;
    // Keep native file pickers, links and clipboard access in the user gesture.
    if (
      id === "importMarkdown" ||
      id === "editorCopy" ||
      control(id) instanceof HTMLAnchorElement
    )
      action();
    else pending.current = action;
    setOpen(false);
  }

  return (
    <CommandDialog
      filter={rankResult}
      open={isOpen}
      onOpenChange={(next) => setOpen(next)}
      onOpenChangeComplete={(opened) => {
        if (opened) return;
        // Let the dialog restore focus before opening another popup or formatting a selection.
        const action = pending.current;
        pending.current = null;
        action?.();
      }}
      className="sm:max-w-xl"
    >
      <PaletteContents
        key={workspaceId}
        {...{ workspaceId, documents, focused, resolve, select }}
      />
    </CommandDialog>
  );
}

function PaletteContents({
  workspaceId,
  documents,
  focused,
  resolve,
  select,
}: Pick<Props, "workspaceId" | "documents"> & {
  focused: boolean;
  resolve: (id: string) => Action | undefined;
  select: (id: string) => void;
}) {
  const { mode, setOpen } = useCommandPalette();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [commands] = useState(() =>
    SHORTCUTS.filter(({ id }) => id !== "palette" && resolve(id)),
  );
  const search = query.trim().toLowerCase();
  const code = mode === "all" && search.startsWith(":");
  const { matches, loading, failed } = useWorkspaceSearch(
    workspaceId,
    code ? "" : query,
  );
  const options = code
    ? []
    : mode === "all" && !search
      ? mergeDocumentMatches(documents.slice(0, 3), [])
      : mergeDocumentMatches(documents, matches);

  return (
    <>
      <CommandInput
        maxLength={MAX_SEARCH_LENGTH}
        value={query}
        onValueChange={setQuery}
        placeholder={
          mode === "documents"
            ? "Jump to document…"
            : "Type a command or search…"
        }
      />
      <CommandList>
        {failed ? (
          <p role="status" className="px-3 py-2 text-xs text-muted-foreground">
            Content search is unavailable. Showing local titles.
          </p>
        ) : null}
        <CommandEmpty>
          {loading ? "Searching documents…" : "No results found."}
        </CommandEmpty>

        {options.length > 0 ? (
          <CommandGroup
            heading={mode === "documents" ? "Documents" : "Quick open"}
          >
            {options.map((doc, index) => (
              <CommandItem
                key={doc.excerpt ? `${doc.id}:${query}` : doc.id}
                value={`${doc.title} ${index}`}
                keywords={doc.excerpt ? ["document", query] : undefined}
                onSelect={() => {
                  setOpen(false);
                  router.push(`/app/doc/${doc.id}`);
                }}
              >
                <FileTextIcon />
                <span className="flex min-w-0 flex-col">
                  <span className="truncate">{doc.title}</span>
                  {doc.excerpt ? (
                    <span className="truncate text-xs text-muted-foreground">
                      {doc.excerpt}
                    </span>
                  ) : null}
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}

        {mode === "all" &&
          Object.entries(icons).map(([group, GroupIcon]) => {
            const items = commands.filter((item) => item.group === group);
            if (!items.length) return null;
            return (
              <CommandGroup key={group} heading={group}>
                {items.map(({ id, label, keys }) => {
                  const Icon = actionIcons[id] ?? GroupIcon;
                  const title =
                    id === "focusMode"
                      ? focused
                        ? "Exit focus mode"
                        : "Enter focus mode"
                      : label;
                  return (
                    <CommandItem
                      key={id}
                      value={title}
                      keywords={[
                        "action",
                        id,
                        keys.key,
                        ...(aliases[id] ?? []),
                      ]}
                      onSelect={() => select(id)}
                    >
                      <Icon />
                      <span>{title}</span>
                      <CommandShortcut className="whitespace-nowrap tracking-normal">
                        {formatShortcut(id)}
                      </CommandShortcut>
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            );
          })}
      </CommandList>
      {mode === "all" && (
        <div className="flex justify-between border-t px-3 py-2 text-xs text-muted-foreground">
          <span>
            Type a name or a code like <kbd>:wh</kbd>
          </span>
          <button
            type="button"
            onClick={() => select("shortcutsHelp")}
            className="hover:text-foreground"
          >
            Shortcuts {formatShortcut("shortcutsHelp")}
          </button>
        </div>
      )}
    </>
  );
}
