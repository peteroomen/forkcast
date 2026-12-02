"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, Loader2, Utensils, X } from "lucide-react";
import type { MealDetail } from "@/lib/data";
import { formatIngredient, scaleQuantity } from "@/lib/ingredients";
import { methodSteps } from "@/lib/tonight";
import { useBackToClose } from "@/lib/use-back-to-close";
import { getMealPeek } from "@/app/(app)/library/actions";
import { METHOD_LABEL } from "./MealKind";

/**
 * Cooking, full screen: ingredients to tick off and the method a step at a
 * time, in big type. The screen stays on while it's open. Back closes it.
 */
export function CookMode({
  mealId, variationId = null, onClose, onDone,
}: {
  mealId: string;
  variationId?: string | null;
  onClose: () => void;
  /** "We had this": log the dinner. */
  onDone?: () => void;
}) {
  useBackToClose(onClose);
  const [data, setData] = useState<{ detail: MealDetail; servings: number } | null>(null);
  const [got, setGot] = useState<Set<string>>(new Set());
  const [step, setStep] = useState(0);
  const [awake, setAwake] = useState(false);

  useEffect(() => {
    let live = true;
    getMealPeek(mealId).then((d) => live && setData(d));
    return () => {
      live = false;
    };
  }, [mealId]);

  // Keep the screen on (where the browser allows it), and again after switching apps.
  useEffect(() => {
    type Lock = { release: () => Promise<void> };
    const wl = (navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<Lock> } }).wakeLock;
    if (!wl) return;
    let lock: Lock | null = null;
    let closed = false;
    const take = () =>
      wl.request("screen").then(
        (l) => (closed ? void l.release() : ((lock = l), setAwake(true))),
        () => setAwake(false),
      );
    const onVisible = () => document.visibilityState === "visible" && take();
    take();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      closed = true;
      document.removeEventListener("visibilitychange", onVisible);
      lock?.release().catch(() => {});
    };
  }, []);

  const meal = data?.detail.meal;
  const variation = data?.detail.variations.find((v) => v.id === variationId) ?? null;
  const ingredients = useMemo(
    () => (data ? data.detail.ingredients.filter((i) => i.variation_id === null || i.variation_id === variationId) : []),
    [data, variationId],
  );
  const steps = useMemo(() => methodSteps(variation?.method ?? meal?.method ?? null), [variation, meal]);
  const notes = [meal?.notes, variation?.notes].filter(Boolean) as string[];
  const scaleFrom = meal?.servings && data && meal.servings < data.servings ? meal.servings : null;
  const toggle = (id: string) => setGot((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  });

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-bg" role="dialog" aria-label="Cook mode">
      <header className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-line bg-bg/95 px-4 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-3 backdrop-blur">
        <div className="min-w-0">
          <p className="text-[13px] text-muted">{awake ? "Cooking · screen stays on" : "Cooking"}</p>
          <h2 className="truncate font-display text-2xl font-semibold">
            {meal?.name ?? "Loading…"}
            {variation && <span className="text-muted"> · {variation.name}</span>}
          </h2>
        </div>
        <button onClick={onClose} className="-mr-1 p-1.5 text-muted" aria-label="Close cook mode"><X className="size-6" /></button>
      </header>

      {!data || !meal ? (
        <div className="grid place-items-center p-16 text-muted"><Loader2 className="size-7 animate-spin" /></div>
      ) : (
        <div className="mx-auto max-w-2xl space-y-6 px-4 pt-4 pb-32">
          {ingredients.length > 0 && (
            <section>
              <h3 className="flex items-baseline justify-between font-display text-xl font-semibold">
                Ingredients
                <span className="font-sans text-[13px] font-normal text-muted">
                  {scaleFrom ? `for ${data.servings} (recipe: ${scaleFrom})` : "tap when it's out"}
                </span>
              </h3>
              <ul className="mt-2 divide-y divide-line">
                {ingredients.map((i) => {
                  const on = got.has(i.id);
                  return (
                    <li key={i.id}>
                      <button onClick={() => toggle(i.id)} className="flex w-full items-center gap-3 py-2.5 text-left" aria-pressed={on}>
                        <span className={`grid size-6 shrink-0 place-items-center rounded-full border-2 ${on ? "border-brand bg-brand text-brand-ink" : "border-line"}`}>
                          {on && <Check className="size-4" />}
                        </span>
                        <span className={`text-[18px] ${on ? "text-muted line-through" : ""}`}>
                          {formatIngredient({ ...i, quantity: scaleFrom ? scaleQuantity(i.quantity, scaleFrom, data.servings, i.unit) : i.quantity })}
                          {i.optional && <span className="text-muted"> (optional)</span>}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {notes.length > 0 && (
            <section className="rounded-2xl bg-surface-2 p-3">
              {notes.map((n, i) => <p key={i} className="text-[16px] whitespace-pre-line">{n}</p>)}
            </section>
          )}

          <section>
            <h3 className="font-display text-xl font-semibold">{METHOD_LABEL[meal.kind]}</h3>
            {steps.length === 0 ? (
              <p className="mt-2 text-[16px] text-muted">
                No method written down.{meal.source_url && " The recipe link is on the meal page."}
              </p>
            ) : (
              <ol className="mt-2 space-y-2">
                {steps.map((s, i) => (
                  <li key={i}>
                    <button
                      onClick={() => setStep(i)}
                      aria-current={i === step ? "step" : undefined}
                      className={`flex w-full gap-3 rounded-2xl border p-3 text-left transition ${
                        i === step ? "border-brand bg-brand-soft" : i < step ? "border-transparent opacity-50" : "border-line bg-surface"
                      }`}
                    >
                      <span className={`grid size-7 shrink-0 place-items-center rounded-full text-[14px] font-semibold ${i === step ? "bg-brand text-brand-ink" : "bg-surface-2 text-muted"}`}>
                        {i + 1}
                      </span>
                      <span className="text-[19px] leading-snug">{s}</span>
                    </button>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>
      )}

      {data && (
        <footer className="fixed inset-x-0 bottom-0 border-t border-line bg-bg/95 p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur">
          <div className="mx-auto flex max-w-2xl gap-2">
            {steps.length > 0 && step < steps.length - 1 && (
              <button className="btn-primary flex-1 py-3 text-[17px]" onClick={() => setStep(step + 1)}>Next step</button>
            )}
            {onDone && (
              <button className={`${steps.length > 0 && step < steps.length - 1 ? "btn-ghost" : "btn-primary flex-1"} py-3 text-[17px]`} onClick={onDone}>
                <Utensils className="size-4" /> We had this
              </button>
            )}
          </div>
        </footer>
      )}
    </div>
  );
}
