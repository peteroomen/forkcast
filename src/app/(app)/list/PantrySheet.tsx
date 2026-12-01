"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, X } from "lucide-react";
import type { PantryData } from "@/lib/pantry-data";
import { useBackToClose } from "@/lib/use-back-to-close";
import { loadPantry } from "./actions";
import { PantryEditor } from "./pantry/PantryEditor";
import { IngredientReview } from "./pantry/IngredientReview";

/** Pantry over the shopping list: tiers and ingredients to check. Back closes it. */
export function PantrySheet({ onClose }: { onClose: () => void }) {
  useBackToClose(onClose);
  const [data, setData] = useState<PantryData | null>(null);
  const reload = useCallback(() => {
    loadPantry().then(setData);
  }, []);
  useEffect(reload, [reload]);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" onClick={onClose}>
      <div
        className="flex max-h-[92dvh] w-full max-w-2xl flex-col rounded-t-3xl bg-bg pb-[env(safe-area-inset-bottom)] sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Pantry"
      >
        <div className="flex items-start justify-between gap-3 p-4 pb-2">
          <div>
            <h2 className="font-display text-2xl font-semibold">Pantry</h2>
            <p className="text-[13px] text-muted">So the list only shows what you actually need to buy.</p>
          </div>
          <button onClick={onClose} className="-mr-1 p-1 text-muted" aria-label="Close"><X className="size-5" /></button>
        </div>
        <div className="overflow-y-auto px-4 pb-4">
          {!data ? (
            <div className="grid place-items-center p-10 text-muted"><Loader2 className="size-6 animate-spin" /></div>
          ) : (
            <PantryEditor
              embedded
              items={data.items}
              onChanged={reload}
              review={<IngredientReview groups={data.groups} dictionary={data.dictionary} onChanged={reload} />}
            />
          )}
        </div>
      </div>
    </div>
  );
}
