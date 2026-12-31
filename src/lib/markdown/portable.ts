import { Extension, Node, type JSONContent } from "@tiptap/core";
import Paragraph from "@tiptap/extension-paragraph";

// A paragraph containing a single image is normally unwrapped for a block
// image extension. Our images are inline and must keep their parent even when
// they are the only content, including in a Yjs room's top-level fragment.
const PortableParagraph = Paragraph.extend({
  parseMarkdown(token, helpers) {
    if (token.tokens?.length === 1 && token.tokens[0].type === "image") {
      return helpers.createNode(
        "paragraph",
        undefined,
        helpers.parseInline(token.tokens),
      );
    }
    return Paragraph.config.parseMarkdown?.(token, helpers) ?? [];
  },
});

function imageSource(node: Pick<JSONContent, "attrs">) {
  return typeof node.attrs?.source === "string" ? node.attrs.source : "";
}

// An image reference stays portable and visible without opening remote URLs
// from an imported document, clipboard or collaborator.
const ImageReference = Node.create({
  name: "imageReference",
  markdownTokenName: "image",
  inline: true,
  group: "inline",
  atom: true,
  addAttributes: () => ({ source: { default: "", rendered: false } }),
  parseMarkdown: (token, helpers) =>
    helpers.createNode("imageReference", { source: token.raw }),
  renderMarkdown: imageSource,
  renderText: ({ node }) => imageSource(node),
  renderHTML: ({ node }) => [
    "span",
    { "data-markdown-image": "" },
    imageSource(node),
  ],
  parseHTML: () => [
    {
      tag: "span[data-markdown-image]",
      getAttrs: (element) => ({ source: element.textContent }),
    },
  ],
});

// Link marks only apply to text in Tiptap's Markdown parser. Keep a linked
// badge together, including the enclosing destination, as one inert reference.
const LinkedImage = Extension.create({
  name: "linkedImage",
  priority: 1100,
  markdownTokenName: "link",
  parseMarkdown(token, helpers) {
    const content = helpers.parseInline(token.tokens ?? []);
    if (content.some((node) => node.type === "imageReference")) {
      return helpers.createNode("imageReference", { source: token.raw });
    }
    return helpers.applyMark("link", content, {
      href: token.href,
      title: token.title || null,
    });
  },
});

// Keep tables and reference definitions as editable source blocks. The
// default Markdown parser otherwise drops both tokens, losing links and data.
const SourceBlock = Node.create({
  name: "markdownBlock",
  markdownTokenName: "table",
  group: "block",
  content: "text*",
  marks: "",
  code: true,
  defining: true,
  parseMarkdown: (token, helpers) => {
    const text = token.raw?.replace(/\n+$/, "");
    return text
      ? helpers.createNode("markdownBlock", undefined, [
          helpers.createTextNode(text),
        ])
      : [];
  },
  renderMarkdown: (node) =>
    node.content?.map((child) => child.text).join("") ?? "",
  parseHTML: () => [
    {
      tag: "pre[data-markdown-block]",
      preserveWhitespace: "full",
      priority: 100,
    },
  ],
  renderHTML: () => ["pre", { "data-markdown-block": "" }, ["code", 0]],
});

const ReferenceDefinition = Extension.create({
  name: "referenceDefinition",
  markdownTokenName: "def",
  parseMarkdown: SourceBlock.config.parseMarkdown,
});

// Preserve YAML metadata at the start of a document. Without this block,
// Markdown would treat its delimiters as a rule and a setext heading.
const FrontMatter = Extension.create({
  name: "frontMatter",
  markdownTokenizer: {
    name: "frontMatter",
    level: "block",
    start: () => -1,
    tokenize(source, tokens) {
      if (tokens.length) return;
      const raw =
        /^\uFEFF?---[ \t]*\n[\s\S]*?\n(?:---|\.\.\.)[ \t]*(?=\n|$)/.exec(
          source,
        )?.[0];
      if (!raw || !/^[^\s:#][^:\n]*:/m.test(raw)) return;
      return { type: "frontMatter", raw };
    },
  },
  parseMarkdown: SourceBlock.config.parseMarkdown,
});

/** Use with StarterKit's built-in paragraph disabled, in both app and room. */
export const portableMarkdown = [
  PortableParagraph,
  ImageReference,
  LinkedImage,
  SourceBlock,
  ReferenceDefinition,
  FrontMatter,
];
