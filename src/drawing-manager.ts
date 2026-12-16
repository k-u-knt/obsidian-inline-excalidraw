/**
 * Finds the Excalidraw embeds on screen and keeps one InlineDrawing for each.
 *
 * Embeds are found in the document itself, wherever Obsidian renders them (live preview, reading view,
 * canvas cards), so there is one path for all of them. The Excalidraw plugin still renders its image into
 * the embed; an inline drawing sits beside it and the image is hidden, so switching this plugin off, or an
 * inline drawing failing to load, leaves the note exactly as Excalidraw shows it.
 */
import { around } from "monkey-around";
import { Component, FileView, MarkdownView, TFile, View, Workspace, WorkspaceLeaf, debounce } from "obsidian";
import { EXCALIDRAW_TESTED_VERSION, EXCALIDRAW_VIEW_TYPE } from "./excalidraw";
import { InlineDrawing } from "./inline-drawing";
import { PointersDown, endsWriteMode, isHand } from "./input-gate";
import type InlineExcalidrawPlugin from "./main";
import { parseEmbed, type EmbedRequest } from "./embed";

const EMBED_SELECTOR = ".internal-embed";
/** Places where an embed is not part of a note being read or written. */
const EXCLUDED_ANCESTORS = ".ix-band, .excalidraw, .hover-popover";
/** Clicks on these are not clicks "outside" a drawing: they belong to menus and dialogs opened from it. */
const WORKSPACE_SELECTOR = ".workspace, .workspace-window";

interface CodeMirrorEditor {
  cm?: { requestMeasure?: () => void };
}

/** On a phone or tablet Obsidian shows only the tab group of the active leaf, and hides the others with this. */
interface MobileWorkspace {
  updateMobileVisibleTabGroup?(): void;
}

interface WorkspaceTreeItem {
  parent?: WorkspaceTreeItem | null;
  containerEl?: HTMLElement;
}

export class DrawingManager extends Component {
  private readonly drawings = new Map<HTMLElement, InlineDrawing>();
  private readonly observers = new Map<Document, MutationObserver>();
  private warned = false;
  private lastContext: { el: HTMLElement; at: number } | null = null;
  private unloaded = false;
  /** The fingers and pens that are on the screen, in a drawing or anywhere around it. */
  private readonly touching = new PointersDown();
  private readonly requestScan = debounce(() => this.scan(), 80, false);

  constructor(private readonly plugin: InlineExcalidrawPlugin) {
    super();
  }

  onload(): void {
    const { workspace } = this.plugin.app;
    this.register(this.adoptHostedLeaves(workspace));
    this.watch(activeDocument);
    workspace.iterateAllLeaves((leaf) => this.watch(leaf.view.containerEl.ownerDocument));
    this.registerEvent(workspace.on("window-open", (_w, win) => this.watch(win.document)));
    this.registerEvent(workspace.on("window-close", (_w, win) => this.unwatch(win.document)));
    this.registerEvent(workspace.on("layout-change", () => this.requestScan()));
    this.registerEvent(
      workspace.on("active-leaf-change", (leaf) => {
        // Moving to another tab or pane ends the drawing session, as clicking back into the note does.
        const active = this.activeDrawing();
        if (!active || !leaf || active.hostedLeaf === leaf) return;
        // Obsidian also picks a new active leaf on its own, as when another leaf closes. While the keyboard
        // is still in the drawing, the user has not left it.
        if (active.hasFocus) active.reclaimActiveLeaf();
        else active.deactivate();
      }),
    );
    this.registerEvent(this.plugin.app.vault.on("delete", () => this.requestScan()));
    this.scan();
  }

  onunload(): void {
    this.unloaded = true;
    for (const observer of this.observers.values()) observer.disconnect();
    this.observers.clear();
    this.requestScan.cancel();
    for (const drawing of [...this.drawings.values()]) this.removeChild(drawing);
    this.drawings.clear();
  }

  all(): InlineDrawing[] {
    return [...this.drawings.values()];
  }

  activeDrawing(): InlineDrawing | null {
    return this.all().find((d) => d.isActive) ?? null;
  }

  /** True while a finger, a palm or a pen is on the screen, in a drawing or anywhere around it. */
  handDown(): boolean {
    return this.touching.size > 0;
  }

  deactivateAll(except?: InlineDrawing): void {
    for (const drawing of this.drawings.values()) if (drawing !== except) drawing.deactivate();
  }

  /** Start editing the inline drawing of a file as soon as its embed has been rendered and loaded. */
  editWhenReady(file: TFile, timeoutMs = 8000): void {
    const deadline = Date.now() + timeoutMs;
    const attempt = () => {
      if (this.unloaded) return;
      const drawing = this.all().find((d) => d.file === file && d.state === "ready");
      if (drawing) drawing.activate();
      else if (Date.now() < deadline) window.setTimeout(attempt, 100);
    };
    attempt();
  }

