import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Archive, Box, ChevronDown, ChevronRight, Frame, Image as ImageIcon, Layers, Maximize,
  Plus, Redo2, StickyNote, Type, Undo2, ZoomIn, ZoomOut,
  AlignLeft, AlignCenter, AlignRight, AlignJustify, SquareDashed,
} from "lucide-react";
import type { DesignSummary } from "../../lib/api";
import { createDesign } from "../../lib/api";
import { useUI } from "../../lib/store";
import { cn } from "../../lib/utils";
import { DesignEngine, type ElementNode, type ElementSelection, type EngineSnapshot, type LayerItem } from "../../engine";
import { sidesEqual, type BoxSides, type SizeMode } from "../../lib/element-style";
import DesignView from "../DesignView";
import { Button } from "../ui/button";
import { PromptDialog } from "../ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../ui/dropdown-menu";
import { Separator } from "../ui/separator";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";

function ToolbarIcon({ label, children, className, disabled, onClick }: {
  label: string;
  children: ReactNode;
  className?: string;
  disabled?: boolean;
  onClick?: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button className={className} variant="ghost" size="icon" disabled={disabled} onClick={onClick}>
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}

// ---------------- layers ----------------

const TEXT_TAGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6", "p", "span", "a", "button", "li", "label", "strong", "em", "blockquote"]);

function ElementIcon({ tag }: { tag: string }) {
  if (tag === "img" || tag === "svg" || tag === "picture") return <ImageIcon className="size-3.5 shrink-0" />;
  if (TEXT_TAGS.has(tag)) return <Type className="size-3.5 shrink-0" />;
  return <Box className="size-3.5 shrink-0" />;
}

function LayersPanel({ layers, selectedId, selection, engine }: {
  layers: LayerItem[];
  selectedId: string | null;
  selection: ElementSelection | null;
  engine: DesignEngine | null;
}) {
  return (
    <aside className="absolute left-3 top-[58px] z-10 max-h-[calc(100vh-4.75rem)] w-[252px] overflow-auto rounded-[10px] border border-edge bg-panel p-1.5">
      {layers.length === 0 && <p className="px-2 py-1.5 text-[11.5px] text-dimmer">Nothing on this design yet</p>}
      {layers.map((layer) => (
        <div key={layer.id}>
          <button
            className={cn(
              "flex h-[26px] w-full items-center gap-[7px] rounded-[7px] px-2 text-left text-[12.5px]",
              selectedId === layer.id && !selection ? "bg-sel text-sel-ink" : "text-ink hover:bg-panel2",
            )}
            onClick={() => { engine?.select(layer.id); engine?.centerOn(layer.id); }}
          >
            {layer.expandable ? (
              <span
                className="-ml-1 grid size-[14px] shrink-0 place-items-center text-dimmer hover:text-ink"
                onClick={(event) => { event.stopPropagation(); engine?.toggleBoardExpanded(layer.id); }}
              >
                {layer.expanded ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
              </span>
            ) : <span className="-ml-1 size-[14px] shrink-0" />}
            {layer.kind === "board"
              ? <Frame className="size-3.5 shrink-0" style={{ color: layer.color }} />
              : <StickyNote className="size-3.5 shrink-0" style={{ color: layer.color }} />}
            <span className="truncate">{layer.name}</span>
          </button>
          {layer.expanded && layer.elements.map((node: ElementNode) => {
            const active = selection?.boardId === layer.id && selection.key === node.key;
            return (
              <button
                key={`${layer.id}|${node.key}`}
                style={{ paddingLeft: 8 + node.depth * 14 }}
                className={cn(
                  "flex h-[26px] w-full items-center gap-[7px] rounded-[7px] pr-2 text-left text-[12.5px]",
                  active ? "bg-sel text-sel-ink" : "text-dim hover:bg-panel2 hover:text-ink",
                )}
                onClick={() => engine?.selectElementByPath(layer.id, node.path)}
              >
                {node.expandable ? (
                  <span
                    className="grid size-[14px] shrink-0 place-items-center text-dimmer hover:text-ink"
                    onClick={(event) => { event.stopPropagation(); engine?.toggleElementExpanded(layer.id, node.key); }}
                  >
                    {node.expanded ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
                  </span>
                ) : <span className="size-[14px] shrink-0" />}
                <ElementIcon tag={node.tag} />
                <span className="truncate">{node.name}</span>
                <span className={cn("ml-auto shrink-0 font-mono text-[11px]", active ? "text-sel-dim" : "text-dimmer")}>{node.tag}</span>
              </button>
            );
          })}
        </div>
      ))}
    </aside>
  );
}

// ---------------- inspector primitives ----------------

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex h-[26px] items-center gap-2">
      <span className="w-[94px] shrink-0 text-[11.5px] text-dim">{label}</span>
      <div className="flex min-w-0 flex-1 gap-[5px]">{children}</div>
    </div>
  );
}

function Well({ children, active, muted }: { children: ReactNode; active?: boolean; muted?: boolean }) {
  return (
    <div className={cn(
      "flex h-[26px] min-w-0 flex-1 items-center gap-1.5 rounded-md bg-field px-[9px] text-[12.5px]",
      muted ? "text-dim" : "text-ink",
      active && "bg-field-active shadow-[inset_0_0_0_1px_var(--color-field-ring)]",
    )}>
      {children}
    </div>
  );
}

const stopKeys = (event: React.KeyboardEvent) => event.stopPropagation();

function NumberField({ value, unit, active, onCommit }: {
  value: number | string;
  unit?: string;
  active?: boolean;
  onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => {
    const parsed = Number.parseFloat(draft);
    if (Number.isFinite(parsed)) onCommit(parsed);
    else setDraft(String(value));
  };
  return (
    <Well active={active}>
      <input
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          stopKeys(event);
          if (event.key === "Enter") event.currentTarget.blur();
          if (event.key === "Escape") { setDraft(String(value)); event.currentTarget.blur(); }
        }}
        className="min-w-0 flex-1 bg-transparent tabular-nums outline-none"
      />
      {unit && <span className="shrink-0 text-[11.5px] text-dimmer">{unit}</span>}
    </Well>
  );
}

