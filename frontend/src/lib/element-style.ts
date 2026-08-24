// Reading and writing element-level styles inside board iframes.
//
// Board HTML is the source of truth, so every edit lands as an inline
// declaration on the element itself. Writes go through setInlineStyle, which
// rewrites the style attribute rather than appending to it — appending is what
// left boards with a dozen stacked `translate:` declarations.

export interface StyleDeclaration {
  prop: string;
  value: string;
}

/** Split a style attribute into declarations, tolerating junk and duplicates. */
export function parseStyleAttribute(style: string): StyleDeclaration[] {
  const out: StyleDeclaration[] = [];
  for (const part of style.split(";")) {
    const index = part.indexOf(":");
    if (index <= 0) continue;
    const prop = part.slice(0, index).trim().toLowerCase();
    const value = part.slice(index + 1).trim();
    if (!prop || !value) continue;
    out.push({ prop, value });
  }
  return out;
}

function serializeDeclarations(declarations: StyleDeclaration[]): string {
  return declarations.map(({ prop, value }) => `${prop}: ${value}`).join("; ");
}

/** Last declaration wins, matching how the browser resolves the attribute. */
function collapse(declarations: StyleDeclaration[]): StyleDeclaration[] {
  const order: string[] = [];
  const byProp = new Map<string, string>();
  for (const { prop, value } of declarations) {
    if (!byProp.has(prop)) order.push(prop);
    byProp.set(prop, value);
  }
  return order.map((prop) => ({ prop, value: byProp.get(prop)! }));
}

export function readInlineStyle(element: Element, prop: string): string | null {
  const declarations = parseStyleAttribute(element.getAttribute("style") || "");
  const match = collapse(declarations).find((d) => d.prop === prop);
  return match ? match.value : null;
}

/** Set (or remove, with a null value) one property, collapsing duplicates. */
export function setInlineStyle(element: Element, prop: string, value: string | null): void {
  const key = prop.toLowerCase();
  const declarations = collapse(parseStyleAttribute(element.getAttribute("style") || ""))
    .filter((d) => d.prop !== key);
  if (value !== null && value !== "") declarations.push({ prop: key, value });
  const serialized = serializeDeclarations(declarations);
  if (serialized) element.setAttribute("style", serialized);
  else element.removeAttribute("style");
}

export function readTranslate(element: Element): [number, number] {
  const value = readInlineStyle(element, "translate") ?? "";
  const match = value.match(/^(-?[\d.]+)px(?:\s+(-?[\d.]+)px)?/);
  return match ? [Number(match[1]), Number(match[2] ?? 0)] : [0, 0];
}

export function writeTranslate(element: Element, x: number, y: number): void {
  if (Math.abs(x) < 0.01 && Math.abs(y) < 0.01) setInlineStyle(element, "translate", null);
  else setInlineStyle(element, "translate", `${Math.round(x)}px ${Math.round(y)}px`);
}

// ---- paths ----
//
// Elements are addressed by their index path from <body> rather than by object
// identity, so a selection survives an iframe reload, an undo, or a save.

export function elementPath(element: Element, root: Element): number[] | null {
  const path: number[] = [];
  let node: Element | null = element;
  while (node && node !== root) {
    const parent: Element | null = node.parentElement;
    if (!parent) return null;
    path.unshift(Array.prototype.indexOf.call(parent.children, node));
    node = parent;
  }
  return node === root ? path : null;
}

export function elementAtPath(root: Element, path: number[]): Element | null {
  let node: Element = root;
  for (const index of path) {
    const next = node.children[index];
    if (!next) return null;
    node = next;
  }
  return node;
}

export const pathKey = (path: number[]): string => path.join(".");

// ---- naming ----

const CONTAINER_LABELS: Record<string, string> = {
  section: "Section", header: "Header", footer: "Footer", nav: "Navigation",
  main: "Main", article: "Article", aside: "Aside", form: "Form",
  ul: "List", ol: "List", table: "Table", figure: "Figure",
};

const TEXTUAL = new Set(["h1", "h2", "h3", "h4", "h5", "h6", "p", "span", "a", "button", "li", "label", "strong", "em", "blockquote", "figcaption", "td", "th"]);

/** A human label for a layer row. Falls back through text, class, then tag. */
export function friendlyName(element: Element): string {
  const tag = element.tagName.toLowerCase();
  if (tag === "img") {
    const alt = element.getAttribute("alt")?.trim();
    return alt || "Image";
  }
  if (tag === "svg") return "Graphic";
  if (TEXTUAL.has(tag)) {
    const text = (element.textContent || "").trim().replace(/\s+/g, " ");
    if (text) return text.length > 26 ? `${text.slice(0, 26)}…` : text;
  }
  const className = (element.getAttribute("class") || "").trim().split(/\s+/)[0];
  if (className) {
    const words = className.replace(/[-_]+/g, " ").trim();
    if (words) return words.charAt(0).toUpperCase() + words.slice(1);
  }
  return CONTAINER_LABELS[tag] ?? "Group";
}

const SKIP_TAGS = new Set(["script", "style", "link", "meta", "title", "br", "template"]);

export function isInspectableElement(element: Element): boolean {
  const tag = element.tagName.toLowerCase();
  if (SKIP_TAGS.has(tag)) return false;
  return !element.hasAttribute("data-designer");
}

// ---- style snapshot for the inspector ----

export type SizeMode = "hug" | "fixed" | "fill";

