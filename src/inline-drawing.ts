/**
 * One Excalidraw embed turned into a drawing inside the note.
 *
 * The drawing is edited by the Excalidraw plugin's own view, opened in a workspace leaf that lives in the
 * embed instead of in a tab. Loading, saving, images, pen settings and every tool stay Excalidraw's. This
 * class adds only the page: it sizes the band to the note's width, locks Excalidraw's viewport to the page
 * with Excalidraw's own viewport constraints, and lengthens the page as the content grows.
 *
 * A drawing has one state, being edited or not (`active`). Two things follow from it and from the "Writing
 * mode" setting: whether editing may start here by pen, tap, click or button (`writable`), and whether the
 * page is laid out for writing (`paperOpen`). In the always-on mode the paper of a drawing in an editing
 * view is open all the time, so starting and finishing only show and hide Excalidraw's toolbars and the
 * note does not move; editing then finishes by itself after a pause.
 */
import { Component, ItemView, Platform, TFile, View, Workspace, WorkspaceLeaf, WorkspaceSplit, setIcon } from "obsidian";
import { EXCALIDRAW_VIEW_TYPE, type AppState, type ExcalidrawApi, type ExcalidrawView, type SceneElement } from "./excalidraw";
import { installInputGate, isHand, startsWriteMode, type GateHost } from "./input-gate";
import type InlineExcalidrawPlugin from "./main";
import { pageScrolls, layoutPage, samePage, sameSides, sameZoom, underScreenEdge, visibleSlice, zoomedIn, type Bounds, type Layout, type Page } from "./page";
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
/**
 * Excalidraw's compact toolbar, and the layer that holds all its controls. In that layout styles.css takes
 * the layer off the paper while the drawing is edited, into a bar along the bottom of the note's pane.
 */
const COMPACT_TOOLBAR_SELECTOR = ".layer-ui__wrapper .App-toolbar--compact";
const CONTROLS_LAYER_SELECTOR = ".layer-ui__wrapper";
/** The content of a note's pane, which ends above the bar. A note shown in another kind of pane has no bar. */
const PANE_SELECTOR = '.workspace-leaf-content[data-type="markdown"]';
/** The toolbars are never squeezed into less of the band than this, however little of it is on screen. */
const MIN_TOOLBAR_WINDOW_PX = 240;
/**
 * Classes Obsidian and Excalidraw put on the embed of a drawing because it shows an image. Themes and plugins
 * act on a press of an image embed (enlarge it, zoom it, offer to resize it); an inline drawing is not one.
 */
const IMAGE_EMBED_CLASSES = ["media-embed", "image-embed"];
/** The parts of an inline drawing in a note: its band and the rail of its button. */
const DRAWING_SELECTOR = ".ix-band, .ix-rail";
/** Where the note is written, as opposed to read: live preview and source mode. */
const EDITING_VIEW_SELECTOR = ".markdown-source-view";
/**
 * Open menus, dialogs and pickers, Obsidian's and Excalidraw's: editing does not finish by itself under one.
 * Obsidian's are looked for anywhere in the window, Excalidraw's own inside the band and in the layer at
 * the end of the page where its compact layout opens its menus and pickers.
 */
const OPEN_POPUP_SELECTOR = ".menu, .modal-container, .suggestion-container";
const EXCALIDRAW_POPUP_LAYER_SELECTOR = "body > .excalidraw";
const OPEN_EXCALIDRAW_POPUP_SELECTOR =
  ".dropdown-menu, .context-menu, .Modal, .excalidraw-modal-container > *, [data-radix-popper-content-wrapper], .popover";
/** A drawing that has been out of sight this long gives up its editor until it is seen again. */
const SLEEP_AFTER_HIDDEN_MS = 15000;

export type DrawingState = "waiting" | "loading" | "ready" | "failed";

