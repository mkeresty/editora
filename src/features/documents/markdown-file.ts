// Reserve ample space for multipart headers and the Server Action envelope.
export const MAX_MARKDOWN_BYTES = 512 * 1024;
const EXTENSION = /\.(?:md|markdown)$/i;

export function markdownFileError(file: File): string | null {
  if (file.size > MAX_MARKDOWN_BYTES)
    return "Choose a Markdown file up to 512 KiB.";
  if (
    !EXTENSION.test(file.name) ||
    !file.name.replace(EXTENSION, "").trim() ||
    file.name.length > 255 ||
    /[\\/\r\n]/.test(file.name) ||
    file.name.includes("\0")
  ) {
    return "Choose a file with a .md or .markdown extension.";
  }
  return null;
}

export async function readMarkdownFile(form: FormData) {
  const files = form.getAll("file");
  const file = files[0];
  if (files.length !== 1 || !(file instanceof File)) {
    return { ok: false, error: "Choose one Markdown file." } as const;
  }
  const error = markdownFileError(file);
  if (error) return { ok: false, error } as const;
  let contentMd: string;
  try {
    // Preserve line endings, trailing whitespace and an optional byte-order
    // mark in version 1, including constructs rich editing may normalize.
    contentMd = new TextDecoder("utf-8", {
      fatal: true,
      ignoreBOM: true,
    }).decode(await file.arrayBuffer());
  } catch {
    return { ok: false, error: "Choose a UTF-8 Markdown file." } as const;
  }
  for (const char of contentMd) {
    const code = char.charCodeAt(0);
    if (code === 127 || (code < 32 && !"\t\n\r".includes(char))) {
      return {
        ok: false,
        error: "Choose a text file without binary data.",
      } as const;
    }
  }
  return {
    ok: true,
    title: file.name.replace(EXTENSION, "").trim(),
    contentMd,
  } as const;
}
