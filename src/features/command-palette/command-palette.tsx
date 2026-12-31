"use client";

import {
  FileTextIcon,
  FolderPlusIcon,
  HomeIcon,
  LogOutIcon,
  MoonStarIcon,
  PanelLeftIcon,
  PlusIcon,
  UserPlusIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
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
  CommandSeparator,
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
  onHome: () => void;
  documents: PaletteDocument[];
  onInvite?: () => void;
};

export function CommandPalette(props: Props) {
  const { isOpen, setOpen } = useCommandPalette();
  return (
    <CommandDialog
      open={isOpen}
      onOpenChange={(next) => setOpen(next)}
      className="sm:max-w-xl"
    >
      <PaletteContents key={props.workspaceId} {...props} />
    </CommandDialog>
  );
}

// Keep the query and its results inside the dialog lifecycle so reopening the
// palette always starts with an empty search.
function PaletteContents({
  workspaceId,
  writable,
  documents,
  onInvite,
  onHome,
}: Props) {
  const router = useRouter();
  const { setTheme } = useTheme();
  const { toggleSidebar } = useSidebar();
  const { focused, toggle: toggleFocusMode } = useFocusMode();
  const { mode, setOpen } = useCommandPalette();
  const [query, setQuery] = useState("");
  const { matches, loading, failed } = useWorkspaceSearch(workspaceId, query);
  const options = mergeDocumentMatches(documents, matches);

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
                keywords={doc.excerpt ? [query] : undefined}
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

        {mode === "all" ? (
          <>
            {options.length > 0 ? <CommandSeparator /> : null}

            {writable ? (
              <>
                <CommandGroup heading="Create">
                  <CommandItem onSelect={() => void handleNewDocument(null)}>
                    <PlusIcon />
                    New document
                    <span className="text-xs tracking-widest text-muted-foreground ml-auto">
                      {formatShortcut("newDocument")}
                    </span>
                  </CommandItem>
                  <CommandItem
                    onSelect={() => {
                      window.dispatchEvent(
                        new CustomEvent("editora:new-collection"),
                      );
                      setOpen(false);
                    }}
                  >
                    <FolderPlusIcon />
                    New collection
                    <span className="text-xs tracking-widest text-muted-foreground ml-auto">
                      {formatShortcut("newCollection")}
                    </span>
                  </CommandItem>
                </CommandGroup>

                <CommandSeparator />
              </>
            ) : null}
            <CommandGroup heading="Workspace">
              {onInvite ? (
                <CommandItem
                  onSelect={() => {
                    setOpen(false);
                    onInvite();
                  }}
                >
                  <UserPlusIcon />
                  Invite collaborator
                </CommandItem>
              ) : null}
              <CommandItem
                onSelect={() => {
                  setOpen(false);
                  onHome();
                }}
              >
                <HomeIcon />
                Workspace home
              </CommandItem>
            </CommandGroup>

            <CommandSeparator />

            <CommandGroup heading="View">
              <CommandItem
                onSelect={() => {
                  toggleFocusMode();
                  setOpen(false);
                }}
              >
                <MoonStarIcon />
                {focused ? "Exit focus mode" : "Enter focus mode"}
                <span className="text-xs tracking-widest text-muted-foreground ml-auto">
                  {formatShortcut("focusMode")}
                </span>
              </CommandItem>
              <CommandItem
                onSelect={() => {
                  toggleSidebar();
                  setOpen(false);
                }}
              >
                <PanelLeftIcon />
                Toggle sidebar
                <span className="text-xs tracking-widest text-muted-foreground ml-auto">
                  {formatShortcut("toggleSidebar")}
                </span>
              </CommandItem>
              <CommandItem
                onSelect={() => {
                  setTheme("dark");
                  setOpen(false);
                }}
              >
                Dark theme
              </CommandItem>
              <CommandItem
                onSelect={() => {
                  setTheme("light");
                  setOpen(false);
                }}
              >
                Light theme
              </CommandItem>
              <CommandItem
                onSelect={() => {
                  setTheme("system");
                  setOpen(false);
                }}
              >
                System theme
              </CommandItem>
            </CommandGroup>

            <CommandSeparator />

            <CommandGroup heading="Account">
              <CommandItem onSelect={handleSignOut}>
                <LogOutIcon />
                Sign out
                <span className="text-xs tracking-widest text-muted-foreground ml-auto">
                  {formatShortcut("signOut")}
                </span>
              </CommandItem>
            </CommandGroup>
          </>
        ) : null}
      </CommandList>
    </>
  );
}
