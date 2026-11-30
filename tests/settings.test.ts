import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, sanitizeSettings } from "../src/settings";

describe("sanitizeSettings", () => {
  it("gives the defaults for no data", () => {
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings("broken")).toEqual(DEFAULT_SETTINGS);
  });

  it("keeps valid values", () => {
    const stored = { enabled: false, pageWidth: 900, extraBelowPx: 300, maxHeightPx: 5000 };
    expect(sanitizeSettings(stored)).toEqual(stored);
  });

  it("brings numbers within their limits and replaces what is no number", () => {
    expect(sanitizeSettings({ pageWidth: 0 }).pageWidth).toBe(200);
    expect(sanitizeSettings({ pageWidth: 1e9 }).pageWidth).toBe(4000);
    expect(sanitizeSettings({ pageWidth: "wide" }).pageWidth).toBe(DEFAULT_SETTINGS.pageWidth);
    expect(sanitizeSettings({ pageWidth: Number.NaN }).pageWidth).toBe(DEFAULT_SETTINGS.pageWidth);
    expect(sanitizeSettings({ maxHeightPx: null }).maxHeightPx).toBe(DEFAULT_SETTINGS.maxHeightPx);
  });

  it("reads the mode of version 0.1.0 as on or off", () => {
    expect(sanitizeSettings({ mode: "off" }).enabled).toBe(false);
    expect(sanitizeSettings({ mode: "all" }).enabled).toBe(true);
    expect(sanitizeSettings({ mode: "marked" }).enabled).toBe(true);
  });

  it("drops what is not a setting", () => {
    expect(sanitizeSettings({ enabled: "no", fingerDraws: true })).toEqual(DEFAULT_SETTINGS);
  });
});
