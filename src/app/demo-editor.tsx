"use client";

import { EditorContent, useEditor } from "@tiptap/react";
import { DownloadIcon, FileTextIcon, RotateCcwIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { editorExtensions } from "@/features/editor/editor-extensions";
import { Toolbar, useFormatCommands } from "@/features/editor/editor-toolbar";
import {
  MarkdownSource,
  type MarkdownSourceHandle,
} from "@/features/editor/markdown-source";
import { recordDemoEdit } from "@/lib/analytics/homepage";
import { cn } from "@/lib/utils";

const samples = [
  {
    title: "The night train",
    markdown: `At eleven, the last train slips out of Lisbon. By the time the coffee cart reaches us, the city has disappeared.

## Field notes

- Record the station announcements in **Santa Apolónia**.
- Ask the conductor when the dining car opens.
- Get a window seat for the sunrise.

> Leave a little room for the things we missed.`,
  },
  {
    title: "Route map",
    markdown: `## Lisbon to Madrid

- [x] Meet at the station
- [ ] Find the sleeper car
- [ ] Change trains at the border

Send the editor a **first draft** by Friday.`,
  },
  {
    title: "Interview notes",
    markdown: `## Questions for the conductor

1. What did you notice on your first night shift?
2. Which stop do you look forward to most?
3. What do passengers leave behind?`,
  },
];

type Note = (typeof samples)[number];
const key = "editora:demo:v1";

function loadNotes() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (
      Array.isArray(saved?.notes) &&
      saved.notes.length === samples.length &&
      saved.notes.every(
        (note: Note) =>
          typeof note?.title === "string" && typeof note.markdown === "string",
      ) &&
      Number.isInteger(saved.active) &&
      samples[saved.active]
    ) {
      return { notes: saved.notes as Note[], active: saved.active as number };
    }
  } catch {
    // A browser may block storage. Keep editing in memory.
  }
  return { notes: samples, active: 0 };
}

export default function DemoEditor() {
  const edited = useRef(false);
  const [workspace, setWorkspace] = useState(loadNotes);
  const [revision, setRevision] = useState(0);
  const [confirm, setConfirm] = useState(false);
  const [storageError, setStorageError] = useState(false);
  const { notes, active } = workspace;

  function update(next: typeof workspace, reset = false) {
    setWorkspace(next);
    try {
      if (reset) sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, JSON.stringify(next));
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-medium">Try Editora</h2>
        <AlertDialog open={confirm} onOpenChange={setConfirm}>
          <AlertDialogTrigger render={<Button variant="ghost" size="sm" />}>
            <RotateCcwIcon data-icon="inline-start" />
            Reset demo
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Reset the demo?</AlertDialogTitle>
              <AlertDialogDescription>
                This replaces your edits in all three notes with the originals.
                Download any writing you want to keep first.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => {
                  update({ notes: samples, active: 0 }, true);
                  setRevision((value) => value + 1);
                  setConfirm(false);
                }}
              >
                Reset
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
      <div className="overflow-hidden rounded-xl border bg-editor-background text-editor-foreground shadow-[var(--editor-canvas-shadow)] md:grid md:grid-cols-[210px_minmax(0,1fr)]">
        <div className="flex flex-col gap-1 bg-sidebar p-3 text-sidebar-foreground md:py-6">
          <div className="mb-6 hidden items-center gap-2 px-2 text-sm font-medium md:flex">
            <span className="grid size-7 place-items-center rounded-lg bg-sidebar-primary font-heading text-lg text-sidebar-primary-foreground">
              E
            </span>
            Demo workspace
          </div>
          <p className="mb-2 hidden px-2 text-xs text-sidebar-foreground/75 md:block">
            Documents
          </p>
          <div className="hidden flex-col gap-1 md:flex">
            {notes.map((note, index) => (
              <button
                key={index}
                type="button"
                aria-pressed={index === active}
                onClick={() => update({ notes, active: index })}
                className={cn(
                  "flex items-center gap-2 rounded-lg p-2.5 text-left text-sm hover:bg-sidebar-accent",
                  index === active &&
                    "bg-sidebar-accent text-sidebar-accent-foreground",
                )}
              >
                <FileTextIcon className="size-4 shrink-0" aria-hidden />
                <span className="truncate">
                  {note.title.trim() || "Untitled"}
                </span>
              </button>
            ))}
          </div>
          <select
            aria-label="Demo document"
            className="w-full min-w-0 truncate bg-sidebar px-1 py-1 text-base md:hidden"
            value={active}
            onChange={(event) =>
              update({ notes, active: Number(event.target.value) })
            }
          >
            {notes.map((note, index) => (
              <option key={index} value={index}>
                {note.title.trim() || "Untitled"}
              </option>
            ))}
          </select>
        </div>
        <Draft
          key={revision + "-" + active}
          note={notes[active]}
          change={(patch) => {
            if (!edited.current) {
              edited.current = true;
              recordDemoEdit();
            }
            update({
              active,
              notes: notes.map((note, i) =>
                i === active ? { ...note, ...patch } : note,
              ),
            });
          }}
        />
      </div>
      <p className="mt-4 text-sm text-muted-foreground" role="status">
        {storageError
          ? "Tab storage is unavailable. Download your edits before leaving."
          : "Demo edits stay in this tab. Download a Markdown file before you close it."}
      </p>
    </>
  );
}

