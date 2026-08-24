import { describe, test, expect } from "bun:test";
import {
  normalizeLayout,
  normalizeRegistry,
  isValidLayoutBody,
  uid,
  slug,
} from "../src/schema";

describe("normalizeLayout", () => {
  test("passes through valid docs untouched", () => {
    const doc = {
      version: 1,
      boards: [{ id: "b1", name: "Hero", file: "hero.html", x: 0, y: 0, w: 800, h: 600 }],
      notes: [{ id: "n1", x: 10, y: 10, text: "hi" }],
    };
    const out = normalizeLayout(JSON.parse(JSON.stringify(doc)));
    expect(out.boards).toHaveLength(1);
    expect(out.boards[0].file).toBe("hero.html");
    expect(out.notes).toHaveLength(1);
  });

  test("returns empty doc for garbage", () => {
    expect(normalizeLayout(null)).toEqual({ version: 1, boards: [], notes: [] });
    expect(normalizeLayout(42)).toEqual({ version: 1, boards: [], notes: [] });
    expect(normalizeLayout({ boards: "nope" })).toEqual({ version: 1, boards: [], notes: [] });
  });

  test("coerces bad coordinates and clamps sizes", () => {
    const out = normalizeLayout({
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
    const out = normalizeLayout({
      boards: [{ name: "no file" }, { name: "ok", file: "../../etc/passwd" }],
      notes: [],
    });
    expect(out.boards).toHaveLength(1);
    expect(out.boards[0].file).toBe("....etcpasswd"); // separators stripped
    expect(out.boards[0].file).not.toContain("/");
  });

  test("assigns ids to entries missing them", () => {
    const out = normalizeLayout({ boards: [{ name: "A", file: "a.html" }], notes: [{}] });
    expect(out.boards[0].id).toBeTruthy();
    expect(out.notes[0].id).toBeTruthy();
  });
});

describe("isValidLayoutBody", () => {
  test("requires complete board and note entries", () => {
    expect(isValidLayoutBody({ boards: [], notes: [] })).toBe(true);
    expect(isValidLayoutBody({
      boards: [{ id: "b1", name: "A", file: "a.html", x: 0, y: 0, w: 100, h: 100 }],
      notes: [],
    })).toBe(true);
    expect(isValidLayoutBody({ boards: [{ file: "a.html" }], notes: [] })).toBe(false);
    expect(isValidLayoutBody({ boards: [{}], notes: [] })).toBe(false);
    expect(isValidLayoutBody({ boards: [] })).toBe(false);
    expect(isValidLayoutBody(null)).toBe(false);
  });
});

describe("normalizeRegistry", () => {
  test("fills defaults and drops invalid design ids", () => {
    const out = normalizeRegistry({
      designs: [
        { id: "main", name: "Main" },
        { id: "../evil", name: "evil" }, // invalid id → dropped
        {}, // no id → dropped
      ],
    });
    expect(out.designs).toHaveLength(1);
    expect(out.designs[0].id).toBe("main");
    expect(out.designs[0].pinned).toBe(false);
    expect(typeof out.designs[0].order).toBe("number");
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
