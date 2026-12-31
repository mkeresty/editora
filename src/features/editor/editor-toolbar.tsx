"use client";
import { useCallback, useState, type RefObject } from "react";
import { useEditorState, type useEditor } from "@tiptap/react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatShortcut } from "@/lib/shortcuts/registry";
import type { MarkdownSourceHandle } from "./markdown-source";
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
} from "lucide-react";
import {
  insertBlock,
  insertLink,
  setHeading,
  toggleFence,
  toggleLinePrefix,
  toggleOrderedList,
  toggleWrap,
} from "@/features/editor/markdown-commands";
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
/**
 * Turns a multi-block selection into ONE code block holding the joined lines.
 * Tiptap's toggleCodeBlock uses setBlockType, which would convert each
 * paragraph into its own separate fence instead.
 */
function collapseIntoCodeBlock(
  editor: NonNullable<ReturnType<typeof useEditor>>,
) {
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

export function useFormatCommands(
  editor: ReturnType<typeof useEditor> | null,
  isSourceMode: boolean,
  sourceRef: RefObject<MarkdownSourceHandle | null>,
) {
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
          if (editor.isActive("codeBlock"))
            return chain.toggleCodeBlock().run();
          if (blocks > 1) return collapseIntoCodeBlock(editor);
          return chain.toggleCode().run();
        }
        case "codeBlock": {
          if (editor.isActive("codeBlock"))
            return chain.toggleCodeBlock().run();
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
    [editor, isSourceMode, sourceRef],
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
    [editor, isSourceMode, sourceRef],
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
    [editor, isSourceMode, sourceRef],
  );

  return { runFormatCommand, applyHeading, applyLink };
}

function ToolbarButton({
  command,
  active,
  onClick,
  label,
  children,
}: {
  command: string;
  active?: boolean;
  onClick: () => void;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      data-command={command}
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

export function Toolbar({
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
        headingLevel:
          ([1, 2, 3, 4] as const).find((level) =>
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
        command="editorBold"
        label={`Bold (${formatShortcut("editorBold")})`}
        active={!isSourceMode && state.bold}
        onClick={() => onCommand("bold")}
      >
        <BoldIcon />
      </ToolbarButton>
      <ToolbarButton
        command="editorItalic"
        label={`Italic (${formatShortcut("editorItalic")})`}
        active={!isSourceMode && state.italic}
        onClick={() => onCommand("italic")}
      >
        <ItalicIcon />
      </ToolbarButton>
      <ToolbarButton
        command="editorStrike"
        label={`Strikethrough (${formatShortcut("editorStrike")})`}
        active={!isSourceMode && state.strike}
        onClick={() => onCommand("strike")}
      >
        <StrikethroughIcon />
      </ToolbarButton>
      <ToolbarButton
        command="editorCode"
        label={`Inline code (${formatShortcut("editorCode")})`}
        active={!isSourceMode && state.code}
        onClick={() => onCommand("code")}
      >
        <CodeIcon />
      </ToolbarButton>
      <ToolbarButton
        command="editorCodeBlock"
        label="Code block"
        active={!isSourceMode && state.codeBlock}
        onClick={() => onCommand("codeBlock")}
      >
        <SquareCodeIcon />
      </ToolbarButton>

      <Separator
        orientation="vertical"
        className="mx-[5px] !h-[25px] shrink-0 !self-center"
      />

      <HeadingMenu
        level={isSourceMode ? 0 : state.headingLevel}
        showActive={!isSourceMode}
        onSelect={onSetHeading}
      />

      <Separator
        orientation="vertical"
        className="mx-[5px] !h-[25px] shrink-0 !self-center"
      />

      <ToolbarButton
        command="editorBulletList"
        label={`Bullet list (${formatShortcut("editorBulletList")})`}
        active={!isSourceMode && state.bulletList}
        onClick={() => onCommand("bullet")}
      >
        <ListIcon />
      </ToolbarButton>
      <ToolbarButton
        command="editorOrderedList"
        label={`Numbered list (${formatShortcut("editorOrderedList")})`}
        active={!isSourceMode && state.orderedList}
        onClick={() => onCommand("ordered")}
      >
        <ListOrderedIcon />
      </ToolbarButton>
      <ToolbarButton
        command="editorTaskList"
        label="Checklist"
        active={!isSourceMode && state.taskList}
        onClick={() => onCommand("task")}
      >
        <ListTodoIcon />
      </ToolbarButton>
      <ToolbarButton
        command="editorQuote"
        label="Quote"
        active={!isSourceMode && state.blockquote}
        onClick={() => onCommand("quote")}
      >
        <QuoteIcon />
      </ToolbarButton>
      <ToolbarButton
        command="editorDivider"
        label="Divider"
        onClick={() => onCommand("divider")}
      >
        <MinusIcon />
      </ToolbarButton>

      <LinkPopover
        active={!isSourceMode && state.link}
        currentHref={
          isSourceMode ? "" : (editor?.getAttributes("link").href ?? "")
        }
        onApply={onApplyLink}
      />

      <Separator
        orientation="vertical"
        className="mx-[5px] !h-[25px] shrink-0 !self-center"
      />

      <ToolbarButton
        command="editorSource"
        label="Markdown source"
        active={isSourceMode}
        onClick={onToggleSourceMode}
      >
        <FileCodeIcon />
      </ToolbarButton>
      {/* Line numbers only mean anything while the source is showing. */}
      {isSourceMode ? (
        <ToolbarButton
          command="editorLineNumbers"
          label="Line numbers"
          active={showLineNumbers}
          onClick={onToggleLineNumbers}
        >
          <HashIcon />
        </ToolbarButton>
      ) : null}
      <ToolbarButton
        command="editorCopy"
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
            data-command="editorHeading"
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
            data-command="editorLink"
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