  /** Settings changed: claim or release embeds, and lay out the ones that stay. */
  settingsChanged(): void {
    this.scan();
    for (const drawing of this.drawings.values()) drawing.refresh();
  }

  /** A drawing changed height: live preview keeps its own record of how tall each line is. */
  noteResized(leaf: WorkspaceLeaf | null): void {
    const view = leaf?.view;
    if (view instanceof MarkdownView) (view.editor as unknown as CodeMirrorEditor).cm?.requestMeasure?.();
  }

  /**
   * Fits the hosted leaves, which live outside the workspace tree, into the two places where Obsidian and
   * Excalidraw walk that tree.
   *
   * - The Excalidraw plugin looks its views up by type to keep them current: reloading one when its file
   *   changes elsewhere, switching theme, applying a changed setting. Hosted leaves are added to that lookup.
   * - On a phone or tablet Obsidian shows only the tab group of the active leaf. A drawing being edited is
   *   the active leaf, and has no tab group: the one of its note is kept on screen instead.
   */
  private adoptHostedLeaves(workspace: Workspace): () => void {
    const drawings = () => this.all();
    return around(workspace as Workspace & MobileWorkspace, {
      getLeavesOfType: (original) =>
        function (this: Workspace, viewType: string): WorkspaceLeaf[] {
          const leaves = original.call(this, viewType);
          if (viewType !== EXCALIDRAW_VIEW_TYPE) return leaves;
          const hosted = drawings().flatMap((d) => (d.hostedLeaf ? [d.hostedLeaf] : []));
          return [...leaves, ...hosted.filter((leaf) => !leaves.includes(leaf) && leaf.view.getViewType() === viewType)];
        },
      updateMobileVisibleTabGroup: (original) =>
        function (this: Workspace): void {
          original?.call(this);
          const activeLeaf = this.getActiveViewOfType(View)?.leaf;
          const drawing = activeLeaf && drawings().find((d) => d.hostedLeaf === activeLeaf);
          let item = drawing?.noteLeaf?.parent as WorkspaceTreeItem | null | undefined;
          for (; item; item = item.parent) item.containerEl?.addClass("mod-visible");
        },
    });
  }

  private watch(doc: Document): void {
    if (this.observers.has(doc)) return;
    const observer = new MutationObserver(() => this.requestScan());
    observer.observe(doc.body, { childList: true, subtree: true });
    this.observers.set(doc, observer);
    this.registerDomEvent(doc, "pointerdown", (event) => this.onDocumentPointerDown(event), { capture: true });
    for (const type of ["pointerup", "pointercancel"] as const) {
      this.registerDomEvent(doc, type, (event) => this.touching.release(event.pointerId), { capture: true });
    }
    this.registerDomEvent(doc, "touchend", (event) => this.onDocumentTap(event), { capture: true, passive: false });
    this.registerDomEvent(doc, "click", (event) => this.onDocumentTap(event), { capture: true });
    this.registerDomEvent(doc, "contextmenu", (event) => this.onDocumentContextMenu(event), { capture: true });
    this.requestScan();
  }

  private unwatch(doc: Document): void {
    this.observers.get(doc)?.disconnect();
    this.observers.delete(doc);
    this.requestScan();
  }

  private onDocumentPointerDown(event: PointerEvent): void {
    if (isHand(event.pointerType)) this.touching.press(event);
    const active = this.activeDrawing();
    // Not `instanceof`: an element of a pop-out window is not an Element of this one.
    const target = event.target as Node | null;
    if (!active || !target?.instanceOf(Element) || active.owns(target)) return;
    const press = {
      pointerType: event.pointerType,
      inWorkspace: !!target.closest(WORKSPACE_SELECTOR),
      onDrawing: this.all().some((d) => d.owns(target)),
    };
    if (endsWriteMode(press)) active.deactivate();
    // A pen that is a mouse to the browser focuses what it presses; a finger does so when it is lifted.
    else if (this.shielded(target)) event.preventDefault();
  }

  /**
   * The tap that ends a finger's or a pen's press on the note around the drawing being edited. It moves no
   * focus and places no cursor: the hand that holds the pen rests there. A drag is no tap, and scrolls the note.
   */
  private onDocumentTap(event: TouchEvent | MouseEvent): void {
    const target = event.target as Node | null;
    if (!target?.instanceOf(Element) || !this.shielded(target)) return;
    if (event.cancelable) event.preventDefault();
    if (event.type === "click") event.stopPropagation();
  }

