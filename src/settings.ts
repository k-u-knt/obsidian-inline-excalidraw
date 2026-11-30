import { App, PluginSettingTab, Setting } from "obsidian";
import { INLINE_MARK, STATIC_MARK } from "./embed";
import type InlineExcalidrawPlugin from "./main";
import type { PageOptions } from "./page";

/** Which Excalidraw embeds become inline drawings. */
export type InlineMode = "all" | "marked" | "off";

export interface InlineExcalidrawSettings {
  mode: InlineMode;
  /** Width of the paper in Excalidraw units. At 100% zoom one unit is one pixel. */
  pageWidth: number;
  /** Blank paper kept below the last stroke while drawing, in px. */
  extraBelowPx: number;
  /** Tallest a drawing gets in the note, in px. A longer page scrolls inside its area. */
  maxHeightPx: number;
}

export const DEFAULT_SETTINGS: InlineExcalidrawSettings = {
  mode: "all",
  pageWidth: 720,
  extraBelowPx: 220,
  maxHeightPx: 3000,
};

export function pageOptions(s: InlineExcalidrawSettings): PageOptions {
  return {
    pageWidth: s.pageWidth,
    padding: 24,
    topSlack: 240,
    emptyHeightPx: 160,
    minHeightPx: 64,
    activeMinHeightPx: 380,
    extraBelowPx: s.extraBelowPx,
    maxHeightPx: s.maxHeightPx,
  };
}

const MODES: readonly InlineMode[] = ["all", "marked", "off"];
/** Lowest and highest value of each number setting. */
const LIMITS = {
  pageWidth: [200, 4000],
  extraBelowPx: [40, 2000],
  maxHeightPx: [400, 12000],
} as const satisfies Partial<Record<keyof InlineExcalidrawSettings, readonly [number, number]>>;
type NumberSetting = keyof typeof LIMITS;

/** A number setting from whatever was typed or stored: within its limits, or its default when it is no number. */
function numberSetting(key: NumberSetting, value: unknown): number {
  const n = typeof value === "string" && value.trim() ? Number(value) : value;
  if (typeof n !== "number" || !Number.isFinite(n)) return DEFAULT_SETTINGS[key];
  const [min, max] = LIMITS[key];
  return Math.min(max, Math.max(min, Math.round(n)));
}

/**
 * The settings read from data.json, which may be older than this version, edited by hand or cut short by a
 * sync: known keys only, every value checked.
 */
export function sanitizeSettings(data: unknown): InlineExcalidrawSettings {
  const stored = (typeof data === "object" && data !== null ? data : {}) as Record<string, unknown>;
  return {
    mode: MODES.includes(stored.mode as InlineMode) ? (stored.mode as InlineMode) : DEFAULT_SETTINGS.mode,
    pageWidth: numberSetting("pageWidth", stored.pageWidth),
    extraBelowPx: numberSetting("extraBelowPx", stored.extraBelowPx),
    maxHeightPx: numberSetting("maxHeightPx", stored.maxHeightPx),
  };
}

export class InlineExcalidrawSettingTab extends PluginSettingTab {
  constructor(
    app: App,
    private readonly plugin: InlineExcalidrawPlugin,
  ) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    const s = this.plugin.settings;
    const save = () => this.plugin.saveSettings();

    new Setting(containerEl)
      .setName("Inline drawings")
      .setDesc(
        `Which Excalidraw embeds are drawn on inside the note. Whatever you choose, an embed marked ` +
          `"${STATIC_MARK}", as in ![[drawing|${STATIC_MARK}]], stays an image, and one marked "${INLINE_MARK}" is always inline.`,
      )
      .addDropdown((d) =>
        d
          .addOption("all", "Every Excalidraw embed")
          .addOption("marked", `Only embeds marked "${INLINE_MARK}"`)
          .addOption("off", "Off")
          .setValue(s.mode)
          .onChange(async (value) => {
            s.mode = value as InlineMode;
            await save();
          }),
      );

    new Setting(containerEl)
      .setName("Paper width")
      .setDesc(
        "Width of the paper in Excalidraw units; it always fills the width of the note. A smaller number makes strokes look " +
          "larger. A drawing wider than the paper is fitted to the note instead.",
      )
      .addText((t) =>
        t.setValue(String(s.pageWidth)).onChange(async (value) => {
          s.pageWidth = numberSetting("pageWidth", value);
          await save();
        }),
      );

    new Setting(containerEl)
      .setName("Blank paper below")
      .setDesc("Room kept below your last stroke while you draw, in pixels. The paper grows by this much as you reach its end.")
      .addText((t) =>
        t.setValue(String(s.extraBelowPx)).onChange(async (value) => {
          s.extraBelowPx = numberSetting("extraBelowPx", value);
          await save();
        }),
      );

    new Setting(containerEl)
      .setName("Tallest drawing")
      .setDesc("In pixels. A page longer than this scrolls inside its own area, which keeps a very long drawing fast.")
      .addText((t) =>
        t.setValue(String(s.maxHeightPx)).onChange(async (value) => {
          s.maxHeightPx = numberSetting("maxHeightPx", value);
          await save();
        }),
      );
  }
}
