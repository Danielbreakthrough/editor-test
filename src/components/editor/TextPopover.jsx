"use client";

import { useEffect, useRef, useState } from "react";
import { AlignCenter, AlignLeft, AlignRight, Bold, Check, Italic, Minus, Plus, Trash2, X } from "lucide-react";

const SWATCHES = ["#111827", "#c0392b", "#1c6e5c", "#2563eb", "#b45309", "#7c3aed", "#ffffff"];

const iconButton =
  "flex size-9 items-center justify-center rounded-xl border border-border bg-card text-sm font-semibold transition-colors hover:bg-muted";

const KIND_LABEL = { line: "Line", cell: "Table cell", block: "Paragraph", free: "New text" };

/**
 * The little editor that appears next to whatever you clicked.
 * `value` = { text, style:{size,color,bold,italic,align}, kind, canParagraph }
 */
export default function TextPopover({ value, busy, onApply, onClear, onCancel, onParagraph, narrow, anchor }) {
  const [text, setText] = useState(value.text);
  const [style, setStyle] = useState({ align: "left", ...value.style });
  const [alignTouched, setAlignTouched] = useState(false);
  const inputRef = useRef(null);

  useEffect(() => {
    setText(value.text);
    setStyle({ align: "left", ...value.style });
    setAlignTouched(false);
    const id = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [value]);

  const multiline = value.kind !== "line";

  function submit() {
    if (!busy) onApply({ text, style, alignTouched });
  }

  function onKeyDown(event) {
    if (event.key === "Escape") onCancel();
    if (event.key === "Enter" && (!multiline || event.metaKey || event.ctrlKey || !event.shiftKey)) {
      event.preventDefault();
      submit();
    }
  }

  const position = narrow
    ? "fixed inset-x-2 bottom-2 z-40"
    : "absolute z-30 w-[22rem]";

  return (
    <div
      className={`${position} rounded-3xl border border-border bg-card p-4 shadow-lift`}
      style={narrow ? undefined : { left: anchor.left, top: anchor.top }}
      onPointerDown={(e) => e.stopPropagation()}
      role="dialog"
      aria-label="Edit text"
    >
      <div className="mb-2 flex items-center justify-between">
        <span className="text-xs font-bold uppercase tracking-[0.14em] text-primary">{KIND_LABEL[value.kind]}</span>
        <button className="text-muted-foreground hover:text-foreground" onClick={onCancel} aria-label="Close">
          <X className="size-4" />
        </button>
      </div>

      {value.canParagraph && (
        <button
          type="button"
          className="mb-2 w-full rounded-xl border border-primary/30 bg-primary-soft px-3 py-2 text-left text-sm font-semibold text-primary hover:border-primary/60"
          onClick={onParagraph}
        >
          Edit all {value.paragraphLines} lines together
        </button>
      )}

      <textarea
        ref={inputRef}
        value={text}
        rows={multiline ? 3 : 1}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder="Type here…"
        className="w-full resize-y rounded-xl border border-input bg-background px-3 py-2 text-sm outline-none focus:border-primary"
      />
      <p className="mt-1 text-xs text-muted-foreground">
        Enter to apply{multiline ? " · Shift+Enter for a new line" : ""} · Esc to cancel
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1" aria-label="Font size">
          <button className={iconButton} onClick={() => setStyle((s) => ({ ...s, size: Math.max(4, +(s.size - 1).toFixed(1)) }))} aria-label="Smaller">
            <Minus className="size-4" />
          </button>
          <input
            type="number"
            min="4"
            max="200"
            step="0.5"
            value={style.size}
            onChange={(e) => setStyle((s) => ({ ...s, size: Number(e.target.value) || s.size }))}
            className="h-9 w-16 rounded-xl border border-input bg-background text-center text-sm"
            aria-label="Font size in points"
          />
          <button className={iconButton} onClick={() => setStyle((s) => ({ ...s, size: Math.min(200, +(s.size + 1).toFixed(1)) }))} aria-label="Larger">
            <Plus className="size-4" />
          </button>
        </div>

        <button className={`${iconButton} ${style.bold ? "border-primary bg-primary-soft text-primary" : ""}`} onClick={() => setStyle((s) => ({ ...s, bold: !s.bold }))} aria-pressed={style.bold} aria-label="Bold">
          <Bold className="size-4" />
        </button>
        <button className={`${iconButton} ${style.italic ? "border-primary bg-primary-soft text-primary" : ""}`} onClick={() => setStyle((s) => ({ ...s, italic: !s.italic }))} aria-pressed={style.italic} aria-label="Italic">
          <Italic className="size-4" />
        </button>

        {[
          ["left", AlignLeft],
          ["center", AlignCenter],
          ["right", AlignRight],
        ].map(([name, Icon]) => (
          <button
            key={name}
            className={`${iconButton} ${style.align === name && alignTouched ? "border-primary bg-primary-soft text-primary" : ""}`}
            onClick={() => {
              setStyle((s) => ({ ...s, align: name }));
              setAlignTouched(true);
            }}
            aria-label={`Align ${name}`}
          >
            <Icon className="size-4" />
          </button>
        ))}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-1.5" aria-label="Text colour">
        {SWATCHES.map((hex) => (
          <button
            key={hex}
            onClick={() => setStyle((s) => ({ ...s, color: hex }))}
            aria-label={`Colour ${hex}`}
            className={`size-6 rounded-full border ${style.color?.toLowerCase() === hex ? "ring-2 ring-primary ring-offset-1" : "border-border"}`}
            style={{ backgroundColor: hex }}
          />
        ))}
        <input
          type="color"
          value={/^#[0-9a-f]{6}$/i.test(style.color || "") ? style.color : "#111827"}
          onChange={(e) => setStyle((s) => ({ ...s, color: e.target.value }))}
          className="size-7 cursor-pointer rounded-lg border border-border bg-transparent p-0.5"
          aria-label="Custom colour"
        />
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button className="primary-button flex-1" onClick={submit} disabled={busy}>
          <Check className="size-4" /> Apply
        </button>
        {value.kind !== "free" && (
          <button className="tool-card" onClick={onClear} disabled={busy} title="Remove this text and leave the space empty">
            <Trash2 className="size-4" /> Clear
          </button>
        )}
      </div>

    </div>
  );
}
