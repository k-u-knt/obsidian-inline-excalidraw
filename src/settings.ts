import { App, PluginSettingTab, Setting } from "obsidian";
import { INLINE_MARK } from "./embed";
import type InlineExcalidrawPlugin from "./main";
import type { PageOptions } from "./page";

/**
 * How editing starts and finishes.
 * - "button": by hand. The button on the drawing, a tap or a pen stroke starts it; the button finishes it.
 * - "always": in the note's editing view the paper is always open and a pen stroke starts editing, which
 *   finishes by itself after a pause; the drawing has no button, and in reading view it is display only.
 */
export type WritingMode = "button" | "always";

export interface InlineExcalidrawSettings {
  /** Embeds marked inline are shown as inline drawings. Off: every embed is left to the Excalidraw plugin. */
  enabled: boolean;
  writing: WritingMode;
  /** In the always-on mode: seconds without a pen or finger on the drawing after which editing finishes. */
  idleSeconds: number;
  /** Width of the paper in Excalidraw units. At 100% zoom one unit is one pixel. */
  pageWidth: number;
  /** Blank paper kept below the last stroke while drawing, in px. */
  extraBelowPx: number;
  /** Tallest a drawing gets in the note, in px. A longer page scrolls inside its area. */
  maxHeightPx: number;
}

export const DEFAULT_SETTINGS: InlineExcalidrawSettings = {
  enabled: true,
  writing: "button",
  idleSeconds: 5,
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

/** Lowest and highest value of each number setting. */
const LIMITS = {
  idleSeconds: [2, 120],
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
    // Version 0.1.0 stored a mode instead: "off" was off, the others on.
    enabled: typeof stored.enabled === "boolean" ? stored.enabled : stored.mode !== "off",
    writing: stored.writing === "always" ? "always" : "button",
    idleSeconds: numberSetting("idleSeconds", stored.idleSeconds),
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
        `Embeds marked "${INLINE_MARK}", as in ![[drawing|${INLINE_MARK}]], are drawn on inside the note. Every other ` +
          `embed stays as the Excalidraw plugin shows it. To mark an embed, right-click it and choose "Show inline", ` +
          `or run "Switch the drawing between inline and regular" with the cursor on its line.`,
      )
      .addToggle((t) =>
        t.setValue(s.enabled).onChange(async (value) => {
          s.enabled = value;
          await save();
        }),
      );

    new Setting(containerEl)
      .setName("Writing mode")
      .setDesc(
        "Button: the button on a drawing starts and finishes drawing; a tap or a pen stroke starts it too. " +
          "Always on: in editing view the paper is always open, a pen stroke starts drawing and it finishes by itself " +
          "after a pause; a drawing has no button, and in reading view it is display only.",
      )
      .addDropdown((d) =>
        d
          .addOption("button", "Button")
          .addOption("always", "Always on")
          .setValue(s.writing)
          .onChange(async (value) => {
            s.writing = value === "always" ? "always" : "button";
            await save();
          }),
      );

    new Setting(containerEl)
      .setName("Pause before finishing")
      .setDesc("In the always-on mode: seconds without a pen or finger on the drawing after which drawing finishes.")
      .addText((t) =>
        t.setValue(String(s.idleSeconds)).onChange(async (value) => {
          s.idleSeconds = numberSetting("idleSeconds", value);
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
