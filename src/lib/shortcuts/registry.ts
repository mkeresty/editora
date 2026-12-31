/**
 * Central keyboard shortcut registry (TASK.md §7).
 *
 * Every binding in the app is declared here exactly once. The same data drives
 * the global key handler, the command palette, and the shortcut help screen,
 * so bindings can never drift apart.
 */

export type ShortcutGroup =
  "General" | "Documents" | "Editor" | "View" | "GitHub" | "Workspace";

export type ShortcutDef = {
  id: string;
  label: string;
  group: ShortcutGroup;
  keys: {
    mod?: boolean;
    shift?: boolean;
    alt?: boolean;
    /** Lowercase `KeyboardEvent.key` base name. */
    key: string;
  };
  /**
   * Allow firing while focus is inside inputs/text areas (e.g. the editor).
   * Defaults to false so typing never triggers surprises.
   */
  allowInInput?: boolean;
  /** Display-only entries describe editor bindings handled by Tiptap. */
  displayOnly?: boolean;
};

// Less frequent actions use a mnemonic in the quick menu. This avoids
// reserving dozens of browser and operating-system key combinations.
function command(
  group: ShortcutGroup,
  id: string,
  label: string,
  key: string,
): ShortcutDef {
  return {
    group,
    id,
    label,
    keys: key.startsWith(":") ? { key } : { mod: true, alt: true, key },
    allowInInput: true,
  };
}

