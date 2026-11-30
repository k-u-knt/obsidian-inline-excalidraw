/**
 * One Excalidraw embed turned into a drawing inside the note.
 *
 * The drawing is edited by the Excalidraw plugin's own view, opened in a workspace leaf that lives in the
 * embed instead of in a tab. Loading, saving, images, pen settings and every tool stay Excalidraw's. This
 * class adds only the page: it sizes the band to the note's width, locks Excalidraw's viewport to the page
 * with Excalidraw's own viewport constraints, and lengthens the page as the content grows.
 */
import { Component, ItemView, TFile, View, Workspace, WorkspaceLeaf, WorkspaceSplit } from "obsidian";
import { EXCALIDRAW_VIEW_TYPE, type AppState, type ExcalidrawApi, type ExcalidrawView, type SceneElement } from "./excalidraw";
import { installInputGate, type GateHost } from "./input-gate";
import type InlineExcalidrawPlugin from "./main";
import { pageScrolls, layoutPage, samePage, visibleSlice, zoomedIn, type Bounds, type Layout, type Page } from "./page";
import { pageOptions } from "./settings";

type DetachedSplit = WorkspaceSplit & { containerEl: HTMLElement };
type SplitConstructor = new (workspace: Workspace, direction: "vertical" | "horizontal") => DetachedSplit;
/** A window with its own constructors: an element of a pop-out window is observed by that window. */
type GlobalWindow = Window & typeof globalThis;

/** How long the Excalidraw view may take to load a drawing before the embed is given back. */
const LOAD_TIMEOUT_MS = 20000;
/** Frames to wait for Excalidraw to measure a resized band before giving up until the next change. */
const MAX_SYNC_RETRIES = 90;
const SIZE_TOLERANCE = 1.5;
const TOOLBAR_GAP_PX = 8;
/** Excalidraw's toolbar along the top of the canvas: in its desktop and tablet layouts, and in its phone layout. */
const TOP_TOOLBAR_SELECTOR = '[data-viewport-ui="top"], .App-top-bar .App-toolbar-content';
/** The toolbars are never squeezed into less of the band than this, however little of it is on screen. */
const MIN_TOOLBAR_WINDOW_PX = 240;
/**
 * Classes Obsidian and Excalidraw put on the embed of a drawing because it shows an image. Themes and plugins
 * act on a press of an image embed (enlarge it, zoom it, offer to resize it); an inline drawing is not one.
 */
const IMAGE_EMBED_CLASSES = ["media-embed", "image-embed"];
/** A drawing that has been out of sight this long gives up its editor until it is seen again. */
const SLEEP_AFTER_HIDDEN_MS = 15000;

export type DrawingState = "waiting" | "loading" | "ready" | "failed";

export class InlineDrawing extends Component {
  readonly bandEl: HTMLElement;
  state: DrawingState = "waiting";

  private leaf: WorkspaceLeaf | null = null;
  private view: ExcalidrawView | null = null;
  private api: ExcalidrawApi | null = null;
  private page: Page | null = null;
  private active = false;
  private pressed = false;
  private disposed = false;
  /** Set when the page must be shown from its top at fit zoom again, whatever the user's zoom was. */
  private resetView = true;
  private syncFrame = 0;
  private syncRetries = 0;
  private bounds: { elements: readonly SceneElement[]; value: Bounds | null } | null = null;
  private scrollerEl: HTMLElement | null = null;
  /** Everything that lives only while the Excalidraw view is open: listeners on it and on the band. */
  private session: Component | null = null;
  /** Editing just started: the page still needs its strip of blank paper under Excalidraw's toolbar. */
  private needsToolbarStrip = false;
  private splitEl: HTMLElement | null = null;
  private sleepTimer = 0;
  /** The image classes taken off the embed while it shows the drawing itself. */
  private imageClasses: string[] = [];

  constructor(
    private readonly plugin: InlineExcalidrawPlugin,
    readonly embedEl: HTMLElement,
    readonly file: TFile,
    /** The leaf of the note that holds the embed, when there is one. */
    readonly noteLeaf: WorkspaceLeaf | null,
    /** Width asked for in the embed, `![[drawing|400]]`; null fills the note. */
    private readonly widthPx: number | null,
  ) {
    super();
    this.bandEl = embedEl.ownerDocument.createElement("div");
    this.bandEl.addClass("ix-band");
  }

  get isActive(): boolean {
    return this.active;
  }

