import { describe, expect, it } from "vitest";
import {
  PEN_LIFT_GRACE_MS,
  PointersDown,
  clampToPaper,
  controlTakes,
  endsWriteMode,
  followsPalm,
  isHand,
  startsWriteMode,
} from "../src/input-gate";

describe("endsWriteMode", () => {
  it("ends on a mouse press in the workspace, as before", () => {
    expect(endsWriteMode({ pointerType: "mouse", inWorkspace: true, onDrawing: false })).toBe(true);
    expect(endsWriteMode({ pointerType: "", inWorkspace: true, onDrawing: false })).toBe(true);
  });

  it("is not ended by a finger, a palm or a pen", () => {
    expect(endsWriteMode({ pointerType: "touch", inWorkspace: true, onDrawing: false })).toBe(false);
    expect(endsWriteMode({ pointerType: "pen", inWorkspace: true, onDrawing: false })).toBe(false);
  });

  it("is not ended by a press on another inline drawing: starting that one ends this one", () => {
    expect(endsWriteMode({ pointerType: "mouse", inWorkspace: true, onDrawing: true })).toBe(false);
  });

  it("is never ended from a menu or dialog, which lie outside the workspace", () => {
    expect(endsWriteMode({ pointerType: "mouse", inWorkspace: false, onDrawing: false })).toBe(false);
    expect(endsWriteMode({ pointerType: "touch", inWorkspace: false, onDrawing: false })).toBe(false);
  });
});

describe("startsWriteMode", () => {
  it("starts with a pen, a finger or a mouse on a drawing that can be written on", () => {
    for (const pointerType of ["pen", "touch", "mouse"]) {
      expect(startsWriteMode({ pointerType, writable: true, otherWriting: false })).toBe(true);
    }
  });

  it("starts nothing on a drawing that is display only", () => {
    for (const pointerType of ["pen", "touch", "mouse"]) {
      expect(startsWriteMode({ pointerType, writable: false, otherWriting: false })).toBe(false);
    }
  });

  it("takes a finger for a palm while another drawing is in write mode, but not a pen or a mouse", () => {
    expect(startsWriteMode({ pointerType: "touch", writable: true, otherWriting: true })).toBe(false);
    expect(startsWriteMode({ pointerType: "pen", writable: true, otherWriting: true })).toBe(true);
    expect(startsWriteMode({ pointerType: "mouse", writable: true, otherWriting: true })).toBe(true);
  });
});

describe("isHand", () => {
  it("is a finger or a pen, and nothing else", () => {
    expect(isHand("touch")).toBe(true);
    expect(isHand("pen")).toBe(true);
    expect(isHand("mouse")).toBe(false);
    expect(isHand("")).toBe(false);
  });
});

describe("PointersDown", () => {
  const press = (pointerId: number, pointerType: string, isPrimary: boolean) => ({ pointerId, pointerType, isPrimary });

  it("holds a pointer from its press to its release", () => {
    const down = new PointersDown();
    down.press(press(1, "touch", true));
    expect(down.size).toBe(1);
    expect(down.release(1)).toBe(true);
    expect(down.size).toBe(0);
  });

  it("says which pointer it holds", () => {
    const down = new PointersDown();
    down.press(press(7, "pen", true));
    expect(down.holds(7)).toBe(true);
    expect(down.holds(8)).toBe(false);
    down.release(7);
    expect(down.holds(7)).toBe(false);
  });

  it("says when a released pointer was not held", () => {
    expect(new PointersDown().release(7)).toBe(false);
  });

  it("holds the fingers of one hand together", () => {
    const down = new PointersDown();
    down.press(press(1, "touch", true));
    down.press(press(2, "touch", false));
    expect(down.size).toBe(2);
  });

  it("drops a pointer whose release was never told when the next first one of its kind goes down", () => {
    const down = new PointersDown();
    down.press(press(1, "touch", true));
    down.press(press(2, "touch", false));
    down.press(press(3, "touch", true));
    expect(down.size).toBe(1);
    expect(down.release(1)).toBe(false);
  });

  it("keeps a pen while fingers come and go", () => {
    const down = new PointersDown();
    down.press(press(10, "pen", true));
    down.press(press(1, "touch", true));
    expect(down.size).toBe(2);
    expect(down.release(10)).toBe(true);
  });

  it("drops what is stale without holding the new pointer", () => {
    const down = new PointersDown();
    down.press(press(1, "pen", true));
    down.settle(press(2, "pen", true));
    expect(down.size).toBe(0);
  });
});

