import { describe, expect, it } from "vitest";
import { findEmbeds, parseEmbed, withInlineMark } from "../src/embed";

describe("parseEmbed", () => {
  it("reads a plain embed as a regular one", () => {
    expect(parseEmbed("Sketch.excalidraw", "Sketch.excalidraw", null)).toEqual({
      linkpath: "Sketch.excalidraw",
      partial: false,
      inline: false,
      widthPx: null,
    });
  });

  it("takes the width Obsidian parsed from the alias", () => {
    expect(parseEmbed("Sketch.excalidraw", null, "300")?.widthPx).toBe(300);
    expect(parseEmbed("Sketch.excalidraw", null, "0")?.widthPx).toBeNull();
  });

  it("finds the inline mark in the alias", () => {
    expect(parseEmbed("a.excalidraw", "inline 250", null)?.inline).toBe(true);
    expect(parseEmbed("a.excalidraw", "Inline", null)?.inline).toBe(true);
    expect(parseEmbed("a.excalidraw", "inline|my caption", null)?.inline).toBe(true);
    expect(parseEmbed("a.excalidraw", "inlined", null)?.inline).toBe(false);
    expect(parseEmbed("a.excalidraw", "static", null)?.inline).toBe(false);
  });

  it("does not read the mark from the file name Obsidian repeats when there is no alias", () => {
    expect(parseEmbed("Inline notes.excalidraw", "Inline notes.excalidraw", null)?.inline).toBe(false);
    expect(parseEmbed("Inline notes.excalidraw", "inline", null)?.inline).toBe(true);
  });

  it("treats a link into the drawing as a picture of a part", () => {
    expect(parseEmbed("a.excalidraw#^frame=abc", null, null)).toMatchObject({ linkpath: "a.excalidraw", partial: true });
  });

  it("rejects an embed without a target", () => {
    expect(parseEmbed(null, null, null)).toBeNull();
    expect(parseEmbed("#^block", null, null)).toBeNull();
  });
});

describe("findEmbeds", () => {
  it("finds wikilink and markdown embeds with their place in the text", () => {
    const text = "a ![[d.excalidraw|inline|300]] b ![x](<Dir/my d.md>) c";
    const [first, second] = findEmbeds(text);
    expect(first).toMatchObject({ original: "![[d.excalidraw|inline|300]]", linkpath: "d.excalidraw", inline: true, partial: false });
    expect(text.slice(first.start, first.end)).toBe(first.original);
    expect(second).toMatchObject({ original: "![x](<Dir/my d.md>)", linkpath: "Dir/my d.md", inline: false });
    expect(text.slice(second.start, second.end)).toBe(second.original);
    expect(findEmbeds(text)).toHaveLength(2);
  });

  it("decodes a markdown target and sees a link into the drawing", () => {
    expect(findEmbeds("![inline](Dir/my%20d.md)")[0]).toMatchObject({ linkpath: "Dir/my d.md", inline: true });
    expect(findEmbeds("![[d.excalidraw#^frame=a|inline]]")[0]).toMatchObject({ linkpath: "d.excalidraw", partial: true });
  });

  it("ignores plain links and text", () => {
    expect(findEmbeds("[[d.excalidraw]] and [x](d.md) and !important")).toEqual([]);
  });
});

describe("withInlineMark", () => {
  const pairs: [string, string][] = [
    ["![[d]]", "![[d|inline]]"],
    ["![[d|300]]", "![[d|inline|300]]"],
    ["![[d|my caption]]", "![[d|inline|my caption]]"],
    ["![[Dir/d.excalidraw#^frame=a]]", "![[Dir/d.excalidraw#^frame=a|inline]]"],
    ["![](p.md)", "![inline](p.md)"],
    ["![cap|250](<Dir/my p.md>)", "![inline|cap|250](<Dir/my p.md>)"],
  ];

  it("adds the mark and keeps a width or a caption", () => {
    for (const [regular, inline] of pairs) expect(withInlineMark(regular, true)).toBe(inline);
  });

  it("removes the mark again", () => {
    for (const [regular, inline] of pairs) expect(withInlineMark(inline, false)).toBe(regular);
    expect(withInlineMark("![[d|inline 250]]", false)).toBe("![[d|250]]");
    expect(withInlineMark("![[d|Inline]]", false)).toBe("![[d]]");
  });

  it("changes nothing that is already as asked", () => {
    expect(withInlineMark("![[d|inline|300]]", true)).toBe("![[d|inline|300]]");
    expect(withInlineMark("![[d|300]]", false)).toBe("![[d|300]]");
    expect(withInlineMark("not an embed", true)).toBe("not an embed");
  });
});
