"use client";

import { useMemo, useState } from "react";
import { ClipboardPaste, Plus, X } from "lucide-react";
import { SECTIONS, SECTION_LABEL } from "@/lib/sections";
import { fromText, parseIngredient, type EditableIngredient } from "@/lib/ingredients";
import { buildIndex, matchIngredient, type DictEntry } from "@/lib/normalise";

export type Row = EditableIngredient & { key: string; auto: boolean };

let keySeq = 0;
export const newKey = () => `k${++keySeq}`;
export const toRows = (list: { text: string; section?: string; optional?: boolean }[]): Row[] =>
  list.map((i) => ({ text: i.text, section: i.section ?? "other", optional: i.optional ?? false, key: newKey(), auto: false }));

/**
 * Ingredient lines: one input per line plus "paste a list". With the household
 * dictionary, each line shows what it will be bought as ("→ Garlic"), and new
 * lines are filed in that item's section.
 */
export function IngredientEditor({ rows, onChange, dictionary }: { rows: Row[]; onChange: (rows: Row[]) => void; dictionary?: DictEntry[] }) {
  const [pasting, setPasting] = useState(false);
  const [paste, setPaste] = useState("");
  const index = useMemo(() => (dictionary?.length ? buildIndex(dictionary) : null), [dictionary]);

  const match = (text: string) => {
    if (!index || !text.trim()) return null;
    const p = parseIngredient(text);
    return matchIngredient(p.name || text, index, p.quantity, p.unit);
  };
  const sectionFor = (text: string) => {
    const m = match(text);
    return m?.entry && m.confidence === "auto" ? m.entry.section : fromText(text).section;
  };

  const update = (key: string, patch: Partial<Row>) => onChange(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const add = () => onChange([...rows, { key: newKey(), text: "", section: "other", optional: false, auto: true }]);

  function addPasted() {
    const lines = paste.split(/\n/).map((l) => l.trim()).filter(Boolean);
    onChange([...rows.filter((r) => r.text.trim()), ...lines.map((l) => ({ ...fromText(l), section: sectionFor(l), key: newKey(), auto: false }))]);
    setPaste("");
    setPasting(false);
  }

  return (
    <div className="space-y-2">
      {rows.map((r) => {
        const m = match(r.text);
        // Recognised lines take their section from the dictionary; only ask for unknown ones.
        const recognised = !!(m?.entry && m.confidence === "auto");
        return (
          <div key={r.key}>
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 sm:flex-nowrap">
              <input
                className="input min-w-0 flex-1 basis-[calc(100%-2.5rem)] py-2 sm:basis-auto"
                value={r.text}
                placeholder="e.g. 2 cloves garlic, crushed"
                onChange={(e) => update(r.key, { text: e.target.value })}
                onBlur={(e) => {
                  if (r.auto && e.target.value.trim()) update(r.key, { section: sectionFor(e.target.value), auto: false });
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    if (r.auto && r.text.trim()) update(r.key, { section: sectionFor(r.text), auto: false });
                    add();
                  }
                }}
                autoFocus={r.auto && !r.text}
              />
              {!recognised && <select
                className="order-last -mt-0.5 ml-2 shrink-0 bg-transparent text-[12px] text-muted sm:order-none sm:m-0 sm:w-[8.5rem] sm:rounded-xl sm:border sm:border-line sm:bg-surface sm:px-2 sm:py-2 sm:text-[13px]"
                value={r.section}
                onChange={(e) => update(r.key, { section: e.target.value, auto: false })}
                aria-label="Shopping section"
              >
                {SECTIONS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
              </select>}
              <button className="p-1.5 text-muted hover:text-accent" onClick={() => onChange(rows.filter((x) => x.key !== r.key))} aria-label="Remove ingredient">
                <X className="size-4" />
              </button>
            </div>
            {index && r.text.trim() && (
              <p className={`mt-0.5 ml-1 text-[12px] ${m?.entry && m.confidence === "auto" ? "text-brand" : "text-warn"}`}>
                {m?.entry
                  ? m.confidence === "auto"
                    ? `→ ${m.entry.name} · ${SECTION_LABEL[m.entry.section] ?? m.entry.section}`
                    : `→ ${m.entry.name}? (you'll be asked to check this in Pantry)`
                  : "New to Forkcast: you'll be asked what this is in Pantry"}
              </p>
            )}
          </div>
        );
      })}

      {pasting ? (
        <div className="space-y-2">
          <textarea
            className="input min-h-32 font-mono text-[13px]"
            placeholder={"Paste a list, one per line:\n500g beef mince\n1 onion, diced\n2 cloves garlic"}
            value={paste}
            onChange={(e) => setPaste(e.target.value)}
            autoFocus
          />
          <div className="flex gap-2">
            <button className="btn-primary flex-1 py-2" onClick={addPasted} disabled={!paste.trim()}>Add these</button>
            <button className="btn-ghost py-2" onClick={() => setPasting(false)}>Cancel</button>
          </div>
        </div>
      ) : (
        <div className="flex gap-2">
          <button className="btn-ghost flex-1 py-2 text-[14px]" onClick={add}>
            <Plus className="size-4" /> Ingredient
          </button>
          <button className="btn-ghost flex-1 py-2 text-[14px]" onClick={() => setPasting(true)}>
            <ClipboardPaste className="size-4" /> Paste a list
          </button>
        </div>
      )}
    </div>
  );
}
