/**
 * Decides, before Excalidraw sees them, which pointer and wheel events over an inline drawing belong to
 * the canvas and which to the note around it.
 *
 * - A drawing that is not being edited takes no mouse or finger input: a click or tap starts editing, a
 *   right-click opens a menu, and a finger dragged over it scrolls the note. While another drawing is being
 *   edited, a tap starts nothing: only a pen or that drawing's button moves the editing here.
 * - A pen draws, and starts editing with its first stroke. Where it starts nothing (a drawing that is
 *   display only), it is followed like a finger and scrolls the note.
 * - While editing, a finger is Excalidraw's: it draws, or, in Excalidraw's pen mode, pans the page and
 *   pinches to zoom. Where Excalidraw does not pan with one finger, or the page has nothing more to show
 *   in the direction of the drag, the drag scrolls the note instead. Not during a stroke: the palm of the
 *   writing hand moves with the pen.
 * - Excalidraw's toolbars take a pen and a mouse. A finger they take only while the pen is away: the palm
 *   of the writing hand comes down beside the pen, and often on the toolbars.
 * - The wheel scrolls the note unless the page has more to show in that direction.
 * - Outside the drawing, only a mouse press ends editing: the hand that holds a pen rests on the note.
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
  /** Start editing, with a press of this kind. */
  activate(pointerType: string): void;
  /** True when a press of this kind starts editing here; see startsWriteMode. */
  starts(pointerType: string): boolean;
  /**
   * The drawing is in use, its toolbars included. `down` is true when a pointer goes down in it, and false
   * once, with the kind of the pointer lifted last, when none that went down in it is down any more.
   */
  used(pointerType: string, down: boolean): void;
  /** The element that scrolls the note. */
  scroller(): HTMLElement | null;
  /** A pointer went down on, or was lifted from, the drawing. */
  pressChanged(pressed: boolean): void;
  /** A right-click on the drawing while it is not being edited. */
  showMenu(event: MouseEvent): void;
}

/** True for a finger or a pen: what the writing hand touches the screen with. A mouse is neither. */
export function isHand(pointerType: string): boolean {
  return pointerType === "touch" || pointerType === "pen";
}

/**
 * The pointers that are down, by their id.
 *
 * A release that the system never tells would leave its pointer down for ever. The first pointer of a kind
 * to go down is the only one of that kind on the screen, so whatever of that kind is still recorded then
 * is dropped.
 */
export class PointersDown {
  private readonly kinds = new Map<number, string>();

  get size(): number {
    return this.kinds.size;
  }

  /** A pointer went down. */
  press(e: { pointerId: number; pointerType: string; isPrimary: boolean }): void {
    this.settle(e);
    this.kinds.set(e.pointerId, e.pointerType);
  }

  /** A pointer went down that is not recorded here: only what it shows to be stale is dropped. */
  settle(e: { pointerType: string; isPrimary: boolean }): void {
    if (!e.isPrimary) return;
    for (const [id, kind] of this.kinds) if (kind === e.pointerType) this.kinds.delete(id);
  }

  /** A pointer was lifted or cancelled. True when it was down here. */
  release(pointerId: number): boolean {
    return this.kinds.delete(pointerId);
  }

  holds(pointerId: number): boolean {
    return this.kinds.has(pointerId);
  }

  /** True while a pointer of this kind is down. */
  has(kind: string): boolean {
    for (const k of this.kinds.values()) if (k === kind) return true;
    return false;
  }
}

/** How long after the pen was lifted a finger on Excalidraw's toolbars is still taken for the writing hand. */
export const PEN_LIFT_GRACE_MS = 500;
/**
 * How long after a refused finger was lifted the mouse events and the click the browser makes of it may come,
 * and how far from where it was lifted.
 */
const PALM_CLICK_MS = 400;
const PALM_CLICK_PX = 24;

/**
 * True when a press on one of Excalidraw's toolbars is meant. A pen and a mouse always are. A finger is
 * not while the pen is on the screen, nor just after it was lifted: the hand that writes rests there.
 */
export function controlTakes(press: { pointerType: string; penDown: boolean; sincePenMs: number }): boolean {
  return press.pointerType !== "touch" || (!press.penDown && press.sincePenMs >= PEN_LIFT_GRACE_MS);
}

/**
 * True for a mouse event the browser makes of a finger that a toolbar refused: soon after the finger was
 * lifted, and where it was. A pen that taps a tool as the palm leaves is elsewhere, and is not held up.
 */
export function followsPalm(
  event: { timeStamp: number; clientX: number; clientY: number },
  lift: { at: number; x: number; y: number } | null,
): boolean {
  return (
    !!lift &&
    event.timeStamp - lift.at < PALM_CLICK_MS &&
    Math.hypot(event.clientX - lift.x, event.clientY - lift.y) <= PALM_CLICK_PX
  );
}

/** How far inside the paper's edge a pointer is held: a stroke never ends on the edge itself. */
const PAPER_EDGE_PX = 1;

