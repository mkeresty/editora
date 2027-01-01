import GithubSlugger from "github-slugger";
import { toString } from "mdast-util-to-string";
import type { Nodes } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFootnoteFromMarkdown } from "mdast-util-gfm-footnote";
import { gfmFootnote } from "micromark-extension-gfm-footnote";
import { normalizeIdentifier } from "micromark-util-normalize-identifier";

type Binding = { definitions: string[]; uses: number };

export type LineChange = {
  start: number;
  end: number;
  count: number;
  local: boolean;
  remote: boolean;
};

function analyze(source: string) {
  const slugger = new GithubSlugger();
  const headings = new Map<string, number>();
  const links = new Set<string>();
  const contexts = new Map<number, "a code block" | "an HTML comment">();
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
  function visit(node: Nodes, parent?: Nodes) {
    const raw = () =>
      source.slice(node.position!.start.offset, node.position!.end.offset);
    switch (node.type) {
      case "heading":
        headings.set(
          slugger.slug(toString(node, { includeHtml: false })),
          node.position!.start.line,
        );
        break;
      case "html":
      case "code": {
        if (
          node.type === "html" &&
          (!node.value.startsWith("<!--") ||
            (parent?.type !== "root" &&
              parent?.type !== "listItem" &&
              parent?.type !== "blockquote"))
        )
          break;
        const context =
          node.type === "code" ? "a code block" : "an HTML comment";
        for (
          let i = node.position!.start.line;
          i <= node.position!.end.line;
          i++
        )
          contexts.set(i, context);
        break;
      }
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
    if (
      (node.type === "link" || node.type === "definition") &&
      node.url.startsWith("#") &&
      node.url.length > 1
    ) {
      links.add(decodeURIComponent(node.url.slice(1)).toLowerCase());
    }
    if ("children" in node)
      for (const child of node.children) visit(child, node);
  }
  visit(tree);
  return { map, headings, links, contexts, lineCount: tree.position!.end.line };
}

type Analysis = ReturnType<typeof analyze>;

// Walk the same hunks once per author. Check changed lines in their original
// rendering context and keep the mapping for heading IDs with numeric suffixes.
function structureProblem(
  author: "local" | "remote",
  source: Analysis,
  merged: Analysis,
  changes: LineChange[],
) {
  const lines = new Map<number, number>();
  let old = 1,
    next = 1,
    cursor = 0;
  for (const change of changes) {
    for (let i = cursor; i < change.start; i++) lines.set(old++, next++);
    cursor = change.end;
    const authored = change[author];
    const consumed = authored ? change.count : change.end - change.start;
    if (consumed === change.count) {
      for (let i = 0; i < consumed; i++) {
        const before = source.contexts.get(old);
        const after = merged.contexts.get(next);
        if (authored && before !== after) {
          const version = author === "local" ? "Editora" : "GitHub";
          return `Check line ${old} in the ${version} version. The merge would move this edit ${after ? "into" : "out of"} ${after ?? before}.`;
        }
        lines.set(old++, next++);
      }
    } else {
      old += consumed;
      next += change.count;
    }
  }
  while (old <= source.lineCount) lines.set(old++, next++);
  for (const fragment of merged.links) {
    const target = source.headings.get(fragment);
    if (!target || !source.links.has(fragment)) continue;
    const destination = merged.headings.get(fragment);
    if (!destination || lines.get(target) !== destination) {
      return (
        "Check #" +
        fragment.slice(0, 80) +
        ". The link would lose its heading or point to a different section. Review the headings and update the link."
      );
    }
  }
}

const empty: Binding = { definitions: [], uses: 0 };
const tooComplex =
  "Check the Markdown structure manually. This document is too complex to compare automatically.";

export function markdownProblem(
  base: string,
  local: string,
  remote: string,
  merged: string,
  changes: LineChange[],
) {
  const sources = [base, local, remote, merged];
  if (
    !sources.some(
      (s) =>
        s.includes("[^") ||
        s.includes("]:") ||
        s.includes("<!--") ||
        /\]\(\s*<?#/.test(s) ||
        /`{3}|~{3}/.test(s),
    )
  )
    return;
  // Bound parser work separately from the text diff, including deep containers.
  if (
    sources.some(
      (s) => s.length > 131072 || (s.match(/[\[>]/g)?.length ?? 0) > 2048,
    )
  )
    return tooComplex;
  try {
    const analyses = sources.map(analyze);
    const issue =
      structureProblem("local", analyses[1], analyses[3], changes) ??
      structureProblem("remote", analyses[2], analyses[3], changes);
    if (issue) return issue;
    const maps = analyses.map((a) => a.map);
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
