import { Notice, Plugin, type TFile } from "obsidian";
import { DrawingManager } from "./drawing-manager";
import { ExcalidrawHost } from "./excalidraw";
import type { InlineDrawing } from "./inline-drawing";
import {
  DEFAULT_SETTINGS,
  InlineExcalidrawSettingTab,
  sanitizeSettings,
  type InlineExcalidrawSettings,
  type InlineMode,
} from "./settings";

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
  setMode(mode: InlineMode): Promise<void>;
}

export default class InlineExcalidrawPlugin extends Plugin {
  settings: InlineExcalidrawSettings = { ...DEFAULT_SETTINGS };
  host!: ExcalidrawHost;
  drawings!: DrawingManager;
  api!: InlineExcalidrawApi;

  async onload(): Promise<void> {
    this.settings = sanitizeSettings(await this.loadData());
    this.host = new ExcalidrawHost(this.app);
    this.drawings = new DrawingManager(this);
    this.api = {
      drawings: () => this.drawings.all().map((d) => d.file.path),
      active: () => this.drawings.activeDrawing()?.file.path ?? null,
      edit: (path) => this.edit(this.drawings.all().find((d) => d.file.path === path)),
      finish: () => this.drawings.deactivateAll(),
      setMode: (mode) => this.setMode(mode),
    };
    this.addSettingTab(new InlineExcalidrawSettingTab(this.app, this));

    this.addCommand({
      id: "toggle",
      name: "Turn inline drawings on or off",
      callback: () => {
        const mode: InlineMode = this.settings.mode === "off" ? "all" : "off";
        void this.setMode(mode).then(() => new Notice(mode === "off" ? "Inline drawings are off." : "Inline drawings are on."));
      },
    });
    this.addCommand({
      id: "insert",
      name: "Insert a new drawing here",
      editorCheckCallback: (checking, _editor, ctx) => {
        const note = ctx.file;
        if (!note || this.settings.mode === "off" || !this.host.canCreateDrawings()) return false;
        if (!checking) void this.insertDrawing(note);
        return true;
      },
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
        if (!checking) {
          this.drawings.deactivateAll();
          void this.app.workspace.getLeaf("tab").openFile(target.file);
        }
        return true;
      },
    });

    // Embeds are claimed once the workspace, and with it the Excalidraw plugin, is up.
    this.app.workspace.onLayoutReady(() => this.addChild(this.drawings));
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
    this.drawings.settingsChanged();
  }

  private async setMode(mode: InlineMode): Promise<void> {
    this.settings.mode = mode;
    await this.saveSettings();
  }

  /** A new drawing, embedded at the cursor and ready to draw on. */
  private async insertDrawing(note: TFile): Promise<void> {
    try {
      const file = await this.host.createEmbeddedDrawing(note);
      if (file) this.drawings.editWhenReady(file);
    } catch (error) {
      console.error("Inline Excalidraw: could not create a drawing", error);
      new Notice("Could not create the drawing. See the console for details.");
    }
  }

  private edit(drawing: InlineDrawing | undefined): boolean {
    if (!drawing || drawing.state !== "ready") return false;
    drawing.activate();
    return drawing.isActive;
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