  /** True while the keyboard focus is inside the drawing. */
  get hasFocus(): boolean {
    const focused = this.bandEl.ownerDocument.activeElement;
    return !!focused && this.bandEl.contains(focused);
  }

  /** Make the drawing the active view again, after Obsidian moved that elsewhere without the user. */
  reclaimActiveLeaf(): void {
    if (this.active && this.leaf) this.plugin.app.workspace.setActiveLeaf(this.leaf, { focus: false });
  }

  /** The leaf of the open Excalidraw view, while there is one. */
  get hostedLeaf(): WorkspaceLeaf | null {
    return this.state === "ready" ? this.leaf : null;
  }

  onload(): void {
    this.embedEl.addClass("ix-embed");
    if (this.widthPx) this.bandEl.setCssProps({ "--ix-band-width": `${this.widthPx}px` });
    this.embedEl.appendChild(this.bandEl);
    // An editor is open only for a drawing that is on screen or close to it: it is opened when the drawing
    // comes into view, and closed again some time after the drawing was hidden, as in a background tab.
    const win = this.bandEl.win as GlobalWindow;
    const observer = new win.IntersectionObserver(
      (entries) => {
        const visible = entries[entries.length - 1]?.isIntersecting ?? false;
        win.clearTimeout(this.sleepTimer);
        if (visible) void this.mount();
        else this.sleepTimer = win.setTimeout(() => this.sleep(), SLEEP_AFTER_HIDDEN_MS);
      },
      // Measured against the note's own scroller: a margin around the window would be clipped by it.
      { root: this.scroller(), rootMargin: "600px 0px" },
    );
    observer.observe(this.embedEl);
    this.register(() => {
      observer.disconnect();
      win.clearTimeout(this.sleepTimer);
    });
  }

  onunload(): void {
    this.disposed = true;
    if (this.syncFrame) this.bandEl.win.cancelAnimationFrame(this.syncFrame);
    this.showImage();
    const { bandEl } = this;
    void this.closeView().finally(() => bandEl.remove());
  }

  /** Close the Excalidraw view, saving first. The band stays, at its height, so the note does not move. */
  private sleep(): void {
    if (this.disposed || this.state !== "ready" || this.active || this.pressed) return;
    this.state = "waiting";
    void this.closeView();
  }

  private async closeView(): Promise<void> {
    this.returnFocusToNote();
    const { view, leaf, session, splitEl } = this;
    this.splitEl = null;
    this.view = null;
    this.api = null;
    this.leaf = null;
    this.session = null;
    this.bounds = null;
    if (session) this.removeChild(session);
    try {
      await this.save(view);
    } finally {
      // Closing a leaf lets Obsidian pick a new active one, which must not end a session in another drawing.
      const { workspace } = this.plugin.app;
      const activeBefore = workspace.getActiveViewOfType(View)?.leaf ?? null;
      leaf?.detach();
      splitEl?.remove();
      if (activeBefore && activeBefore !== leaf && workspace.getActiveViewOfType(View)?.leaf !== activeBefore) {
        workspace.setActiveLeaf(activeBefore, { focus: false });
      }
    }
  }

  /** The band was taken out of its embed, as happens when the embed is rendered again: put it back. */
  reattach(): void {
    if (this.disposed || this.bandEl.parentElement === this.embedEl) return;
    this.embedEl.appendChild(this.bandEl);
    this.requestSync();
  }

  /** Settings changed: lay the page out again. */
  refresh(): void {
    this.resetView = !this.active;
    this.requestSync();
  }

  /** Start editing: Excalidraw's toolbars appear and the page gets blank paper below its content. */
  activate(): void {
    if (this.active || !this.api || !this.leaf) return;
    this.plugin.drawings.deactivateAll(this);
    this.active = true;
    this.tameCanvasFocus();
    this.needsToolbarStrip = true;
    this.bandEl.addClass("is-active");
    // Blank paper is for writing on: an empty drawing starts with the pen instead of the selection tool.
    if (!this.api.getSceneElements().some((e) => !e.isDeleted)) this.api.setActiveTool?.({ type: "freedraw" });
    // Excalidraw's own commands and hotkeys act on the active view, and its keys on the focused canvas.
    this.plugin.app.workspace.setActiveLeaf(this.leaf, { focus: true });
    if (!this.hasFocus) this.bandEl.querySelector<HTMLElement>(".excalidraw-container")?.focus();
    this.requestSync();
  }

