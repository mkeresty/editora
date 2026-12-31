import { getSchema } from "@tiptap/core";
import TaskItem from "@tiptap/extension-task-item";
import TaskList from "@tiptap/extension-task-list";
import { MarkdownManager } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import {
  prosemirrorJSONToYXmlFragment,
  yXmlFragmentToProseMirrorRootNode,
} from "@tiptap/y-tiptap";
import * as Y from "yjs";
import { portableMarkdown } from "../markdown/portable";

// Keep the schema in step with DocumentEditor. Lowlight and the language picker
// change how a code block is rendered, not its ProseMirror representation.
const extensions = [
  StarterKit.configure({ paragraph: false, heading: { levels: [1, 2, 3, 4] }, undoRedo: false }),
  ...portableMarkdown,
  TaskList,
  TaskItem.configure({ nested: true }),
];
const schema = getSchema(extensions);
const markdown = new MarkdownManager({
  extensions,
  indentation: { style: "space", size: 2 },
});

export function loadRoom(
  doc: Y.Doc,
  state: { contentMd: string; ydocState: string | null },
) {
  if (state.ydocState !== null) {
    // A corrupt snapshot is a load failure. Re-seeding it could lose edits.
    Y.applyUpdate(doc, Buffer.from(state.ydocState, "base64"));
    return;
  }
  const content = markdown.parse(state.contentMd);
  // Seed even the initial empty paragraph here so peers share its identity.
  if (!content.content?.length) content.content = [{ type: "paragraph" }];
  prosemirrorJSONToYXmlFragment(schema, content, doc.getXmlFragment("default"));
}

export function snapshotId(doc: Y.Doc) {
  // A state vector alone cannot distinguish a delete-only transaction.
  return Buffer.from(Y.encodeSnapshot(Y.snapshot(doc))).toString("base64");
}

export function captureRoom(doc: Y.Doc) {
  const root = yXmlFragmentToProseMirrorRootNode(
    doc.getXmlFragment("default"),
    schema,
  );
  return {
    contentMd: markdown.serialize(root.toJSON()),
    ydocState: Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64"),
    snapshot: snapshotId(doc),
  };
}
