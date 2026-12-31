import { Extension } from "@tiptap/core";
import { isChangeOrigin } from "@tiptap/extension-collaboration";
import { skipTrailingNodeMeta } from "@tiptap/extensions";
import { Markdown } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import TaskItem from "@tiptap/extension-task-item";
import TaskList from "@tiptap/extension-task-list";
import { CodeBlockWithLanguage } from "@/features/editor/code-block-view";
import { portableMarkdown } from "@/lib/markdown/portable";

// StarterKit normally appends a paragraph after a final list or code block.
// Opening a room or moving the caret must not turn that helper into a Yjs
// edit and a GitHub commit. Keep it for actual local document changes.
const PreserveSyncedTail = Extension.create({
  name: "preserveSyncedTail",
  dispatchTransaction({ transaction, next }) {
    if (!transaction.docChanged || isChangeOrigin(transaction)) {
      transaction.setMeta(skipTrailingNodeMeta, true);
    }
    next(transaction);
  },
});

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
    ...(collaborative ? [PreserveSyncedTail] : []),
    CodeBlockWithLanguage,
    ...portableMarkdown,
    TaskList,
    TaskItem.configure({ nested: true }),
    Markdown.configure({
      indentation: { style: "space", size: 2 },
    }),
  ];
}
