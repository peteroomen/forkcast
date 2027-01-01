import "server-only";
import { requireHousehold } from "./data";
import { addDays, localDate } from "./notifications";
import type { PlannerMeal, SlotType } from "./planner";
import type { MealKind } from "./types";
import type { PlanSuggestion } from "./recipe-ideas";
import { normName } from "./normalise";
import { mealStockShares } from "./stock";
import { getStock } from "./stock-data";

export interface PlanSlot {
  id: string;
  plan_id: string;
  date: string;
  slot_type: SlotType;
  meal_id: string | null;
  variation_id: string | null;
  cook_member_id: string | null;
  leftovers_of_slot_id: string | null;
  is_busy_night: boolean;
  note: string | null;
}

export interface Plan {
  id: string;
  start_date: string;
  length_days: 7 | 14;
  status: "draft" | "active" | "done";
  slots: PlanSlot[];
  /** "Try something new": at most one per plan. */
  plan_suggestions?: PlanSuggestion[];
}

export interface PlanMeal extends PlannerMeal {
  kind: MealKind;
  prep_note: string | null;
  /** How far ahead the prep is (12+ hours: the night before). */
  prep_lead_hours: number | null;
  /** Has ingredients written down (so it can reach the shopping list). */
  has_ingredients: boolean;
  variations: { id: string; name: string }[];
}

export interface PlanPageData {
  today: string;
  primaryCookId: string | null;
  plans: Plan[];
  /** Where a new plan would start by default. */
  nextStart: string;
  meals: PlanMeal[];
  /** Last date each variation was cooked. */
  variationLast: Record<string, string>;
  /** Dates (in shown plans) that already have a meal logged. */
  logged: Record<string, { meal_id: string | null }>;
  /** Meal id to how much of it is already in the house, 0 to 1. */
  stockShares: Record<string, number>;
}

/** The plan covering today plus any upcoming one, with everything the editor needs. */
export async function getPlanPage(): Promise<PlanPageData> {
  const { supabase, household, members } = await requireHousehold();
  const today = localDate(new Date(), household.timezone);
  const hid = household.id;

  const [plansRes, mealsRes, cooksRes, varsRes, statsRes, logRes, ingMealsRes, stock, alwaysRes] = await Promise.all([
    supabase.from("plans").select("*, plan_slots(*), plan_suggestions(*)").eq("household_id", hid).gte("start_date", addDays(today, -13)).order("start_date"),
    supabase
      .from("meals")
      .select("id, name, kind, course, effort, total_minutes, weeknight_ok, fresh_heavy, batch_friendly, protein, cuisine, target_interval_days, prep_note, prep_lead_hours")
      .eq("household_id", hid)
      .eq("archived", false)
      .order("name"),
    supabase.from("meal_cooks").select("meal_id, member_id").eq("household_id", hid),
    supabase.from("meal_variations").select("id, meal_id, name, sort_order").eq("household_id", hid).eq("archived", false).order("sort_order"),
    supabase.from("meal_stats").select("meal_id, days_since, avg_rating, latest_make_again").eq("household_id", hid),
    supabase.from("meal_log").select("date, meal_id, variation_id").eq("household_id", hid).gte("date", addDays(today, -365)),
    supabase.from("meal_ingredients").select("meal_id, variation_id, name, section, optional, ingredient_id").eq("household_id", hid),
    getStock(supabase, hid),
    supabase.from("pantry_items").select("name").eq("household_id", hid).eq("tier", "always"),
  ]);
  const withIngredients = new Set((ingMealsRes.data ?? []).map((i) => i.meal_id));

  const plans: Plan[] = (plansRes.data ?? [])
    .map(({ plan_slots, ...p }) => ({ ...p, slots: [...(plan_slots as PlanSlot[])].sort((a, b) => a.date.localeCompare(b.date)) }) as Plan)
    .filter((p) => addDays(p.start_date, p.length_days) > today); // still running or upcoming

  const cookMap = new Map<string, string[]>();
  for (const c of cooksRes.data ?? []) cookMap.set(c.meal_id, [...(cookMap.get(c.meal_id) ?? []), c.member_id]);
  const varMap = new Map<string, { id: string; name: string }[]>();
  for (const v of varsRes.data ?? []) varMap.set(v.meal_id, [...(varMap.get(v.meal_id) ?? []), { id: v.id, name: v.name }]);
  const statMap = new Map((statsRes.data ?? []).map((s) => [s.meal_id, s]));

  const meals: PlanMeal[] = (mealsRes.data ?? []).map((m) => {
    const s = statMap.get(m.id);
    return {
      id: m.id, name: m.name, kind: m.kind, course: m.course, effort: m.effort, total_minutes: m.total_minutes,
      weeknight_ok: m.weeknight_ok, fresh_heavy: m.fresh_heavy, batch_friendly: m.batch_friendly, protein: m.protein,
      cuisine: m.cuisine, target_interval_days: m.target_interval_days, prep_note: m.prep_note, prep_lead_hours: m.prep_lead_hours,
      cook_ids: cookMap.get(m.id) ?? [], variations: varMap.get(m.id) ?? [], has_ingredients: withIngredients.has(m.id),
      days_since: s?.days_since ?? null, avg_rating: s?.avg_rating == null ? null : Number(s.avg_rating),
      latest_make_again: s?.latest_make_again ?? null,
    };
  });

  const variationLast: Record<string, string> = {};
  const logged: Record<string, { meal_id: string | null }> = {};
  for (const l of logRes.data ?? []) {
    if (l.variation_id && (variationLast[l.variation_id] ?? "") < l.date) variationLast[l.variation_id] = l.date;
    logged[l.date] = { meal_id: l.meal_id };
  }

  const last = plans[plans.length - 1];
  const nextStart = last ? addDays(last.start_date, last.length_days) : today;
  const primaryCookId = members.find((m) => m.is_cook)?.id ?? null;

  // "Always have" things are stored by name, ingredients by dictionary entry: cover both.
  const always = new Set((alwaysRes.data ?? []).map((p) => normName(p.name)));
  for (const i of ingMealsRes.data ?? []) if (i.ingredient_id && always.has(normName(i.name))) always.add(i.ingredient_id);
  const stockShares = mealStockShares(ingMealsRes.data ?? [], stock, always, today);

  return { today, primaryCookId, plans, nextStart, meals, variationLast, logged, stockShares };
}