function Draft({
  note,
  change,
}: {
  note: Note;
  change: (patch: Partial<Note>) => void;
}) {
  const [source, setSource] = useState(false);
  const lastFormatted = useRef(note.markdown);
  const [numbers, setNumbers] = useState(false);
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const sourceRef = useRef<MarkdownSourceHandle | null>(null);
  const [extensions] = useState(() => editorExtensions(false));
  const editor = useEditor({
    extensions,
    immediatelyRender: false,
    content: note.markdown,
    contentType: "markdown",
    editorProps: {
      attributes: {
        class: "tiptap-prose min-h-72 outline-none wrap-anywhere",
        "aria-label": "Document content",
        role: "textbox",
        "aria-multiline": "true",
        spellcheck: "false",
      },
    },
    onUpdate: ({ editor }) => change({ markdown: editor.getMarkdown() }),
  });
  const { runFormatCommand, applyHeading, applyLink } = useFormatCommands(
    editor,
    source,
    sourceRef,
  );
  useEffect(() => () => clearTimeout(timer.current), []);

  function switchMode(next: boolean) {
    if (!editor || next === source) return;
    if (next) lastFormatted.current = note.markdown;
    if (!next && note.markdown !== lastFormatted.current) {
      try {
        if (
          !editor.commands.setContent(note.markdown, {
            contentType: "markdown",
            emitUpdate: false,
          })
        )
          throw Error();
      } catch {
        toast.error(
          "Could not format this Markdown. Your source is unchanged.",
        );
        return;
      }
    }
    setSource(next);
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(note.markdown);
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Could not copy to the clipboard.");
    }
  }
  function download() {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob([note.markdown], { type: "text/markdown;charset=utf-8" }),
    );
    link.download =
      (note.title
        .trim()
        .replace(/[\\/:*?"<>|]/g, "-")
        .slice(0, 100) || "Untitled") + ".md";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  return (
    <div
      className="min-w-0"
      onKeyDown={(event) => {
        if (
          (event.metaKey || event.ctrlKey) &&
          event.key.toLowerCase() === "s" &&
          !event.altKey &&
          !event.shiftKey
        ) {
          event.preventDefault();
          download();
        }
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-3 sm:px-6">
        <ToggleGroup
          aria-label="Editing view"
          value={[source ? "source" : "write"]}
          onValueChange={([mode]) => {
            if (mode) switchMode(mode === "source");
          }}
        >
          <ToggleGroupItem value="write">Formatted</ToggleGroupItem>
          <ToggleGroupItem value="source">Markdown</ToggleGroupItem>
        </ToggleGroup>
        <Button
          variant="outline"
          size="sm"
          aria-label="Download Markdown"
          title="Download Markdown"
          onClick={download}
        >
          <DownloadIcon data-icon="inline-start" />
          <span className="hidden sm:inline">Download .md</span>
        </Button>
      </div>
      <div className="max-h-[min(72svh,640px)] min-h-80 overflow-y-auto">
        <div className="mx-auto max-w-[760px] px-5 pt-7 pb-10 sm:px-10">
          <input
            aria-label="Document title"
            placeholder="Untitled"
            spellCheck={false}
            maxLength={180}
            className="mb-4 block w-full bg-transparent font-heading text-3xl leading-[1.35] font-medium tracking-[-0.045em] outline-none sm:text-[2.6875rem]"
            value={note.title}
            onChange={(event) => change({ title: event.target.value })}
          />
          {editor ? (
            <>
              <Toolbar
                editor={editor}
                isSourceMode={source}
                onToggleSourceMode={() => switchMode(!source)}
                showLineNumbers={numbers}
                onToggleLineNumbers={() => setNumbers((on) => !on)}
                onCommand={runFormatCommand}
                onSetHeading={applyHeading}
                onApplyLink={applyLink}
                copied={copied}
                onCopyAll={() => void copy()}
                className="sticky top-0 z-10 mb-7 border-t"
              />
              {source ? (
                <MarkdownSource
                  value={note.markdown}
                  onChange={(markdown) => change({ markdown })}
                  onFormat={runFormatCommand}
                  onBlur={() => {}}
                  showLineNumbers={numbers}
                  handleRef={sourceRef}
                />
              ) : (
                <EditorContent editor={editor} className="max-w-[650px]" />
              )}
            </>
          ) : (
            <div className="min-h-96" role="status">
              Opening editor…
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
