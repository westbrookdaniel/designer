import { describe, expect, test } from "bun:test";
import {
  elementAtPath,
  elementPath,
  friendlyName,
  readInlineStyle,
  readTranslate,
  setInlineStyle,
  writeTranslate,
} from "../frontend/src/lib/element-style";

function stubElement(style?: string, extra: Record<string, string> = {}, text = ""): Element {
  const attributes = new Map<string, string>(Object.entries(extra));
  if (style !== undefined) attributes.set("style", style);
  return {
    tagName: (extra.tag ?? "div").toUpperCase(),
    textContent: text,
    getAttribute: (name: string) => attributes.get(name) ?? null,
    setAttribute: (name: string, value: string) => { attributes.set(name, value); },
    removeAttribute: (name: string) => { attributes.delete(name); },
    hasAttribute: (name: string) => attributes.has(name),
  } as unknown as Element;
}

function treeNode(tag: string, children: Element[] = []): Element {
  const node = {
    tagName: tag.toUpperCase(),
    children,
    parentElement: null as Element | null,
    textContent: "",
    getAttribute: () => null,
    hasAttribute: () => false,
  } as unknown as Element;
  for (const child of children) (child as { parentElement: Element }).parentElement = node;
  return node;
}

describe("setInlineStyle", () => {
  test("replaces a property instead of appending it", () => {
    const element = stubElement("color: red");
    setInlineStyle(element, "color", "blue");
    setInlineStyle(element, "color", "green");
    expect(element.getAttribute("style")).toBe("color: green");
  });

  test("collapses duplicates left behind by earlier writes", () => {
    const element = stubElement(";translate:11px 6px;translate:22px 13px;width:804px");
    setInlineStyle(element, "translate", "5px 5px");
    expect(element.getAttribute("style")).toBe("width: 804px; translate: 5px 5px");
  });

  test("a null value removes the declaration, and the attribute when last", () => {
    const element = stubElement("width: 10px; color: red");
    setInlineStyle(element, "color", null);
    expect(element.getAttribute("style")).toBe("width: 10px");
    setInlineStyle(element, "width", null);
    expect(element.getAttribute("style")).toBeNull();
  });

  test("preserves other declarations and reads back the collapsed value", () => {
    const element = stubElement("color: red; color: blue");
    expect(readInlineStyle(element, "color")).toBe("blue");
    setInlineStyle(element, "font-size", "12px");
    expect(readInlineStyle(element, "color")).toBe("blue");
    expect(readInlineStyle(element, "font-size")).toBe("12px");
  });
});

describe("translate", () => {
  test("round-trips a rounded offset", () => {
    const element = stubElement();
    writeTranslate(element, 12.4, -7.6);
    expect(readTranslate(element)).toEqual([12, -8]);
  });

  test("drops the declaration when the offset returns to zero", () => {
    const element = stubElement();
    writeTranslate(element, 20, 20);
    writeTranslate(element, 0, 0);
    expect(readInlineStyle(element, "translate")).toBeNull();
  });

  test("repeated drags do not grow the style attribute", () => {
    const element = stubElement();
    for (let i = 1; i <= 25; i++) writeTranslate(element, i, i);
    expect(element.getAttribute("style")).toBe("translate: 25px 25px");
  });
});

describe("element paths", () => {
  const leaf = treeNode("h2");
  const sibling = treeNode("p");
  const section = treeNode("section", [leaf, sibling]);
  const body = treeNode("body", [treeNode("header"), section]);

  test("addresses an element by its index path from the root", () => {
    expect(elementPath(leaf, body)).toEqual([1, 0]);
    expect(elementPath(sibling, body)).toEqual([1, 1]);
    expect(elementPath(body, body)).toEqual([]);
  });

  test("resolves a path back to the same element", () => {
    expect(elementAtPath(body, [1, 0])).toBe(leaf);
    expect(elementAtPath(body, [1, 9])).toBeNull();
  });
});

describe("friendlyName", () => {
  test("prefers text for textual elements, truncating long copy", () => {
    expect(friendlyName(stubElement(undefined, { tag: "h2" }, "Ship design reviews"))).toBe("Ship design reviews");
    expect(friendlyName(stubElement(undefined, { tag: "p" }, "x".repeat(40)))).toBe(`${"x".repeat(26)}…`);
  });

  test("falls back to the first class, then to a tag label", () => {
    expect(friendlyName(stubElement(undefined, { tag: "div", class: "hero-banner extra" }))).toBe("Hero banner");
    expect(friendlyName(stubElement(undefined, { tag: "section" }))).toBe("Section");
    expect(friendlyName(stubElement(undefined, { tag: "div" }))).toBe("Group");
  });

  test("uses alt text for images", () => {
    expect(friendlyName(stubElement(undefined, { tag: "img", alt: "Product shot" }))).toBe("Product shot");
    expect(friendlyName(stubElement(undefined, { tag: "img" }))).toBe("Image");
  });
});
