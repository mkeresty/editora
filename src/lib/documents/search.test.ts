import { describe, expect, it } from "vitest";
import { MAX_SEARCH_LENGTH, mergeDocumentMatches, searchTerm } from "./search";

describe("workspace search", () => {
  it("trims input and preserves Markdown and SQL punctuation as literal text", () => {
    expect(searchTerm("  _50% `code`  ")).toBe("_50% `code`");
    expect(searchTerm("word\nnext")).toBe("word\nnext");
    expect(searchTerm("a".repeat(MAX_SEARCH_LENGTH))).toHaveLength(
      MAX_SEARCH_LENGTH,
    );
  });

  it("rejects empty, malformed, single-character and oversized queries", () => {
    for (const value of [
      undefined,
      null,
      [],
      {},
      1,
      "  ",
      " a  ",
      "x\0y",
      "x".repeat(MAX_SEARCH_LENGTH + 1),
    ]) {
      expect(searchTerm(value)).toBeNull();
    }
  });

  it("deduplicates by ID, uses current titles and keeps local quick-open entries", () => {
    const local = [
      { id: "a", title: "Old" },
      { id: "b", title: "Notes" },
    ];
    const matches = [
      { id: "c", title: "Notes", excerpt: "found in the body" },
      { id: "a", title: "New", excerpt: null },
    ];
    expect(mergeDocumentMatches(local, matches)).toEqual([
      ...matches,
      local[1],
    ]);
    expect(mergeDocumentMatches(local, [])).toBe(local);
  });
});
