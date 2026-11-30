import { describe, expect, it } from "vitest";
import { parseEmbed } from "../src/embed";

describe("parseEmbed", () => {
  it("reads a plain embed", () => {
    expect(parseEmbed("Sketch.excalidraw", "Sketch.excalidraw", null)).toEqual({
      linkpath: "Sketch.excalidraw",
      partial: false,
      marked: null,
      widthPx: null,
    });
  });

  it("takes the width Obsidian parsed from the alias", () => {
    expect(parseEmbed("Sketch.excalidraw", null, "300")?.widthPx).toBe(300);
    expect(parseEmbed("Sketch.excalidraw", null, "0")?.widthPx).toBeNull();
  });

  it("finds the marks in the alias, with static winning", () => {
    expect(parseEmbed("a.excalidraw", "inline 250", null)?.marked).toBe("inline");
    expect(parseEmbed("a.excalidraw", "Static", null)?.marked).toBe("static");
    expect(parseEmbed("a.excalidraw", "inline static", null)?.marked).toBe("static");
    expect(parseEmbed("a.excalidraw", "inlined", null)?.marked).toBeNull();
  });

  it("does not read marks from the file name Obsidian repeats when there is no alias", () => {
    expect(parseEmbed("Static friction.excalidraw", "Static friction.excalidraw", null)?.marked).toBeNull();
    expect(parseEmbed("Inline notes.excalidraw", "Inline notes.excalidraw", null)?.marked).toBeNull();
    expect(parseEmbed("Static friction.excalidraw", "inline", null)?.marked).toBe("inline");
  });

  it("treats a link into the drawing as a picture of a part", () => {
    expect(parseEmbed("a.excalidraw#^frame=abc", null, null)).toMatchObject({ linkpath: "a.excalidraw", partial: true });
  });

  it("rejects an embed without a target", () => {
    expect(parseEmbed(null, null, null)).toBeNull();
    expect(parseEmbed("#^block", null, null)).toBeNull();
  });
});