function TextFieldWell({ value, placeholder, onCommit }: { value: string; placeholder?: string; onCommit: (value: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <Well muted={!value}>
      <input
        value={draft}
        placeholder={placeholder}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => onCommit(draft.trim())}
        onKeyDown={(event) => {
          stopKeys(event);
          if (event.key === "Enter") event.currentTarget.blur();
          if (event.key === "Escape") { setDraft(value); event.currentTarget.blur(); }
        }}
        className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-dimmer"
      />
    </Well>
  );
}

function SelectWell({ value, options, onChange }: { value: string; options: Array<[string, string]>; onChange: (value: string) => void }) {
  return (
    <Well>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="min-w-0 flex-1 cursor-pointer appearance-none bg-transparent text-ink outline-none"
      >
        {options.map(([optionValue, label]) => (
          <option key={optionValue} value={optionValue} className="bg-panel">{label}</option>
        ))}
      </select>
      <ChevronDown className="size-3 shrink-0 text-dimmer" />
    </Well>
  );
}

function Segmented({ value, options, onChange, grow }: {
  value: string;
  options: Array<{ value: string; label?: string; icon?: ReactNode }>;
  onChange: (value: string) => void;
  grow?: boolean;
}) {
  return (
    <div className={cn("flex h-[26px] gap-[2px] rounded-md bg-field p-[2px]", grow ? "flex-1" : "shrink-0")}>
      {options.map((option) => (
        <button
          key={option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            "flex items-center justify-center rounded px-2 text-[11px]",
            grow && "flex-1",
            value === option.value ? "bg-panel3 text-ink" : "text-dim hover:text-ink",
          )}
        >
          {option.icon ?? option.label}
        </button>
      ))}
    </div>
  );
}

function ColourWell({ value, present, onChange, onClear }: {
  value: string;
  present: boolean;
  onChange: (value: string) => void;
  onClear?: () => void;
}) {
  return (
    <Well muted={!present}>
      <span className="relative size-4 shrink-0 overflow-hidden rounded border border-edge-strong">
        <span
          className="absolute inset-0"
          style={present
            ? { background: value }
            : { backgroundImage: "repeating-conic-gradient(var(--color-checker) 0 25%, var(--color-field) 0 50%)", backgroundSize: "8px 8px" }}
        />
        <input type="color" value={value} onChange={(event) => onChange(event.target.value)} className="absolute inset-0 cursor-pointer opacity-0" />
      </span>
      <span className="min-w-0 flex-1 truncate">{present ? value : "None"}</span>
      {present && onClear && (
        <button className="shrink-0 text-[11px] text-dimmer hover:text-ink" onClick={onClear}>clear</button>
      )}
    </Well>
  );
}

