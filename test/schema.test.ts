import { describe, test, expect } from "bun:test";
import {
  normalizeDesign,
  normalizeRegistry,
  isValidDesignBody,
  uid,
  slug,
} from "../src/schema";

describe("normalizeDesign", () => {
  test("passes through valid docs untouched", () => {
    const doc = {
      version: 1,
      boards: [{ id: "b1", name: "Hero", file: "hero.html", x: 0, y: 0, w: 800, h: 600 }],
      notes: [{ id: "n1", x: 10, y: 10, text: "hi" }],
    };
    const out = normalizeDesign(JSON.parse(JSON.stringify(doc)));
    expect(out.boards).toHaveLength(1);
    expect(out.boards[0].file).toBe("hero.html");
    expect(out.notes).toHaveLength(1);
  });

  test("returns empty doc for garbage", () => {
    expect(normalizeDesign(null)).toEqual({ version: 1, boards: [], notes: [] });
    expect(normalizeDesign(42)).toEqual({ version: 1, boards: [], notes: [] });
    expect(normalizeDesign({ boards: "nope" })).toEqual({ version: 1, boards: [], notes: [] });
  });

  test("coerces bad coordinates and clamps sizes", () => {
    const out = normalizeDesign({
      boards: [{ file: "a.html", x: "12", y: null, w: -5, h: 99999999 }],
      notes: [{ x: {}, y: [], text: 42 }],
    });
    expect(out.boards[0].x).toBe(12);
    expect(out.boards[0].y).toBe(0);
    expect(out.boards[0].w).toBe(40);
    expect(out.boards[0].h).toBe(8000);
    expect(out.notes[0].text).toBe("");
    expect(Number.isFinite(out.notes[0].x)).toBe(true);
  });

  test("drops boards without a file and strips path separators from file names", () => {
    const out = normalizeDesign({
      boards: [{ name: "no file" }, { name: "ok", file: "../../etc/passwd" }],
      notes: [],
    });
    expect(out.boards).toHaveLength(1);
    expect(out.boards[0].file).toBe("....etcpasswd"); // separators stripped
    expect(out.boards[0].file).not.toContain("/");
  });

  test("assigns ids to entries missing them", () => {
    const out = normalizeDesign({ boards: [{ name: "A", file: "a.html" }], notes: [{}] });
    expect(out.boards[0].id).toBeTruthy();
    expect(out.notes[0].id).toBeTruthy();
  });
});

describe("isValidDesignBody", () => {
  test("requires complete board and note entries", () => {
    expect(isValidDesignBody({ boards: [], notes: [] })).toBe(true);
    expect(isValidDesignBody({
      boards: [{ id: "b1", name: "A", file: "a.html", x: 0, y: 0, w: 100, h: 100 }],
      notes: [],
    })).toBe(true);
    expect(isValidDesignBody({ boards: [{ file: "a.html" }], notes: [] })).toBe(false);
    expect(isValidDesignBody({ boards: [{}], notes: [] })).toBe(false);
    expect(isValidDesignBody({ boards: [] })).toBe(false);
    expect(isValidDesignBody(null)).toBe(false);
  });
});

describe("normalizeRegistry", () => {
  test("fills defaults and drops invalid canvas ids", () => {
    const out = normalizeRegistry({
      canvases: [
        { id: "main", name: "Main" },
        { id: "../evil", name: "evil" }, // invalid id → dropped
        {}, // no id → dropped
      ],
    });
    expect(out.canvases).toHaveLength(1);
    expect(out.canvases[0].id).toBe("main");
    expect(out.canvases[0].pinned).toBe(false);
    expect(typeof out.canvases[0].order).toBe("number");
  });
});

describe("misc", () => {
  test("uid produces prefixed unique-ish ids", () => {
    expect(uid("note").startsWith("note_")).toBe(true);
    expect(uid("note")).not.toBe(uid("note"));
  });

  test("slug falls back to board for symbol-only input", () => {
    expect(slug("!!!")).toBe("board");
    expect(slug("Hello World!")).toBe("hello-world");
  });
});
