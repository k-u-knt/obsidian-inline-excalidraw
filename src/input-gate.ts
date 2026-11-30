/**
 * Decides, before Excalidraw sees them, which pointer and wheel events over an inline drawing belong to
 * the canvas and which to the note around it.
 *
 * - A drawing that is not being edited takes no mouse or finger input: a click or tap starts editing, a
 *   right-click opens a menu, and a finger dragged over it scrolls the note.
 * - A pen always draws, and starts editing with its first stroke.
 * - While editing, a finger is Excalidraw's: it draws, or, in Excalidraw's pen mode, pans the page and
 *   pinches to zoom. Where Excalidraw does not pan with one finger, or the page has nothing more to show
 *   in the direction of the drag, the drag scrolls the note instead.
 * - The wheel scrolls the note unless the page has more to show in that direction.
 *
 * All listeners run in the capture phase on the band, the common ancestor of everything Excalidraw
 * renders, so stopping an event there keeps it from the canvas. The canvas turns the browser's own touch
 * scrolling off (a pen has to draw on it), so a finger scrolls the note through this file.
 */

export interface GateHost {
  isActive(): boolean;
  /** Excalidraw's pen mode: a pen draws, fingers pan and zoom. */
  penMode(): boolean;
  /** True while Excalidraw pans the page with one finger, as it does in pen mode. */
  fingerPans(): boolean;
  /** True when the page has more to show that way, so the canvas and not the note takes a scroll by this much. */
  pageScrolls(dx: number, dy: number): boolean;
  /** Start editing. */
  activate(): void;
  /** The element that scrolls the note. */
  scroller(): HTMLElement | null;
  /** A pointer went down on, or was lifted from, the drawing. */
  pressChanged(pressed: boolean): void;
  /** A right-click on the drawing while it is not being edited. */
  showMenu(event: MouseEvent): void;
}

const TAP_DISTANCE = 6;

/** One finger on the drawing, followed so that it can scroll the note. */
interface FingerScroll {
  pointerId: number;
  startX: number;
  startY: number;
  lastY: number;
  lastTime: number;
  velocity: number;
  moved: boolean;
}