  /** Stop editing: save, hide the toolbars and trim the page to its content. */
  deactivate(): void {
    if (!this.active) return;
    this.active = false;
    this.tameCanvasFocus();
    this.bandEl.removeClass("is-active");
    // Leaving a text element commits it, as clicking the canvas would.
    const focused = this.bandEl.ownerDocument.activeElement;
    if (focused?.instanceOf(HTMLElement) && this.bandEl.contains(focused)) focused.blur();
    this.api?.updateScene({ appState: { selectedElementIds: {} } });
    this.resetView = true;
    this.returnFocusToNote();
    void this.save(this.view);
    this.requestSync();
  }

  /** Has Excalidraw save the drawing if it changed. A failure is Excalidraw's to show; here it is only logged. */
  private async save(view: ExcalidrawView | null): Promise<void> {
    try {
      await view?.forceSaveIfRequired?.();
    } catch (error) {
      console.error("Inline Excalidraw: could not save", this.file.path, error);
    }
  }

  private returnFocusToNote(): void {
    const { workspace } = this.plugin.app;
    if (this.view && this.noteLeaf && workspace.getActiveViewOfType(ItemView) === this.view) {
      workspace.setActiveLeaf(this.noteLeaf, { focus: false });
    }
  }

  // ───────────────────────────── mounting ─────────────────────────────

  private async mount(): Promise<void> {
    if (this.disposed || this.state !== "waiting") return;
    this.state = "loading";
    // Excalidraw focuses its canvas as it loads. A drawing that only scrolled into view must not take the
    // keyboard from the note, or from another drawing being edited, nor scroll the note to itself.
    this.bandEl.inert = true;
    const { workspace } = this.plugin.app;
    try {
      // A split outside the workspace tree, as Excalidraw itself uses for the notes it embeds in a drawing:
      // the leaf in it is a full view, but takes no tab and is not saved with the workspace layout.
      const split = new (WorkspaceSplit as unknown as SplitConstructor)(workspace, "vertical");
      Object.assign(split, {
        getRoot: () => this.noteLeaf?.getRoot() ?? workspace.rootSplit,
        getContainer: () => this.noteLeaf?.getContainer() ?? workspace.rootSplit,
      });
      this.splitEl = split.containerEl;
      this.bandEl.appendChild(split.containerEl);
      // Creating a leaf makes it the active one. A drawing that merely scrolled into view must not take
      // the keyboard, the status bar and the file explorer away from the note.
      const activeBefore = workspace.getActiveViewOfType(View)?.leaf ?? null;
      const leaf = workspace.createLeafInParent(split, 0);
      this.leaf = leaf;
      if (activeBefore && activeBefore !== leaf) workspace.setActiveLeaf(activeBefore, { focus: false });
      // Pinned: while the drawing is the active view, opening a file goes to the note's tab, not into the band.
      leaf.setPinned(true);
      await leaf.setViewState({ type: EXCALIDRAW_VIEW_TYPE, state: { file: this.file.path }, active: false });
      const api = await this.waitForApi(leaf);
      if (this.disposed) return;
      if (!api) throw new Error("the Excalidraw view did not load, or has no viewport lock");
      this.view = leaf.view as ExcalidrawView;
      this.api = api;
      this.startSession(api);
    } catch (error) {
      if (!this.disposed) this.fail(error);
    } finally {
      this.bandEl.inert = false;
    }
  }

  /** Everything that lives while the Excalidraw view is open: listeners on it, on the band and on the note. */
  private startSession(api: ExcalidrawApi): void {
    const win = this.bandEl.win as GlobalWindow;
    const session = this.addChild(new Component());
    this.session = session;
    session.register(api.onChange(() => this.requestSync()));
    const resize = new win.ResizeObserver(() => this.requestSync());
    resize.observe(this.bandEl);
    session.register(() => resize.disconnect());
    session.register(installInputGate(this.bandEl, this.gateHost()));
    // Excalidraw places pointer input by the canvas's position in the window, which moves as the note scrolls.
    const scroller = this.scroller();
    if (scroller) {
      const onScroll = () => {
        this.api?.refresh();
        if (this.active) this.pinToolbars();
      };
      session.registerDomEvent(scroller, "scroll", onScroll, { passive: true });
    }

    this.tameCanvasFocus();
    this.state = "ready";
    this.resetView = true;
    this.showDrawing();
    this.requestSync();
  }

