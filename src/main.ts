import { MarkdownView, Menu, Notice, Plugin, TFile, type Editor } from "obsidian";
import { DrawingManager } from "./drawing-manager";
import { findEmbeds, parseEmbed, withInlineMark } from "./embed";
import { EmbedSwitch, type EmbedTarget } from "./embed-switch";
import { ExcalidrawHost } from "./excalidraw";
import type { InlineDrawing } from "./inline-drawing";
import { DEFAULT_SETTINGS, InlineExcalidrawSettingTab, sanitizeSettings, type InlineExcalidrawSettings } from "./settings";

/** What other plugins and scripts can do: everything a click can. */
export interface InlineExcalidrawApi {
  /** Paths of the drawings currently shown inline. */
  drawings(): string[];
  /** Path of the drawing being edited, or null. */
  active(): string | null;
  /** Start editing the inline drawing of this file; false when it is not on screen. */
  edit(path: string): boolean;
  /** Stop editing, saving the drawing. */
  finish(): void;
  /** Turn inline drawings on or off. Off, every embed is left to the Excalidraw plugin. */
  setEnabled(enabled: boolean): Promise<void>;
  /**
   * Switch the drawing embed on the cursor's line, else the inline drawing being edited or nearest the
   * middle of the window, between inline and regular. False when there is none.
   */
  switch(): boolean;
}

export default class InlineExcalidrawPlugin extends Plugin {
  settings: InlineExcalidrawSettings = { ...DEFAULT_SETTINGS };
  host!: ExcalidrawHost;
  drawings!: DrawingManager;
  api!: InlineExcalidrawApi;
  private switcher!: EmbedSwitch;

