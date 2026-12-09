"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireHousehold } from "@/lib/data";
import { findSuggestion, type PlanSuggestion } from "@/lib/recipe-ideas";
import { addMealFromRecipeUrl } from "../library/actions";

type Res<T> = ({ ok: true } & T) | { ok: false; error: string };
const Id = z.string().uuid();

const NOTHING = "Couldn't find a new idea right now. Try again later.";

/** A new idea for this plan (the "Try something new" menu entry). */
export async function suggestForPlan(planId: string): Promise<Res<{ suggestion: PlanSuggestion }>> {
  if (!Id.safeParse(planId).success) return { ok: false, error: "Bad plan" };
  try {
    const suggestion = await findSuggestion({ planId });
    if (!suggestion) return { ok: false, error: "No free night for something new: it needs one of your cook nights." };
    revalidatePath("/plan");
    return { ok: true, suggestion };
  } catch {
    return { ok: false, error: NOTHING };
  }
}

/** "Another idea": same night, a different recipe. */
export async function swapSuggestion(id: string): Promise<Res<{ suggestion: PlanSuggestion }>> {
  if (!Id.safeParse(id).success) return { ok: false, error: "Bad suggestion" };
  const { supabase } = await requireHousehold();
  const { data: cur } = await supabase.from("plan_suggestions").select("plan_id, slot_id").eq("id", id).single();
  if (!cur) return { ok: false, error: "That idea has gone" };
  try {
    const suggestion = await findSuggestion({ planId: cur.plan_id, slotId: cur.slot_id });
    if (!suggestion) return { ok: false, error: "That's all the new ideas for now." };
    revalidatePath("/plan");
    return { ok: true, suggestion };
  } catch {
    return { ok: false, error: NOTHING };
  }
}

/** Not for us: remembered, so it's never offered again. The night goes back to normal. */
export async function dismissSuggestion(id: string): Promise<Res<object>> {
  if (!Id.safeParse(id).success) return { ok: false, error: "Bad suggestion" };
  const { supabase, household } = await requireHousehold();
  const { data: cur, error } = await supabase
    .from("plan_suggestions")
    .update({ status: "dismissed", updated_at: new Date().toISOString() })
    .eq("id", id)
    .select("url, title")
    .single();
  if (error || !cur) return { ok: false, error: error?.message ?? "That idea has gone" };
  await supabase.from("recipe_idea_dismissals").upsert({ household_id: household.id, url: cur.url, title: cur.title });
  revalidatePath("/plan");
  return { ok: true };
}

/** Let's try it: import the recipe as a library meal and put it on the night. */
export async function acceptSuggestion(id: string): Promise<Res<{ mealId: string; slotId: string }>> {
  if (!Id.safeParse(id).success) return { ok: false, error: "Bad suggestion" };
  const { supabase } = await requireHousehold();
  const { data: cur } = await supabase.from("plan_suggestions").select("url, slot_id, status, meal_id").eq("id", id).single();
  if (!cur) return { ok: false, error: "That idea has gone" };
  if (cur.status === "accepted" && cur.meal_id) return { ok: true, mealId: cur.meal_id, slotId: cur.slot_id };

  // Already in the library (added by hand since)? Use that meal.
  const { data: existing } = await supabase.from("meals").select("id").eq("source_url", cur.url).limit(1).maybeSingle();
  let mealId = existing?.id as string | undefined;
  if (!mealId) {
    const res = await addMealFromRecipeUrl(cur.url, { tags: ["new"] });
    if (!res.ok) return { ok: false, error: `Couldn't bring that recipe in (${res.error}). Try again, or pick another idea.` };
    mealId = res.id;
  }
  const { error: sErr } = await supabase.from("plan_slots").update({ meal_id: mealId, variation_id: null }).eq("id", cur.slot_id);
  if (sErr) return { ok: false, error: sErr.message };
  await supabase.from("plan_suggestions").update({ status: "accepted", meal_id: mealId, updated_at: new Date().toISOString() }).eq("id", id);
  revalidatePath("/plan");
  revalidatePath("/list");
  return { ok: true, mealId, slotId: cur.slot_id };
}
