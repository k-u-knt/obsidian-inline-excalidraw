/**
 * Page geometry: where the "paper" of an inline drawing sits on Excalidraw's infinite canvas.
 *
 * Pure functions with no Obsidian or Excalidraw dependency. Scene units are Excalidraw's own
 * coordinates; "px" are CSS pixels of the note. The band is the element in the note that shows the page.
 */

/** [minX, minY, maxX, maxY] in scene units: the shape Excalidraw's getCommonBounds returns. */
export type Bounds = readonly [number, number, number, number];

/** The rectangle of the canvas the note shows, in scene units. */
export interface Page {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PageOptions {
  /** Width of the paper, in scene units, for a drawing that fits on it. Wider drawings are fitted to the note. */
  pageWidth: number;
  /** Margin kept around the content of a drawing that was not made on the page, in scene units. */
  padding: number;
  /** A drawing made on the page keeps its top edge at 0 while its content starts within this distance of it. */
  topSlack: number;
  /** Height of the band of an empty drawing that is not being edited, in px. */
  emptyHeightPx: number;
  /** Smallest band of a drawing that is not being edited, in px. */
  minHeightPx: number;
  /** Smallest band while editing, so that Excalidraw's own toolbars fit, in px. */
  activeMinHeightPx: number;
  /** Blank paper kept below the content while editing, in px. */
  extraBelowPx: number;
  /** Tallest band, in px. A longer page scrolls inside the band. */
  maxHeightPx: number;
}

export interface LayoutInput {
  /** Bounds of everything drawn, or null for an empty drawing. */
  content: Bounds | null;
  /** Width the note gives the band, in px. */
  bandWidth: number;
  options: PageOptions;
  /** Open for editing: the page keeps blank paper below the content. */
  active: boolean;
  /**
   * The page shown until now, while it is open: its top and sides stay where they are, and move out for
   * content that left them only when nobody writes. Null to compute the page from the content alone.
   */
  previous: Page | null;
  /**
   * Being written on: the page keeps its width, so that the drawing is never rescaled under the pen, its
   * top, so that the drawing is not pushed down, and its end, so that nothing below it moves. Open paper
   * that nobody writes on ends where its content does, blank paper included: it shortens when the lower
   * part of the drawing is erased.
   */
  writing?: boolean;
  /**
   * Height of Excalidraw's toolbar over the top of the band, in px. The toolbar cannot be moved from over
   * the page, so a page that is opened for editing starts that much higher, on blank paper. A page that is
   * already open (`previous`) has that paper, and a page that is not being edited shows no toolbar.
   */
  toolbarPx?: number;
}

export interface Layout {
  page: Page;
  /** Zoom at which the page is exactly as wide as the band. */
  zoom: number;
  /** Height of the band, in px. */
  bandHeight: number;
  /** The page is taller than the band can be: it scrolls inside the band. */
  capped: boolean;
}

export function isEmptyBounds(b: Bounds | null): b is null {
  return !b || !b.every(Number.isFinite) || (b[0] === b[2] && b[1] === b[3] && b[0] === 0 && b[1] === 0);
}

/** A stroke that ends this close outside the paper's side, in scene units, is still on the paper. */
const PAGE_EDGE_SLACK = 1;

/**
 * Left edge, top edge and width of the page when it is computed from the content alone.
 *
 * A drawing made on the page itself lies between x = 0 and x = pageWidth: its page stays exactly there, so
 * nothing moves between two sessions. Any other drawing gets a page around its content, at least pageWidth
 * wide, so a wide diagram is fitted to the note and a small one keeps its natural size.
 */
export function pageFrame(content: Bounds | null, o: PageOptions): { x: number; y: number; width: number } {
  if (isEmptyBounds(content)) return { x: 0, y: 0, width: o.pageWidth };
  const [minX, minY, maxX] = content;
  if (minX >= -PAGE_EDGE_SLACK && maxX <= o.pageWidth + PAGE_EDGE_SLACK) {
    return { x: 0, y: minY >= 0 && minY <= o.topSlack ? 0 : minY - o.padding, width: o.pageWidth };
  }
  return { x: minX - o.padding, y: minY - o.padding, width: Math.max(maxX - minX + 2 * o.padding, o.pageWidth) };
}

/** The page, its zoom and the height of its band for the current content and band width. */
export function layoutPage(input: LayoutInput): Layout {
  const { content, bandWidth, options: o, active, previous } = input;
  const empty = isEmptyBounds(content);

  let x: number;
  let y: number;
  let right: number;
  if (active && previous) {
    // Open paper does not move in the note. Its top and sides move out to hold content that left them only
    // when nobody writes: under the pen the paper grows downward, a wider page would rescale the whole
    // drawing and a higher one would push it down.
    const fixed = empty || !!input.writing;
    x = fixed ? previous.x : Math.min(previous.x, content[0]);
    y = fixed ? previous.y : Math.min(previous.y, content[1]);
    right = fixed ? previous.x + previous.width : Math.max(previous.x + previous.width, content[2]);
  } else {
    const frame = pageFrame(content, o);
    x = frame.x;
    y = frame.y;
    right = frame.x + frame.width;
  }
  const width = right - x;
  const zoom = bandWidth / width;
  const toScene = (px: number) => px / zoom;
  if (active && !previous) y -= toScene(input.toolbarPx ?? 0);

  let bottom: number;
  if (active) {
    bottom = y + toScene(o.activeMinHeightPx);
    // Never less than the margin of a page that is not being edited: opening a page does not shorten it.
    if (!empty) bottom = Math.max(bottom, content[3] + Math.max(toScene(o.extraBelowPx), o.padding));
    // Under the pen the page does not shorten either.
    if (previous && input.writing) bottom = Math.max(bottom, previous.y + previous.height);
  } else if (empty) {
    bottom = y + toScene(o.emptyHeightPx);
  } else {
    bottom = Math.max(content[3] + o.padding, y + toScene(o.minHeightPx));
  }

  const height = bottom - y;
  const fullHeightPx = height * zoom;
  const capped = fullHeightPx > o.maxHeightPx + 0.5;
  return { page: { x, y, width, height }, zoom, bandHeight: capped ? o.maxHeightPx : fullHeightPx, capped };
}

/** The part of the canvas a viewport shows, from Excalidraw's scroll and zoom. */
export interface Viewport {
  scrollX: number;
  scrollY: number;
  zoom: number;
  /** Size of the canvas element, in px. */
  width: number;
  height: number;
}

/**
 * How far the viewport can still move inside the page in the direction of a wheel step, in px.
 * Zero means the canvas has nothing to scroll that way, so the note should scroll instead.
 */
export function scrollRoom(view: Viewport, page: Page, deltaX: number, deltaY: number): { x: number; y: number } {
  const left = -view.scrollX;
  const top = -view.scrollY;
  const right = left + view.width / view.zoom;
  const bottom = top + view.height / view.zoom;
  const room = (delta: number, before: number, after: number) =>
    delta > 0 ? Math.max(0, after) * view.zoom : delta < 0 ? Math.max(0, before) * view.zoom : 0;
  return {
    x: room(deltaX, left - page.x, page.x + page.width - right),
    y: room(deltaY, top - page.y, page.y + page.height - bottom),
  };
}

/** True when the canvas should take a scroll step itself: it can scroll further that way inside the page. */
export function pageScrolls(view: Viewport, page: Page, deltaX: number, deltaY: number): boolean {
  const room = scrollRoom(view, page, deltaX, deltaY);
  const vertical = Math.abs(deltaY) >= Math.abs(deltaX);
  return (vertical ? room.y : room.x) > 1;
}

/** The slice of the page a band shows when the page is taller than the band, keeping the current position. */
export function visibleSlice(layout: Layout, currentTop: number | null): Bounds {
  const { page, zoom, bandHeight } = layout;
  const sliceHeight = Math.min(page.height, bandHeight / zoom);
  const maxTop = page.y + page.height - sliceHeight;
  const top = Math.min(Math.max(currentTop ?? page.y, page.y), maxTop);
  return [page.x, top, page.x + page.width, top + sliceHeight];
}

/**
 * True when the user has zoomed into the page: the zoom is above the one the page was last locked at.
 * Compared with that zoom, not with the zoom a new layout asks for: a band that became narrower lowers the
 * fit zoom without anybody having zoomed.
 */
export function zoomedIn(zoom: number, lockedZoom: number): boolean {
  return zoom > lockedZoom * 1.001;
}

export function samePage(a: Page | null, b: Page | null, tolerance = 0.01): boolean {
  if (!a || !b) return a === b;
  return (
    Math.abs(a.x - b.x) <= tolerance &&
    Math.abs(a.y - b.y) <= tolerance &&
    Math.abs(a.width - b.width) <= tolerance &&
    Math.abs(a.height - b.height) <= tolerance
  );
}

/** Two zooms that fit the same page to the same band: they differ by rounding at most. */
export function sameZoom(a: number, b: number): boolean {
  return Math.abs(a / b - 1) < 1e-3;
}

/** The page has the sides it had: it is as wide as it was, at the same place, and so shown at the same zoom. */
export function sameSides(a: Page | null, b: Page, tolerance = 0.01): boolean {
  return !!a && Math.abs(a.x - b.x) <= tolerance && Math.abs(a.width - b.width) <= tolerance;
}

/**
 * How much of a pane's lower end the screen's safe area covers, in px. `inset` is the height of the safe
 * area along the screen's lower edge (the home indicator of an iPad or iPhone), `below` how far above that
 * edge the pane ends.
 */
export function underScreenEdge(inset: number, below: number): number {
  return Math.max(0, inset - Math.max(0, below));
}