  /** The embed shows the drawing itself from now on, and is no image embed any more. */
  private showDrawing(): void {
    if (this.embedEl.hasClass("ix-ready")) return;
    this.imageClasses = IMAGE_EMBED_CLASSES.filter((c) => this.embedEl.hasClass(c));
    this.embedEl.removeClass(...this.imageClasses);
    this.embedEl.addClass("ix-ready");
  }

  /** Gives the embed back to the Excalidraw plugin's image. */
  private showImage(): void {
    this.embedEl.removeClass("ix-embed", "ix-ready");
    this.embedEl.addClass(...this.imageClasses);
    this.imageClasses = [];
  }

  /**
   * Fits the focus of Excalidraw's canvas to a note.
   *
   * - Excalidraw focuses its canvas after most actions, and a browser scrolls what is focused into view: a
   *   drawing taller than the window would jump to the top of it at every stroke. Inside a note the canvas
   *   takes the focus without scrolling.
   * - A drawing that is not being edited holds no focus, so it is no stop for the Tab key either.
   */
  private tameCanvasFocus(): void {
    for (const el of Array.from(this.bandEl.querySelectorAll<HTMLElement>(".excalidraw-container"))) {
      el.tabIndex = this.active ? 0 : -1;
      if (Object.prototype.hasOwnProperty.call(el, "focus")) continue;
      const focus = el.focus.bind(el);
      el.focus = (options?: FocusOptions) => focus({ ...options, preventScroll: true });
    }
  }

  private waitForApi(leaf: WorkspaceLeaf): Promise<ExcalidrawApi | null> {
    const win = this.bandEl.win;
    const deadline = Date.now() + LOAD_TIMEOUT_MS;
    return new Promise((resolve) => {
      const poll = () => {
        if (this.disposed) return resolve(null);
        const api = this.plugin.host.readyApi(leaf.view);
        if (api) return resolve(api);
        if (Date.now() > deadline) return resolve(null);
        win.setTimeout(poll, 50);
      };
      poll();
    });
  }

  /** Give the embed back to the Excalidraw plugin's image. */
  private fail(error: unknown): void {
    console.error("Inline Excalidraw: showing the image instead of an inline drawing for", this.file.path, error);
    this.state = "failed";
    this.showImage();
    const { bandEl } = this;
    void this.closeView().finally(() => bandEl.remove());
  }

  // ───────────────────────────── the page ─────────────────────────────

  private requestSync(): void {
    if (this.syncFrame || this.disposed) return;
    this.syncFrame = this.bandEl.win.requestAnimationFrame(() => {
      this.syncFrame = 0;
      this.sync();
    });
  }

  private retrySync(): void {
    if (this.syncRetries++ < MAX_SYNC_RETRIES) this.requestSync();
  }

  /**
   * Brings band and viewport in line with the content. Idempotent: every signal (a change in the drawing,
   * a resize of the note, a lifted pen) asks for it, and it does nothing once everything already matches.
   */
  private sync(): void {
    const { api, view } = this;
    // The page never moves under a stroke in progress: lifting the pointer asks again.
    if (!api || !view || this.disposed || this.pressed) return;
    const rect = this.bandEl.getBoundingClientRect();
    if (rect.width < 8) return; // The note is hidden, as in a background tab.

    const elements = api.getSceneElements();
    if (this.bounds?.elements !== elements) {
      this.bounds = { elements, value: this.plugin.host.contentBounds(view, elements) };
    }
    let previous = this.active && !this.resetView ? this.page : null;
    if (this.active && this.needsToolbarStrip && previous) {
      // Excalidraw's toolbar lies over the top of the canvas. The page cannot be moved from under it, so
      // while editing the page starts one toolbar higher, on blank paper.
      const strip = this.toolbarHeight(rect) / (rect.width / previous.width);
      previous = { ...previous, y: previous.y - strip, height: previous.height + strip };
      this.needsToolbarStrip = false;
    }
    const layout = layoutPage({
      content: this.bounds.value,
      bandWidth: rect.width,
      options: pageOptions(this.plugin.settings),
      active: this.active,
      previous,
    });
    if (this.active) this.pinToolbars();
    this.page = layout.page;
    this.bandEl.toggleClass("is-empty", this.bounds.value === null);

    if (Math.abs(rect.height - layout.bandHeight) > 0.5) {
      this.bandEl.setCssProps({ "--ix-band-height": `${layout.bandHeight}px` });
      this.plugin.drawings.noteResized(this.noteLeaf);
      return this.retrySync();
    }
    const state = api.getAppState();
    if (Math.abs(state.width - rect.width) > SIZE_TOLERANCE || Math.abs(state.height - rect.height) > SIZE_TOLERANCE) {
      // Excalidraw has not measured the resized band yet.
      api.refresh();
      return this.retrySync();
    }
    this.syncRetries = 0;
    this.lock(api, state, layout);
  }