function TextAreaField({ value, onCommit }: { value: string; onCommit: (value: string) => void }) {
  const [draft, setDraft] = useState(value);
  const draftRef = useRef(value);
  const committedRef = useRef(value);
  const onCommitRef = useRef(onCommit);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  onCommitRef.current = onCommit;

  const commit = () => {
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    if (draftRef.current === committedRef.current) return;
    committedRef.current = draftRef.current;
    onCommitRef.current(draftRef.current);
  };
  const commitRef = useRef(commit);
  commitRef.current = commit;

  // Only adopt an incoming value that is not just our own edit echoing back,
  // otherwise a snapshot mid-keystroke would wipe what is being typed.
  useEffect(() => {
    if (value === committedRef.current) return;
    committedRef.current = value;
    draftRef.current = value;
    setDraft(value);
  }, [value]);

  // Clicking the canvas unmounts the panel before blur runs, so flush on unmount.
  useEffect(() => () => commitRef.current(), []);

  return (
    <textarea
      value={draft}
      rows={2}
      onChange={(event) => {
        const next = event.target.value;
        setDraft(next);
        draftRef.current = next;
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => commitRef.current(), 200);
      }}
      onBlur={commit}
      onKeyDown={(event) => {
        stopKeys(event);
        if (event.key === "Escape") {
          draftRef.current = committedRef.current;
          setDraft(committedRef.current);
          event.currentTarget.blur();
        }
      }}
      className="min-h-[52px] w-full resize-none rounded-md bg-field px-[9px] py-[6px] text-[12.5px] leading-[1.45] text-ink outline-none"
    />
  );
}

function PrefixField({ prefix, value, onCommit }: { prefix: string; value: number; onCommit: (value: number) => void }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => {
    const parsed = Number.parseFloat(draft);
    if (Number.isFinite(parsed)) onCommit(parsed);
    else setDraft(String(value));
  };
  return (
    <div className="flex h-[26px] min-w-0 flex-1 items-center gap-1 rounded-md bg-field pl-[7px] pr-[5px] text-[12.5px]">
      <span className="shrink-0 text-[10.5px] text-dimmer">{prefix}</span>
      <input
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          stopKeys(event);
          if (event.key === "Enter") event.currentTarget.blur();
          if (event.key === "Escape") { setDraft(String(value)); event.currentTarget.blur(); }
        }}
        className="min-w-0 flex-1 bg-transparent tabular-nums text-ink outline-none"
      />
    </div>
  );
}

const SIDE_KEYS: Array<[keyof BoxSides, string]> = [["top", "T"], ["right", "R"], ["bottom", "B"], ["left", "L"]];

/** One value while the sides agree, four the moment they don't (or on request). */
function SidesRow({ label, sides, onSet }: {
  label: string;
  sides: BoxSides;
  onSet: (side: keyof BoxSides | "all", value: number) => void;
}) {
  const uniform = sidesEqual(sides);
  const [split, setSplit] = useState(!uniform);
  useEffect(() => { if (!uniform) setSplit(true); }, [uniform]);

  return (
    <>
      <Row label={label}>
        {split ? (
          SIDE_KEYS.map(([side, prefix]) => (
            <PrefixField key={side} prefix={prefix} value={sides[side]} onCommit={(value) => onSet(side, value)} />
          ))
        ) : (
          <NumberField value={sides.top} unit="px" onCommit={(value) => onSet("all", value)} />
        )}
        <button
          title={split ? "Same on all sides" : "Set each side"}
          onClick={() => { if (split) onSet("all", sides.top); setSplit((current) => !current); }}
          className={cn(
            "grid size-[26px] shrink-0 place-items-center rounded-md bg-field",
            split ? "text-ink" : "text-dim hover:text-ink",
          )}
        >
          <SquareDashed className="size-3.5" />
        </button>
      </Row>
    </>
  );
}

function AddRow({ items, revealed, onToggle }: {
  items: Array<{ key: string; label: string }>;
  revealed: Set<string>;
  onToggle: (key: string) => void;
}) {
  const remaining = items.filter((item) => !revealed.has(item.key));
  if (!remaining.length) return null;
  return (
    <div className="pt-[3px] pl-[102px] text-[11.5px] text-dimmer">
      <span className="text-dim">Add</span>{" "}
      {remaining.map((item, index) => (
        <span key={item.key}>
          {index > 0 && <span className="px-1">·</span>}
          <button className="hover:text-ink" onClick={() => onToggle(item.key)}>{item.label}</button>
        </span>
      ))}
    </div>
  );
}

