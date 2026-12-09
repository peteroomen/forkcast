"use client";

import { useEffect, useState } from "react";
import { ArrowUpDown } from "lucide-react";
import { AisleOrderSheet } from "@/components/AisleOrderSheet";
import { SECTION_LABEL, aisleSequence } from "@/lib/sections";

/** Settings card: the household's aisle order, with the sheet to change it. */
export function ShoppingSettings({ aisleOrder }: { aisleOrder: string[] | null }) {
  const [order, setOrder] = useState(aisleOrder);
  useEffect(() => setOrder(aisleOrder), [aisleOrder]);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <section className="card space-y-3 p-4">
      <h2 className="font-display text-lg font-semibold">Shopping</h2>
      <div>
        <span className="label">Aisle order</span>
        <p className="text-[13px] text-muted">The shopping list follows this order. One order for every shop{order ? "" : " (the default for now)"}.</p>
        <ol className="mt-2 flex flex-wrap gap-1.5 text-[13px]" aria-label="Aisle order">
          {aisleSequence(order).map((id, i) => (
            <li key={id} className="rounded-full bg-surface-2 px-2.5 py-1">
              <span className="text-muted tabular-nums">{i + 1}.</span> {SECTION_LABEL[id] ?? id}
            </li>
          ))}
        </ol>
      </div>
      {error && <p className="text-[13px] text-accent">{error}</p>}
      <button className="btn-ghost w-full" onClick={() => { setError(null); setOpen(true); }}>
        <ArrowUpDown className="size-4" /> Change aisle order
      </button>
      {open && (
        <AisleOrderSheet
          order={order}
          onChange={(next, err) => { setOrder(next); setError(err ?? null); }}
          onClose={() => setOpen(false)}
        />
      )}
    </section>
  );
}