describe("clampToPaper", () => {
  const paper = { left: 100, right: 800, top: 50 };

  it("leaves a pointer on the paper where it is", () => {
    expect(clampToPaper({ x: 450, y: 300 }, paper)).toEqual({ x: 450, y: 300 });
    expect(clampToPaper({ x: 101, y: 51 }, paper)).toEqual({ x: 101, y: 51 });
    expect(clampToPaper({ x: 799, y: 51 }, paper)).toEqual({ x: 799, y: 51 });
  });

  it("holds a pointer that left the paper sideways one px inside its edge", () => {
    expect(clampToPaper({ x: 860, y: 300 }, paper)).toEqual({ x: 799, y: 300 });
    expect(clampToPaper({ x: -20, y: 300 }, paper)).toEqual({ x: 101, y: 300 });
  });

  it("keeps a pointer on the very edge inside too, so that no stroke ends outside by rounding", () => {
    expect(clampToPaper({ x: 800, y: 300 }, paper).x).toBe(799);
    expect(clampToPaper({ x: 100, y: 300 }, paper).x).toBe(101);
  });

  it("holds it at whole px, which survive a browser that drops the fraction of a position", () => {
    const fractional = { left: 100.4, right: 799.6, top: 50.7 };
    expect(clampToPaper({ x: 860, y: 300 }, fractional).x).toBe(798);
    expect(clampToPaper({ x: -20, y: 300 }, fractional).x).toBe(102);
    expect(clampToPaper({ x: 450, y: 10 }, fractional).y).toBe(52);
  });

  it("holds a pointer that left the paper over its top", () => {
    expect(clampToPaper({ x: 450, y: 20 }, paper)).toEqual({ x: 450, y: 51 });
  });

  it("holds nothing back at the end of the paper, which is where it grows", () => {
    expect(clampToPaper({ x: 450, y: 99999 }, paper)).toEqual({ x: 450, y: 99999 });
  });
});

describe("controlTakes", () => {
  it("takes a pen and a mouse always", () => {
    expect(controlTakes({ pointerType: "pen", penDown: true, sincePenMs: 0 })).toBe(true);
    expect(controlTakes({ pointerType: "mouse", penDown: true, sincePenMs: 0 })).toBe(true);
  });

  it("takes no finger while the pen is on the screen", () => {
    expect(controlTakes({ pointerType: "touch", penDown: true, sincePenMs: 10_000 })).toBe(false);
  });

  it("takes no finger just after the pen was lifted", () => {
    expect(controlTakes({ pointerType: "touch", penDown: false, sincePenMs: PEN_LIFT_GRACE_MS - 1 })).toBe(false);
  });

  it("takes a finger once the pen has been away", () => {
    expect(controlTakes({ pointerType: "touch", penDown: false, sincePenMs: PEN_LIFT_GRACE_MS })).toBe(true);
    expect(controlTakes({ pointerType: "touch", penDown: false, sincePenMs: Infinity })).toBe(true);
  });
});

describe("PointersDown.has", () => {
  it("tells whether a pointer of a kind is down", () => {
    const down = new PointersDown();
    down.press({ pointerId: 1, pointerType: "touch", isPrimary: true });
    expect(down.has("pen")).toBe(false);
    down.press({ pointerId: 2, pointerType: "pen", isPrimary: true });
    expect(down.has("pen")).toBe(true);
    down.release(2);
    expect(down.has("pen")).toBe(false);
  });
});

describe("followsPalm", () => {
  const lift = { at: 1000, x: 200, y: 900 };

  it("is true for the click the browser makes where a refused finger was lifted", () => {
    expect(followsPalm({ timeStamp: 1010, clientX: 200, clientY: 900 }, lift)).toBe(true);
    expect(followsPalm({ timeStamp: 1300, clientX: 205, clientY: 896 }, lift)).toBe(true);
  });

  it("is false for a press elsewhere on the toolbars, as a pen's on a tool right after the palm left", () => {
    expect(followsPalm({ timeStamp: 1100, clientX: 420, clientY: 880 }, lift)).toBe(false);
  });

  it("is false once the browser's click can no longer come", () => {
    expect(followsPalm({ timeStamp: 1400, clientX: 200, clientY: 900 }, lift)).toBe(false);
  });

  it("is false while no finger has been refused", () => {
    expect(followsPalm({ timeStamp: 1010, clientX: 200, clientY: 900 }, null)).toBe(false);
  });
});
