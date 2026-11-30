/**
 * Reading and rewriting an embed: what `![[drawing|...]]` says about how the drawing should be shown.
 * Pure: no Obsidian dependency.
 *
 * An embed is an inline drawing when, and only when, its alias carries the mark: `![[drawing|inline]]`.
 * Every other embed is left to the Excalidraw plugin.
 */

/** Word in the alias of an embed, `![[drawing|inline]]`, that makes it an inline drawing. */
export const INLINE_MARK = "inline";

/** What an embed says about how to show it. */
export interface EmbedRequest {
  /** Path part of the link, without subpath or alias. */
  linkpath: string;
  /** The link points into the drawing (a frame, group, area or block): that is a picture of a part. */
  partial: boolean;
  /** The alias carries the mark. */
  inline: boolean;
  widthPx: number | null;
}

/** An embed as it is written in the text of a note. */
export interface SourceEmbed {
  /** Where `original` starts and ends in the text that was searched. */
  start: number;
  end: number;
  /** The embed exactly as written, `![[...]]` or `![...](...)`. */
  original: string;
  linkpath: string;
  partial: boolean;
  inline: boolean;
}

const WIKI_EMBED = /!\[\[([^[\]|]+)(?:\|([^[\]]*))?\]\]/g;
const MARKDOWN_EMBED = /!\[([^[\]]*)\]\((<[^<>]+>|[^()\s]+)\)/g;
/** The mark as a whole word of an alias. */
const MARK_WORD = new RegExp(`(^|[^a-z0-9])${INLINE_MARK}(?![a-z0-9])`, "gi");

function hasMark(alias: string): boolean {
  return alias.toLowerCase().split(/[^a-z0-9%]+/).includes(INLINE_MARK);
}

function splitTarget(target: string): { linkpath: string; partial: boolean } {
  const hash = target.indexOf("#");
  return { linkpath: (hash < 0 ? target : target.slice(0, hash)).trim(), partial: hash >= 0 };
}

/** The target of a markdown embed as a link path: without its angle brackets, or decoded. */
function markdownTarget(written: string): string {
  if (written.startsWith("<")) return written.slice(1, -1);
  try {
    return decodeURIComponent(written);
  } catch {
    return written;
  }
}

/** Reads the `src`, `alt` and `width` Obsidian puts on an embed element. */
export function parseEmbed(src: string | null, alt: string | null, width: string | null): EmbedRequest | null {
  if (!src) return null;
  const { linkpath, partial } = splitTarget(src);
  if (!linkpath) return null;
  // Without an alias Obsidian repeats the link in `alt`: a file name is not a mark.
  const alias = alt && alt.trim() !== src.trim() && alt.trim() !== linkpath ? alt : "";
  const w = Number(width);
  return { linkpath, partial, inline: hasMark(alias), widthPx: Number.isFinite(w) && w > 0 ? w : null };
}

/** The embeds written in a piece of note text, in the order they appear. */
export function findEmbeds(text: string): SourceEmbed[] {
  const found: SourceEmbed[] = [];
  const add = (match: RegExpMatchArray, target: string, alias: string) => {
    const { linkpath, partial } = splitTarget(target);
    if (!linkpath) return;
    const start = match.index ?? 0;
    found.push({ start, end: start + match[0].length, original: match[0], linkpath, partial, inline: hasMark(alias) });
  };
  for (const m of text.matchAll(WIKI_EMBED)) add(m, m[1] ?? "", m[2] ?? "");
  for (const m of text.matchAll(MARKDOWN_EMBED)) add(m, markdownTarget(m[2] ?? ""), m[1] ?? "");
  return found.sort((a, b) => a.start - b.start);
}

/**
 * The embed with the mark set or removed. A width or a caption in the alias is kept:
 * `![[d|300]]` becomes `![[d|inline|300]]` and back.
 */
export function withInlineMark(original: string, on: boolean): string {
  const alias = (written: string | undefined) => {
    const parts = (written ? written.split("|") : [])
      .map((part) => part.replace(MARK_WORD, "$1").replace(/\s+/g, " ").trim())
      .filter((part) => part !== "");
    return (on ? [INLINE_MARK, ...parts] : parts).join("|");
  };
  const wiki = /^!\[\[([^[\]|]+)(?:\|([^[\]]*))?\]\]$/.exec(original);
  if (wiki) {
    const rewritten = alias(wiki[2]);
    return `![[${wiki[1]}${rewritten ? `|${rewritten}` : ""}]]`;
  }
  const markdown = /^!\[([^[\]]*)\]\((.+)\)$/.exec(original);
  if (markdown) return `![${alias(markdown[1])}](${markdown[2]})`;
  return original;
}