  async onload(): Promise<void> {
    this.settings = sanitizeSettings(await this.loadData());
    this.host = new ExcalidrawHost(this.app);
    this.drawings = new DrawingManager(this);
    this.switcher = new EmbedSwitch(this.app, this.host);
    this.api = {
      drawings: () => this.drawings.all().map((d) => d.file.path),
      active: () => this.drawings.activeDrawing()?.file.path ?? null,
      edit: (path) => this.edit(this.drawings.all().find((d) => d.file.path === path)),
      finish: () => this.drawings.deactivateAll(),
      setEnabled: (enabled) => this.setEnabled(enabled),
      switch: () => this.switchDrawing(false),
    };
    this.addSettingTab(new InlineExcalidrawSettingTab(this.app, this));

    this.addCommand({
      id: "toggle",
      name: "Turn inline drawings on or off",
      callback: () => {
        const enabled = !this.settings.enabled;
        void this.setEnabled(enabled).then(() => new Notice(enabled ? "Inline drawings are on." : "Inline drawings are off."));
      },
    });
    this.addCommand({
      id: "insert",
      name: "Insert a new drawing here",
      editorCheckCallback: (checking, editor, ctx) => {
        const note = ctx.file;
        if (!note || !this.settings.enabled || !this.host.canCreateDrawings()) return false;
        if (!checking) void this.insertDrawing(note, editor);
        return true;
      },
    });
    this.addCommand({
      id: "switch",
      name: "Switch the drawing between inline and regular",
      checkCallback: (checking) => this.switchDrawing(checking),
    });
    this.addCommand({
      id: "edit",
      name: "Draw in the drawing on screen",
      checkCallback: (checking) => {
        const target = this.nearestDrawing();
        if (!target) return false;
        if (!checking) this.edit(target);
        return true;
      },
    });
    this.addCommand({
      id: "finish",
      name: "Finish drawing",
      checkCallback: (checking) => {
        if (!this.drawings.activeDrawing()) return false;
        if (!checking) this.drawings.deactivateAll();
        return true;
      },
    });
    this.addCommand({
      id: "open-in-tab",
      name: "Open the drawing in its own tab",
      checkCallback: (checking) => {
        const target = this.drawings.activeDrawing() ?? this.nearestDrawing();
        if (!target) return false;
        if (!checking) this.openInTab(target);
        return true;
      },
    });

    // The menu of a right-click on a regular drawing embed: Obsidian's own, with one item more.
    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file, source) => {
        if (source !== "link-context-menu" || !this.settings.enabled) return;
        if (!(file instanceof TFile) || !this.host.isDrawing(file)) return;
        const el = this.drawings.lastContextEmbed();
        if (!el) return;
        menu.addItem((item) =>
          item
            .setTitle("Show inline")
            .setIcon("pencil")
            .onClick(() => void this.switchEmbed(el, file, true)),
        );
      }),
    );

    // Embeds are claimed once the workspace, and with it the Excalidraw plugin, is up.
    this.app.workspace.onLayoutReady(() => this.addChild(this.drawings));
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
    this.drawings.settingsChanged();
  }

  /** The menu of a right-click on an inline drawing that is not being edited. */
  showDrawingMenu(drawing: InlineDrawing, event: MouseEvent): void {
    const menu = new Menu();
    menu.addItem((item) =>
      item
        .setTitle("Draw")
        .setIcon("pencil")
        .onClick(() => this.edit(drawing)),
    );
    menu.addItem((item) =>
      item
        .setTitle("Open in its own tab")
        .setIcon("external-link")
        .onClick(() => this.openInTab(drawing)),
    );
    menu.addItem((item) =>
      item
        .setTitle("Show as a regular embed")
        .setIcon("image")
        .onClick(() => void this.switchEmbed(drawing.embedEl, drawing.file, false)),
    );
    menu.showAtMouseEvent(event);
  }

  private async setEnabled(enabled: boolean): Promise<void> {
    this.settings.enabled = enabled;
    await this.saveSettings();
  }

  /** A new drawing, embedded at the cursor as an inline drawing and ready to draw on. */
  private async insertDrawing(note: TFile, editor: Editor): Promise<void> {
    try {
      const from = editor.getCursor("from");
      const file = await this.host.createEmbeddedDrawing(note);
      if (!file) return;
      // Excalidraw wrote the embed where the cursor was. It is marked only when what was written is the
      // drawing itself, and not, as Excalidraw can be set to do, an exported picture of it.
      const to = editor.getCursor("to");
      const written = editor.getRange(from, to);
      const embeds = findEmbeds(written);
      const embed = embeds.length === 1 ? embeds[0] : undefined;
      if (embed && this.app.metadataCache.getFirstLinkpathDest(embed.linkpath, note.path) === file) {
        const marked = written.slice(0, embed.start) + withInlineMark(embed.original, true) + written.slice(embed.end);
        editor.replaceRange(marked, from, to);
        this.drawings.editWhenReady(file);
      }
    } catch (error) {
      console.error("Inline Excalidraw: could not create a drawing", error);
      new Notice("Could not create the drawing. See the console for details.");
    }
  }

  /** The switch behind the command: the embed on the cursor's line, else an inline drawing on screen. */
  private switchDrawing(checking: boolean): boolean {
    if (!this.settings.enabled) return false;
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    const atCursor = view ? this.switcher.atCursor(view) : null;
    if (atCursor) {
      if (!checking) void this.applySwitch(atCursor, !atCursor.embed.inline);
      return true;
    }
    const drawing = this.drawings.activeDrawing() ?? this.nearestDrawing();
    if (!drawing) return false;
    if (!checking) void this.switchEmbed(drawing.embedEl, drawing.file, false);
    return true;
  }

  /** Switches the embed an element shows. */
  private async switchEmbed(el: HTMLElement, drawing: TFile, inline: boolean): Promise<void> {
    this.drawings.deactivateAll();
    const request = parseEmbed(el.getAttribute("src"), el.getAttribute("alt"), el.getAttribute("width"));
    const resolved = request ? this.drawings.resolve(el, request) : null;
    const target = resolved?.file === drawing ? await this.switcher.ofElement(el, drawing, resolved.leaf, resolved.sourcePath) : null;
    if (target === "ambiguous") {
      new Notice("This note embeds the drawing more than once. Put the cursor on the embed in editing view and run the switch command.");
    } else if (target) {
      await this.applySwitch(target, inline);
    } else {
      new Notice("Could not find this embed in the note.");
    }
  }

  private async applySwitch(target: EmbedTarget, inline: boolean): Promise<void> {
    try {
      await this.switcher.apply(target, inline);
    } catch (error) {
      console.error("Inline Excalidraw: could not rewrite the embed in", target.note.path, error);
      new Notice("Could not change the embed. See the console for details.");
    }
  }

  private edit(drawing: InlineDrawing | undefined): boolean {
    if (!drawing || drawing.state !== "ready") return false;
    drawing.activate();
    return drawing.isActive;
  }

  private openInTab(drawing: InlineDrawing): void {
    this.drawings.deactivateAll();
    void this.app.workspace.getLeaf("tab").openFile(drawing.file);
  }

  /** The loaded inline drawing closest to the middle of its window. */
  private nearestDrawing(): InlineDrawing | null {
    let best: InlineDrawing | null = null;
    let bestDistance = Infinity;
    for (const drawing of this.drawings.all()) {
      if (drawing.state !== "ready") continue;
      const rect = drawing.bandEl.getBoundingClientRect();
      if (!rect.width) continue;
      const distance = Math.abs((rect.top + rect.bottom) / 2 - drawing.bandEl.win.innerHeight / 2);
      if (distance < bestDistance) {
        best = drawing;
        bestDistance = distance;
      }
    }
    return best;
  }
}