export const SHORTCUTS: readonly ShortcutDef[] = [
  {
    id: "palette",
    label: "Open command palette",
    group: "General",
    keys: { mod: true, key: "k" },
    allowInInput: true,
  },
  {
    id: "quickOpen",
    label: "Quick open document",
    group: "General",
    keys: { mod: true, key: "p" },
    allowInInput: true,
  },
  {
    id: "shortcutsHelp",
    label: "Show keyboard shortcuts",
    group: "General",
    keys: { mod: true, key: "/" },
    allowInInput: true,
  },
  command("General", "feedback", "Send feedback", ":fb"),
  {
    id: "toggleSidebar",
    label: "Toggle sidebar",
    group: "View",
    keys: { mod: true, key: "\\" },
    allowInInput: true,
  },
  {
    id: "focusMode",
    label: "Toggle focus mode",
    group: "View",
    keys: { mod: true, key: "." },
    allowInInput: true,
  },
  {
    id: "save",
    label: "Save document",
    group: "Editor",
    keys: { mod: true, key: "s" },
    allowInInput: true,
  },
  {
    id: "comments",
    label: "Comment on the document or selected text",
    group: "Editor",
    keys: { mod: true, alt: true, key: "m" },
    allowInInput: true,
  },
  {
    id: "newDocument",
    label: "New document",
    group: "Documents",
    keys: { mod: true, alt: true, key: "n" },
  },
  {
    id: "newCollection",
    label: "New collection",
    group: "Documents",
    keys: { mod: true, alt: true, key: "c" },
  },
  {
    id: "signOut",
    label: "Sign out",
    group: "General",
    keys: { mod: true, shift: true, key: "q" },
  },

  // Display-only: handled natively by Tiptap inside the editor.
  {
    id: "editorBold",
    label: "Bold",
    group: "Editor",
    keys: { mod: true, key: "b" },
    displayOnly: true,
  },
  {
    id: "editorItalic",
    label: "Italic",
    group: "Editor",
    keys: { mod: true, key: "i" },
    displayOnly: true,
  },
  {
    id: "editorStrike",
    label: "Strikethrough",
    group: "Editor",
    keys: { mod: true, shift: true, key: "s" },
    displayOnly: true,
  },
  {
    id: "editorCode",
    label: "Inline code",
    group: "Editor",
    keys: { mod: true, key: "e" },
    displayOnly: true,
  },
  {
    id: "editorLink",
    label: "Insert link",
    group: "Editor",
    keys: { mod: true, alt: true, key: "k" },
    allowInInput: true,
  },
  {
    id: "editorBulletList",
    label: "Bullet list",
    group: "Editor",
    keys: { mod: true, shift: true, key: "8" },
    displayOnly: true,
  },
  {
    id: "editorOrderedList",
    label: "Numbered list",
    group: "Editor",
    keys: { mod: true, shift: true, key: "7" },
    displayOnly: true,
  },
  {
    id: "editorUndo",
    label: "Undo",
    group: "Editor",
    keys: { mod: true, key: "z" },
    displayOnly: true,
  },
  {
    id: "editorRedo",
    label: "Redo",
    group: "Editor",
    keys: { mod: true, shift: true, key: "z" },
    displayOnly: true,
  },
  command("General", "verifyEmail", "Verify email", ":ve"),
  command("Workspace", "home", "Workspace home", ":wh"),
  command("Workspace", "switchWorkspace", "Switch workspace", ":ws"),
  command(
    "Workspace",
    "invite",
    "Invite collaborator and manage members",
    ":wi",
  ),
  command("Workspace", "mentions", "Mentions inbox", ":mi"),
  command("Workspace", "account", "Account menu", ":ac"),
  command("Documents", "importMarkdown", "Import Markdown", ":im"),
  command("Documents", "exportMarkdown", "Export Markdown", ":ex"),
  command("Documents", "share", "Share document", "s"),
  command("Documents", "history", "Version history", ":vh"),
  command("Documents", "renameDocument", "Rename document", ":rn"),
  command("Documents", "duplicateDocument", "Duplicate document", ":du"),
  command("Documents", "moveDocument", "Move document to collection", ":mv"),
  command("Documents", "deleteDocument", "Delete document", ":dd"),
  command("Documents", "renameCollection", "Rename collection", ":rc"),
  command("Documents", "deleteCollection", "Delete collection", ":dc"),
  command("Documents", "recoverDraft", "Recover draft", ":rd"),
  command("Documents", "retryConnection", "Retry connection", ":rt"),
  command("View", "themeLight", "Light theme", ":tl"),
  command("View", "themeDark", "Dark theme", ":td"),
  command("View", "themeSystem", "System theme", ":ts"),
  command("View", "readMode", "Read mode", ":vr"),
  command("View", "writeMode", "Write mode", ":vw"),
  command("Editor", "editorSource", "Toggle Markdown source", "x"),
  command("Editor", "editorLineNumbers", "Toggle line numbers", ":ln"),
  command("Editor", "editorCopy", "Copy Markdown", ":cp"),
  command("Editor", "editorCodeBlock", "Code block", ":cb"),
  command("Editor", "editorHeading", "Heading level", ":hl"),
  command("Editor", "editorParagraph", "Paragraph", "0"),
  command("Editor", "editorHeading1", "Heading 1", "1"),
  command("Editor", "editorHeading2", "Heading 2", "2"),
  command("Editor", "editorHeading3", "Heading 3", "3"),
  command("Editor", "editorHeading4", "Heading 4", "4"),
  command("Editor", "editorTaskList", "Task list", ":tk"),
  command("Editor", "editorQuote", "Blockquote", ":bq"),
  command("Editor", "editorDivider", "Horizontal divider", ":hr"),
  command("Documents", "retrySave", "Retry save", ":rs"),
  command("Documents", "reviewTitle", "Review title conflict", ":tc"),
  command("GitHub", "githubStop", "Go to Stop sync", ":ss"),
  command("GitHub", "githubEnd", "Go to End GitHub session", ":ge"),
  command("GitHub", "githubReview", "Review GitHub commit approval", ":ga"),
  command("GitHub", "githubAutosave", "Review GitHub autosave", ":as"),
  command("GitHub", "githubDiscard", "Discard GitHub draft", ":dg"),
  command("GitHub", "githubCompare", "Import or compare file", ":ic"),
  command("GitHub", "githubPreview", "Preview new file on GitHub", ":pv"),
  command("GitHub", "githubAdd", "Review adding selected notes", ":an"),
  command("GitHub", "githubSelectFolder", "Switch connected folder", ":sf"),
  command("GitHub", "githubCommit", "Open commit on GitHub", ":cm"),
  command("GitHub", "githubConnectFolder", "Review folder connection", ":fc"),
  command(
    "GitHub",
    "browseCollection",
    "Browse collection on GitHub files",
    ":bc",
  ),
  command(
    "Documents",
    "newInCollection",
    "New document in current collection",
    ":nc",
  ),
  command("GitHub", "github", "GitHub files", "g"),
  command("GitHub", "githubDirect", "GitHub only", ":go"),
  command("GitHub", "openGithubFile", "Open file on GitHub", ":gf"),
  command("GitHub", "githubOpen", "Open on GitHub", ":gh"),
  command("GitHub", "githubSetup", "GitHub files and setup", ":gs"),
  command("GitHub", "githubReader", "Install GitHub reader", ":gr"),
  command("GitHub", "githubPublisher", "Install GitHub publisher", ":gp"),
  command(
    "GitHub",
    "githubInstallations",
    "Manage GitHub installations",
    ":gi",
  ),
  command("GitHub", "githubConnect", "Connect GitHub", ":gc"),
  command(
    "GitHub",
    "githubConnectPublisher",
    "Connect GitHub publisher",
    ":gw",
  ),
  command("GitHub", "githubBrowse", "Browse GitHub files", ":gb"),
  command("GitHub", "githubPublish", "Publish to GitHub", ":pu"),
  command("GitHub", "githubImport", "Import from GitHub", ":ig"),
  command("GitHub", "githubFolder", "Connect GitHub folder", ":cf"),
  command("GitHub", "githubPublishFolder", "Publish folder", ":pf"),
  command("GitHub", "githubSync", "Review two-way sync consent", ":sy"),
  command("GitHub", "githubSave", "Save changes to GitHub", ":sv"),
  command("GitHub", "githubRefresh", "Refresh from GitHub", ":rf"),
  command("GitHub", "githubDownload", "Download Markdown", ":dl"),
  command("GitHub", "githubDisconnect", "Disconnect GitHub", ":gd"),
  command("GitHub", "githubBack", "Back to GitHub file list", ":bl"),
];