export function installInputGate(band: HTMLElement, host: GateHost): () => void {
  const win = band.win;
  const capture = { capture: true } as const;
  let press: { x: number; y: number; button: number } | null = null;
  let finger: FingerScroll | null = null;
  const touches = new Set<number>();
  /** The press that started editing still has its mouse events and its click to come: they are not Excalidraw's. */
  let wakingPress = false;
  let momentum = 0;

  /** The drawing surface, as opposed to Excalidraw's toolbars and text editor drawn over it. */
  const onSurface = (e: Event) => !host.isActive() || (e.target as Node | null)?.instanceOf(HTMLCanvasElement) === true;
  const block = (e: Event) => e.stopPropagation();
  const stopMomentum = () => {
    if (momentum) win.cancelAnimationFrame(momentum);
    momentum = 0;
  };

  const onPointerDown = (e: PointerEvent) => {
    if (!onSurface(e)) return;
    stopMomentum();
    const active = host.isActive();
    wakingPress = !active && e.pointerType !== "pen";
    if (e.pointerType === "pen") {
      // The first pen stroke both starts editing and is drawn: showing the toolbars is only a class change.
      if (!active) host.activate();
      host.pressChanged(true);
      return;
    }
    if (e.pointerType === "touch") {
      if (e.isPrimary) touches.clear();
      touches.add(e.pointerId);
      if (active && !host.penMode()) {
        // Outside pen mode a finger is a pen.
        host.pressChanged(true);
        return;
      }
      if (!active) block(e);
      // One finger may scroll the note. Two are a pinch, which is Excalidraw's alone.
      finger =
        touches.size === 1
          ? {
              pointerId: e.pointerId,
              startX: e.clientX,
              startY: e.clientY,
              lastY: e.clientY,
              lastTime: e.timeStamp,
              velocity: 0,
              moved: false,
            }
          : null;
      return;
    }
    if (active) {
      host.pressChanged(true);
      return;
    }
    block(e);
    press = { x: e.clientX, y: e.clientY, button: e.button };
  };

  const onPointerMove = (e: PointerEvent) => {
    const active = host.isActive();
    if (!active) block(e);
    if (!finger || e.pointerId !== finger.pointerId) return;
    const dy = finger.lastY - e.clientY;
    const dt = Math.max(1, e.timeStamp - finger.lastTime);
    if (Math.hypot(e.clientX - finger.startX, e.clientY - finger.startY) > TAP_DISTANCE) finger.moved = true;
    // While editing, Excalidraw pans the page with this finger as far as the page goes, where it pans at all.
    const scrollsNote = finger.moved && !(active && host.fingerPans() && host.pageScrolls(0, dy));
    if (scrollsNote) {
      const scroller = host.scroller();
      if (scroller) scroller.scrollTop += dy;
    }
    finger.velocity = scrollsNote ? 0.8 * (dy / dt) + 0.2 * finger.velocity : 0;
    finger.lastY = e.clientY;
    finger.lastTime = e.timeStamp;
  };

  const glide = (velocity: number) => {
    const scroller = host.scroller();
    if (!scroller) return;
    let v = velocity;
    let last = win.performance.now();
    const step = (now: number) => {
      const dt = Math.min(64, now - last);
      last = now;
      const before = scroller.scrollTop;
      scroller.scrollTop += v * dt;
      v *= Math.pow(0.95, dt / 16);
      momentum = Math.abs(v) > 0.02 && scroller.scrollTop !== before ? win.requestAnimationFrame(step) : 0;
    };
    momentum = win.requestAnimationFrame(step);
  };

  const onPointerEnd = (e: PointerEvent) => {
    const active = host.isActive();
    if (!active) block(e);
    if (e.pointerType === "touch") touches.delete(e.pointerId);
    if (finger && e.pointerId === finger.pointerId) {
      const f = finger;
      finger = null;
      if (e.type === "pointercancel") return;
      const rested = e.timeStamp - f.lastTime > 80;
      if (f.moved && !rested && Math.abs(f.velocity) > 0.25) glide(f.velocity);
      else if (!f.moved && !active) host.activate();
      return;
    }
    if (active) return;
    const p = press;
    press = null;
    if (e.type === "pointerup" && p && p.button === 0 && Math.hypot(e.clientX - p.x, e.clientY - p.y) <= TAP_DISTANCE) {
      host.activate();
    }
  };

  /** Mouse and click events: those of an idle drawing, and those that follow the press that woke it. */
  const onMouse = (e: MouseEvent) => {
    const idle = !host.isActive();
    if (idle || (wakingPress && onSurface(e))) block(e);
    // An idle drawing takes no focus, and a press on it selects nothing in the note.
    if (idle && e.type === "mousedown") e.preventDefault();
    // Its right-click opens this plugin's menu; while editing, the right-click is Excalidraw's.
    if (idle && e.type === "contextmenu") {
      e.preventDefault();
      host.showMenu(e);
    }
    if (e.type === "click") wakingPress = false;
  };

  const onTouch = (e: TouchEvent) => {
    if (host.isActive()) return;
    // Safari tells a pen from a finger on the touch itself; elsewhere a pen sends no touch events.
    const pen = Array.from(e.changedTouches).some((t) => (t as Touch & { touchType?: string }).touchType === "stylus");
    if (!pen) block(e);
  };

  const onWheel = (e: WheelEvent) => {
    if (!onSurface(e)) return;
    stopMomentum();
    // Pinch on a trackpad and ctrl + wheel: Excalidraw's own zoom, inside the page, while editing.
    const zoom = e.ctrlKey || e.metaKey;
    const sideways = e.shiftKey && !e.deltaX;
    const takes = zoom ? host.isActive() : host.pageScrolls(sideways ? e.deltaY : e.deltaX, sideways ? 0 : e.deltaY);
    if (!takes) block(e);
  };

  const onRelease = () => host.pressChanged(false);

  // Obsidian makes a leaf active when focus enters it, and the band sits inside the note's leaf: without
  // these two, every focus change in the drawing would hand the active view back to the note around it.
  const onFocusInCapture = (e: FocusEvent) => {
    if (host.isActive()) return;
    block(e);
    // A drawing that is not being edited holds no focus: it goes back to where it was.
    const from = e.relatedTarget as Node | null;
    const to = e.target as Node | null;
    if (from?.instanceOf(HTMLElement) && from.isConnected && !band.contains(from)) from.focus({ preventScroll: true });
    else if (to?.instanceOf(HTMLElement)) to.blur();
  };
  const onFocusInBubble = (e: FocusEvent) => block(e);

  const bandListeners: [string, EventListener, AddEventListenerOptions][] = [
    ["pointerdown", onPointerDown as EventListener, capture],
    ["pointermove", onPointerMove as EventListener, capture],
    ["pointerup", onPointerEnd as EventListener, capture],
    ["pointercancel", onPointerEnd as EventListener, capture],
    ["mousedown", onMouse as EventListener, capture],
    ["mousemove", onMouse as EventListener, capture],
    ["mouseup", onMouse as EventListener, capture],
    ["click", onMouse as EventListener, capture],
    ["dblclick", onMouse as EventListener, capture],
    ["contextmenu", onMouse as EventListener, capture],
    ["touchstart", onTouch as EventListener, capture],
    ["touchmove", onTouch as EventListener, capture],
    ["touchend", onTouch as EventListener, capture],
    ["touchcancel", onTouch as EventListener, capture],
    ["wheel", onWheel as EventListener, { capture: true, passive: true }],
    ["focusin", onFocusInCapture as EventListener, capture],
    ["focusin", onFocusInBubble as EventListener, {}],
  ];
  for (const [type, listener, options] of bandListeners) band.addEventListener(type, listener, options);
  // A stroke can end anywhere on screen, or be cancelled by the system.
  win.addEventListener("pointerup", onRelease, capture);
  win.addEventListener("pointercancel", onRelease, capture);

  return () => {
    stopMomentum();
    for (const [type, listener, options] of bandListeners) band.removeEventListener(type, listener, options);
    win.removeEventListener("pointerup", onRelease, capture);
    win.removeEventListener("pointercancel", onRelease, capture);
  };
}