export interface BoxSides {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface Offsets {
  top: string;
  right: string;
  bottom: string;
  left: string;
}

export interface ElementStyleSnapshot {
  width: number;
  height: number;
  widthMode: SizeMode;
  heightMode: SizeMode;
  minWidth: string;
  maxWidth: string;
  display: string;
  position: string;
  offsets: Offsets;
  overflow: string;
  opacity: number;
  fontFamily: string;
  fontSize: number;
  lineHeight: number;
  fontWeight: string;
  color: string;
  textAlign: string;
  letterSpacing: number;
  textTransform: string;
  textDecoration: string;
  backgroundColor: string;
  hasBackground: boolean;
  borderRadius: number;
  border: string;
  boxShadow: string;
  padding: BoxSides;
  margin: BoxSides;
}

function sizeMode(element: Element, prop: "width" | "height"): SizeMode {
  const inline = readInlineStyle(element, prop);
  if (!inline || inline === "auto") return "hug";
  if (inline.endsWith("%")) return "fill";
  return "fixed";
}

const num = (value: string): number => {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

/** rgb()/rgba() to hex so the colour input and the readout agree. */
export function toHex(color: string): string {
  const match = color.match(/rgba?\(([^)]+)\)/);
  if (!match) return color.startsWith("#") ? color.toLowerCase() : "#000000";
  const parts = match[1].split(",").map((p) => Number.parseFloat(p.trim()));
  const [r, g, b] = parts;
  const hex = (n: number) => Math.max(0, Math.min(255, Math.round(n || 0))).toString(16).padStart(2, "0");
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

export function isTransparent(color: string): boolean {
  const match = color.match(/rgba?\(([^)]+)\)/);
  if (!match) return color === "transparent" || color === "";
  const parts = match[1].split(",").map((p) => Number.parseFloat(p.trim()));
  return parts.length > 3 && parts[3] === 0;
}

export const sidesEqual = (sides: BoxSides): boolean =>
  sides.top === sides.right && sides.right === sides.bottom && sides.bottom === sides.left;

/** True when the element holds text and nothing else, so editing it is safe. */
export function hasEditableText(element: Element): boolean {
  if (element.children.length > 0) return false;
  const tag = element.tagName.toLowerCase();
  // Emptying the box must not remove it, so this cannot depend on current text.
  return !["img", "svg", "input", "textarea", "select", "video", "design", "iframe", "hr", "br"].includes(tag);
}

export const readTextContent = (element: Element): string => element.textContent ?? "";

/** Composes the shorthand from computed longhands, so CSS-defined borders show. */
function readBorder(get: (prop: string) => string): string {
  const width = num(get("border-top-width"));
  const style = get("border-top-style");
  if (width <= 0 || !style || style === "none") return "";
  return `${Math.round(width)}px ${style} ${toHex(get("border-top-color"))}`;
}

function readShadow(get: (prop: string) => string): string {
  const shadow = get("box-shadow").trim();
  return !shadow || shadow === "none" ? "" : shadow;
}

export function readStyleSnapshot(element: Element): ElementStyleSnapshot {
  const view = element.ownerDocument.defaultView;
  const computed = view ? view.getComputedStyle(element) : null;
  const get = (prop: string): string => computed?.getPropertyValue(prop) ?? "";
  const rect = element.getBoundingClientRect();
  const background = get("background-color");
  const lineHeightRaw = get("line-height");
  const letterSpacingRaw = get("letter-spacing");

  const sides = (prefix: string): BoxSides => ({
    top: Math.round(num(get(`${prefix}-top`))),
    right: Math.round(num(get(`${prefix}-right`))),
    bottom: Math.round(num(get(`${prefix}-bottom`))),
    left: Math.round(num(get(`${prefix}-left`))),
  });

  return {
    width: Math.round(rect.width),
    height: Math.round(rect.height),
    widthMode: sizeMode(element, "width"),
    heightMode: sizeMode(element, "height"),
    minWidth: readInlineStyle(element, "min-width") ?? "",
    maxWidth: readInlineStyle(element, "max-width") ?? "",
    display: get("display") || "block",
    position: get("position") || "static",
    offsets: {
      top: get("top") || "auto",
      right: get("right") || "auto",
      bottom: get("bottom") || "auto",
      left: get("left") || "auto",
    },
    overflow: get("overflow") || "visible",
    opacity: Math.round(num(get("opacity") || "1") * 100),
    fontFamily: (get("font-family").split(",")[0] || "").replace(/["']/g, "").trim() || "Inherited",
    fontSize: Math.round(num(get("font-size"))),
    lineHeight: lineHeightRaw === "normal" ? Math.round(num(get("font-size")) * 1.2) : Math.round(num(lineHeightRaw)),
    fontWeight: get("font-weight") || "400",
    color: toHex(get("color")),
    textAlign: get("text-align") || "left",
    letterSpacing: letterSpacingRaw === "normal" ? 0 : Math.round(num(letterSpacingRaw) * 100) / 100,
    textTransform: get("text-transform") || "none",
    textDecoration: get("text-decoration-line") || "none",
    backgroundColor: toHex(background),
    hasBackground: !isTransparent(background),
    borderRadius: Math.round(num(get("border-top-left-radius"))),
    border: readBorder(get),
    boxShadow: readShadow(get),
    padding: sides("padding"),
    margin: sides("margin"),
  };
}
