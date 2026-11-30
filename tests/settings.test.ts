import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, sanitizeSettings } from "../src/settings";

describe("sanitizeSettings", () => {
  it("gives the defaults for no data", () => {
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings("broken")).toEqual(DEFAULT_SETTINGS);
  });

  it("keeps valid values", () => {
    const stored = { mode: "marked", pageWidth: 900, extraBelowPx: 300, maxHeightPx: 5000 };
    expect(sanitizeSettings(stored)).toEqual(stored);
  });

  it("brings numbers within their limits and replaces what is no number", () => {
    expect(sanitizeSettings({ pageWidth: 0 }).pageWidth).toBe(200);
    expect(sanitizeSettings({ pageWidth: 1e9 }).pageWidth).toBe(4000);
    expect(sanitizeSettings({ pageWidth: "wide" }).pageWidth).toBe(DEFAULT_SETTINGS.pageWidth);
    expect(sanitizeSettings({ pageWidth: Number.NaN }).pageWidth).toBe(DEFAULT_SETTINGS.pageWidth);
    expect(sanitizeSettings({ maxHeightPx: null }).maxHeightPx).toBe(DEFAULT_SETTINGS.maxHeightPx);
  });

  it("drops an unknown mode and keys of older versions", () => {
    expect(sanitizeSettings({ mode: "sometimes", fingerDraws: true })).toEqual(DEFAULT_SETTINGS);
  });
});
