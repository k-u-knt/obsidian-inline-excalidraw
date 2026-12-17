import { describe, expect, it } from "vitest";
import { pageScrolls, layoutPage, pageFrame, samePage, sameSides, sameZoom, scrollRoom, underScreenEdge, visibleSlice, zoomedIn, type PageOptions } from "../src/page";

const options: PageOptions = {
  pageWidth: 720,
  padding: 24,
  topSlack: 240,
  emptyHeightPx: 160,
  minHeightPx: 64,
  activeMinHeightPx: 380,
  extraBelowPx: 220,
  maxHeightPx: 3000,
};

describe("pageFrame", () => {
  it("gives an empty drawing the base page", () => {
    expect(pageFrame(null, options)).toEqual({ x: 0, y: 0, width: 720 });
  });

  it("keeps a drawing made on the page exactly on it, so nothing moves between sessions", () => {
    expect(pageFrame([300, 150, 500, 400], options)).toEqual({ x: 0, y: 0, width: 720 });
    // A later stroke further left or higher does not shift the page.
    expect(pageFrame([40, 30, 500, 400], options)).toEqual({ x: 0, y: 0, width: 720 });
  });

  it("keeps a drawing on the page when a stroke ends a hair outside its edge", () => {
    expect(pageFrame([-0.4, 10, 720.3, 100], options)).toEqual({ x: 0, y: 0, width: 720 });
  });

  it("drops the blank top of a page whose content starts far down", () => {
    expect(pageFrame([100, 900, 500, 1200], options)).toEqual({ x: 0, y: 876, width: 720 });
  });

  it("puts a small drawing from elsewhere on a base-width page at its own position", () => {
    expect(pageFrame([-108, -70, 300, 200], options)).toEqual({ x: -132, y: -94, width: 720 });
  });

  it("fits a wide drawing: the page is its content plus padding", () => {
    expect(pageFrame([100, 200, 1300, 900], options)).toEqual({ x: 76, y: 176, width: 1248 });
  });
});

describe("layoutPage", () => {
  it("makes the page exactly as wide as the band", () => {
    const layout = layoutPage({ content: [100, 200, 1300, 900], bandWidth: 624, options, active: false, previous: null });
    expect(layout.zoom).toBeCloseTo(0.5);
    expect(layout.page).toEqual({ x: 76, y: 176, width: 1248, height: 748 });
    expect(layout.bandHeight).toBeCloseTo(374);
    expect(layout.capped).toBe(false);
  });

  it("zooms in when the note is wider than the paper", () => {
    const layout = layoutPage({ content: [10, 10, 200, 100], bandWidth: 1080, options, active: false, previous: null });
    expect(layout.zoom).toBeCloseTo(1.5);
  });

  it("shows an empty drawing as a short blank band", () => {
    const layout = layoutPage({ content: null, bandWidth: 720, options, active: false, previous: null });
    expect(layout.page).toEqual({ x: 0, y: 0, width: 720, height: 160 });
    expect(layout.bandHeight).toBe(160);
  });

  it("keeps blank paper below the content while editing", () => {
    const layout = layoutPage({ content: [10, 10, 200, 500], bandWidth: 720, options, active: true, previous: null });
    expect(layout.page.height).toBe(720); // content bottom 500 + 220 of blank paper
  });

  it("only grows while it is written on: the page never moves or shrinks under the pen", () => {
    const previous = { x: 0, y: -60, width: 720, height: 1000 };
    const written = { bandWidth: 720, options, active: true, previous, writing: true } as const;
    const erased = layoutPage({ ...written, content: [10, 10, 200, 100] });
    expect(erased.page).toEqual(previous);
    const grown = layoutPage({ ...written, content: [10, 10, 200, 900] });
    expect(grown.page).toEqual({ x: 0, y: -60, width: 720, height: 1180 });
  });

  it("ends open paper that nobody writes on where its content ends, and keeps its top and sides", () => {
    const previous = { x: -20, y: -60, width: 760, height: 1000 };
    const erased = layoutPage({ content: [10, 10, 200, 300], bandWidth: 760, options, active: true, previous });
    expect(erased.page).toEqual({ x: -20, y: -60, width: 760, height: 580 }); // content end 300 + 220 of blank paper
  });

  it("returns open paper to its smallest writing height once everything on it is erased", () => {
    const previous = { x: 0, y: -60, width: 720, height: 1000 };
    const layout = layoutPage({ content: null, bandWidth: 720, options, active: true, previous });
    expect(layout.page).toEqual({ x: 0, y: -60, width: 720, height: 380 });
  });

  it("keeps the paper's width under the pen: content that left it sideways neither widens nor rescales it", () => {
    const previous = { x: 0, y: 0, width: 720, height: 600 };
    const layout = layoutPage({ content: [-50, 10, 900, 100], bandWidth: 720, options, active: true, previous, writing: true });
    expect(layout.page.x).toBe(0);
    expect(layout.page.width).toBe(720);
    expect(layout.zoom).toBe(1);
  });

  it("keeps the paper's top under the pen: content above it does not push the drawing down", () => {
    const previous = { x: 0, y: 0, width: 720, height: 600 };
    const input = { content: [10, -80, 200, 100], bandWidth: 720, options, active: true, previous } as const;
    expect(layoutPage({ ...input, writing: true }).page.y).toBe(0);
    expect(layoutPage(input).page.y).toBe(-80); // shown once nobody writes
  });

  it("widens open paper for content that left it sideways once nobody writes on it, so nothing stays hidden", () => {
    const previous = { x: 0, y: 0, width: 720, height: 600 };
    const layout = layoutPage({ content: [-50, 10, 900, 100], bandWidth: 720, options, active: true, previous });
    expect(layout.page.x).toBe(-50);
    expect(layout.page.width).toBe(950);
    expect(layout.zoom).toBeCloseTo(720 / 950);
  });

  it("trims back to the content once editing ends", () => {
    const layout = layoutPage({ content: [10, 10, 200, 500], bandWidth: 720, options, active: false, previous: null });
    expect(layout.page).toEqual({ x: 0, y: 0, width: 720, height: 524 });
  });

  it("caps a long page and keeps it as wide as the band", () => {
    const layout = layoutPage({ content: [10, 10, 200, 9000], bandWidth: 720, options, active: false, previous: null });
    expect(layout.capped).toBe(true);
    expect(layout.bandHeight).toBe(3000);
    expect(layout.zoom).toBe(1);
    expect(visibleSlice(layout, null)).toEqual([0, 0, 720, 3000]);
    expect(visibleSlice(layout, 5000)).toEqual([0, 5000, 720, 8000]);
    expect(visibleSlice(layout, 99999)).toEqual([0, 6024, 720, 9024]);
  });
});

