/**
 * The one place that knows the Excalidraw plugin: its id, its view, and the few parts of its editor this
 * plugin calls. Everything is feature-detected, so an Excalidraw version without one of them turns the
 * inline drawing off instead of breaking the note.
 */
import { moment, type App, type ItemView, type Plugin, type TFile, type View } from "obsidian";
import type { Bounds } from "./page";

export const EXCALIDRAW_PLUGIN_ID = "obsidian-excalidraw-plugin";
export const EXCALIDRAW_VIEW_TYPE = "excalidraw";
/** The version this plugin was built and tested against. */
export const EXCALIDRAW_TESTED_VERSION = "2.29.3";

export interface SceneElement {
  id: string;
  isDeleted?: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Excalidraw's own record of a locked viewport (appState.scrollConstraints). */
export interface ScrollConstraints {
  x: number;
  y: number;
  width: number;
  height: number;
  lockScroll: boolean;
  lockZoom: boolean;
  /** The lowest zoom allowed while lockZoom is set. */
  zoom: number;
  overscroll: number;
}

export interface AppState {
  width: number;
  height: number;
  scrollX: number;
  scrollY: number;
  zoom: { value: number };
  scrollConstraints: ScrollConstraints | null;
  selectedElementIds: Record<string, true>;
  /** Excalidraw's pen mode: a pen draws, fingers pan and zoom. */
  penMode?: boolean;
  activeTool?: { type: string };
  editingTextElement: unknown;
}

export interface ViewportRequest {
  /** Area of the canvas to show: [minX, minY, maxX, maxY]. */
  target: Bounds;
  fit: "contain" | "scale-down" | "none";
  lock: { scroll: boolean; zoom: boolean; overscroll: boolean | number };
  animation: boolean;
}

export interface ExcalidrawApi {
  getSceneElements(): readonly SceneElement[];
  getAppState(): AppState;
  updateScene(scene: { appState?: Partial<AppState>; forceFlushSync?: boolean }): void;
  /** Re-reads the position and size of the canvas in the window. */
  refresh(): void;
  setViewport(request: ViewportRequest | null): void;
  setActiveTool?(tool: { type: string }): void;
  /** Whether this editor may use Excalidraw's phone layout when it is as narrow as a phone. */
  setMobileModeAllowed?(allowed: boolean): void;
  onChange(callback: () => void): () => void;
}

interface ExcalidrawLib {
  getCommonBounds?(elements: readonly SceneElement[]): Bounds;
}

export interface ExcalidrawView extends ItemView {
  file: TFile | null;
  excalidrawAPI?: ExcalidrawApi | null;
  isLoaded?: boolean;
  packages?: { excalidrawLib?: ExcalidrawLib };
  isDirty?(): boolean;
  forceSaveIfRequired?(): Promise<unknown>;
}

/** The Excalidraw settings that name a drawing created from a note. */
interface ExcalidrawSettings {
  drawingEmbedPrefixWithFilename?: boolean;
  drawingFilnameEmbedPostfix?: string;
  drawingFilenameDateTime?: string;
  compatibilityMode?: boolean;
  useExcalidrawExtension?: boolean;
  embedUseExcalidrawFolder?: boolean;
  /** In pen mode, one finger pans the canvas. Off: one finger does nothing there. */
  penModeSingleFingerPanning?: boolean;
}

interface ExcalidrawPlugin extends Plugin {
  settings?: ExcalidrawSettings;
  isExcalidrawFile?(file: TFile): boolean;
  getPackage?(win: Window): { excalidrawLib?: ExcalidrawLib };
  /** The content of a new drawing: the user's template, which may ask which one, or a blank one. */
  prepareDrawing?(): Promise<{ kind: "cancel" } | { kind: "ready"; data: string }>;
  createDrawing?(filename: string, folder: string | null, data?: string): Promise<TFile>;
  /** Writes the embed of a drawing at the cursor of the active note, in the user's embed format. */
  embedDrawing?(file: TFile): Promise<void>;
}

interface AppWithPlugins extends App {
  plugins: { plugins: Record<string, Plugin | undefined> };
}

export class ExcalidrawHost {
  constructor(private readonly app: App) {}

  plugin(): ExcalidrawPlugin | null {
    return ((this.app as AppWithPlugins).plugins.plugins[EXCALIDRAW_PLUGIN_ID] as ExcalidrawPlugin | undefined) ?? null;
  }