/**
 * Where a pointer that draws is, as far as Excalidraw is told: on the paper. The paper has a fixed width and
 * a fixed top and grows downward only, so a stroke that runs past its side or its top stops at the edge.
 * Nothing holds it back at the paper's end. The edge is taken at whole px, which a browser that drops the
 * fraction of a position cannot move outside.
 */
export function clampToPaper(
  at: { x: number; y: number },
  paper: { left: number; right: number; top: number },
): { x: number; y: number } {
  const left = Math.ceil(paper.left) + PAPER_EDGE_PX;
  const right = Math.floor(paper.right) - PAPER_EDGE_PX;
  const top = Math.ceil(paper.top) + PAPER_EDGE_PX;
  return { x: Math.min(Math.max(at.x, left), right), y: Math.max(at.y, top) };
}

/**
 * True when a press outside the drawing being edited ends the editing. A mouse click in the workspace does.
 * A finger or a pen does not: it may be the palm of the writing hand, and the drawing's button ends editing
 * instead. Menus and dialogs lie outside the workspace, and a press in one belongs to the drawing. A press
 * on another inline drawing ends nothing by itself: starting that drawing ends this one, and until then
 * the note does not move under the pointer.
 */
export function endsWriteMode(press: { pointerType: string; inWorkspace: boolean; onDrawing: boolean }): boolean {
  return press.inWorkspace && !press.onDrawing && !isHand(press.pointerType);
}

/**
 * True when a press on a drawing that is not being edited starts the editing. Nothing starts it where the
 * drawing is display only. While another drawing is being edited, a finger starts nothing either: it may be
 * the palm of the writing hand, and a pen or the drawing's button moves the editing here instead.
 */
