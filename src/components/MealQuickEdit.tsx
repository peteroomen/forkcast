"use client";

import { useBackToClose } from "@/lib/use-back-to-close";
import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { ExternalLink, Loader2, X } from "lucide-react";
import { FREQUENCIES } from "@/lib/rotation";
import { getMealForEdit, quickSaveMeal, type QuickEditData } from "@/app/(app)/library/actions";
import { IngredientEditor, toRows, type Row } from "./IngredientRows";

/**
 * Edit a meal without leaving the page you're on: ingredients, how often, who
 * cooks, effort and the prep-ahead note. Changes are permanent (the meal
 * everywhere). Variations, method and source stay in the full editor.
 */
export function MealQuickEdit({
  mealId, onClose, onSaved, focusIngredients = false,
}: {
  mealId: string;
  onClose: () => void;
  /** Called after a successful save, before closing. */
  onSaved?: () => void | Promise<void>;
  /** Start with an empty ingredient line ready to type into. */
  focusIngredients?: boolean;
}) {
  useBackToClose(onClose);
  const [data, setData] = useState<QuickEditData | null>(null);
  const [missing, setMissing] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);
  const [often, setOften] = useState<number | null>(null);
  const [effort, setEffort] = useState<QuickEditData["effort"]>("medium");
  const [prep, setPrep] = useState("");
  const [cooks, setCooks] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, start] = useTransition();

  useEffect(() => {
    let live = true;
    getMealForEdit(mealId).then((d) => {
      if (!live) return;
      if (!d) return setMissing(true);
      setData(d);
      const initial = toRows(d.ingredients);
      setRows(focusIngredients && !initial.length ? [{ key: "first", text: "", section: "other", optional: false, auto: true }] : initial);
      setOften(d.target_interval_days);
      setEffort(d.effort);
      setPrep(d.prep_note ?? "");
      setCooks(d.cook_ids);
    });
    return () => {
      live = false;
    };
  }, [mealId, focusIngredients]);

  function save() {
    if (!data) return;
    setError(null);
    start(async () => {
      const res = await quickSaveMeal({
        id: data.id,
        target_interval_days: often,
        effort,
        prep_note: prep,
        cook_ids: cooks,
        ingredients: rows.filter((r) => r.text.trim()).map(({ text, section, optional }) => ({ text, section, optional })),
      });
      if (!res.ok) return setError(res.error);
      await onSaved?.();
      onClose();
    });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" onClick={onClose}>
      <div
        className="flex max-h-[92dvh] w-full max-w-lg flex-col rounded-t-3xl bg-surface pb-[env(safe-area-inset-bottom)] sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Edit meal"
      >
        <div className="flex items-start justify-between gap-3 p-4 pb-2">
          <div className="min-w-0">
            <p className="text-[13px] text-muted">Changes apply to this meal everywhere</p>
            <h2 className="truncate font-display text-xl font-semibold">{data?.name ?? (missing ? "Meal not found" : "Loading…")}</h2>
          </div>
          <button onClick={onClose} className="-mr-1 p-1 text-muted" aria-label="Close"><X className="size-5" /></button>
        </div>

        {!data ? (
          <div className="grid place-items-center p-10 text-muted">
            {missing ? <p>This meal has been removed.</p> : <Loader2 className="size-6 animate-spin" />}
          </div>
        ) : (
          <>
            <div className="space-y-5 overflow-y-auto px-4 pb-4">
              <section>
                <h3 className="label">Ingredients</h3>
                {data.variationCount > 0 && (
                  <p className="mb-2 text-[12px] text-muted">
                    These are shared by every version. Each variation&apos;s extras are in the full editor.
                  </p>
                )}
                <IngredientEditor rows={rows} onChange={setRows} dictionary={data.dictionary} />
              </section>

              <section>
                <h3 className="label">Who cooks it</h3>
                <div className="flex flex-wrap gap-2">
                  {data.members.filter((m) => m.is_cook).map((c) => {
                    const on = cooks.includes(c.id);
                    return (
                      <button key={c.id} className="chip py-1.5" data-on={on} onClick={() => setCooks(on ? cooks.filter((x) => x !== c.id) : [...cooks, c.id])}>
                        <span className="size-2.5 rounded-full" style={{ background: c.colour ?? "var(--muted)" }} />
                        {c.name}
                      </button>
                    );
                  })}
                </div>
                <p className="mt-1 text-[12px] text-muted">None selected means anyone.</p>
              </section>

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="label">How often</span>
                  <select className="input py-2" value={often ?? ""} onChange={(e) => setOften(e.target.value ? Number(e.target.value) : null)}>
                    {FREQUENCIES.map((f) => <option key={f.label} value={f.days ?? ""}>{f.label}</option>)}
                  </select>
                </label>
                <div>
                  <span className="label">Effort</span>
                  <div className="grid grid-cols-3 gap-1.5">
                    {([["quick", "Quick"], ["medium", "Medium"], ["project", "Weekend"]] as const).map(([v, l]) => (
                      <button key={v} className="chip justify-center py-2" data-on={effort === v} onClick={() => setEffort(v)}>{l}</button>
                    ))}
                  </div>
                </div>
              </div>

              <label className="block">
                <span className="label">Prep ahead</span>
                <input className="input py-2" value={prep} onChange={(e) => setPrep(e.target.value)} placeholder="e.g. Marinate overnight" />
              </label>

              <Link href={`/library/${data.id}/edit`} className="inline-flex items-center gap-1 text-[13px] text-muted underline">
                Variations, method or recipe link: full editor <ExternalLink className="size-3.5" />
              </Link>
            </div>

            <div className="border-t border-line p-3">
              {error && <p className="mb-2 text-[13px] text-accent">{error}</p>}
              <div className="flex gap-2">
                <button className="btn-ghost" onClick={onClose}>Cancel</button>
                <button className="btn-primary flex-1" onClick={save} disabled={saving}>
                  {saving && <Loader2 className="size-4 animate-spin" />} Save
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
