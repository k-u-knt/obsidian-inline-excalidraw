/**
 * Reading an embed: what `![[drawing|...]]` says about how the drawing should be shown.
 * Pure: no Obsidian dependency.
 */

/** Word in the alias of an embed, `![[drawing|inline]]`, that makes it an inline drawing in "marked" mode. */
export const INLINE_MARK = "inline";
/** Word in the alias of an embed, `![[drawing|static]]`, that leaves it to the Excalidraw plugin. */
export const STATIC_MARK = "static";

/** What the text of an embed says about how to show it. */
export interface EmbedRequest {
  /** Path part of the link, without subpath or alias. */
  linkpath: string;
  /** The link points into the drawing (a frame, group, area or block): that is a picture of a part. */
  partial: boolean;
  marked: "inline" | "static" | null;
  widthPx: number | null;
}

/** Reads the `src`, `alt` and `width` Obsidian puts on an embed element. */
export function parseEmbed(src: string | null, alt: string | null, width: string | null): EmbedRequest | null {
  if (!src) return null;
  const hash = src.indexOf("#");
  const linkpath = (hash < 0 ? src : src.slice(0, hash)).trim();
  if (!linkpath) return null;
  // Without an alias Obsidian repeats the link in `alt`: a file name is not a mark.
  const alias = alt && alt.trim() !== src.trim() && alt.trim() !== linkpath ? alt : "";
  const words = alias.toLowerCase().split(/[^a-z0-9%]+/);
  const marked = words.includes(STATIC_MARK) ? "static" : words.includes(INLINE_MARK) ? "inline" : null;
  const w = Number(width);
  return { linkpath, partial: hash >= 0, marked, widthPx: Number.isFinite(w) && w > 0 ? w : null };
}