const Group = ({ children }: { children: ReactNode }) => (
  <div className="flex flex-col gap-1 px-3 py-[9px]">{children}</div>
);
const Rule = () => <div className="h-px bg-edge" />;

const SIZE_MODES: Array<{ value: string; label: string }> = [
  { value: "hug", label: "Hug" },
  { value: "fixed", label: "Fixed" },
  { value: "fill", label: "Fill" },
];

const WEIGHTS: Array<[string, string]> = [
  ["300", "Light"], ["400", "Regular"], ["500", "Medium"],
  ["600", "Semibold"], ["700", "Bold"], ["800", "Extrabold"],
];

const POSITIONS: Array<{ value: string; label: string }> = [
  { value: "static", label: "Flow" },
  { value: "relative", label: "Relative" },
  { value: "absolute", label: "Absolute" },
];

const DISPLAYS: Array<[string, string]> = [
  ["block", "block"], ["flex", "flex"], ["inline-flex", "inline-flex"], ["grid", "grid"],
  ["inline-block", "inline-block"], ["inline", "inline"], ["none", "none"],
];

const OVERFLOWS: Array<[string, string]> = [
  ["visible", "Visible"], ["hidden", "Hidden"], ["auto", "Auto"], ["scroll", "Scroll"],
];

const CASES: Array<[string, string]> = [
  ["none", "As typed"], ["uppercase", "Uppercase"], ["lowercase", "Lowercase"], ["capitalize", "Capitalize"],
];

// ---------------- inspector ----------------

