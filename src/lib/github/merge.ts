import { markdownProblem, type LineChange } from "./references";
import { diffArrays } from "diff";

import { MAX_MARKDOWN_BYTES } from "@/features/documents/markdown-file";

type Edit = { start: number; end: number; replacement: string[] };

// Keep exact line endings, whitespace and punctuation. In particular, never
// align different edits to fragments of the same word or Unicode sequence.
const lines = /[^\r\n]*(?:\r\n?|\n)|[^\r\n]+$/g;
const words = /[\p{L}\p{M}\p{N}_]+|[^\p{L}\p{M}\p{N}_\s]+|\s+/gu;

function tokenize(text: string, pattern: RegExp) {
  const parts: string[] = [];
  for (const [part] of text.matchAll(pattern)) {
    if (parts.length >= 32_768) return null;
    parts.push(part);
  }
  return parts;
}

// Half-open ranges in the common ancestor. Adjacent removals and additions
// form one replacement, regardless of the order returned by the diff.
function edits(base: string[], next: string[], deadline: number) {
  const timeout = deadline - Date.now();
  if (timeout <= 0) return null;
  const changes = diffArrays(base, next, { maxEditLength: 512, timeout });
  if (!changes) return null;

  const result: Edit[] = [];
  let index = 0;
  let edit: Edit | undefined;
  for (const change of changes) {
    if (!change.added && !change.removed) {
      edit = undefined;
      index += change.count;
      continue;
    }
    if (!edit) {
      edit = { start: index, end: index, replacement: [] };
      result.push(edit);
    }
    if (change.added) edit.replacement.push(...change.value);
    else {
      index += change.count;
      edit.end = index;
    }
  }
  return result;
}

function combine(
  ancestor: string,
  left: string,
  right: string,
  pattern: RegExp,
  deadline: number,
  changes?: LineChange[],
): string | null {
  const base = tokenize(ancestor, pattern);
  const local = tokenize(left, pattern);
  const remote = tokenize(right, pattern);
  if (!base || !local || !remote) return null;
  const a = edits(base, local, deadline);
  const b = edits(base, remote, deadline);
  if (!a || !b) return null;
  const leftEdits = changes && new Set(a);
  const all = [...a, ...b].sort((x, y) => x.start - y.start || x.end - y.end);
  const out: string[] = [];
  let cursor = 0;
  for (let i = 0; i < all.length; i++) {
    const edit = all[i];
    const next = all[i + 1];
    const { start, end, replacement } = edit;
    // The diff can slide a deleted or inserted repeated token past its
    // neighbor. We don't know which copy the other writer meant to edit.
    if (start === end || !replacement.length) {
      const block = replacement.length ? replacement : base.slice(start, end);
      // A shared space can slide without changing the meaning. If a
      // non-space token can slide too, the two alignments may disagree.
      for (let k = 0; k < block.length && block[k] === base[end + k]; k++) {
        if (pattern === lines || block[k].trim()) return null;
      }
      for (
        let k = 1;
        k <= block.length && block.at(-k) === base[start - k];
        k++
      ) {
        if (pattern === lines || block.at(-k)!.trim()) return null;
      }
    }
    out.push(base.slice(cursor, start).join(""));
    let value = replacement.join("");
    const shared = !!next && (next.start < end || next.start === start);
    if (shared) {
      if (start !== next.start || end !== next.end) return null;
      const other = next.replacement.join("");
      if (value !== other) {
        // Only refine a one-to-one line replacement. Never guess how to
        // align moved, deleted or newly inserted lines.
        if (
          pattern !== lines ||
          end !== start + 1 ||
          replacement.length !== 1 ||
          next.replacement.length !== 1
        )
          return null;
        const merged = combine(base[start], value, other, words, deadline);
        if (merged === null) return null;
        value = merged;
      }
      i++;
    }
    // An insertion touching the end of a deletion is ambiguous too.
    const following = all[i + 1];
    if (
      following &&
      following.start === end &&
      following.start === following.end
    )
      return null;
    // Preserve authorship from the original alignment. A second diff against
    // the merged document can misidentify repeated lines or duplicate headings.
    if (changes && leftEdits) {
      changes.push({
        start,
        end,
        count: replacement.length,
        local: shared || leftEdits.has(edit),
        remote: shared || !leftEdits.has(edit),
      });
    }
    out.push(value);
    cursor = end;
  }
  out.push(base.slice(cursor).join(""));
  return out.join("");
}

/** Return null to leave both sides untouched for a person to review. */
function mergeText(
  base: string,
  local: string,
  remote: string,
  changes: LineChange[],
): string | null {
  if (
    [base, local, remote].some((s) => Buffer.byteLength(s) > MAX_MARKDOWN_BYTES)
  )
    return null;
  if (local === remote || remote === base) return local;
  if (local === base) return remote;
  const result = combine(base, local, remote, lines, Date.now() + 100, changes);
  return result !== null && Buffer.byteLength(result) <= MAX_MARKDOWN_BYTES
    ? result
    : null;
}

export function mergeMarkdown(base: string, local: string, remote: string) {
  const changes: LineChange[] = [];
  const result = mergeText(base, local, remote, changes);
  if (result === null || local === remote || local === base || remote === base)
    return { result };
  const problem = markdownProblem(base, local, remote, result, changes);
  return problem ? { result: null, problem } : { result };
}
