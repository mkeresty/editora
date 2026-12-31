import { Markdown } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import TaskItem from "@tiptap/extension-task-item";
import TaskList from "@tiptap/extension-task-list";
import { CodeBlockWithLanguage } from "@/features/editor/code-block-view";
import { portableMarkdown } from "@/lib/markdown/portable";

export function editorExtensions(collaborative: boolean) {
  return [
    StarterKit.configure({
      // Replaced below with a variant that renders its own language picker.
      codeBlock: false,
      paragraph: false,
      heading: { levels: [1, 2, 3, 4] },
      link: {
        openOnClick: false,
        autolink: true,
        defaultProtocol: "https",
        HTMLAttributes: {
          rel: "noopener noreferrer nofollow",
          target: "_blank",
        },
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
  ];
}
