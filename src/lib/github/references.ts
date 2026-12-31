import type { Nodes } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFootnoteFromMarkdown } from "mdast-util-gfm-footnote";
import { gfmFootnote } from "micromark-extension-gfm-footnote";
import { normalizeIdentifier } from "micromark-util-normalize-identifier";

type Binding = { definitions: string[]; uses: number };

function bindings(source: string) {
  const map = new Map<string, Binding>();
  function get(label: string) {
    let value = map.get(label);
    if (!value) {
      value = { definitions: [], uses: 0 };
      map.set(label, value);
    }
    return value;
  }
  const tree = fromMarkdown(source, {
    extensions: [gfmFootnote()],
    mdastExtensions: [gfmFootnoteFromMarkdown()],
  });
  function visit(node: Nodes) {
    const raw = () =>
      source.slice(node.position!.start.offset, node.position!.end.offset);
    switch (node.type) {
      case "footnoteDefinition":
      case "definition":
        get(
          (node.type === "definition" ? "" : "^") + node.identifier,
        ).definitions.push(raw());
        break;
      case "linkReference":
      case "imageReference":
      case "footnoteReference":
        get((node.type === "footnoteReference" ? "^" : "") + node.identifier)
          .uses++;
        break;
      case "text": {
        // GFM emits unresolved calls as text. Read source offsets to distinguish
        // escaped brackets, and never scan inline code, fenced code or HTML.
        // The rich editor escapes both brackets on typed citations. Count
        // that spelling conservatively when the other side uses the same ID.
        const text = raw().replace(/\\\[\^([^\s[\]\\]{1,999})\\\]/gu, "[^$1]");
        for (const match of text.matchAll(/\[\^([^\s[\]]{1,999})\]/gu)) {
          let i = match.index;
          while (i && match.input[i - 1] === "\\") i--;
          if ((match.index - i) % 2 === 0)
            get("^" + normalizeIdentifier(match[1]).toLowerCase()).uses++;
        }
      }
    }
    if ("children" in node) for (const child of node.children) visit(child);
  }
  visit(tree);
  return map;
}

const empty: Binding = { definitions: [], uses: 0 };
const tooComplex =
  "Check the Markdown references manually. This document is too complex to compare automatically.";

export function referenceProblem(
  base: string,
  local: string,
  remote: string,
  merged: string,
) {
  const sources = [base, local, remote, merged];
  if (!sources.some((s) => s.includes("[^") || /\]:/.test(s))) return;
  // Bound parser work separately from the text diff, including deep containers.
  if (
    sources.some(
      (s) => s.length > 131072 || (s.match(/[\[>]/g)?.length ?? 0) > 2048,
    )
  )
    return tooComplex;
  try {
    const maps = sources.map(bindings);
    const [original, left, right, result] = maps;
    for (const id of new Set(maps.flatMap((map) => [...map.keys()]))) {
      const a = original.get(id) ?? empty;
      const l = left.get(id) ?? empty;
      const r = right.get(id) ?? empty;
      const m = result.get(id) ?? empty;
      const label = "[" + id.slice(0, 80) + "]";
      const changedLeft = l.definitions[0] !== a.definitions[0];
      const changedRight = r.definitions[0] !== a.definitions[0];
      if (
        m.definitions.length > 1 &&
        (m.definitions.length > a.definitions.length ||
          changedLeft ||
          changedRight ||
          m.uses !== a.uses)
      )
        return (
          "The merge would leave multiple definitions for " +
          label +
          ". Give each target a unique label and update its references."
        );
      // Several citations of an established target are valid. A new label
      // introduced independently can silently bind an unrelated citation.
      const newCollision =
        !a.definitions.length &&
        m.uses > Math.max(l.uses, r.uses) &&
        ((l.uses > a.uses && r.uses > a.uses) || m.definitions.length > 0);
      const retargeted =
        l.definitions[0] !== r.definitions[0] &&
        ((changedLeft && r.uses !== a.uses) ||
          (changedRight && l.uses !== a.uses) ||
          (changedLeft && changedRight));
      const dangling = m.uses && !m.definitions.length && a.definitions.length;
      if (newCollision || retargeted || dangling)
        return (
          "Check " +
          label +
          " in both versions. The merged references could point to the wrong target. Rename distinct targets and their references before applying."
        );
    }
  } catch {
    return tooComplex;
  }
}