describe("wheel routing", () => {
  const page = { x: 0, y: 0, width: 720, height: 2000 };
  const fit = { scrollX: 0, scrollY: 0, zoom: 1, width: 720, height: 2000 };

  it("gives the wheel to the note when the whole page is in view", () => {
    expect(pageScrolls(fit, page, 0, 100)).toBe(false);
    expect(pageScrolls(fit, page, 0, -100)).toBe(false);
  });

  it("gives it to the canvas while the page has more to show that way", () => {
    const zoomed = { scrollX: -100, scrollY: -300, zoom: 2, width: 720, height: 600 };
    expect(scrollRoom(zoomed, page, 0, 100).y).toBe(2800); // 1400 units of page below, at 2 px per unit
    expect(pageScrolls(zoomed, page, 0, 100)).toBe(true);
    expect(pageScrolls(zoomed, page, 0, -100)).toBe(true);
    expect(pageScrolls(zoomed, page, 100, 0)).toBe(true);
  });

  it("hands over to the note at the end of the page", () => {
    const atBottom = { scrollX: 0, scrollY: -1400, zoom: 1, width: 720, height: 600 };
    expect(pageScrolls(atBottom, page, 0, 100)).toBe(false);
    expect(pageScrolls(atBottom, page, 0, -100)).toBe(true);
  });
});

describe("samePage", () => {
  it("compares within a tolerance and treats null as different from a page", () => {
    const a = { x: 0, y: 0, width: 720, height: 500 };
    expect(samePage(a, { ...a, height: 500.005 })).toBe(true);
    expect(samePage(a, { ...a, height: 501 })).toBe(false);
    expect(samePage(a, null)).toBe(false);
    expect(samePage(null, null)).toBe(true);
  });
});

describe("zoomedIn", () => {
  it("is true only above the zoom the page was locked at", () => {
    expect(zoomedIn(0.554, 0.554)).toBe(false);
    expect(zoomedIn(0.5541, 0.554)).toBe(false);
    expect(zoomedIn(0.8, 0.554)).toBe(true);
  });

  it("does not take a band that became narrower for a zoom by the user", () => {
    // Locked at 0.949 while the band was 1200 px wide; the band is 700 px again and the layout asks for 0.554.
    expect(zoomedIn(0.949, 0.949)).toBe(false);
  });
});

