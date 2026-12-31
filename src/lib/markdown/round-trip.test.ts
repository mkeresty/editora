import TaskItem from "@tiptap/extension-task-item";
import TaskList from "@tiptap/extension-task-list";
import StarterKit from "@tiptap/starter-kit";
import { MarkdownManager } from "@tiptap/markdown";
import { describe, expect, it } from "vitest";

import { portableMarkdown } from "./portable";

const manager = new MarkdownManager({
  extensions: [
    StarterKit.configure({ paragraph: false }),
    ...portableMarkdown,
    TaskList,
    TaskItem,
  ],
});

function roundTrip(markdown: string): string {
  return manager.serialize(manager.parse(markdown));
}

describe("markdown round-trip", () => {
  it("preserves headings, emphasis, and inline code", () => {
    const md = [
      "# Architecture",
      "",
      "## Overview",
      "",
      "Our app uses **bold**, *italic*, ~~strike~~, and `inline_code()`.",
    ].join("\n");
    expect(roundTrip(md)).toBe(md);
  });

  it("preserves surrounding text and keeps images in paragraphs", () => {
    const image = "![caption](https://images.example.test/chart.png)";
    const md = "Before **bold** " + image + " after.\n\n" + image;
    const nodes = manager.parse(md).content;
    expect(nodes?.[0].content).toMatchObject([
      { type: "text", text: "Before " },
      { type: "text", text: "bold", marks: [{ type: "bold" }] },
      { type: "text", text: " " },
      { type: "imageReference", attrs: { source: image } },
      { type: "text", text: " after." },
    ]);
    expect(nodes?.[1]).toMatchObject({
      type: "paragraph",
      content: [{ type: "imageReference", attrs: { source: image } }],
    });
    expect(roundTrip(md)).toBe(md);
  });

  it("only treats leading YAML as front matter", () => {
    const md =
      "---\ntitle: Metadata\n---\n\n# Visible heading\n\n---\n\nParagraph";
    expect(manager.parse(md).content?.map((node) => node.type)).toEqual([
      "markdownBlock",
      "heading",
      "horizontalRule",
      "paragraph",
    ]);
    expect(roundTrip(md)).toBe(md);
    expect(roundTrip("Heading\n---")).toBe("## Heading");
  });

  it("preserves links", () => {
    const md = "See the [docs](https://example.com/guide) for details.";
    expect(roundTrip(md)).toBe(md);
  });

  it("preserves lists", () => {
    const md = ["- one", "- two", "", "1. first", "2. second"].join("\n");
    expect(roundTrip(md)).toBe(md);
  });

  it("preserves task lists", () => {
    expect(roundTrip("- [ ] todo")).toContain("- [ ] todo");
    expect(roundTrip("- [x] done")).toContain("- [x] done");
  });

  it("preserves blockquotes, fenced code, and horizontal rules", () => {
    const md = [
      "> quoted text",
      "",
      "```ts",
      "const x: number = 1;",
      "```",
      "",
      "---",
    ].join("\n");
    const output = roundTrip(md);
    for (const fragment of [
      "> quoted text",
      "```ts",
      "const x: number = 1;",
      "---",
    ]) {
      expect(output).toContain(fragment);
    }
  });

  it("normalizes line endings into canonical output", () => {
    expect(roundTrip("# Heading\r\n\r\nBody text")).toBe(
      "# Heading\n\nBody text",
    );
  });

  it("round-trips an empty document", () => {
    const output = roundTrip("");
    expect(output.trim()).toBe("");
  });
});