function Inspector({ selection, engine, revealed, onReveal }: {
  selection: ElementSelection;
  engine: DesignEngine | null;
  revealed: Set<string>;
  onReveal: (key: string) => void;
}) {
  const styles = selection.styles;
  const set = (property: string, value: string | null) => engine?.setElementStyle(property, value);
  const positioned = styles.position !== "static";

  const setSizeMode = (axis: "width" | "height", mode: SizeMode) => {
    if (mode === "hug") set(axis, null);
    else if (mode === "fill") set(axis, "100%");
    else set(axis, `${axis === "width" ? styles.width : styles.height}px`);
  };

  const setPosition = (value: string) => {
    if (value === "static") {
      for (const side of ["top", "right", "bottom", "left"]) set(side, null);
      set("position", null);
      return;
    }
    set("position", value);
  };

  const setSide = (prefix: "padding" | "margin") => (side: keyof BoxSides | "all", value: number) => {
    const px = `${Math.round(value)}px`;
    if (side === "all") {
      for (const key of ["top", "right", "bottom", "left"]) set(`${prefix}-${key}`, null);
      set(prefix, px);
      return;
    }
    set(`${prefix}-${side}`, px);
  };

  const showBorder = revealed.has("border") || styles.border !== "";
  const showShadow = revealed.has("shadow") || styles.boxShadow !== "";

  return (
    <aside className="absolute right-3 top-3 z-30 max-h-[calc(100vh-1.5rem)] w-[340px] overflow-auto rounded-[10px] border border-edge bg-panel">
      {selection.editableText && (
        <>
          <div className="flex flex-col gap-1 px-3 py-[9px]">
            <TextAreaField value={selection.text} onCommit={(value) => engine?.setElementText(value)} />
          </div>
          <Rule />
        </>
      )}

      <Group>
        <Row label="Width">
          <NumberField value={styles.width} unit="px" active={styles.widthMode === "fixed"} onCommit={(value) => set("width", `${Math.round(value)}px`)} />
          <Segmented value={styles.widthMode} options={SIZE_MODES} onChange={(mode) => setSizeMode("width", mode as SizeMode)} />
        </Row>
        <Row label="Height">
          <NumberField value={styles.height} unit="px" active={styles.heightMode === "fixed"} onCommit={(value) => set("height", `${Math.round(value)}px`)} />
          <Segmented value={styles.heightMode} options={SIZE_MODES} onChange={(mode) => setSizeMode("height", mode as SizeMode)} />
        </Row>
        {(revealed.has("minWidth") || styles.minWidth) && (
          <Row label="Min width"><TextFieldWell value={styles.minWidth} placeholder="none" onCommit={(value) => set("min-width", value || null)} /></Row>
        )}
        {(revealed.has("maxWidth") || styles.maxWidth) && (
          <Row label="Max width"><TextFieldWell value={styles.maxWidth} placeholder="none" onCommit={(value) => set("max-width", value || null)} /></Row>
        )}
        <AddRow
          items={[{ key: "minWidth", label: "min width" }, { key: "maxWidth", label: "max width" }]}
          revealed={new Set([...revealed, ...(styles.minWidth ? ["minWidth"] : []), ...(styles.maxWidth ? ["maxWidth"] : [])])}
          onToggle={onReveal}
        />
      </Group>
      <Rule />

      <Group>
        <Row label="Display">
          <SelectWell
            value={DISPLAYS.some(([option]) => option === styles.display) ? styles.display : "block"}
            options={DISPLAYS}
            onChange={(value) => set("display", value)}
          />
        </Row>
        <Row label="Position">
          <Segmented grow value={styles.position === "fixed" || styles.position === "sticky" ? "absolute" : styles.position} options={POSITIONS} onChange={setPosition} />
        </Row>
        {positioned && (
          <Row label="Offset">
            {SIDE_KEYS.map(([side, prefix]) => (
              <div key={side} className="flex h-[26px] min-w-0 flex-1 items-center gap-1 rounded-md bg-field pl-[7px] pr-[5px] text-[12.5px]">
                <span className="shrink-0 text-[10.5px] text-dimmer">{prefix}</span>
                <OffsetInput value={styles.offsets[side]} onCommit={(value) => set(side, value || null)} />
              </div>
            ))}
          </Row>
        )}
        <Row label="Overflow">
          <SelectWell value={["visible", "hidden", "auto", "scroll"].includes(styles.overflow) ? styles.overflow : "visible"} options={OVERFLOWS} onChange={(value) => set("overflow", value === "visible" ? null : value)} />
        </Row>
        <Row label="Opacity">
          <NumberField value={styles.opacity} unit="%" onCommit={(value) => set("opacity", String(Math.max(0, Math.min(100, value)) / 100))} />
        </Row>
      </Group>
      <Rule />

      <Group>
        <Row label="Font family"><TextFieldWell value={styles.fontFamily} onCommit={(value) => set("font-family", value || null)} /></Row>
        <Row label="Font size">
          <NumberField value={styles.fontSize} unit="px" onCommit={(value) => set("font-size", `${Math.round(value)}px`)} />
          <NumberField value={styles.lineHeight} unit="line" onCommit={(value) => set("line-height", `${Math.round(value)}px`)} />
        </Row>
        <Row label="Font weight">
          <SelectWell value={String(Number.parseInt(styles.fontWeight, 10) || 400)} options={WEIGHTS} onChange={(value) => set("font-weight", value)} />
        </Row>
        <Row label="Color">
          <ColourWell value={styles.color} present onChange={(value) => set("color", value)} />
        </Row>
        <Row label="Text align">
          <Segmented
            grow
            value={styles.textAlign}
            onChange={(value) => set("text-align", value)}
            options={[
              { value: "left", icon: <AlignLeft className="size-3.5" /> },
              { value: "center", icon: <AlignCenter className="size-3.5" /> },
              { value: "right", icon: <AlignRight className="size-3.5" /> },
              { value: "justify", icon: <AlignJustify className="size-3.5" /> },
            ]}
          />
        </Row>
        {(revealed.has("tracking") || styles.letterSpacing !== 0) && (
          <Row label="Letter spacing"><NumberField value={styles.letterSpacing} unit="px" onCommit={(value) => set("letter-spacing", `${value}px`)} /></Row>
        )}
        {(revealed.has("case") || styles.textTransform !== "none") && (
          <Row label="Text transform"><SelectWell value={styles.textTransform} options={CASES} onChange={(value) => set("text-transform", value)} /></Row>
        )}
        {(revealed.has("underline") || styles.textDecoration.includes("underline")) && (
          <Row label="Text decoration">
            <Segmented
              grow
              value={styles.textDecoration.includes("underline") ? "underline" : "none"}
              onChange={(value) => set("text-decoration", value === "underline" ? "underline" : "none")}
              options={[{ value: "none", label: "Off" }, { value: "underline", label: "On" }]}
            />
          </Row>
        )}
        <AddRow
          items={[{ key: "tracking", label: "letter spacing" }, { key: "case", label: "text transform" }, { key: "underline", label: "text decoration" }]}
          revealed={new Set([
            ...revealed,
            ...(styles.letterSpacing !== 0 ? ["tracking"] : []),
            ...(styles.textTransform !== "none" ? ["case"] : []),
            ...(styles.textDecoration.includes("underline") ? ["underline"] : []),
          ])}
          onToggle={onReveal}
        />
      </Group>
      <Rule />

      <Group>
        <Row label="Background">
          <ColourWell
            value={styles.backgroundColor}
            present={styles.hasBackground}
            onChange={(value) => set("background-color", value)}
            onClear={() => set("background-color", "transparent")}
          />
        </Row>
        <Row label="Border radius">
          <NumberField value={styles.borderRadius} unit="px" onCommit={(value) => set("border-radius", `${Math.round(value)}px`)} />
        </Row>
        {showBorder && (
          <Row label="Border">
            <TextFieldWell value={styles.border} placeholder="1px solid #000" onCommit={(value) => set("border", value || "none")} />
          </Row>
        )}
        {showShadow && (
          <Row label="Box shadow">
            <TextFieldWell value={styles.boxShadow} placeholder="0 4px 12px #0003" onCommit={(value) => set("box-shadow", value || "none")} />
          </Row>
        )}
        <AddRow
          items={[{ key: "border", label: "border" }, { key: "shadow", label: "box shadow" }]}
          revealed={new Set([...revealed, ...(showBorder ? ["border"] : []), ...(showShadow ? ["shadow"] : [])])}
          onToggle={onReveal}
        />
      </Group>
      <Rule />

      <Group>
        <SidesRow label="Padding" sides={styles.padding} onSet={setSide("padding")} />
        <SidesRow label="Margin" sides={styles.margin} onSet={setSide("margin")} />
      </Group>
    </aside>
  );
}

