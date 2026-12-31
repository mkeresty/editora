import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { captureRoom, loadRoom, snapshotId } from "./room";

describe("room persistence", () => {
  it.each([
    "![Architecture](./design.png)",
    'Before **this** ![chart](https://images.example.test/report.png?q=1&mode=lite "Chart") after',
    "[![Badge](https://images.example.test/badge.png)](https://example.test)",
    "![By reference][icon]\n\n[icon]: https://example.test/icon.png",
    "Before\n\n| Name | Count |\n| :--- | ---: |\n| 木 | 42 |\n\nAfter",
    "---\ntitle: Metadata\nauthor: Author\n---\n\n# Hello",
    "",
    "# Welcome\n\n- [x] **Done**",
    "```ts\nconst next = 1;\n```",
  ])(
    "keeps a single seed and resumes %j from the binary state",
    (contentMd) => {
      const doc = new Y.Doc();
      loadRoom(doc, { contentMd, ydocState: null });
      const stored = captureRoom(doc);
      expect(stored.contentMd).toEqual(contentMd);
      const resumed = new Y.Doc();
      loadRoom(resumed, { contentMd: "obsolete", ydocState: stored.ydocState });
      expect(captureRoom(resumed)).toEqual(stored);
      expect(resumed.getXmlFragment("default").length).toBeGreaterThan(0);
    },
  );

  it("distinguishes deletions from the preceding state", () => {
    const doc = new Y.Doc();
    loadRoom(doc, { contentMd: "# Title\n\nBody", ydocState: null });
    const before = snapshotId(doc);
    doc.getXmlFragment("default").delete(0, 1);
    expect(snapshotId(doc)).not.toEqual(before);
    expect(captureRoom(doc).contentMd).toBe("Body");
  });

  it("refuses damaged state instead of seeding from stale Markdown", () => {
    expect(() =>
      loadRoom(new Y.Doc(), { contentMd: "old", ydocState: "bad" }),
    ).toThrow();
  });
});
