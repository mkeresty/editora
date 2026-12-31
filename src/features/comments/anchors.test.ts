import { getSchema, type Editor, type Range } from "@tiptap/core";
import {
  EditorState,
  Plugin,
  TextSelection,
  type Transaction,
} from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import {
  initProseMirrorDoc,
  prosemirrorJSONToYXmlFragment,
  ySyncPluginKey,
} from "@tiptap/y-tiptap";
import { describe, expect, it, vi } from "vitest";
import * as Y from "yjs";

import { validateAnchor } from "@/lib/comments/validation";
import {
  canSuggest,
  getCommentAnchor,
  getParagraphAnchor,
  prepareSuggestion,
  selectCommentAnchor,
} from "./anchors";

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
  const adapter = {
    state,
    chain: () => chain,
    isEditable: true,
    isDestroyed: false,
    view: {
      dispatch: vi.fn((tr: Transaction) => {
        adapter.state = adapter.state.apply(tr);
      }),
    },
  };
  return { editor: adapter as unknown as Editor, chain, adapter };
}

function text(type: Y.XmlFragment) {
  return (type.get(0) as Y.XmlElement).get(0) as Y.XmlText;
}

describe("comment anchors", () => {
  it("captures only the current paragraph without moving the caret", () => {
    const type = room("First", "Second", "Third");
    const { editor } = editorFor(type, 10);
    const anchor = getParagraphAnchor(editor)!;
    expect(anchor.quote).toBe("Second");
    validateAnchor(anchor);
    expect(editor.state.selection.from).toBe(10);
    expect(editor.state.selection.empty).toBe(true);
    text(type).insert(0, "New ");
    const reopened = editorFor(type);
    expect(selectCommentAnchor(reopened.editor, anchor)).toBe(true);
    expect(reopened.chain.setTextSelection).toHaveBeenCalledWith({
      from: 12,
      to: 18,
    });
  });

  it("skips blank, oversized and already selected paragraphs", () => {
    expect(getParagraphAnchor(editorFor(room("   ")).editor)).toBeNull();
    expect(
      getParagraphAnchor(editorFor(room("x".repeat(1001))).editor),
    ).toBeNull();
    expect(getParagraphAnchor(editorFor(room("abc"), 1, 3).editor)).toBeNull();
  });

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

describe("copyedit approvals", () => {
  it("inserts only literal text once and preserves surrounding live edits", () => {
    const type = room("First draft here");
    const { editor, adapter } = editorFor(type, 7, 12);
    const anchor = getCommentAnchor(editor)!;
    const replacement = "**plain** <strong>text</strong> https://example.test";
    const apply = prepareSuggestion(editor, anchor, replacement)!;
    expect(adapter.view.dispatch).not.toHaveBeenCalled();
    text(type).insert(0, "Peer: ");
    text(type).insert(text(type).length, "!");
    adapter.state = editorFor(type).editor.state;
    expect(apply()).toBe(true);
    expect(editor.state.doc.firstChild?.toJSON().content).toEqual([
      { type: "text", text: "Peer: First " + replacement + " here!" },
    ]);
    expect(
      adapter.view.dispatch.mock.calls[0][0].getMeta("preventAutolink"),
    ).toBe(true);
    expect(apply()).toBe(false);
    expect(adapter.view.dispatch).toHaveBeenCalledOnce();
  });

  it.each(["edited", "formatted", "deleted", "readonly", "destroyed"])(
    "prevents a stale write when the passage is %s while approval is pending",
    (change) => {
      const type = room("term and term");
      const { editor, adapter } = editorFor(type, 1, 5);
      const anchor = getCommentAnchor(editor)!;
      const apply = prepareSuggestion(editor, anchor, "word")!;
      if (change === "edited") text(type).insert(1, "X");
      if (change === "formatted") text(type).format(1, 2, { bold: {} });
      if (change === "deleted") text(type).delete(0, 4);
      if (change === "readonly") adapter.isEditable = false;
      if (change === "destroyed") adapter.isDestroyed = true;
      adapter.state = editorFor(type).editor.state;
      expect(apply()).toBe(false);
      expect(prepareSuggestion(editor, anchor, "word")).toBeNull();
      expect(adapter.view.dispatch).not.toHaveBeenCalled();
    },
  );

  it("rejects multi-block, marked, code and quote-only shared selections", () => {
    const type = room("one", "two");
    const { editor } = editorFor(type, 1, 8);
    expect(canSuggest(editor, getCommentAnchor(editor)!)).toBe(false);
    expect(canSuggest(editor, { quote: "one", start: null, end: null })).toBe(
      false,
    );
    const solo = editorFor(type, 1, 4, true);
    const anchor = getCommentAnchor(solo.editor)!;
    const state = solo.editor.state;
    solo.adapter.state = state.apply(
      state.tr.addMark(1, 4, schema.marks.bold.create()),
    );
    expect(canSuggest(solo.editor, anchor)).toBe(false);
    solo.adapter.state = state.apply(
      state.tr.setBlockType(1, 4, schema.nodes.codeBlock),
    );
    expect(canSuggest(solo.editor, anchor)).toBe(false);
  });

  it("requires a unique solo quote and a stable document until application", () => {
    const { editor, adapter } = editorFor(room("unique"), 1, 7, true);
    const anchor = getCommentAnchor(editor)!;
    const apply = prepareSuggestion(editor, anchor, "distinct")!;
    adapter.state = editor.state.apply(
      editor.state.tr.insertText(" elsewhere", 7),
    );
    expect(apply()).toBe(false);
    expect(prepareSuggestion(editor, anchor, "distinct")!()).toBe(true);
    expect(editor.state.doc.textContent).toBe("distinct elsewhere");
    const ambiguous = editorFor(room("unique unique"), 1, 7, true);
    expect(prepareSuggestion(ambiguous.editor, anchor, "distinct")).toBeNull();
  });

  it("refuses empty, unchanged, multiline or oversized proposals", () => {
    const { editor } = editorFor(room("draft"), 1, 6);
    const anchor = getCommentAnchor(editor)!;
    for (const replacement of [
      " ",
      "draft",
      "a\nb",
      "a\0b",
      "x".repeat(2001),
    ]) {
      expect(prepareSuggestion(editor, anchor, replacement)).toBeNull();
    }
  });
});
