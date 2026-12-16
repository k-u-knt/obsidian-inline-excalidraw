import { describe, expect, it } from "vitest";
import { PointersDown, endsWriteMode, isHand, startsWriteMode } from "../src/input-gate";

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

