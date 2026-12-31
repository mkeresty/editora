import type { Editor, Range } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";
import {
  absolutePositionToRelativePosition,
  relativePositionToAbsolutePosition,
  ySyncPluginKey,
  type ProsemirrorBinding,
} from "@tiptap/y-tiptap";
import * as Y from "yjs";

import {
  MAX_ANCHOR_LENGTH,
  MAX_QUOTE_LENGTH,
  MAX_SUGGESTION_LENGTH,
  type CommentAnchor,
} from "@/lib/comments/types";

function encode(position: Y.RelativePosition) {
  return btoa(String.fromCharCode(...Y.encodeRelativePosition(position)));
}

function endpoint(binding: ProsemirrorBinding, offset: number, assoc: 0 | -1) {
  const relative = absolutePositionToRelativePosition(
    offset,
    binding.type,
    binding.mapping,
  );
  const absolute = Y.createAbsolutePositionFromRelativePosition(
    relative,
    binding.doc,
  );
  if (!absolute) return null;
  // Associate both boundaries with the selected characters. Inserting text
  // directly before or after the selection should leave the quote unchanged.
  const position = Y.createRelativePositionFromTypeIndex(
    absolute.type,
    absolute.index,
    assoc,
  );
  const encoded = encode(position);
  return encoded.length <= MAX_ANCHOR_LENGTH ? encoded : null;
}

function resolve(binding: ProsemirrorBinding, value: string) {
  if (typeof value !== "string" || !value || value.length > MAX_ANCHOR_LENGTH)
    return null;
  const relative = Y.decodeRelativePosition(
    Uint8Array.from(atob(value), (c) => c.charCodeAt(0)),
  );
  if (
    encode(relative) !== value ||
    (relative.tname !== null && relative.tname !== "default")
  )
    return null;
  const absolute = Y.createAbsolutePositionFromRelativePosition(
    relative,
    binding.doc,
    false,
  );
  if (!absolute) return null;
  // A deleted item can collapse to its neighbour. Do not silently follow it
  // to unrelated text, even if the original quote occurs somewhere else.
  const current = Y.createRelativePositionFromTypeIndex(
    absolute.type,
    absolute.index,
    absolute.assoc,
  );
  if (!Y.compareIDs(relative.item, current.item)) return null;
  // y-tiptap rejects item-based positions at the document start. Convert the
  // checked offset back to its usual left-associated cursor representation.
  const cursor = Y.createRelativePositionFromTypeIndex(
    absolute.type,
    absolute.index,
    -1,
  );
  return relativePositionToAbsolutePosition(
    binding.doc,
    binding.type,
    cursor,
    binding.mapping,
  );
}

function validQuote(quote: string) {
  return (
    typeof quote === "string" &&
    quote.length <= MAX_QUOTE_LENGTH &&
    !!quote.trim() &&
    !quote.includes("\0")
  );
}

export function getCommentAnchor(editor: Editor): CommentAnchor | null {
  if (editor.isDestroyed) return null;
  const { selection } = editor.state;
  if (selection.empty) return null;
  const range = TextSelection.between(selection.$from, selection.$to);
  return anchorRange(editor, range);
}

// Capture the text block under the caret without changing local or remote
// selections. A wrapped visual line is not stable across screen widths.
export function getParagraphAnchor(editor: Editor): CommentAnchor | null {
  if (editor.isDestroyed) return null;
  const { selection } = editor.state;
  const { $from } = selection;
  if (!selection.empty || !$from.parent.isTextblock) return null;
  return anchorRange(editor, { from: $from.start(), to: $from.end() });
}

function anchorRange(
  editor: Editor,
  { from, to }: Range,
): CommentAnchor | null {
  const { doc } = editor.state;
  const quote = doc.textBetween(from, to, "\n", "\n");
  if (!validQuote(quote)) return null;
  const sync = ySyncPluginKey.getState(editor.state);
  if (!sync) return { quote, start: null, end: null };
  if (!sync.binding?.mapping?.size) return null;
  try {
    const start = endpoint(sync.binding, from, 0);
    const end = endpoint(sync.binding, to, -1);
    return start && end ? { quote, start, end } : null;
  } catch {
    // Structural edits can briefly invalidate the binding's node mapping.
    return null;
  }
}

