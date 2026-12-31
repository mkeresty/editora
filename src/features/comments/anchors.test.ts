import { getSchema, type Editor, type Range } from "@tiptap/core";
import { EditorState, Plugin, TextSelection } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import {
  initProseMirrorDoc,
  prosemirrorJSONToYXmlFragment,
  ySyncPluginKey,
} from "@tiptap/y-tiptap";
import { describe, expect, it, vi } from "vitest";
import * as Y from "yjs";

import { validateAnchor } from "@/lib/comments/validation";
import { getCommentAnchor, selectCommentAnchor } from "./anchors";

const schema = getSchema([StarterKit]);

function room(...paragraphs: string[]) {
  const type = new Y.Doc().getXmlFragment("default");
  prosemirrorJSONToYXmlFragment(
    schema,
    {
      type: "doc",
      content: paragraphs.map((text) => ({
        type: "paragraph",
        content: [{ type: "text", text }],
      })),
    },
    type,
  );
  return type;
}

// Exercise the actual ProseMirror model and Yjs mapping without a DOM. Only
// Tiptap's focus/selection dispatch chain is replaced by a recorder.
function editorFor(type: Y.XmlFragment, from = 1, to = from, solo = false) {
  const { doc, mapping } = initProseMirrorDoc(type, schema);
  const plugin = new Plugin({
    key: ySyncPluginKey,
    state: {
      init: () => ({ binding: { type, doc: type.doc, mapping } }),
      apply: (_tr, previous) => previous,
    },
  });
  const state = EditorState.create({
    doc,
    selection: TextSelection.create(doc, from, to),
    plugins: solo ? [] : [plugin],
  });
  const chain = {
    focus: vi.fn().mockReturnThis(),
    setTextSelection: vi.fn<(range: Range) => void>().mockReturnThis(),
    scrollIntoView: vi.fn().mockReturnThis(),
    run: () => true,
  };
  const editor = { state, chain: () => chain } as unknown as Editor;
  return { editor, chain };
}

function text(type: Y.XmlFragment) {
  return (type.get(0) as Y.XmlElement).get(0) as Y.XmlText;
}

describe("comment anchors", () => {
  it("keeps both boundaries attached through a peer's edits and a cold reload", () => {
    const type = room("term and term");
    const anchor = getCommentAnchor(editorFor(type, 1, 5).editor)!;
    expect(anchor.quote).toBe("term");
    validateAnchor(anchor);
    const peer = new Y.Doc();
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(type.doc!));
    const shared = peer.getXmlFragment("default");
    text(shared).insert(4, " suffix");
    text(shared).insert(0, "prefix ");
    Y.applyUpdate(type.doc!, Y.encodeStateAsUpdate(peer));
    const { editor, chain } = editorFor(type);
    expect(selectCommentAnchor(editor, anchor)).toBe(true);
    expect(chain.setTextSelection).toHaveBeenCalledWith({ from: 8, to: 12 });
    expect(chain.scrollIntoView).toHaveBeenCalledOnce();
  });

  it("keeps a multi-block selection attached through edits inside it", () => {
    const type = room("one", "two");
    const anchor = getCommentAnchor(editorFor(type, 2, 8).editor)!;
    expect(anchor.quote).toBe("ne\ntw");
    text(type).insert(2, "new");
    const { editor, chain } = editorFor(type);
    expect(selectCommentAnchor(editor, anchor)).toBe(true);
    expect(chain.setTextSelection).toHaveBeenCalledWith({ from: 2, to: 11 });
  });

  it("never jumps from a deleted range to another occurrence of the quote", () => {
    const type = room("term and term");
    const anchor = getCommentAnchor(editorFor(type, 1, 5).editor)!;
    text(type).delete(0, 4);
    const { editor, chain } = editorFor(type);
    expect(selectCommentAnchor(editor, anchor)).toBe(false);
    expect(chain.focus).not.toHaveBeenCalled();
  });

  it("rejects malformed, unpaired, oversized, foreign and reversed positions", () => {
    const type = room("target");
    const anchor = getCommentAnchor(editorFor(type, 2, 6).editor)!;
    const { editor, chain } = editorFor(type);
    for (const start of [null, "%%", "X".repeat(2049), anchor.end]) {
      expect(selectCommentAnchor(editor, { ...anchor, start })).toBe(false);
    }
    expect(selectCommentAnchor(editorFor(room("target")).editor, anchor)).toBe(
      false,
    );
    expect(chain.focus).not.toHaveBeenCalled();
  });

  it("uses only an unambiguous, exact quote when no room exists", () => {
    const anchor = getCommentAnchor(
      editorFor(room("one", "two"), 2, 8, true).editor,
    )!;
    expect(anchor).toEqual({ quote: "ne\ntw", start: null, end: null });
    const { editor, chain } = editorFor(
      room("before", "one", "two"),
      1,
      1,
      true,
    );
    expect(selectCommentAnchor(editor, anchor)).toBe(true);
    expect(chain.setTextSelection).toHaveBeenCalledWith({ from: 10, to: 16 });
    expect(
      selectCommentAnchor(
        editorFor(room("one", "two", "one", "two")).editor,
        anchor,
      ),
    ).toBe(false);
    expect(selectCommentAnchor(editorFor(room("other")).editor, anchor)).toBe(
      false,
    );
  });

  it("rejects empty, whitespace-only and oversized selections", () => {
    expect(getCommentAnchor(editorFor(room("text")).editor)).toBeNull();
    expect(getCommentAnchor(editorFor(room("   "), 1, 4).editor)).toBeNull();
    expect(
      getCommentAnchor(editorFor(room("x".repeat(1001)), 1, 1002).editor),
    ).toBeNull();
  });
});
