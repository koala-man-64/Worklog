import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

/** The parts of a Markdown syntax tree node that `excerpt` reads. */
type Node = {
  type: string;
  value?: string;
  alt?: string | null;
  children?: Node[];
};

// The same parser the Markdown component renders with, so an excerpt reads what the page shows.
const parser = unified().use(remarkParse).use(remarkGfm);

// Nodes whose text the page never shows as prose: raw HTML, link and footnote definitions.
const HIDDEN = new Set([
  "html",
  "definition",
  "footnoteDefinition",
  "footnoteReference",
]);

/** Each block's text in order: a link reads as its text, an image as its alt text. */
function blocks(node: Node, out: string[]): void {
  if (HIDDEN.has(node.type)) return;
  if (node.type === "image") {
    if (node.alt) out.push(node.alt);
    return;
  }
  if (node.value !== undefined) {
    out.push(node.value);
    return;
  }
  const children = node.children ?? [];
  // Inline children run together; each block child is a block of its own, set apart by a space.
  const inline = children.every((child) => INLINE.has(child.type));
  if (inline) {
    const parts: string[] = [];
    for (const child of children) blocks(child, parts);
    out.push(parts.join(""));
  } else {
    for (const child of children) blocks(child, out);
  }
}
const INLINE = new Set([
  "text",
  "emphasis",
  "strong",
  "delete",
  "inlineCode",
  "link",
  "linkReference",
  "image",
  "imageReference",
  "break",
  "html",
  "footnoteReference",
]);

/** Markdown as the plain text it reads as, on one line. */
export function plainText(markdown: string): string {
  const out: string[] = [];
  blocks(parser.parse(markdown) as Node, out);
  return out.join(" ").replace(/\s+/g, " ").trim();
}

/**
 * Markdown as plain text of at most `max` characters, cut after the last whole word that fits and
 * ended with an ellipsis. A single word longer than `max` is cut at `max`.
 */
export function excerpt(
  markdown: string | null | undefined,
  max: number,
): string {
  if (!markdown) return "";
  const key = max + "\u0000" + markdown;
  const known = cache.get(key);
  if (known !== undefined) return known;
  if (cache.size >= CACHE_SIZE) cache.clear();
  const made = cut(markdown, max);
  cache.set(key, made);
  return made;
}
// Lists draw every row again on each refresh, so each excerpt is parsed once and kept.
const CACHE_SIZE = 2000;
const cache = new Map<string, string>();

function cut(markdown: string, max: number): string {
  // Plain text is never longer than its Markdown, so a long text is parsed from its start only;
  // a construct the slice breaks reads as text well past what the excerpt shows.
  const limit = Math.max(4000, max * 20);
  const text = plainText(markdown.slice(0, limit));
  if (text.length <= max) return markdown.length > limit ? text + "…" : text;
  const room = text.slice(0, max);
  // The room ends a word when the next character is a space; otherwise it ends at the last one.
  const space = text[max] === " " ? max : room.lastIndexOf(" ");
  const cut = space > 0 ? room.slice(0, space) : room;
  // A comma, colon or dash left before the ellipsis reads as a stutter, so it goes.
  return cut.replace(/[\s,;:–—-]+$/u, "") + "…";
}