export function startsWriteMode(press: { pointerType: string; writable: boolean; otherWriting: boolean }): boolean {
  return press.writable && !(press.pointerType === "touch" && press.otherWriting);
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
  const win = band.win as Window & typeof globalThis;
  const capture = { capture: true } as const;
  let press: { x: number; y: number; button: number } | null = null;
  let finger: FingerScroll | null = null;
  /** The fingers on the drawing: one may scroll the note, two are a pinch. */
  const touches = new PointersDown();
  /** Pointers that went down in the drawing and are still down, and those of them that Excalidraw draws with. */
  const held = new PointersDown();
  const strokes = new PointersDown();
  /** The press that started editing still has its mouse events and its click to come: they are not Excalidraw's. */
  let wakingPress = false;
  /** Fingers on Excalidraw's toolbars: those that may still turn out to be the writing hand, and those that are. */
  const onControls = new Set<number>();
  const palms = new Set<number>();
  let penLiftedAt = -Infinity;
  /** The refused finger that was lifted last: its lift is not Excalidraw's, nor what the browser makes of it. */
  let palmLifted = -1;
  let palmLift: { at: number; x: number; y: number } | null = null;
  let momentum = 0;

  /** The drawing surface, as opposed to Excalidraw's toolbars and text editor drawn over it. */
  const onSurface = (e: Event) => !host.isActive() || (e.target as Node | null)?.instanceOf(HTMLCanvasElement) === true;
  const block = (e: Event) => e.stopPropagation();
  const stopMomentum = () => {
    if (momentum) win.cancelAnimationFrame(momentum);
    momentum = 0;
  };
  /** A press Excalidraw draws with: the page does not move until it is lifted. */
  const stroke = (e: PointerEvent) => {
    strokes.press(e);
    host.pressChanged(true);
  };

  const onPointerDown = (e: PointerEvent) => {
    held.press(e);
    // A stroke whose end was never told is over by now.
    strokes.settle(e);
    if (!strokes.size) host.pressChanged(false);
    host.used(e.pointerType, true);
    // A finger that lay on a toolbar when the pen came down is the hand that writes.
    if (e.pointerType === "pen") {
      for (const id of onControls) palms.add(id);
      onControls.clear();
    }
    if (e.pointerId === palmLifted) palmLifted = -1;
    if (!onSurface(e)) {
      if (controlTakes({ pointerType: e.pointerType, penDown: held.has("pen"), sincePenMs: e.timeStamp - penLiftedAt })) {
        // A press that is meant: what the browser makes of it is its own, also where a palm has just left.
        palmLift = null;
        if (e.pointerType === "touch") onControls.add(e.pointerId);
      } else {
        palms.add(e.pointerId);
        block(e);
      }
      return;
    }
    stopMomentum();
    const active = host.isActive();
    const draws = e.pointerType === "pen" && (active || host.starts("pen"));
    wakingPress = !active && !draws;
    if (draws) {
      // The first pen stroke both starts editing and is drawn: showing the toolbars is only a class change.
      stroke(e);
      if (!active) host.activate(e.pointerType);
      return;
    }
    if (e.pointerType === "touch" || e.pointerType === "pen") {
      if (e.pointerType === "touch") {
        touches.press(e);
        if (active && !host.penMode()) {
          // Outside pen mode a finger is a pen.
          stroke(e);
          return;
        }
      }
      if (!active) block(e);
      // One finger, or a pen that starts nothing here, may scroll the note. Two fingers are a pinch, which
      // is Excalidraw's alone.
      finger =
        e.pointerType === "pen" || touches.size === 1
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
      stroke(e);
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
    // The note never moves under a stroke in progress: a finger that moves then is the hand that writes.
    const scrollsNote = finger.moved && !strokes.size && !(active && host.fingerPans() && host.pageScrolls(0, dy));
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
    // The window heard this lift first, in onRelease.
    if (e.pointerId === palmLifted) block(e);
    if (e.pointerType === "touch") touches.release(e.pointerId);
    if (finger && e.pointerId === finger.pointerId) {
      const f = finger;
      finger = null;
      if (e.type === "pointercancel") return;
      const rested = e.timeStamp - f.lastTime > 80;
      if (f.moved && !rested && Math.abs(f.velocity) > 0.25) glide(f.velocity);
      else if (!f.moved && !active && host.starts(e.pointerType)) host.activate(e.pointerType);
      return;
    }
    if (active) return;
    const p = press;
    press = null;
    const tap = e.type === "pointerup" && p && p.button === 0 && Math.hypot(e.clientX - p.x, e.clientY - p.y) <= TAP_DISTANCE;
    if (tap && host.starts(e.pointerType)) host.activate(e.pointerType);
  };

  /** Mouse and click events: those of an idle drawing, and those that follow the press that woke it. */
  const onMouse = (e: MouseEvent) => {
    const idle = !host.isActive();
    if (idle || (wakingPress && onSurface(e))) block(e);
    // What the browser makes of a finger that a toolbar refused: nothing presses the toolbar.
    if (!idle && !onSurface(e) && followsPalm(e, palmLift)) {
      block(e);
      if (e.type === "click") e.preventDefault();
    }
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
    if (!pen || !host.starts("pen")) block(e);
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

  // A stroke is over when its own pointer is lifted: the palm of the writing hand comes and goes during it.
  const onRelease = (e: PointerEvent) => {
    if (strokes.release(e.pointerId) && strokes.size === 0) host.pressChanged(false);
    const wasHeld = held.release(e.pointerId);
    if (wasHeld && e.pointerType === "pen") penLiftedAt = e.timeStamp;
    if (wasHeld && held.size === 0) host.used(e.pointerType, false);
    onControls.delete(e.pointerId);
    if (palms.delete(e.pointerId)) {
      palmLifted = e.pointerId;
      palmLift = { at: e.timeStamp, x: e.clientX, y: e.clientY };
    }
  };

  // A pointer that draws stays on the paper. The browser's own event cannot be changed, so it is stopped,
  // for every listener that has not heard it yet, and sent again from the edge. Excalidraw draws to where
  // the pen is lifted, so the lift counts too.
  const resent = new WeakSet<Event>();
  const keepOnPaper = (e: PointerEvent) => {
    if (resent.has(e) || !strokes.holds(e.pointerId) || !e.target) return;
    // A pointer that moves with nothing pressed is not drawing: the lift that ended its stroke was never told.
    if (e.type === "pointermove" && !e.buttons) return onRelease(e);
    // Two fingers are a pinch, which may spread past the paper.
    if (e.pointerType === "touch" && touches.size > 1) return;
    const paper = band.getBoundingClientRect();
    if (paper.width < 8) return; // The note is hidden, as in a background tab.
    const at = clampToPaper({ x: e.clientX, y: e.clientY }, paper);
    if (at.x === e.clientX && at.y === e.clientY) return;
    e.stopImmediatePropagation();
    const copy = new win.PointerEvent(e.type, {
      bubbles: e.bubbles,
      cancelable: e.cancelable,
      composed: e.composed,
      view: e.view,
      detail: e.detail,
      clientX: at.x,
      clientY: at.y,
      screenX: e.screenX + (at.x - e.clientX),
      screenY: e.screenY + (at.y - e.clientY),
      ctrlKey: e.ctrlKey,
      shiftKey: e.shiftKey,
      altKey: e.altKey,
      metaKey: e.metaKey,
      button: e.button,
      buttons: e.buttons,
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      isPrimary: e.isPrimary,
      width: e.width,
      height: e.height,
      pressure: e.pressure,
      tangentialPressure: e.tangentialPressure,
      tiltX: e.tiltX,
      tiltY: e.tiltY,
      twist: e.twist,
    });
    resent.add(copy);
    if (!e.target.dispatchEvent(copy)) e.preventDefault();
  };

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
  // A stroke can run and end anywhere on screen, or be cancelled by the system. Held on the paper first:
  // the event sent in its place is the one that ends the stroke.
  win.addEventListener("pointermove", keepOnPaper, capture);
  win.addEventListener("pointerup", keepOnPaper, capture);
  win.addEventListener("pointerup", onRelease, capture);
  win.addEventListener("pointercancel", onRelease, capture);

  return () => {
    stopMomentum();
    for (const [type, listener, options] of bandListeners) band.removeEventListener(type, listener, options);
    win.removeEventListener("pointermove", keepOnPaper, capture);
    win.removeEventListener("pointerup", keepOnPaper, capture);
    win.removeEventListener("pointerup", onRelease, capture);
    win.removeEventListener("pointercancel", onRelease, capture);
  };
}
