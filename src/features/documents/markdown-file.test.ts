import { describe, expect, it } from "vitest";

import {
  MAX_MARKDOWN_BYTES,
  markdownFileError,
  readMarkdownFile,
} from "./markdown-file";

function formWith(...files: (File | string)[]) {
  const form = new FormData();
  for (const file of files) form.append("file", file);
  return form;
}

describe("Markdown upload", () => {
  it.each(["md", "MD", "markdown", "MarkDown"])(
    "keeps UTF-8 text exactly and strips only the .%s suffix",
    async (extension) => {
      const contentMd = "\uFEFF# café 📝  \r\n\r\n\t* a\r\n";
      const file = new File([contentMd], `notes.v1.${extension}`);
      expect(await readMarkdownFile(formWith(file))).toEqual({
        ok: true,
        title: "notes.v1",
        contentMd,
      });
    },
  );

  it("accepts an empty document", async () => {
    expect(
      await readMarkdownFile(formWith(new File([], "Blank.md"))),
    ).toMatchObject({ ok: true, contentMd: "" });
  });

  it("bounds bytes rather than character count", async () => {
    const body = "é".repeat(MAX_MARKDOWN_BYTES / 2);
    expect(markdownFileError(new File([body], "limit.md"))).toBeNull();
    const tooBig = new File([body, "x"], "large.md");
    expect(await readMarkdownFile(formWith(tooBig))).toMatchObject({
      ok: false,
    });
  });

  it.each([
    ".md",
    "  .md",
    "notes.txt",
    "notes.md.exe",
    "../notes.md",
    "dir\\notes.md",
    "a\0.md",
  ])("rejects %j as a filename", async (name) => {
    expect(
      await readMarkdownFile(formWith(new File(["ok"], name))),
    ).toMatchObject({ ok: false });
  });

  it("rejects binary controls, invalid UTF-8, missing, multiple and non-file values", async () => {
    const valid = new File(["# Header"], "content.md");
    for (const form of [
      formWith(),
      formWith("content.md"),
      formWith(valid, valid),
      formWith(new File([new Uint8Array([0xc3, 0x28])], "invalid.md")),
      formWith(new File(["text\0binary"], "binary.md")),
      formWith(new File(["text\u001bbinary"], "binary.md")),
    ]) {
      expect(await readMarkdownFile(form)).toMatchObject({ ok: false });
    }
  });
});