describe("layoutPage with a toolbar over the top of the band", () => {
  const open = { options, active: true, previous: null } as const;

  it("starts the page of a drawing opened for writing one toolbar higher", () => {
    const { page } = layoutPage({ ...open, content: [100, 50, 500, 400], bandWidth: 720, toolbarPx: 48 });
    expect(page).toMatchObject({ x: 0, y: -48, width: 720 });
    expect(page.y + page.height).toBe(400 + 220);
  });

  it("measures the toolbar in px of the note, whatever the zoom", () => {
    const { page, zoom } = layoutPage({ ...open, content: [100, 50, 500, 400], bandWidth: 360, toolbarPx: 48 });
    expect(zoom).toBe(0.5);
    expect(page.y).toBe(-96);
  });

  it("gives an empty drawing its smallest writing height, toolbar included", () => {
    const layout = layoutPage({ ...open, content: null, bandWidth: 720, toolbarPx: 48 });
    expect(layout.page.y).toBe(-48);
    expect(layout.bandHeight).toBe(380);
  });

  it("leaves a page that is already open where it is", () => {
    const previous = { x: 0, y: -48, width: 720, height: 668 };
    const input = { content: [100, 50, 500, 400], bandWidth: 720, options, active: true, previous } as const;
    expect(layoutPage({ ...input, toolbarPx: 48 })).toEqual(layoutPage(input));
  });

  it("gives a drawing that is not open no room for a toolbar", () => {
    const input = { content: [100, 50, 500, 400], bandWidth: 720, options, active: false, previous: null } as const;
    expect(layoutPage({ ...input, toolbarPx: 48 })).toEqual(layoutPage(input));
  });
});

describe("layoutPage, open against trimmed", () => {
  it("never ends an open page above the end of the trimmed one", () => {
    // Zoom 4: the blank paper below, 40 px, is less on the canvas than the margin of a trimmed page.
    const narrow = { ...options, pageWidth: 200, extraBelowPx: 40 };
    const input = { content: [0, 0, 200, 900], bandWidth: 800, options: narrow, previous: null } as const;
    const trimmed = layoutPage({ ...input, active: false }).page;
    const open = layoutPage({ ...input, active: true }).page;
    expect(open.y + open.height).toBeGreaterThanOrEqual(trimmed.y + trimmed.height);
  });
});

describe("sameSides", () => {
  const page = { x: 0, y: -40, width: 720, height: 600 };

  it("is true for a page that only got longer", () => {
    expect(sameSides(page, { ...page, height: 820 })).toBe(true);
  });

  it("is true for a page whose top moved as well, as when the paper opens with room for the toolbar", () => {
    expect(sameSides(page, { ...page, y: -120, height: 900 })).toBe(true);
  });

  it("is false for a page whose sides moved: it is shown at another zoom", () => {
    expect(sameSides(page, { ...page, x: -24 })).toBe(false);
    expect(sameSides(page, { ...page, width: 760 })).toBe(false);
  });

  it("is false when there was no page", () => {
    expect(sameSides(null, page)).toBe(false);
  });
});

describe("sameZoom", () => {
  it("is true for zooms that differ by rounding only", () => {
    expect(sameZoom(0.9722, 0.97222)).toBe(true);
  });

  it("is false for the zoom of a band of another width", () => {
    expect(sameZoom(0.9722, 0.6944)).toBe(false);
  });
});

describe("underScreenEdge", () => {
  it("is the whole safe area for a pane that reaches the screen's lower edge", () => {
    expect(underScreenEdge(34, 0)).toBe(34);
  });

  it("is nothing for a pane that ends above the safe area, as above a phone's navigation bar", () => {
    expect(underScreenEdge(34, 75)).toBe(0);
  });

  it("is what is left of the safe area for a pane that ends inside it", () => {
    expect(underScreenEdge(34, 20)).toBe(14);
  });

  it("is nothing on a screen without a safe area", () => {
    expect(underScreenEdge(0, 0)).toBe(0);
  });

  it("is never more than the safe area, for a pane measured past the screen's edge", () => {
    expect(underScreenEdge(34, -3)).toBe(34);
  });
});