  /** Locks Excalidraw's viewport to the page, with its own constraints: no scrolling off it, no zooming out of it. */
  private lock(api: ExcalidrawApi, state: AppState, layout: Layout): void {
    const { page, zoom } = layout;
    const current = state.scrollConstraints;
    const constraints = { ...page, lockScroll: true, lockZoom: true, zoom, overscroll: 0 };
    const locked =
      !!current && current.lockScroll && current.lockZoom && samePage(current, page) && Math.abs(current.zoom / zoom - 1) < 1e-3;
    if (locked && !this.resetView) return;

    if (current && zoomedIn(state.zoom.value, current.zoom) && !this.resetView) {
      // The user zoomed in: the page changes around them, their position and zoom stay.
      api.updateScene({ appState: { scrollConstraints: constraints } });
      return;
    }
    const keepTop = current && layout.capped && !this.resetView ? -state.scrollY : null;
    this.resetView = false;
    api.setViewport({
      target: visibleSlice(layout, keepTop),
      fit: "contain",
      lock: { scroll: true, zoom: true, overscroll: false },
      animation: false,
    });
    // A page taller than its band is fitted by its visible slice, then given its full length to scroll in.
    if (layout.capped) api.updateScene({ appState: { scrollConstraints: constraints } });
  }

  /** Height of Excalidraw's top toolbar inside the band, in px; 0 when its layout has none at the top. */
  private toolbarHeight(band: DOMRect): number {
    this.pinToolbars();
    const pinned = Number.parseFloat(this.bandEl.style.getPropertyValue("--ix-inset-top")) || 0;
    let bottom = 0;
    for (const el of Array.from(this.bandEl.querySelectorAll(TOP_TOOLBAR_SELECTOR))) {
      const r = el.getBoundingClientRect();
      if (r.height) bottom = Math.max(bottom, r.bottom - band.top - pinned);
    }
    return bottom ? bottom + TOOLBAR_GAP_PX : 0;
  }

  /**
   * Keeps Excalidraw's toolbars on the part of the band that is on screen: a page longer than the window
   * would otherwise leave them above or below it. The insets are read by styles.css.
   */
  private pinToolbars(): void {
    const scroller = this.scroller();
    if (!scroller) return;
    const band = this.bandEl.getBoundingClientRect();
    const view = scroller.getBoundingClientRect();
    const room = Math.max(0, band.height - MIN_TOOLBAR_WINDOW_PX);
    const top = Math.min(Math.max(view.top - band.top, 0), room);
    const bottom = Math.min(Math.max(band.bottom - view.bottom, 0), room - top);
    this.bandEl.setCssProps({ "--ix-inset-top": `${top}px`, "--ix-inset-bottom": `${Math.max(0, bottom)}px` });
  }

  // ───────────────────────────── input ─────────────────────────────

  private scroller(): HTMLElement | null {
    if (this.scrollerEl?.isConnected) return this.scrollerEl;
    const win = this.bandEl.win;
    for (let el = this.embedEl.parentElement; el; el = el.parentElement) {
      const overflow = win.getComputedStyle(el).overflowY;
      if ((overflow === "auto" || overflow === "scroll") && !el.hasClass("ix-band")) {
        this.scrollerEl = el;
        return el;
      }
    }
    return null;
  }

  private gateHost(): GateHost {
    return {
      isActive: () => this.active,
      penMode: () => this.api?.getAppState().penMode === true,
      fingerPans: () => !!this.api && this.plugin.host.fingerPans(this.api.getAppState()),
      activate: () => this.activate(),
      showMenu: (event) => this.plugin.showDrawingMenu(this, event),
      scroller: () => this.scroller(),
      pressChanged: (pressed) => {
        if (this.pressed === pressed) return;
        this.pressed = pressed;
        if (!pressed) this.requestSync();
      },
      pageScrolls: (dx, dy) => {
        if (!this.api || !this.page) return false;
        const state = this.api.getAppState();
        return pageScrolls(
          { scrollX: state.scrollX, scrollY: state.scrollY, zoom: state.zoom.value, width: state.width, height: state.height },
          this.page,
          dx,
          dy,
        );
      },
    };
  }
}
