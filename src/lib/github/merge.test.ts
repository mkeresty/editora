import { describe, expect, it } from "vitest";
import { MAX_MARKDOWN_BYTES } from "@/features/documents/markdown-file";
import { mergeMarkdown as plan } from "./merge";

function mergeMarkdown(base: string, local: string, remote: string) {
  return plan(base, local, remote).result;
}

describe("three-way Markdown merge", () => {
  const cases: [string, string, string, string, string | null][] = [
    ["unchanged side", "a", "a", "b", "b"],
    ["matching changes", "a", "b", "b", "b"],
    ["empty result", "a", "", "a", ""],
    ["two new files", "", "a", "b", null],
    [
      "different paragraphs",
      "one\n\ntwo",
      "ONE\n\ntwo",
      "one\n\nTWO",
      "ONE\n\nTWO",
    ],
    ["adjacent lines", "a\nb\n", "x\nb\n", "a\ny\n", "x\ny\n"],
    [
      "same paragraph",
      "A red bike rolls.",
      "A blue bike rolls.",
      "A red bike stops.",
      "A blue bike stops.",
    ],
    [
      "Unicode and CRLF",
      "\uFEFFcafé in 京都\r\n",
      "\uFEFFtea in 京都\r\n",
      "\uFEFFcafé in 東京\r\n",
      "\uFEFFtea in 東京\r\n",
    ],
    ["spaces and tabs", "a\tb  \n", "x\tb  \n", "a\ty  \n", "x\ty  \n"],
    [
      "matching edit once",
      "a\nb\nc\nd\ne",
      "X\nb\nY\nd\ne",
      "X\nb\nc\nd\nZ",
      "X\nb\nY\nd\nZ",
    ],
    [
      "independent insertions",
      "a\nb\n",
      "x\na\nb\n",
      "a\nb\ny\n",
      "x\na\nb\ny\n",
    ],
    ["independent deletion", "a\nb\nc", "b\nc", "a\nb\nC", "b\nC"],
    ["repeated words", "go go home", "go home", "stay go home", null],
    [
      "independent word insertions",
      "tea and cake",
      "iced tea and cake",
      "tea and hot cake",
      "iced tea and hot cake",
    ],
    [
      "overlapping word insertions",
      "green tea",
      "green iced tea",
      "green hot tea",
      null,
    ],
    ["same word", "Our goal", "Our goals", "Our Goal", null],
    ["same position", "a\nb", "a\nx\nb", "a\ny\nb", null],
    ["insert at deletion boundary", "a\nb\nc", "a\nc", "a\nb\nx\nc", null],
    ["delete vs modify", "a\nb\nc", "a\nc", "a\nB\nc", null],
    ["repeated lines", "a\na\nb", "a\nb", "X\na\nb", null],
    ["overlapping ranges", "a\nb\nc", "x\nc", "a\ny", null],
    [
      "multiple conflicting edits",
      "x\na\nb\nc",
      "X\na\nB\nc",
      "x\na\nY\nc",
      null,
    ],
  ];
  it.each(cases)("%s is symmetric", (_, base, local, remote, expected) => {
    expect(mergeMarkdown(base, local, remote)).toBe(expected);
    expect(mergeMarkdown(base, remote, local)).toBe(expected);
  });

  it("bounds the work for adversarial or entirely rewritten Markdown", () => {
    expect(mergeMarkdown("\n".repeat(40_000), "x", "y")).toBeNull();
    expect(mergeMarkdown("x\n".repeat(600), "a", "b")).toBeNull();
  });

  it("rejects oversized inputs and output in UTF-8 bytes", () => {
    const paragraph = "é".repeat(MAX_MARKDOWN_BYTES / 4);
    expect(mergeMarkdown("", "", paragraph + paragraph + "x")).toBeNull();
    expect(
      mergeMarkdown("a\nb", paragraph + "\nb", "a\n" + paragraph),
    ).toBeNull();
  });
});

describe("Markdown reference safety", () => {
  const base = "First\n\nSecond";
  it.each([
    ["two unresolved footnotes", "First[^3]\n\nSecond", "First\n\nSecond[^3]"],
    [
      "one new definition",
      "First[^3]\n\nSecond",
      "First\n\nSecond[^3]\n\n[^3]: GitHub",
    ],
    ["case folded IDs", "First[^Note]\n\nSecond", "First\n\nSecond[^note]"],
  ])("pauses for %s", (_, local, remote) => {
    for (const [a, b] of [
      [local, remote],
      [remote, local],
    ]) {
      expect(plan(base, a, b)).toMatchObject({
        result: null,
        problem: expect.stringMatching(/\[(\^3|\^note|ref)\]/),
      });
    }
  });
  it.each([
    ["[^3]", "[^3]"],
    ["[ref]", "[REF]"],
  ])("blocks duplicate definitions of %s on separate lines", (label, other) => {
    const original = "First\n\nPlaceholder A\n\nSecond\n\nPlaceholder B";
    const left = original.replace("Placeholder A", label + ": /one");
    const right = original.replace("Placeholder B", other + ": /two");
    expect(plan(original, left, right)).toEqual({
      result: null,
      problem: expect.stringContaining("multiple definitions for " + label),
    });
  });
  it("detects retargeting while another editor adds a reference", () => {
    const original = base + "\n\n[^3]: old";
    expect(
      plan(
        original,
        original.replace("First", "First[^3]"),
        original.replace("old", "new"),
      ).problem,
    ).toContain("[^3]");
  });
  it.each([
    ["different labels", "First[^3]", "Second[^4]"],
    ["escaped brackets", "First\\[^3]", "Second[^3]"],
    ["inline code", "First `[^3]`", "Second[^3]"],
    ["fenced code", "~~~\n[^3]\n~~~", "Second[^3]"],
  ])("keeps independent changes with %s", (_, left, right) => {
    expect(mergeMarkdown(base, left + "\n\nSecond", "First\n\n" + right)).toBe(
      left + "\n\n" + right,
    );
  });
  it("allows both authors to cite the same established footnote", () => {
    const original = base + "\n\n[^3]: source";
    expect(
      mergeMarkdown(
        original,
        original.replace("First", "First[^3]"),
        original.replace("Second", "Second[^3]"),
      ),
    ).toBe("First[^3]\n\nSecond[^3]\n\n[^3]: source");
  });
});