export class InlineDrawing extends Component {
  readonly bandEl: HTMLElement;
  /**
   * Holds the button that starts and finishes editing, over the band's left edge. It lies beside the band
   * and not in it: the band keeps every event from what is inside it while the drawing is not being edited.
   */
  private readonly railEl: HTMLElement;
  private readonly toggleEl: HTMLButtonElement;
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
  /** The page was last laid out for writing: it is kept, and only grows, while it stays so. */
  private pageOpen = false;
  /** Width of the band the page was last laid out for, in px. */
  private pageBandWidth = 0;
  /** Writing has ended: a magnified page is shown whole again, once. */
  private showWhole = false;
  /** The tool Excalidraw last reported when the pen was asked for. */
  private toolSeen: unknown = null;
  /** Counts the pause after which editing finishes by itself, in the always-on mode; 0 while it does not run. */
  private pauseTimer = 0;
  private splitEl: HTMLElement | null = null;
  private sleepTimer = 0;
  /** The image classes taken off the embed while it shows the drawing itself. */
  private imageClasses: string[] = [];
  /**
   * While this drawing's controls are in the bar: the bar, the pane whose content ends above it, the bar's
   * width and the part of it under the screen's safe area when its height was measured, that height, and
   * what watches the two for a change of size.
   */
  private dock: { bar: HTMLElement; pane: HTMLElement; width: number; safe: number; height: number; watch: ResizeObserver } | null = null;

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
    this.railEl = embedEl.ownerDocument.createElement("div");
    this.railEl.addClass("ix-rail");
    this.toggleEl = this.railEl.createEl("button", { cls: "ix-toggle" });
  }

  get isActive(): boolean {
    return this.active;
  }

  /**
   * True where editing starts with a pen, a tap, a click or the button. In the always-on mode that is the
   * note's editing view only; elsewhere the drawing is display only, and a menu or command starts it.
   */
  private get writable(): boolean {
    return this.plugin.settings.writing !== "always" || !!this.embedEl.closest(EDITING_VIEW_SELECTOR);
  }

  /** True while the page is laid out for writing: while editing, and all the time where the always-on mode applies. */
  private get paperOpen(): boolean {
    return this.active || (this.plugin.settings.writing === "always" && this.writable);
  }

  /** True for anything that is part of the drawing in the note: a press there is not a press outside it. */
  owns(target: Node): boolean {
    return this.bandEl.contains(target) || this.railEl.contains(target);
  }

  /** True for a place in the note around the drawing that is no inline drawing itself: where the writing hand rests. */
  restsOn(target: Element): boolean {
    const scroller = this.scroller();
    return !!scroller && scroller.contains(target) && !target.closest(DRAWING_SELECTOR);
  }

  /** True while the keyboard focus is inside the drawing, its button included. */
  get hasFocus(): boolean {
    const focused = this.bandEl.ownerDocument.activeElement;
    return !!focused && this.owns(focused);
  }

  /**
   * A drawing that is no longer shown at all, as when its note changes between editing and reading view, is
   * not being edited any more. One that was only scrolled away still is.
   */
  finishIfHidden(): void {
    if (this.active && !this.bandEl.offsetParent) this.deactivate();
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
    this.attach();
    this.showMode();
    this.registerDomEvent(this.toggleEl, "click", () => (this.active ? this.deactivate() : this.activate()));
    // A press on the button moves no focus, and is not a press on the embed for the editor around it.
    this.registerDomEvent(this.toggleEl, "mousedown", (event) => event.preventDefault());
    for (const type of ["pointerdown", "mousedown", "click", "dblclick", "contextmenu", "touchstart", "touchend"] as const) {
      this.registerDomEvent(this.toggleEl, type, (event) => event.stopPropagation());
    }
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
    this.stopPause();
    // The band is taken away only once the drawing is saved: until then it shows no bar and takes no press.
    this.bandEl.removeClass("is-active", "interactive-child", "ix-docked");
    this.clearBarRoom();
    if (this.syncFrame) this.bandEl.win.cancelAnimationFrame(this.syncFrame);
    this.showImage();
    this.railEl.remove();
    const { bandEl } = this;
    void this.closeView().finally(() => bandEl.remove());
  }

  /** Puts the band and its button into the embed. */
  private attach(): void {
    this.embedEl.append(this.railEl, this.bandEl);
  }

  /** The button says what a press on it does: start editing, or finish. A drawing that is display only has none. */
  private showMode(): void {
    this.embedEl.toggleClass("ix-display", !this.writable && !this.active);
    // Always on, the pen starts drawing and the pause finishes it: the drawing has no button.
    this.embedEl.toggleClass("ix-buttonless", this.plugin.settings.writing === "always");
    setIcon(this.toggleEl, this.active ? "check" : "pencil");
    this.toggleEl.setAttribute("aria-label", this.active ? "Finish drawing" : "Draw");
    this.toggleEl.setAttribute("aria-pressed", String(this.active));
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
    this.toolSeen = null;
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
    if (this.disposed || (this.bandEl.parentElement === this.embedEl && this.railEl.parentElement === this.embedEl)) return;
    this.attach();
    this.requestSync();
  }

  /** Settings changed: lay the page out again, in the writing mode that is set now. */
  refresh(): void {
    this.resetView = !this.active;
    // A pause that is being counted starts again, at its new length; in the button mode it stops.
    if (this.pauseTimer) this.countPause();
    this.showMode();
    this.requestSync();
  }

  /** Start editing: Excalidraw's toolbars appear and the page gets blank paper below its content. */
  activate(): void {
    if (this.active || !this.api || !this.leaf) return;
    this.plugin.drawings.deactivateAll(this);
    this.active = true;
    this.tameCanvasFocus();
    // In live preview Obsidian takes a click in an embed for a wish to edit the embed's line, unless the
    // keyboard focus is inside the embed, and moves cursor and focus to that line, which ends the editing.
    // Excalidraw's menus take the focus out of the embed, and a button that switches itself off drops it.
    // `interactive-child` is Obsidian's own mark for a part of an embed whose clicks are its own.
    this.bandEl.addClass("is-active", "interactive-child");
    this.showMode();
    // The toolbars appear now, also under a pen that is already down.
    this.placeToolbars();
    // Writing starts with the pen, also in a drawing that goes into write mode before it was ever laid out.
    this.keepPen(this.api);
    // Excalidraw's own commands and hotkeys act on the active view, and its keys on the focused canvas.
    this.plugin.app.workspace.setActiveLeaf(this.leaf, { focus: true });
    const focused = this.bandEl.ownerDocument.activeElement;
    if (!focused || !this.bandEl.contains(focused)) this.bandEl.querySelector<HTMLElement>(".excalidraw-container")?.focus();
    this.requestSync();
  }

  /** Stop editing: save and hide the toolbars. Where the paper does not stay open, trim the page to its content. */
  deactivate(): void {
    if (!this.active) return;
    this.active = false;
    this.stopPause();
    this.tameCanvasFocus();
    this.bandEl.removeClass("is-active", "interactive-child", "ix-docked");
    this.clearBarRoom();
    this.showMode();
    // Leaving a text element commits it, as clicking the canvas would.
    const focused = this.bandEl.ownerDocument.activeElement;
    if (focused?.instanceOf(HTMLElement) && this.bandEl.contains(focused)) focused.blur();
    this.api?.updateScene({ appState: { selectedElementIds: {} } });
    // Before the drawing is saved: Excalidraw keeps the tool in the file. Not under a pointer that is down.
    if (this.api && !this.pressed) this.keepPen(this.api);
    // Paper that stays open keeps its place: nothing in the note moves. A magnified page is shown whole again.
    if (!this.paperOpen) this.resetView = true;
    this.showWhole = true;
    this.returnFocusToNote();
    void this.save(this.view);
    this.requestSync();
  }

  /**
   * The paper is for writing on: a drawing that nobody writes on has the pen selected, so that the stroke
   * that starts write mode is drawn. Excalidraw keeps the tool in the drawing's file, as its selection tool
   * unless that was the pen or the hand, and gives it back whenever it loads the file. The pen is chosen
   * before the stroke: a tool chosen under a pen that is already down is taken up only after the press.
   * Asked for once for each tool Excalidraw reports: a request it does not grant is not repeated.
   */
  private keepPen(api: ExcalidrawApi): void {
    const tool = api.getAppState().activeTool;
    if (!tool || tool.type === "freedraw") {
      this.toolSeen = null;
      return;
    }
    if (tool === this.toolSeen) return;
    this.toolSeen = tool;
    api.setActiveTool?.({ type: "freedraw" });
  }

  /** Has Excalidraw save the drawing if it changed. A failure is Excalidraw's to show; here it is only logged. */
  private async save(view: ExcalidrawView | null): Promise<void> {
    try {
      await view?.forceSaveIfRequired?.();
    } catch (error) {
      console.error("Inline Excalidraw: could not save", this.file.path, error);
    }
  }

  /**
   * Starts the count of the pause, after use of the drawing. Only use by hand, with a finger or a pen,
   * counts, and only in the always-on mode: with a mouse, a click outside the drawing finishes the editing.
   */
  private countPause(byHand = true): void {
    this.stopPause();
    const { writing, idleSeconds } = this.plugin.settings;
    if (!this.active || writing !== "always" || !byHand) return;
    this.pauseTimer = this.bandEl.win.setTimeout(() => this.pauseOver(), idleSeconds * 1000);
  }

  private stopPause(): void {
    if (this.pauseTimer) this.bandEl.win.clearTimeout(this.pauseTimer);
    this.pauseTimer = 0;
  }

  /** The pause has passed: editing finishes, unless a hand is still on the screen or something is open. */
  private pauseOver(): void {
    this.pauseTimer = 0;
    if (!this.active) return;
    if (this.pressed || this.plugin.drawings.handDown() || this.busy()) this.countPause();
    else this.deactivate();
  }

  /** True while a menu, dialog or picker of the drawing is open, or a text in it is being typed. */
  private busy(): boolean {
    const doc = this.bandEl.ownerDocument;
    const focused = doc.activeElement;
    const layers = [this.bandEl, ...Array.from(doc.querySelectorAll(EXCALIDRAW_POPUP_LAYER_SELECTOR))];
    return (
      !!doc.querySelector(OPEN_POPUP_SELECTOR) ||
      layers.some((layer) => layer.querySelector(OPEN_EXCALIDRAW_POPUP_SELECTOR)) ||
      (!!focused && this.bandEl.contains(focused) && focused.matches("textarea, input, [contenteditable]"))
    );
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
    // A phone gets the layout of a tablet: Excalidraw's phone layout is built otherwise, and one layout has
    // one bar. Asked of this view only; nothing of Excalidraw's settings changes.
    api.setMobileModeAllowed?.(false);
    const resize = new win.ResizeObserver(() => this.requestSync());
    resize.observe(this.bandEl);
    session.register(() => resize.disconnect());
    session.register(installInputGate(this.bandEl, this.gateHost()));
    // Typing in the drawing is use of it: a pause that is being counted starts again.
    session.registerDomEvent(this.bandEl, "keydown", () => this.pauseTimer && this.countPause(), { capture: true });
    // Excalidraw places pointer input by the canvas's position in the window, which moves as the note scrolls.
    const scroller = this.scroller();
    if (scroller) {
      const onScroll = () => {
        this.api?.refresh();
        // A bar on the pane stays where it is; toolbars on the band follow the part of it that is on screen.
        if (this.active && !this.dock) this.pinToolbars();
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
    this.embedEl.removeClass("ix-embed", "ix-ready", "ix-display", "ix-buttonless");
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
    this.railEl.remove();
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
    if (!this.active) this.keepPen(api);
    const rect = this.bandEl.getBoundingClientRect();
    if (rect.width < 8) return; // The note is hidden, as in a background tab.

    const elements = api.getSceneElements();
    if (this.bounds?.elements !== elements) {
      this.bounds = { elements, value: this.plugin.host.contentBounds(view, elements) };
    }
    const open = this.paperOpen;
    // Open paper shows Excalidraw's toolbars, or keeps their room: they are laid out, and can be measured.
    this.bandEl.toggleClass("ix-open", open);
    // Paper that only lies open is laid out afresh when the note changes width: the room for the toolbar is
    // measured in px, which is another length on the canvas then, and a page that keeps its top would keep
    // the largest of them. Under the pen the page is never laid out afresh.
    const sameWidth = Math.abs(rect.width - this.pageBandWidth) <= 0.5;
    const previous = open && this.pageOpen && !this.resetView && (this.active || sameWidth) ? this.page : null;
    const layout = layoutPage({
      content: this.bounds.value,
      bandWidth: rect.width,
      options: pageOptions(this.plugin.settings),
      active: open,
      previous,
      writing: this.active,
      toolbarPx: open && !previous ? this.toolbarHeight(rect) : 0,
    });
    if (this.active) this.placeToolbars();
    this.page = layout.page;
    this.pageOpen = open;
    this.pageBandWidth = rect.width;
    this.bandEl.toggleClass("is-empty", this.bounds.value === null);

    if (Math.abs(rect.height - layout.bandHeight) > 0.5) {
      // Excalidraw measures the resized band before the next sync. In a taller band it would centre the
      // shorter page it is locked to, for a frame or more: its lock is given the page of that band first.
      // A page with other sides, or in a band of another width, is shown at another zoom: lock() sets that.
      const locked = api.getAppState().scrollConstraints;
      const taller = layout.bandHeight > rect.height;
      if (taller && locked && !this.resetView && sameSides(locked, layout.page) && sameZoom(locked.zoom, layout.zoom)) {
        api.updateScene({ appState: { scrollConstraints: { ...locked, y: layout.page.y, height: layout.page.height } } });
      }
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
      !!current && current.lockScroll && current.lockZoom && samePage(current, page) && sameZoom(current.zoom, zoom);
    // Magnifying is for detail while writing: when writing is over the page is shown whole again, at its own
    // size. Asked for once: a zoom Excalidraw cannot give is not asked for again with every change.
    const zoomed = !!current && zoomedIn(state.zoom.value, current.zoom);
    const whole = this.showWhole && zoomed;
    this.showWhole = false;
    if (locked && !this.resetView && !whole) return;

    if (zoomed && !whole && !this.resetView) {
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

  /**
   * Height of Excalidraw's top toolbar inside the band, in px; 0 when its layout has none at the top, or
   * shows its toolbars in the bar.
   */
  private toolbarHeight(band: DOMRect): number {
    if (this.controlsBar()) return 0;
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
   * Excalidraw's controls layer and the note's pane, where the controls go into the bar: in the mobile app,
   * in Excalidraw's compact layout, in a note's own pane. Null elsewhere: on a computer Obsidian's status
   * bar lies along the pane's lower edge, and in another kind of pane the bar would not be placed by it.
   */
  private controlsBar(): { bar: HTMLElement; pane: HTMLElement } | null {
    if (!Platform.isMobile) return null;
    const bar = this.bandEl.querySelector(COMPACT_TOOLBAR_SELECTOR)?.closest<HTMLElement>(CONTROLS_LAYER_SELECTOR);
    const pane = bar && this.embedEl.closest<HTMLElement>(PANE_SELECTOR);
    return bar && pane ? { bar, pane } : null;
  }

  /**
   * Puts Excalidraw's toolbars where they do not hide what is written, while the drawing is edited. In the
   * compact layout they leave the paper: the band is marked, styles.css lays the controls out as a bar along
   * the bottom of the note's pane, and the pane's content ends above the bar, by the height written here.
   * The bar is as high as it has been since editing started, at most: Excalidraw shows another palette
   * for another tool, and the paper's lower edge does not move with it. It wraps, so a pane of another
   * width measures it afresh. Where the pane reaches the screen's lower edge, the bar's buttons end above
   * the screen's safe area. The pane and the bar are watched: a phone's navigation bar moves the pane's
   * lower edge once editing has started, and a palette can add a row to the bar, neither with a sync.
   * Any other layout keeps its toolbars on the band.
   */
  private placeToolbars(): void {
    const docked = this.controlsBar();
    this.bandEl.toggleClass("ix-docked", !!docked);
    if (!docked) {
      this.clearBarRoom();
      this.pinToolbars();
      return;
    }
    const { bar, pane } = docked;
    let dock = this.dock;
    if (dock?.bar !== bar || dock.pane !== pane) {
      this.clearBarRoom();
      const win = pane.win as GlobalWindow;
      const watch = new win.ResizeObserver(() => this.active && this.placeToolbars());
      dock = this.dock = { bar, pane, width: -1, safe: -1, height: 0, watch };
      watch.observe(pane);
      watch.observe(bar);
    }
    const width = Math.round(bar.getBoundingClientRect().width);
    // Obsidian's name for the safe area: 0 on a desktop.
    const inset = Number.parseFloat(pane.win.getComputedStyle(pane.doc.body).getPropertyValue("--safe-area-inset-bottom")) || 0;
    const safe = Math.round(underScreenEdge(inset, pane.win.innerHeight - pane.getBoundingClientRect().bottom));
    // The bar is never lower than the height written last (styles.css): what is measured only grows, until
    // the bar is as wide as another pane or ends at another place on the screen.
    if (dock.width !== width || dock.safe !== safe) {
      dock.width = width;
      dock.safe = safe;
      dock.height = 0;
      pane.setCssProps({ "--ix-bar-height": "", "--ix-bar-safe": `${safe}px` });
    }
    // Written only when it changes: this runs for every frame of a stroke, and the pane's styles hang on it.
    const height = Math.ceil(bar.getBoundingClientRect().height);
    if (height === dock.height) return;
    dock.height = height;
    pane.setCssProps({ "--ix-bar-height": `${height}px` });
  }

  /** The pane gets back the room it gave the bar. */
  private clearBarRoom(): void {
    if (!this.dock) return;
    this.dock.watch.disconnect();
    this.dock.pane.setCssProps({ "--ix-bar-height": "", "--ix-bar-safe": "" });
    this.dock = null;
  }

  /**
   * Keeps Excalidraw's toolbars on the part of the band that is on screen: a page longer than the window
   * would otherwise leave them above or below it. The insets are read by styles.css.
   *
   * The part on screen ends at the scroller's padding, as it does for the button, which sticks there: on a
   * phone Obsidian's header and navigation bar float over the note, and the padding is the room they take.
   */
  private pinToolbars(): void {
    const scroller = this.scroller();
    if (!scroller) return;
    const band = this.bandEl.getBoundingClientRect();
    const view = scroller.getBoundingClientRect();
    const style = this.bandEl.win.getComputedStyle(scroller);
    const viewTop = view.top + (Number.parseFloat(style.paddingTop) || 0);
    const viewBottom = view.bottom - (Number.parseFloat(style.paddingBottom) || 0);
    const room = Math.max(0, band.height - MIN_TOOLBAR_WINDOW_PX);
    const top = Math.min(Math.max(viewTop - band.top, 0), room);
    const bottom = Math.min(Math.max(band.bottom - viewBottom, 0), room - top);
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
      activate: (pointerType) => {
        this.activate();
        // A tap that started the editing was lifted before it did: its pause counts from here. A pen that
        // started it is still down, and its pause counts from its lift.
        if (!this.pressed) this.countPause(isHand(pointerType));
      },
      starts: (pointerType) =>
        startsWriteMode({ pointerType, writable: this.writable, otherWriting: !!this.plugin.drawings.activeDrawing() }),
      used: (pointerType, down) => (down ? this.stopPause() : this.countPause(isHand(pointerType))),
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