  /**
   * True for a place in the note around the drawing being edited. A mouse press there has ended the editing
   * by the time this is asked, so what is left is a finger or a pen. In the mobile app styles.css shields
   * the same place from what no event can stop: the long press and the text cursor of the system.
   */
  private shielded(target: Element): boolean {
    return !!this.activeDrawing()?.restsOn(target);
  }

  private onDocumentContextMenu(event: MouseEvent): void {
    const target = event.target as Node | null;
    // A long press of the resting hand on the note around the drawing being edited opens no menu.
    if (target?.instanceOf(Element) && this.shielded(target)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const el = target?.instanceOf(Element) ? target.closest<HTMLElement>(EMBED_SELECTOR) : null;
    this.lastContext = el && !el.closest(EXCLUDED_ANCESTORS) ? { el, at: Date.now() } : null;
  }

  private scan(): void {
    const host = this.plugin.host;
    const available = this.plugin.settings.enabled && !!host.plugin();

    for (const [el, drawing] of [...this.drawings]) {
      const request = el.isConnected ? parseEmbed(el.getAttribute("src"), el.getAttribute("alt"), el.getAttribute("width")) : null;
      if (!available || !request || !this.wanted(request) || this.resolve(el, request)?.file !== drawing.file) {
        this.drawings.delete(el);
        this.removeChild(drawing);
      } else if (drawing.state !== "failed") {
        drawing.reattach();
        drawing.finishIfHidden();
      }
    }
    if (!available) return;

    for (const doc of this.observers.keys()) {
      for (const el of Array.from(doc.querySelectorAll<HTMLElement>(EMBED_SELECTOR))) {
        if (this.drawings.has(el) || el.closest(EXCLUDED_ANCESTORS)) continue;
        const request = parseEmbed(el.getAttribute("src"), el.getAttribute("alt"), el.getAttribute("width"));
        if (!request || !this.wanted(request)) continue;
        const resolved = this.resolve(el, request);
        if (!resolved || !host.isDrawing(resolved.file)) continue;
        const drawing = new InlineDrawing(this.plugin, el, resolved.file, resolved.leaf, request.widthPx);
        this.drawings.set(el, drawing);
        this.addChild(drawing);
      }
    }
    this.warnIfUnsupported();
  }

  /** An embed is an inline drawing when it is marked so, and shows the whole drawing. */
  private wanted(request: EmbedRequest): boolean {
    return request.inline && !request.partial;
  }

  /** The drawing an embed points to, and the leaf of the note that holds the embed. */
  resolve(el: HTMLElement, request: EmbedRequest): { file: TFile; leaf: WorkspaceLeaf | null; sourcePath: string } | null {
    const { workspace, metadataCache } = this.plugin.app;
    let leaf: WorkspaceLeaf | null = null;
    workspace.iterateAllLeaves((candidate) => {
      if (!leaf && candidate.view.containerEl.contains(el)) leaf = candidate;
    });
    const noteLeaf = leaf as WorkspaceLeaf | null;
    const view = noteLeaf?.view;
    const leafPath = view instanceof FileView ? (view.file?.path ?? "") : "";
    const sourcePath = this.sourcePath(el, leafPath);
    const file = metadataCache.getFirstLinkpathDest(request.linkpath, sourcePath);
    return file ? { file, leaf: noteLeaf, sourcePath } : null;
  }

  /** The embed element of a drawing that was right-clicked a moment ago, for the menu that right-click opened. */
  lastContextEmbed(): HTMLElement | null {
    const context = this.lastContext;
    return context && context.el.isConnected && Date.now() - context.at < 2000 ? context.el : null;
  }

  /**
   * Path of the note an embed's link is written in. Inside an embedded note that is the embedded note, not
   * the note of the leaf: Obsidian resolves the link from there, and two drawings may share a name.
   */
  private sourcePath(el: HTMLElement, leafPath: string): string {
    const outer = el.parentElement?.closest<HTMLElement>(EMBED_SELECTOR);
    if (!outer) return leafPath;
    const outerPath = this.sourcePath(outer, leafPath);
    const request = parseEmbed(outer.getAttribute("src"), null, null);
    const note = request && this.plugin.app.metadataCache.getFirstLinkpathDest(request.linkpath, outerPath);
    return note?.path ?? outerPath;
  }

  /** Says once, in the console, when the installed Excalidraw cannot lock a page. */
  private warnIfUnsupported(): void {
    if (this.warned) return;
    const failed = this.all().find((d) => d.state === "failed");
    if (!failed) return;
    this.warned = true;
    console.warn(
      `Inline Excalidraw: an inline drawing could not be opened with Excalidraw ${this.plugin.host.version() ?? "(unknown version)"}; ` +
        `this plugin was tested with ${EXCALIDRAW_TESTED_VERSION}. Embeds keep showing Excalidraw's own image.`,
    );
  }
}
