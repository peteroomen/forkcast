"use client";

import { useState, useTransition } from "react";
import { Loader2, Pencil, Plus, X } from "lucide-react";
import { BackLink } from "@/components/BackLink";
import { SECTIONS } from "@/lib/sections";
import { lotLabel, type StockLot } from "@/lib/stock";
import { addStock, editStock, removeStock, stillGood } from "./actions";

type Run = (fn: () => Promise<{ ok: boolean; error?: string }>, done?: () => void) => void;

export function StockEditor({ lots, today }: { lots: StockLot[]; today: string }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState("");

  const run: Run = (fn, done) => {
    setError(null);
    start(async () => {
      const res = await fn();
      if (res.ok) done?.();
      else setError(res.error ?? "Couldn't save");
    });
  };

  const old = lots.filter((l) => l.check_on !== null && l.check_on < today);
  const good = lots.filter((l) => !old.includes(l));
  const groups = SECTIONS.map((s) => ({ ...s, lots: good.filter((l) => l.section === s.id) })).filter((g) => g.lots.length);

  return (
    <div className="mx-auto max-w-2xl">
      <BackLink fallback="/list" />
      <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight">In the house</h1>
      <p className="mt-1 text-[14px] text-muted">What you already have, so plans and lists can use it. Roughly right is fine.</p>

      <form
        className="mt-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) run(() => addStock(text), () => setText(""));
        }}
      >
        <label className="label" htmlFor="stock-add">Add things, one per line</label>
        <textarea id="stock-add" className="input" rows={text.includes("\n") ? 6 : 2} placeholder={"1.4 kg beef mince\n2 tins tomatoes"} value={text} onChange={(e) => setText(e.target.value)} />
        <button className="btn-primary mt-2 w-full sm:w-auto" disabled={pending || !text.trim()}>
          {pending ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />} Add
        </button>
      </form>
      {error && <p role="alert" className="mt-3 rounded-xl bg-accent-soft p-3 text-[14px] text-accent">{error}</p>}

      {lots.length === 0 && <p className="mt-8 text-center text-[14px] text-muted">Nothing here yet.</p>}

      {old.length > 0 && (
        <section className="card mt-5 p-4">
          <h2 className="text-[16px] font-semibold">Still got these?</h2>
          <p className="text-[13px] text-muted">Probably used or past their best by now.</p>
          <ul className="mt-2 divide-y divide-line">
            {old.map((l) => (
              <li key={l.id} className="flex items-center justify-between gap-3 py-2">
                <span className="min-w-0 text-[15px] font-medium">{l.name} <span className="font-normal text-muted">· {lotLabel(l)}</span></span>
                <span className="flex shrink-0 gap-1">
                  <button className="chip text-ink" disabled={pending} onClick={() => run(() => stillGood(l.id))}>Still good</button>
                  <button className="chip text-ink" disabled={pending} onClick={() => run(() => removeStock(l.id))}>Gone</button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {groups.map((g) => (
        <section key={g.id} className="mt-5">
          <h2 className="text-[12px] font-semibold tracking-wide text-muted uppercase">{g.label}</h2>
          <ul className="divide-y divide-line">{g.lots.map((l) => <LotRow key={l.id} lot={l} pending={pending} run={run} />)}</ul>
        </section>
      ))}
    </div>
  );
}

/** Editable text that parses back to the same lot. */
function lotText(l: StockLot): string {
  if (l.amount !== null) return `${l.amount}${l.unit === "count" ? "" : ` ${l.unit}`} ${l.name}`;
  return l.packs !== null ? `${l.packs} pkt ${l.name}` : l.name;
}

function LotRow({ lot, pending, run }: { lot: StockLot; pending: boolean; run: Run }) {
  const [text, setText] = useState<string | null>(null);
  if (text !== null)
    return (
      <li>
        <form className="flex gap-2 py-2" onSubmit={(e) => { e.preventDefault(); run(() => editStock(lot.id, text), () => setText(null)); }}>
          <input className="input py-2" autoFocus aria-label={`How much ${lot.name}`} value={text} onChange={(e) => setText(e.target.value)} />
          <button className="btn-primary shrink-0 px-3 py-2" disabled={pending || !text.trim()}>Save</button>
          <button type="button" className="btn-ghost shrink-0 px-3 py-2" onClick={() => setText(null)}>Cancel</button>
        </form>
      </li>
    );
  return (
    <li className="flex items-center gap-1 py-1">
      <span className="min-w-0 flex-1 text-[16px] font-medium">{lot.name} <span className="font-normal text-muted">· {lotLabel(lot)}</span></span>
      <button className="p-2.5 text-muted hover:text-ink" aria-label={`Change ${lot.name}`} onClick={() => setText(lotText(lot))}><Pencil className="size-4" /></button>
      <button className="p-2.5 text-muted hover:text-accent" aria-label={`Used up ${lot.name}`} disabled={pending} onClick={() => run(() => removeStock(lot.id))}><X className="size-4" /></button>
    </li>
  );
}
