"use client";

import { useEffect, useState } from "react";
import { ChefHat, Check, Eye, Pizza, Snowflake, Soup, Timer, Utensils } from "lucide-react";
import type { Member } from "@/lib/types";
import type { PlanPageData, PlanSlot } from "@/lib/plan-data";
import { addDays, localMinutes } from "@/lib/notifications";
import { freezerItems, tonightMode } from "@/lib/tonight";
import { getMealPeek } from "../library/actions";
import { LogDinner } from "../library/[id]/LogDinner";
import { MealPeek } from "@/components/MealPeek";
import { CookMode } from "@/components/CookMode";
import { EffortTag } from "@/components/bits";
import { KIND_LABEL, KindIcon } from "@/components/MealKind";

export interface TonightSettings {
  timezone: string;
  cook_from: string;
  evening_ends: string;
  meat_from_freezer: boolean;
}

/**
 * Top of the Plan, changing with the time of day: tonight's meal and prep
 * before cooking time, then the cooking card (cook mode, "We had this"), then
 * after the evening ends, tomorrow and what to take out of the freezer.
 */
export function TonightCard({
  data, members, settings, serverMinutes,
}: {
  data: PlanPageData;
  members: Member[];
  settings: TonightSettings;
  /** Minutes past midnight when the page was made, so the first render matches. */
  serverMinutes: number;
}) {
  const [now, setNow] = useState(serverMinutes);
  useEffect(() => {
    const tick = () => setNow(localMinutes(new Date(), settings.timezone));
    tick();
    const id = setInterval(tick, 60_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [settings.timezone]);

  const mode = tonightMode(now, settings.cook_from, settings.evening_ends);
  const date = mode === "night" ? addDays(data.today, 1) : data.today;
  const slot: PlanSlot | null = data.plans.flatMap((p) => p.slots).find((s) => s.date === date) ?? null;
  const meal = slot?.meal_id ? data.meals.find((m) => m.id === slot.meal_id) ?? null : null;
  const cook = members.find((m) => m.id === slot?.cook_member_id) ?? null;
  const logged = mode !== "night" && !!meal && data.logged[data.today]?.meal_id === meal.id;
  const variation = meal?.variations.find((v) => v.id === slot?.variation_id) ?? null;

  const [peek, setPeek] = useState(false);
  const [cooking, setCooking] = useState(false);
  const [logging, setLogging] = useState(false);

  // After the evening ends: what needs to come out of the freezer for tomorrow.
  const [freezer, setFreezer] = useState<string[] | null>(null);
  const wantFreezer = mode === "night" && slot?.slot_type === "cook" && !!meal && settings.meat_from_freezer;
  useEffect(() => {
    if (!wantFreezer || !meal) return setFreezer(null);
    let live = true;
    getMealPeek(meal.id).then((d) => live && setFreezer(d ? freezerItems(d.detail.ingredients, slot?.variation_id ?? null) : []));
    return () => {
      live = false;
    };
  }, [wantFreezer, meal, slot?.variation_id]);

  if (!data.plans.length) return null;

  const when = mode === "night" ? "Tomorrow" : "Tonight";
  const longPrep = meal?.prep_note && (meal.prep_lead_hours ?? 0) >= 12 ? meal.prep_note : null;
  const samePrep = meal?.prep_note && !longPrep ? meal.prep_note : null;

  let body: React.ReactNode;
  if (!slot || (slot.slot_type === "cook" && !meal)) {
    body = <p className="text-[15px] text-muted">Nothing planned {mode === "night" ? "for tomorrow" : "tonight"} yet.</p>;
  } else if (slot.slot_type === "takeaway") {
    body = <Headline icon={<Pizza className="size-5" />} title="Takeaway night" sub="No cooking. Enjoy the night off." />;
  } else if (slot.slot_type === "out") {
    body = <Headline icon={<Utensils className="size-5" />} title="Out for dinner" sub="Nothing to cook." />;
  } else if (slot.slot_type === "leftovers") {
    const src = data.plans.flatMap((p) => p.slots).find((s) => s.id === slot.leftovers_of_slot_id);
    const from = data.meals.find((m) => m.id === (src?.meal_id ?? slot.meal_id));
    body = <Headline icon={<Soup className="size-5" />} title="Leftovers" sub={from ? `${from.name}, round two.` : "Clear out the fridge."} />;
  } else if (meal) {
    body = (
      <>
        <button onClick={() => setPeek(true)} className="block text-left" aria-label={`View ${meal.name}`}>
          <span className="block font-display text-[26px] leading-tight font-semibold">
            {meal.name}
            {variation && <span className="text-muted"> · {variation.name}</span>}
          </span>
        </button>
        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted">
          {cook && (
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-full" style={{ background: cook.colour ?? "var(--muted)" }} />
              {cook.name}&apos;s cooking
            </span>
          )}
          <span className="inline-flex items-center gap-1"><KindIcon kind={meal.kind} /> {KIND_LABEL[meal.kind]}</span>
          <EffortTag effort={meal.effort} minutes={meal.total_minutes} />
        </p>

        {mode === "night" ? (
          <>
            {freezer && freezer.length > 0 && (
              <p className="mt-3 flex items-start gap-2 rounded-xl bg-brand-soft p-2.5 text-[14px] text-brand">
                <Snowflake className="mt-0.5 size-4 shrink-0" />
                <span><strong>Out of the freezer tonight:</strong> {freezer.join(", ")}</span>
              </p>
            )}
            {longPrep && <Prep text={longPrep} label="Tonight" />}
          </>
        ) : (
          samePrep && !logged && <Prep text={samePrep} label="Prep" />
        )}

        <div className="mt-3 flex gap-2">
          {mode === "cook" && !logged && (
            <button className="btn-primary flex-1" onClick={() => setCooking(true)}><ChefHat className="size-4" /> Start cooking</button>
          )}
          <button className={`btn-ghost ${mode === "cook" && !logged ? "" : "flex-1"}`} onClick={() => setPeek(true)}><Eye className="size-4" /> View</button>
          {mode === "cook" && !logged && (
            <button className="btn-ghost" onClick={() => setLogging(true)} aria-label="We had this"><Utensils className="size-4" /></button>
          )}
          {logged && <span className="inline-flex items-center gap-1 self-center px-2 text-[14px] text-brand"><Check className="size-4" /> Logged</span>}
        </div>
      </>
    );
  }

  return (
    <section className={`card mt-4 p-4 ${mode === "cook" && meal && !logged ? "border-brand/50" : ""}`} aria-label={when}>
      <p className="text-[12px] font-semibold tracking-wide text-muted uppercase">{when}</p>
      <div className="mt-1">{body}</div>

      {peek && meal && (
        <MealPeek
          mealId={meal.id}
          variationId={slot?.variation_id ?? null}
          onClose={() => setPeek(false)}
          onLog={mode !== "night" && !logged ? () => { setPeek(false); setLogging(true); } : undefined}
        />
      )}
      {cooking && meal && (
        <CookMode
          mealId={meal.id}
          variationId={slot?.variation_id ?? null}
          onClose={() => setCooking(false)}
          onDone={() => { setCooking(false); setLogging(true); }}
        />
      )}
      {logging && meal && slot && (
        <LogDinner
          meal={meal}
          variations={meal.variations}
          members={members}
          defaultVariationId={slot.variation_id}
          defaultCookId={slot.cook_member_id}
          defaultDate={data.today}
          planSlotId={slot.id}
          onClose={() => setLogging(false)}
        />
      )}
    </section>
  );
}

function Headline({ icon, title, sub }: { icon: React.ReactNode; title: string; sub: string }) {
  return (
    <div className="flex items-center gap-3">
      <span className="grid size-10 place-items-center rounded-xl bg-surface-2 text-muted">{icon}</span>
      <span>
        <span className="block font-display text-[22px] leading-tight font-semibold">{title}</span>
        <span className="block text-[14px] text-muted">{sub}</span>
      </span>
    </div>
  );
}

function Prep({ text, label }: { text: string; label: string }) {
  return (
    <p className="mt-3 flex items-start gap-2 rounded-xl bg-warn-soft p-2.5 text-[14px] text-warn">
      <Timer className="mt-0.5 size-4 shrink-0" /> <span><strong>{label}:</strong> {text}</span>
    </p>
  );
}
