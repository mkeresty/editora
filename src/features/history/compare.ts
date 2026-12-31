import { diffLines } from "diff";
import type { DocumentState } from "@/lib/history/types";

export function sameDocument(left: DocumentState, right: DocumentState) {
  return left.title === right.title && left.contentMd === right.contentMd;
}

export type ChangeBlock = {
  kind: "added" | "removed" | "context" | "omitted";
  text: string;
};

/**
 * Show what applying the selected version would change. Keep the synchronous
 * work bounded and fall back to the selected Markdown for very large rewrites.
 */
export function compareMarkdown(
  current: string,
  selected: string,
): ChangeBlock[] | null {
  if (current === selected) return [];
  if (current.length + selected.length > 500_000) return null;
  const changes = diffLines(current, selected, {
    maxEditLength: 600,
    timeout: 40,
  });
  if (!changes) return null;

  const newlineChanged = current.endsWith("\n") !== selected.endsWith("\n");
  const blocks: ChangeBlock[] = [];
  for (const change of changes) {
    const text = change.value.replace(/\n$/, "");
    if (change.added || change.removed) {
      blocks.push({
        kind: change.added ? "added" : "removed",
        text:
          newlineChanged && !change.value.endsWith("\n")
            ? text + " ⟵ end of file"
            : text,
      });
    } else if (change.count > 8) {
      const lines = text.split("\n");
      blocks.push(
        { kind: "context", text: lines.slice(0, 3).join("\n") },
        { kind: "omitted", text: `${lines.length - 6} unchanged lines` },
        { kind: "context", text: lines.slice(-3).join("\n") },
      );
    } else {
      blocks.push({ kind: "context", text });
    }
  }
  return blocks;
}