function OffsetInput({ value, onCommit }: { value: string; onCommit: (value: string) => void }) {
  const display = value === "auto" ? "" : String(Math.round(Number.parseFloat(value) || 0));
  const [draft, setDraft] = useState(display);
  useEffect(() => setDraft(display), [display]);
  return (
    <input
      value={draft}
      placeholder="auto"
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        const trimmed = draft.trim();
        if (!trimmed) { onCommit(""); return; }
        const parsed = Number.parseFloat(trimmed);
        onCommit(Number.isFinite(parsed) ? `${Math.round(parsed)}px` : "");
      }}
      onKeyDown={(event) => {
        stopKeys(event);
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") { setDraft(display); event.currentTarget.blur(); }
      }}
      className="min-w-0 flex-1 bg-transparent tabular-nums text-ink outline-none placeholder:text-dimmer"
    />
  );
}

// ---------------- editor ----------------

const EMPTY_SNAPSHOT: EngineSnapshot = {
  zoom: 1, selectedId: null, canUndo: false, canRedo: false,
  layers: [], elementSelection: null, saveState: "saved", saveError: null,
};

export default function EditorView({ designs }: { designs: DesignSummary[] }) {
  const queryClient = useQueryClient();
  const designId = useUI((state) => state.designId);
  const setDesignId = useUI((state) => state.setDesignId);
  const setView = useUI((state) => state.setView);
  const [engine, setEngine] = useState<DesignEngine | null>(null);
  const [snapshot, setSnapshot] = useState<EngineSnapshot>(EMPTY_SNAPSHOT);
  const [newOpen, setNewOpen] = useState(false);
  const [showLayers, setShowLayers] = useState(true);
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const selectionKey = snapshot.elementSelection ? `${snapshot.elementSelection.boardId}|${snapshot.elementSelection.key}` : null;
  useEffect(() => { setRevealed(new Set()); }, [selectionKey]);
  const current = designs.find((design) => design.id === designId) ?? null;
  const live = designs.filter((design) => !design.archived).sort((a, b) => a.order - b.order);

  if (!current) return <div className="grid h-full place-items-center text-dim">Choose a design to open.</div>;

  const create = async (name: string) => {
    const result = await createDesign(name);
    await queryClient.invalidateQueries({ queryKey: ["registry"] });
    setDesignId(result.design.id);
  };

  return (
    <div className="relative h-full overflow-hidden bg-canvas">
      <header className="designer-toolbar absolute left-3 top-3 z-20 flex h-9 w-max max-w-[calc(100vw-1.5rem)] items-center gap-1.5 rounded-[10px] border border-edge bg-panel/95 px-1.5 backdrop-blur">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button className="dropdown-trigger designer-toolbar-design flex h-7 max-w-[190px] min-w-0 items-center gap-1.5 rounded-md px-2 text-[12.5px] hover:bg-panel2"><span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: current.color }} /><span className="truncate">{current.name}</span><ChevronDown className="size-3.5 shrink-0 text-dim" /></button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {live.map((design) => <DropdownMenuItem key={design.id} onSelect={() => setDesignId(design.id)}><span className="size-2 rounded-full" style={{ backgroundColor: design.color }} />{design.name}{design.id === current.id && <span className="ml-auto text-accent">✓</span>}</DropdownMenuItem>)}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setView("home")}>All designs...</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setView("archive")}><Archive className="size-3.5" /> Open archive...</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setNewOpen(true)}><Plus className="size-3.5" /> New design...</DropdownMenuItem>
          </DropdownMenuContent>
         </DropdownMenu>
        <Separator />
        <ToolbarIcon
          className={cn("designer-toolbar-icon", showLayers && "bg-panel2 text-ink")}
          label={showLayers ? "Hide layers" : "Show layers"}
          onClick={() => setShowLayers((visible) => !visible)}
        ><Layers /></ToolbarIcon>
         <Separator />
        <ToolbarIcon className="designer-toolbar-icon designer-toolbar-note" label="New sticky note" disabled={!engine} onClick={() => engine?.addNote()}><StickyNote /></ToolbarIcon>
        <Separator />
        <ToolbarIcon className="designer-toolbar-icon" label="Undo" disabled={!snapshot.canUndo} onClick={() => engine?.undo()}><Undo2 /></ToolbarIcon>
        <ToolbarIcon className="designer-toolbar-icon" label="Redo" disabled={!snapshot.canRedo} onClick={() => engine?.redo()}><Redo2 /></ToolbarIcon>
        <Separator />
        <ToolbarIcon className="designer-toolbar-icon designer-toolbar-zoomout" label="Zoom out" disabled={!engine} onClick={() => engine?.zoomOut()}><ZoomOut /></ToolbarIcon>
        <span className="designer-toolbar-zoom w-10 shrink-0 text-center text-[11px] tabular-nums text-dim">{Math.round(snapshot.zoom * 100)}%</span>
        <ToolbarIcon className="designer-toolbar-icon" label="Zoom in" disabled={!engine} onClick={() => engine?.zoomIn()}><ZoomIn /></ToolbarIcon>
        <ToolbarIcon className="designer-toolbar-icon designer-toolbar-fit" label="Fit to screen" disabled={!engine} onClick={() => engine?.fit()}><Maximize /></ToolbarIcon>
      </header>
      {snapshot.saveState === "error" && (
        <div className="absolute left-1/2 top-3 z-40 flex max-w-[min(420px,calc(100vw-1.5rem))] -translate-x-1/2 items-center gap-2 rounded-[10px] border border-banner-edge bg-banner-bg px-3 py-2 text-[11px] text-banner-ink shadow-lg">
          <span className="min-w-0 flex-1">{snapshot.saveError ?? "Could not save design"}</span>
          <Button variant="ghost" size="sm" className="shrink-0 text-banner-ink" onClick={() => engine?.retrySave()}>Retry</Button>
          <Button variant="ghost" size="sm" className="shrink-0 text-banner-ink" onClick={() => engine?.reloadFromServer()}>Reload</Button>
        </div>
      )}
      <DesignView designId={current.id} onEngine={setEngine} onSnapshot={setSnapshot} />
      {showLayers && (
        <LayersPanel layers={snapshot.layers} selectedId={snapshot.selectedId} selection={snapshot.elementSelection} engine={engine} />
      )}
      {snapshot.elementSelection && (
        <Inspector
          selection={snapshot.elementSelection}
          engine={engine}
          revealed={revealed}
          onReveal={(key) => setRevealed((current) => new Set(current).add(key))}
        />
      )}
      <PromptDialog open={newOpen} onOpenChange={setNewOpen} title="New design" placeholder="Design name" confirmLabel="Create" onSubmit={(name) => { void create(name); }} />
    </div>
  );
}
