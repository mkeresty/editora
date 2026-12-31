import { describe, expect, it } from "vitest";
import { compareMarkdown, sameDocument } from "./compare";

describe("history restore preview", () => {
  it("compares from the current document to the selected version", () => {
    expect(compareMarkdown("# Title\nnew\n", "# Title\nold\n")).toEqual([
      { kind: "context", text: "# Title" },
      { kind: "removed", text: "new" },
      { kind: "added", text: "old" },
    ]);
  });

  it("treats a rename as a change and checks both fields before confirmation", () => {
    const initial = { title: "One", contentMd: "" };
    expect(sameDocument(initial, { ...initial })).toBe(true);
    expect(sameDocument(initial, { ...initial, title: "Two" })).toBe(false);
    expect(sameDocument(initial, { ...initial, contentMd: " " })).toBe(false);
    expect(compareMarkdown("", "")).toEqual([]);
  });

  it("keeps final newline changes visible", () => {
    const changes = compareMarkdown("a", "a\n");
    expect(changes?.[0].text).not.toEqual(changes?.[1].text);
  });

  it("collapses long unchanged sections and bounds expensive comparisons", () => {
    const repeated = "same\n".repeat(14);
    expect(compareMarkdown(repeated, repeated + "other")).toContainEqual({
      kind: "omitted",
      text: "8 unchanged lines",
    });
    expect(compareMarkdown("a".repeat(500_001), "b")).toBeNull();
  });
});