export type ShortcutId = Extract<(typeof SHORTCUTS)[number]["id"], string>;

export function getShortcut(id: ShortcutId): ShortcutDef {
  const def = SHORTCUTS.find((shortcut) => shortcut.id === id);
  if (!def) throw new Error(`Unknown shortcut: ${id}`);
  return def;
}

export function isMacPlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  return /mac|iphone|ipad/i.test(navigator.userAgent);
}

/** Human-readable combo, e.g. "⌘K" (macOS) or "Ctrl+K" elsewhere. */
export function formatShortcut(id: ShortcutId, mac = isMacPlatform()): string {
  const { keys } = getShortcut(id);
  if (keys.key.startsWith(":"))
    return `${formatShortcut("palette", mac)} ${keys.key} ↵`;
  const parts: string[] = [];
  if (keys.mod) parts.push(mac ? "⌘" : "Ctrl");
  if (keys.shift) parts.push(mac ? "⇧" : "Shift");
  if (keys.alt) parts.push(mac ? "⌥" : "Alt");
  parts.push(keys.key.toUpperCase());
  return parts.join(mac ? "" : "+");
}

/** True when a KeyboardEvent matches a registry entry. */
export function matchesShortcut(
  event: {
    code?: string;
    metaKey: boolean;
    ctrlKey: boolean;
    shiftKey: boolean;
    altKey: boolean;
    key: string;
  },
  def: ShortcutDef,
  mac = isMacPlatform(),
): boolean {
  const modHeld = mac ? event.metaKey : event.ctrlKey;
  if (!!def.keys.mod !== modHeld) return false;
  // The other modifier must not be held (avoids ⌘⇧K firing ⌘K).
  if (def.keys.mod && (mac ? event.ctrlKey : event.metaKey)) return false;
  if (!!def.keys.shift !== event.shiftKey) return false;
  if (!!def.keys.alt !== event.altKey) return false;
  if (def.keys.key.startsWith(":")) return false;
  if (event.key.toLowerCase() === def.keys.key) return true;
  // Option can produce a symbol or dead key, and Shift changes digit keys.
  return (
    !!event.code &&
    (event.altKey || event.shiftKey) &&
    !/^[a-z0-9]$/i.test(event.key) &&
    event.code ===
      (/^\d$/.test(def.keys.key) ? "Digit" : "Key") + def.keys.key.toUpperCase()
  );
}