/** Map a unique solo quote back across marks, line breaks and nested blocks. */
function findQuote(doc: Node, quote: string): Range | null {
  let text = "";
  const blocks: { offset: number; from: number; size: number }[] = [];
  doc.descendants((node, position) => {
    if (!node.isTextblock) return;
    if (blocks.length) text += "\n";
    blocks.push({
      offset: text.length,
      from: position + 1,
      size: node.content.size,
    });
    text += node.textBetween(0, node.content.size, "", "\n");
    return false;
  });
  const index = text.indexOf(quote);
  if (index < 0 || text.indexOf(quote, index + 1) >= 0) return null;
  function position(offset: number) {
    const block = blocks.find((item) => offset <= item.offset + item.size);
    return block ? block.from + offset - block.offset : null;
  }
  const from = position(index);
  const to = position(index + quote.length);
  if (
    from === null ||
    to === null ||
    doc.textBetween(from, to, "\n", "\n") !== quote
  )
    return null;
  return { from, to };
}

function resolveRange(editor: Editor, anchor: CommentAnchor): Range | null {
  if (editor.isDestroyed || !anchor || !validQuote(anchor.quote)) return null;
  const { doc } = editor.state;
  try {
    let range: Range | null;
    if (anchor.start === null && anchor.end === null) {
      range = findQuote(doc, anchor.quote);
    } else {
      const binding = ySyncPluginKey.getState(editor.state)?.binding;
      if (!binding || !anchor.start || !anchor.end) return null;
      const from = resolve(binding, anchor.start);
      const to = resolve(binding, anchor.end);
      if (from === null || to === null) return null;
      range = { from, to };
    }
    if (
      !range ||
      range.from >= range.to ||
      !doc.resolve(range.from).parent.inlineContent ||
      !doc.resolve(range.to).parent.inlineContent
    )
      return null;
    return range;
  } catch {
    return null;
  }
}

export function selectCommentAnchor(
  editor: Editor,
  anchor: CommentAnchor,
): boolean {
  const range = resolveRange(editor, anchor);
  if (!range) return false;
  try {
    return editor
      .chain()
      .focus()
      .setTextSelection(range)
      .scrollIntoView()
      .run();
  } catch {
    return false;
  }
}

// Reading a discussion can tolerate changes inside a quote. Replacing one
// requires the exact original passage in a single, unformatted prose run.
function suggestionRange(editor: Editor, anchor: CommentAnchor) {
  const range = resolveRange(editor, anchor);
  if (!range || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(anchor.quote)) return null;
  const { doc } = editor.state;
  if (ySyncPluginKey.getState(editor.state) && !anchor.start) return null;
  const from = doc.resolve(range.from);
  if (!from.sameParent(doc.resolve(range.to)) || from.parent.type.spec.code)
    return null;
  const { content } = doc.slice(range.from, range.to);
  const run = content.firstChild;
  return content.childCount === 1 &&
    run?.isText &&
    run.marks.length === 0 &&
    run.text === anchor.quote
    ? range
    : null;
}

export function canSuggest(editor: Editor, anchor: CommentAnchor) {
  return (
    !editor.isDestroyed &&
    editor.isEditable &&
    !!suggestionRange(editor, anchor)
  );
}

/** Prepare before asking the server to claim a decision. Re-resolve after
 * the asynchronous claim. A solo quote has no identity across document edits. */
export function prepareSuggestion(
  editor: Editor,
  anchor: CommentAnchor,
  replacement: string,
) {
  if (
    !canSuggest(editor, anchor) ||
    typeof replacement !== "string" ||
    !replacement.trim() ||
    replacement.length > MAX_SUGGESTION_LENGTH ||
    /[\p{Cc}\p{Zl}\p{Zp}]/u.test(replacement) ||
    replacement === anchor.quote
  )
    return null;
  const original = editor.state.doc;
  let used = false;
  return () => {
    if (used) return false;
    used = true;
    if (editor.isDestroyed || !editor.isEditable) return false;
    if (!anchor.start && editor.state.doc !== original) return false;
    const range = suggestionRange(editor, anchor);
    if (!range) return false;
    try {
      const { state, view } = editor;
      // An explicit text node bypasses HTML/Markdown parsing and mark
      // inheritance from neighbours. An approved URL stays plain text.
      const tr = state.tr
        .replaceWith(range.from, range.to, state.schema.text(replacement))
        .setMeta("preventAutolink", true);
      view.dispatch(tr);
      return editor.state.doc.eq(tr.doc);
    } catch {
      return false;
    }
  };
}
