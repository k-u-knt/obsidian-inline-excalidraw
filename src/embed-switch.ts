/**
 * Switching one embed between an inline drawing and a regular Excalidraw embed.
 *
 * What an embed is, is written in the note: the mark in its alias. Switching therefore means finding that
 * one embed in the note's text and rewriting its alias, through the editor when the note is being edited
 * and through the vault otherwise.
 */
import { MarkdownView, TFile, type App, type WorkspaceLeaf } from "obsidian";
import { findEmbeds, withInlineMark, type SourceEmbed } from "./embed";
import type { ExcalidrawHost } from "./excalidraw";

/** One embed of a drawing, where it is written. */
export interface EmbedTarget {
  /** The note whose text holds the embed. */
  note: TFile;
  /** The editor to rewrite it through; null when the note's file is rewritten instead. */
  view: MarkdownView | null;
  line: number;
  /** The embed, with its place in that line. */
  embed: SourceEmbed;
}

/** The part of CodeMirror that tells where in the text an element of the editor comes from. */
interface CodeMirror {
  posAtDOM?(node: Node): number;
  state?: { doc: { lineAt(pos: number): { number: number } } };
}

const EMBED_SELECTOR = ".internal-embed";

export class EmbedSwitch {
  constructor(
    private readonly app: App,
    private readonly host: ExcalidrawHost,
  ) {}

  /** The drawing embed written on the line of the cursor: the one under the cursor, else the first. */
  atCursor(view: MarkdownView): EmbedTarget | null {
    const note = view.file;
    if (!note || view.getMode() !== "source") return null;
    const cursor = view.editor.getCursor();
    const embeds = this.drawingEmbeds(view.editor.getLine(cursor.line), note);
    const embed = embeds.find((e) => e.start <= cursor.ch && cursor.ch <= e.end) ?? embeds[0];
    return embed ? { note, view, line: cursor.line, embed } : null;
  }

  /**
   * Where the embed shown by an element is written. "ambiguous" when the text cannot be told from the
   * element and the note embeds the drawing more than once.
   */
  async ofElement(el: HTMLElement, drawing: TFile, leaf: WorkspaceLeaf | null, sourcePath: string): Promise<EmbedTarget | "ambiguous" | null> {
    const view = leaf?.view instanceof MarkdownView ? leaf.view : null;
    const note = this.app.vault.getFileByPath(sourcePath);
    if (!note) return null;
    const nested = !!el.parentElement?.closest(EMBED_SELECTOR);
    if (view && view.file === note && !nested && view.getMode() === "source") {
      const line = this.lineOf(el, view);
      const embed = line === null ? undefined : this.drawingEmbeds(view.editor.getLine(line), note).find((e) => e.file === drawing);
      if (embed && line !== null) return { note, view, line, embed };
    }
    // Reading view, or an embed inside an embedded note: the element does not say where its text is.
    const lines = (await this.app.vault.cachedRead(note)).split("\n");
    const found = lines.flatMap((text, line) =>
      this.drawingEmbeds(text, note)
        .filter((e) => e.file === drawing)
        .map((embed) => ({ note, view: null, line, embed })),
    );
    return found.length > 1 ? "ambiguous" : (found[0] ?? null);
  }

  /** Writes the embed with the mark set or removed. */
  async apply(target: EmbedTarget, inline: boolean): Promise<void> {
    const { note, view, line, embed } = target;
    const rewritten = withInlineMark(embed.original, inline);
    if (rewritten === embed.original) return;
    const rewrite = (text: string) => (text.slice(embed.start, embed.end) === embed.original ? text.slice(0, embed.start) + rewritten + text.slice(embed.end) : text);
    if (view) {
      const from = { line, ch: embed.start };
      const to = { line, ch: embed.end };
      if (view.editor.getRange(from, to) === embed.original) view.editor.replaceRange(rewritten, from, to);
      return;
    }
    await this.app.vault.process(note, (text) => {
      const lines = text.split("\n");
      const current = lines[line];
      if (current !== undefined) lines[line] = rewrite(current);
      return lines.join("\n");
    });
  }

  /** The whole-drawing embeds written in a piece of a note's text, each with the drawing it points to. */
  private drawingEmbeds(text: string, note: TFile): (SourceEmbed & { file: TFile })[] {
    return findEmbeds(text).flatMap((embed) => {
      const file = embed.partial ? null : this.app.metadataCache.getFirstLinkpathDest(embed.linkpath, note.path);
      return file && this.host.isDrawing(file) ? [{ ...embed, file }] : [];
    });
  }

  /** The line of the editor an embed element was rendered from; null when the editor cannot tell. */
  private lineOf(el: HTMLElement, view: MarkdownView): number | null {
    const cm = (view.editor as unknown as { cm?: CodeMirror }).cm;
    if (!cm?.posAtDOM || !cm.state) return null;
    try {
      return cm.state.doc.lineAt(cm.posAtDOM(el)).number - 1;
    } catch {
      return null;
    }
  }
}