  version(): string | null {
    return this.plugin()?.manifest.version ?? null;
  }

  /** True when the file is a drawing, as the Excalidraw plugin itself decides it. */
  isDrawing(file: TFile): boolean {
    const plugin = this.plugin();
    if (!plugin) return false;
    if (plugin.isExcalidrawFile) return plugin.isExcalidrawFile(file);
    return file.extension === "excalidraw" || !!this.app.metadataCache.getFileCache(file)?.frontmatter?.["excalidraw-plugin"];
  }

  /**
   * True when Excalidraw itself pans the canvas with one finger: in pen mode, unless that was switched off
   * in its settings, and not with the text tool, whose finger places a text.
   */
  fingerPans(state: AppState): boolean {
    if (!state.penMode || state.activeTool?.type === "text") return false;
    return this.plugin()?.settings?.penModeSingleFingerPanning !== false;
  }

  canCreateDrawings(): boolean {
    const plugin = this.plugin();
    return !!plugin?.settings && !!plugin.prepareDrawing && !!plugin.createDrawing && !!plugin.embedDrawing;
  }

  /**
   * Creates a drawing for the active note and embeds it at the cursor, exactly as Excalidraw's own
   * "create new drawing and embed" commands do (same name, folder, template and embed format), except that
   * the drawing is not opened in a tab. Returns null when the user cancels the template prompt.
   */
  async createEmbeddedDrawing(note: TFile): Promise<TFile | null> {
    const plugin = this.plugin();
    const settings = plugin?.settings;
    if (!plugin || !settings || !plugin.prepareDrawing || !plugin.createDrawing || !plugin.embedDrawing) return null;
    const extension = settings.compatibilityMode ? ".excalidraw" : settings.useExcalidrawExtension ? ".excalidraw.md" : ".md";
    const stamp = settings.drawingFilenameDateTime ? moment().format(settings.drawingFilenameDateTime) : "";
    const prefix = settings.drawingEmbedPrefixWithFilename ? note.basename : "";
    const filename = (prefix + (settings.drawingFilnameEmbedPostfix ?? "") + stamp + extension).trim();
    const prepared = await plugin.prepareDrawing();
    if (prepared.kind === "cancel") return null;
    let folder: string | null = null;
    if (!settings.embedUseExcalidrawFolder) {
      const path = await this.app.fileManager.getAvailablePathForAttachment(filename, note.path);
      folder = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "/";
    }
    const file = await plugin.createDrawing(filename, folder, prepared.data);
    await plugin.embedDrawing(file);
    return file;
  }

  /** The editor of a view once it has loaded its drawing and can lock its viewport; null until then. */
  readyApi(view: View | null): ExcalidrawApi | null {
    const v = view as unknown as ExcalidrawView | null;
    if (!v || v.getViewType() !== EXCALIDRAW_VIEW_TYPE || !v.isLoaded) return null;
    const api = v.excalidrawAPI;
    return api && this.canLockPage(api) ? api : null;
  }

  /** The page lock rests on Excalidraw's own viewport constraints: without them there is no inline page. */
  canLockPage(api: Partial<ExcalidrawApi>): boolean {
    return (
      typeof api.setViewport === "function" &&
      typeof api.onChange === "function" &&
      typeof api.refresh === "function" &&
      typeof api.updateScene === "function"
    );
  }

  /** Bounds of everything drawn, as Excalidraw measures them (rotation and line points included). */
  contentBounds(view: ExcalidrawView, elements: readonly SceneElement[]): Bounds | null {
    const live = elements.filter((e) => !e.isDeleted);
    if (!live.length) return null;
    const lib = view.packages?.excalidrawLib ?? this.plugin()?.getPackage?.(view.containerEl.win)?.excalidrawLib;
    const bounds = lib?.getCommonBounds?.(live);
    if (bounds && bounds.every(Number.isFinite)) return bounds;
    // An Excalidraw without getCommonBounds: the unrotated boxes are close enough for a page.
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const e of live) {
      minX = Math.min(minX, e.x, e.x + e.width);
      minY = Math.min(minY, e.y, e.y + e.height);
      maxX = Math.max(maxX, e.x, e.x + e.width);
      maxY = Math.max(maxY, e.y, e.y + e.height);
    }
    return Number.isFinite(minX + minY + maxX + maxY) ? [minX, minY, maxX, maxY] : null;
  }
}
