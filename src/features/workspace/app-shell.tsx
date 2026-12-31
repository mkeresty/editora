"use client";

import {
  ChevronsUpDownIcon,
  GitBranchIcon,
  LogOutIcon,
  MessageSquarePlusIcon,
  SearchIcon,
  UserPlusIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import {
  useEffect,
  useRef,
  useState,
  useTransition,
  useSyncExternalStore,
} from "react";
import { toast } from "sonner";

import type { WorkspaceRole } from "@/db/schema";
import { canEdit } from "@/lib/workspaces/access";
import { switchWorkspaceAction } from "@/features/workspace/selection-actions";
import { authClient } from "@/lib/auth/client";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarInset,
  SidebarMenuButton,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { Spinner } from "@/components/ui/spinner";
import {
  DocumentTree,
  TreeActions,
  type TreeDocument,
  type TreeFolder,
} from "@/features/workspace/document-tree";
import {
  CommandPaletteProvider,
  useCommandPalette,
} from "@/features/command-palette/command-palette-provider";
import { CommandPalette } from "@/features/command-palette/command-palette";
import { MentionsInbox } from "@/features/notifications/mentions-inbox";
import { FeedbackDialog } from "@/features/workspace/feedback-dialog";
import { InviteDialog } from "@/features/workspace/invite-dialog";
import { ShortcutsHelpDialog } from "@/features/command-palette/shortcuts-help-dialog";
import { FocusModeProvider, useFocusMode } from "@/features/workspace/ui-state";
import { ImportMarkdown } from "@/features/documents/import-markdown";
import { formatShortcut } from "@/lib/shortcuts/registry";

type WorkspaceSummary = {
  id: string;
  name: string;
  slug: string;
  role: WorkspaceRole;
};

type ShellUser = {
  name: string;
  email: string;
  emailVerified: boolean;
  image: string | null;
};

export function AppProviders({ children }: { children: React.ReactNode }) {
  return (
    <FocusModeProvider>
      <CommandPaletteProvider>
        <SidebarProvider
          style={{ "--sidebar-width": "14.75rem" } as React.CSSProperties}
        >
          <FocusModeSidebarSync />
          {children}
        </SidebarProvider>
      </CommandPaletteProvider>
    </FocusModeProvider>
  );
}

export function AppShell({
  githubEnabled,
  activeWorkspace,
  user,
  workspaces,
  folders,
  documents,
  children,
}: {
  user: ShellUser;
  githubEnabled: boolean;
  activeWorkspace: WorkspaceSummary;
  workspaces: WorkspaceSummary[];
  folders: TreeFolder[];
  documents: TreeDocument[];
  children: React.ReactNode;
}) {
  const { focused } = useFocusMode();
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [switching, startSwitch] = useTransition();
  const writable = canEdit(activeWorkspace.role);
  const onInvite =
    activeWorkspace.role === "owner" ? () => setInviteOpen(true) : undefined;

  function selectWorkspace(id: string) {
    startSwitch(async () => {
      const result = await switchWorkspaceAction(id);
      toast.error(result.error);
    });
  }

  return (
    <>
      <TreeActions
        githubEnabled={githubEnabled}
        key={activeWorkspace.id}
        folders={folders}
        documents={documents}
        onHome={() => selectWorkspace(activeWorkspace.id)}
        workspaceId={activeWorkspace.id}
        writable={writable}
      />
      <Sidebar collapsible="icon">
        <SidebarHeader className="px-[14px] pt-5 pb-0 group-data-[collapsible=icon]:px-2 group-data-[collapsible=icon]:pt-4">
          <WorkspaceSwitcher
            githubEnabled={githubEnabled}
            activeWorkspace={activeWorkspace}
            workspaces={workspaces}
            onInvite={onInvite}
            onSelect={selectWorkspace}
            switching={switching}
          />
        </SidebarHeader>
        <SidebarContent>
          <DocumentTree
            githubEnabled={githubEnabled}
            workspaceId={activeWorkspace.id}
            writable={writable}
            folders={folders}
            documents={documents}
            onHome={() => selectWorkspace(activeWorkspace.id)}
          />
        </SidebarContent>
        {/* Anchored to the bottom of the sidebar — the quick-menu hint sits
            just above the rule, the profile below it. The navigation keeps
            whatever vertical space is left over. */}
        <SidebarFooter className="mt-auto gap-0 p-0 pb-5 group-data-[collapsible=icon]:pb-4">
          <div className="px-[22px] pb-2.5 group-data-[collapsible=icon]:px-2">
            {githubEnabled && (
              <a
                href={`/app/github?workspaceId=${activeWorkspace.id}`}
                aria-label="GitHub files"
                className="flex h-7 items-center gap-2 rounded-lg px-1 text-xs text-sidebar-foreground/75 hover:bg-sidebar-accent group-data-[collapsible=icon]:justify-center"
              >
                <GitBranchIcon className="size-3.5" />
                <span className="group-data-[collapsible=icon]:hidden">
                  GitHub
                </span>
              </a>
            )}
            <SidebarMenuButton
              size="sm"
              type="button"
              tooltip="Send feedback"
              aria-label="Send feedback"
              aria-haspopup="dialog"
              className="px-1 text-sidebar-foreground/75 group-data-[collapsible=icon]:justify-center"
              onClick={() => setFeedbackOpen(true)}
            >
              <MessageSquarePlusIcon />
              <span className="group-data-[collapsible=icon]:hidden">
                Send feedback
              </span>
            </SidebarMenuButton>
            <QuickMenuHint />
          </div>
          <div className="mx-[14px] h-px bg-sidebar-border group-data-[collapsible=icon]:mx-2" />
          <div className="flex items-center gap-2 pt-4 pr-[14px] pl-[22px] group-data-[collapsible=icon]:flex-col group-data-[collapsible=icon]:px-2">
            <UserMenu user={user} />
            <MentionsInbox
              key={activeWorkspace.id}
              workspaceId={activeWorkspace.id}
            />
          </div>
        </SidebarFooter>
        <SidebarRail />
      </Sidebar>
      <SidebarInset className="min-w-0 bg-workspace">
        <div className="relative flex h-svh min-h-svh flex-col">
          {/* Lives in the shell rather than the document top bar so every page
              under /app has it. Positioned to land in the 57px top bar's left
              gutter — which the bar reserves via its extra left padding.
              Hidden in focus mode so the document is the only thing on screen. */}
          {!focused ? (
            <div className="absolute top-[15px] left-5 z-20 sm:left-7">
              <SidebarTrigger
                aria-label={"Toggle sidebar (⌘\\)"}
                title={"Toggle sidebar (⌘\\)"}
                className="size-[27px] rounded-md text-editor-muted-foreground hover:bg-secondary hover:text-foreground"
              />
            </div>
          ) : null}
          <div className="flex min-h-0 flex-1 flex-col">{children}</div>
        </div>
        {focused ? <ExitFocusButton /> : null}
      </SidebarInset>
      <CommandPalette
        emailVerified={user.emailVerified}
        githubEnabled={githubEnabled}
        onFeedback={() => setFeedbackOpen(true)}
        onShowHelp={() => setHelpOpen(true)}
        documents={documents}
        workspaceId={activeWorkspace.id}
        writable={writable}
        onHome={() => selectWorkspace(activeWorkspace.id)}
        onInvite={onInvite}
      />
      <FeedbackDialog open={feedbackOpen} onOpenChange={setFeedbackOpen} />
      <ShortcutsHelpDialog open={helpOpen} onOpenChange={setHelpOpen} />
      {onInvite ? (
        <InviteDialog
          workspaceId={activeWorkspace.id}
          workspaceName={activeWorkspace.name}
          open={inviteOpen}
          onOpenChange={setInviteOpen}
        />
      ) : null}
    </>
  );
}

/** Quiet affordance that teaches ⌘K and opens the palette on click. */
const subscribeNoop = () => () => {};

function QuickMenuHint() {
  const { open } = useCommandPalette();
  // Client-only value: SSR renders "" and hydration swaps to the platform
  // combo without a text mismatch or a cascading set-state effect.
  const shortcut = useSyncExternalStore(
    subscribeNoop,
    () => formatShortcut("palette"),
    () => "",
  );

  return (
    <button
      type="button"
      onClick={() => open("all")}
      aria-label="Open quick menu"
      className="flex h-7 w-full items-center gap-2 rounded-lg px-1 text-[11px] text-sidebar-foreground/50 transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0"
    >
      <SearchIcon className="size-[13px] shrink-0" />
      <span className="truncate group-data-[collapsible=icon]:hidden">
        Quick menu
      </span>
      <kbd className="ml-auto hidden font-mono text-[10px] tracking-widest text-sidebar-foreground/45 transition-colors group-hover:text-sidebar-foreground/70 group-data-[collapsible=icon]:hidden sm:inline-flex">
        {shortcut}
      </kbd>
    </button>
  );
}

/** Focus mode keeps the sidebar out of the way until it is toggled again. */
function FocusModeSidebarSync() {
  const { focused, setFocused } = useFocusMode();
  const { setOpen } = useSidebar();
  const wasFocused = useRef(false);

  useEffect(() => {
    if (focused === wasFocused.current) return;
    wasFocused.current = focused;
    setOpen(!focused);
  }, [focused, setOpen]);

  // Escape always leaves focus mode.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && focused) setFocused(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [focused, setFocused]);

  return null;
}

function ExitFocusButton() {
  const { setFocused } = useFocusMode();

  return (
    <Button
      variant="outline"
      size="sm"
      className="fixed right-5 bottom-5 z-40 rounded-full shadow-sm"
      onClick={() => setFocused(false)}
    >
      Exit focus
      <span className="ml-1 text-xs text-muted-foreground">⌘.</span>
    </Button>
  );
}

function WorkspaceSwitcher({
  githubEnabled,
  activeWorkspace,
  workspaces,
  onInvite,
  onSelect,
  switching,
}: {
  activeWorkspace: WorkspaceSummary;
  workspaces: WorkspaceSummary[];
  onInvite?: () => void;
  githubEnabled: boolean;
  onSelect: (id: string) => void;
  switching: boolean;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <SidebarMenuButton
            size="lg"
            data-command="switchWorkspace"
            aria-label="Switch workspace"
            disabled={switching}
            className="h-auto gap-2.5 rounded-lg px-[7px] py-[3px] text-[15px] font-bold hover:bg-transparent active:bg-transparent group-data-[collapsible=icon]:size-8! group-data-[collapsible=icon]:p-0!"
          />
        }
      >
        <span className="flex aspect-square size-7 shrink-0 items-center justify-center rounded-lg bg-sidebar-primary font-heading text-[18px] font-semibold text-sidebar-primary-foreground group-data-[collapsible=icon]:size-8 group-data-[collapsible=icon]:rounded-lg group-data-[collapsible=icon]:text-lg">
          {switching ? <Spinner /> : initials(activeWorkspace.name).charAt(0)}
        </span>
        <span className="truncate leading-[1.35] font-bold text-sidebar-foreground group-data-[collapsible=icon]:hidden">
          {activeWorkspace.name}
        </span>
        <ChevronsUpDownIcon className="ml-auto size-3.5 opacity-0 transition-opacity duration-150 group-hover/menu-button:opacity-50 group-data-[collapsible=icon]:hidden" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="bottom" className="w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
          <DropdownMenuSeparator />
          {workspaces.map((workspace) => (
            <DropdownMenuItem
              key={workspace.id}
              onClick={() => onSelect(workspace.id)}
            >
              <span className="truncate">{workspace.name}</span>
              {workspace.role === "viewer" ? (
                <span className="text-xs text-muted-foreground">View only</span>
              ) : null}
              {workspace.id === activeWorkspace.id ? (
                <DropdownMenuShortcut>Current</DropdownMenuShortcut>
              ) : null}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
        {canEdit(activeWorkspace.role) ? (
          <DropdownMenuGroup>
            <DropdownMenuSeparator />
            <ImportMarkdown workspaceId={activeWorkspace.id} />
            {githubEnabled ? (
              <DropdownMenuItem
                render={
                  <a href={`/app/github?workspaceId=${activeWorkspace.id}`} />
                }
              >
                <GitBranchIcon />
                GitHub
              </DropdownMenuItem>
            ) : null}
            {onInvite ? (
              <DropdownMenuItem onClick={onInvite}>
                <UserPlusIcon />
                Invite people
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuGroup>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function initials(name: string): string {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");
}

function UserMenu({ user }: { user: ShellUser }) {
  const router = useRouter();
  const { theme, setTheme } = useTheme();
  const [isPending, startTransition] = useTransition();

  async function handleSignOut() {
    const { error } = await authClient.signOut();
    if (error) {
      toast.error("Could not sign out. Please try again.");
      return;
    }
    startTransition(() => {
      router.replace("/sign-in");
      router.refresh();
    });
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <SidebarMenuButton
            size="lg"
            data-command="account"
            aria-label={`Account: ${user.name}`}
            disabled={isPending}
            className="h-auto min-w-0 gap-2 rounded-lg px-0 py-0 text-xs hover:bg-transparent active:bg-transparent group-data-[collapsible=icon]:size-8! group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-0!"
          />
        }
      >
        <Spinner
          className={cn("size-4", isPending ? "block" : "hidden")}
          aria-hidden={isPending ? undefined : true}
        />
        <Avatar
          className={cn(
            "size-[25px] group-data-[collapsible=icon]:size-8",
            isPending && "hidden",
          )}
        >
          {user.image ? <AvatarImage src={user.image} alt="" /> : null}
          <AvatarFallback className="bg-user-avatar text-[10px] font-extrabold text-sidebar-primary-foreground group-data-[collapsible=icon]:text-[11px]">
            {initials(user.name)}
          </AvatarFallback>
        </Avatar>
        <span className="truncate font-normal text-sidebar-foreground/85 group-data-[collapsible=icon]:hidden">
          {user.name}
        </span>
        {/* Keyboard affordance: the row is the account menu's trigger. */}
        {/* Click affordance: the row opens the account menu on click. */}
        <ChevronsUpDownIcon className="ml-auto size-[17px] text-sidebar-primary group-data-[collapsible=icon]:hidden" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel>{user.email}</DropdownMenuLabel>
          {!user.emailVerified && (
            <DropdownMenuItem render={<a href="/verify-email" />}>
              Verify email
            </DropdownMenuItem>
          )}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel>Theme</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={theme}
            onValueChange={(value) => setTheme(value as string)}
          >
            <DropdownMenuRadioItem value="light">Light</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="dark">Dark</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="system">System</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          onClick={() => void handleSignOut()}
        >
          <LogOutIcon />
          Sign out
          <DropdownMenuShortcut>
            {formatShortcut("signOut")}
          </DropdownMenuShortcut>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
