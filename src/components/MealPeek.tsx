"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { BookOpen, Brain, ChevronDown, ExternalLink, Loader2, Pencil, Repeat, Timer, Utensils, X } from "lucide-react";
import type { MealDetail } from "@/lib/data";
import { formatIngredient, scaleQuantity } from "@/lib/ingredients";
import { SECTION_LABEL } from "@/lib/sections";
import { useBackToClose } from "@/lib/use-back-to-close";
import { EffortTag } from "./bits";
import { MealQuickEdit } from "./MealQuickEdit";
import { getMealPeek } from "@/app/(app)/library/actions";

/**
 * A meal at a glance, over the page you're on (plan or shopping list):
 * ingredients for the planned version, notes, method and recipe link, with
 * actions to swap it, edit it, log it or open the full page. Back closes it.
 */
export function MealPeek({
  mealId, variationId = null, onClose, onSwap, onLog,
}: {
  mealId: string;
  variationId?: string | null;
  onClose: () => void;
  /** Plan only: swap this night's meal. */
  onSwap?: () => void;
  /** Plan only, tonight or earlier: "We had this". */
  onLog?: () => void;
}) {
  useBackToClose(onClose);
  const [data, setData] = useState<{ detail: MealDetail; servings: number } | null>(null);
  const [missing, setMissing] = useState(false);
  const [variation, setVariation] = useState<string | null>(variationId);
  const [showMethod, setShowMethod] = useState(false);
  const [editing, setEditing] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    getMealPeek(mealId).then((d) => {
      if (!live) return;
      if (!d) return setMissing(true);
      setData(d);
      setVariation((v) => v ?? d.detail.variations[0]?.id ?? null);
    });
    return () => {
      live = false;
    };
  }, [mealId, reload]);

  const meal = data?.detail.meal;
  const shown = useMemo(
    () => (data ? data.detail.ingredients.filter((i) => i.variation_id === null || i.variation_id === variation) : []),
    [data, variation],
  );
  const groups = useMemo(() => {
    const m = new Map<string, typeof shown>();
    for (const i of shown) m.set(i.section, [...(m.get(i.section) ?? []), i]);
    return [...m.entries()];
  }, [shown]);
  const v = data?.detail.variations.find((x) => x.id === variation) ?? null;
  const method = v?.method ?? meal?.method ?? null;
  const notes = [meal?.notes, v?.notes].filter(Boolean) as string[];
  const scaleFrom = meal?.servings && data && meal.servings < data.servings ? meal.servings : null;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" onClick={onClose}>
      <div
        className="flex max-h-[92dvh] w-full max-w-lg flex-col rounded-t-3xl bg-surface pb-[env(safe-area-inset-bottom)] sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label={meal?.name ?? "Meal"}
      >
        <div className="flex items-start justify-between gap-3 p-4 pb-2">
          <div className="min-w-0">
            {meal && (
              <p className="flex items-center gap-1.5 text-[13px] text-muted">
                {meal.kind === "recipe" ? <BookOpen className="size-3.5" /> : <Brain className="size-3.5" />}
                {meal.kind === "recipe" ? "Recipe" : "From my head"}
                <span>·</span>
                <EffortTag effort={meal.effort} minutes={meal.total_minutes} />
              </p>
            )}
            <h2 className="font-display text-2xl leading-tight font-semibold">{meal?.name ?? (missing ? "Meal not found" : "Loading…")}</h2>
          </div>
          <button onClick={onClose} className="-mr-1 p-1 text-muted" aria-label="Close"><X className="size-5" /></button>
        </div>

        {!data || !meal ? (
          <div className="grid place-items-center p-10 text-muted">{missing ? <p>This meal has been removed.</p> : <Loader2 className="size-6 animate-spin" />}</div>
        ) : (
          <>
            <div className="space-y-4 overflow-y-auto px-4 pb-4">
              {meal.prep_note && (
                <p className="flex items-start gap-2 rounded-xl bg-warn-soft p-2.5 text-[14px] text-warn">
                  <Timer className="mt-0.5 size-4 shrink-0" /> <span><strong>Prep ahead:</strong> {meal.prep_note}</span>
                </p>
              )}

              {data.detail.variations.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {data.detail.variations.map((x) => (
                    <button key={x.id} className="chip py-1" data-on={x.id === variation} onClick={() => setVariation(x.id)}>{x.name}</button>
                  ))}
                </div>
              )}

              <section>
                <h3 className="flex items-baseline justify-between font-display text-lg font-semibold">
                  Ingredients
                  {scaleFrom && <span className="font-sans text-[12px] font-normal text-muted">for {data.servings} (recipe: {scaleFrom})</span>}
                </h3>
                {shown.length === 0 ? (
                  <button className="mt-1 text-[14px] text-warn underline" onClick={() => setEditing(true)}>No ingredients yet: add them</button>
                ) : (
                  <div className="mt-1 space-y-2">
                    {groups.map(([section, list]) => (
                      <div key={section}>
                        <p className="text-[11px] font-semibold tracking-wide text-muted uppercase">{SECTION_LABEL[section] ?? section}</p>
                        <ul className="text-[15px]">
                          {list.map((i) => (
                            <li key={i.id}>
                              {formatIngredient({ ...i, quantity: scaleFrom ? scaleQuantity(i.quantity, scaleFrom, data.servings, i.unit) : i.quantity })}
                              {i.optional && <span className="text-muted"> (optional)</span>}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {notes.length > 0 && (
                <section>
                  <h3 className="font-display text-lg font-semibold">Notes</h3>
                  {notes.map((n, i) => <p key={i} className="mt-1 text-[15px] whitespace-pre-line">{n}</p>)}
                </section>
              )}

              {method && (
                <section>
                  <button className="flex w-full items-center justify-between font-display text-lg font-semibold" onClick={() => setShowMethod(!showMethod)}>
                    Method <ChevronDown className={`size-4 transition ${showMethod ? "rotate-180" : ""}`} />
                  </button>
                  <p className={`mt-1 text-[15px] whitespace-pre-line ${showMethod ? "" : "line-clamp-3 text-muted"}`}>{method}</p>
                </section>
              )}

              {meal.source_url && (
                <a href={meal.source_url} target="_blank" rel="noreferrer" className="btn-ghost w-full justify-between">
                  <span className="truncate">Recipe on {meal.source_name ?? new URL(meal.source_url).hostname}</span>
                  <ExternalLink className="size-4 shrink-0" />
                </a>
              )}

              <Link href={`/library/${meal.id}`} className="block text-center text-[13px] text-muted underline">Open the full meal page</Link>
            </div>

            <div className="flex gap-2 border-t border-line p-3">
              <button className="btn-ghost flex-1" onClick={() => setEditing(true)}><Pencil className="size-4" /> Edit</button>
              {onSwap && <button className="btn-ghost flex-1" onClick={onSwap}><Repeat className="size-4" /> Swap</button>}
              {onLog && <button className="btn-primary flex-1" onClick={onLog}><Utensils className="size-4" /> We had this</button>}
            </div>
          </>
        )}
      </div>
      {editing && (
        <div onClick={(e) => e.stopPropagation()}>
          <MealQuickEdit mealId={mealId} focusIngredients={shown.length === 0} onClose={() => setEditing(false)} onSaved={() => setReload((x) => x + 1)} />
        </div>
      )}
    </div>
  );
}
