"use server";

import { revalidatePath } from "next/cache";
import { redirect, RedirectType } from "next/navigation";
import { z } from "zod";
import { requireHousehold } from "@/lib/data";
import { parseIngredient } from "@/lib/ingredients";
import { guessSection } from "@/lib/sections";
import { getDictionary } from "@/lib/dictionary";
import { buildIndex, matchExact, matchIngredient, type Index } from "@/lib/normalise";
import { importRecipeFromUrl, type ImportedRecipe } from "@/lib/recipe-import";

const nullableText = z
  .string()
  .nullish()
  .transform((v) => (v && v.trim() ? v.trim() : null));

const IngredientInput = z.object({
  text: z.string(),
  section: z.string().default("other"),
  optional: z.boolean().default(false),
});

const MealInput = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1, "Give the meal a name"),
  kind: z.enum(["head", "recipe", "ready"]),
  course: z.enum(["main", "side", "dessert"]),
  description: nullableText,
  notes: nullableText,
  method: nullableText,
  cuisine: nullableText,
  protein: nullableText,
  effort: z.enum(["quick", "medium", "project"]),
  tags: z.array(z.string().trim().toLowerCase().min(1)).default([]),
  target_interval_days: z.number().int().positive().nullable(),
  servings: z.number().int().min(1).max(30).nullable(),
  total_minutes: z.number().int().positive().max(2000).nullable(),
  weeknight_ok: z.boolean(),
  batch_friendly: z.boolean(),
  fresh_heavy: z.boolean(),
  needs_recipe: z.boolean(),
  prep_note: nullableText,
  source_url: nullableText,
  source_name: nullableText,
  image_url: nullableText,
  cook_ids: z.array(z.string().uuid()),
  ingredients: z.array(IngredientInput),
  variations: z.array(
    z.object({
      id: z.string().uuid().optional(),
      name: z.string().trim().min(1, "Variations need a name"),
      notes: nullableText,
      method: nullableText,
      ingredients: z.array(IngredientInput),
    }),
  ),
});

export type MealInputT = z.input<typeof MealInput>;

/** A new meal redirects to its page; an edit comes back ok and the form steps back to the meal. */
export type SaveResult = { ok: false; error: string } | { ok: true; id: string };

/**
 * Rows for meal_ingredients. With the household dictionary, each one is linked
 * to its entry and filed in the entry's section.
 */
function ingredientRows(
  list: z.infer<typeof IngredientInput>[],
  base: { household_id: string; meal_id: string; variation_id: string | null },
  index?: Index,
  /** Ready-made meals: link only on an exact name, never a guess. */
  exact = false,
) {
  return list
    .map((i) => ({ ...i, text: i.text.trim() }))
    .filter((i) => i.text)
    .map((i, idx) => {
      const p = parseIngredient(i.text);
      const m = !index ? null : exact ? matchExact(p.name || i.text, index) : matchIngredient(p.name || i.text, index, p.quantity, p.unit);
      return {
        ...base,
        name: p.name || i.text,
        quantity: p.quantity,
        unit: p.unit,
        note: p.note,
        section: m?.entry && m.confidence === "auto" ? m.entry.section : i.section,
        optional: i.optional,
        sort_order: idx,
        ingredient_id: m?.entry?.id ?? null,
        match_status: m?.entry ? m.confidence : null,
      };
    });
}

export async function saveMeal(input: MealInputT): Promise<SaveResult> {
  const parsed = MealInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the form" };
  const { supabase, household, user } = await requireHousehold();
  const { id, cook_ids, variations, ingredients: typed, ...fields } = parsed.data;
  let ingredients = typed;
  const household_id = household.id;
  // A ready-made meal is the thing you buy: list it by name unless told otherwise.
  if (fields.kind === "ready" && !ingredients.some((i) => i.text.trim())) {
    const guess = guessSection(fields.name);
    ingredients = [{ text: fields.name, section: guess === "pantry" ? "frozen" : guess, optional: false }];
  }

  let mealId = id;
  if (mealId) {
    const { error } = await supabase.from("meals").update(fields).eq("id", mealId);
    if (error) return { ok: false, error: error.message };
  } else {
    const { data, error } = await supabase
      .from("meals")
      .insert({ ...fields, household_id, created_by: user.id })
      .select("id")
      .single();
    if (error) return { ok: false, error: error.message };
    mealId = data.id as string;
  }

  const meal_id = mealId;

  // Cooks: replace.
  const saveCooks = async (): Promise<string | null> => {
    await supabase.from("meal_cooks").delete().eq("meal_id", meal_id);
    if (!cook_ids.length) return null;
    const { error } = await supabase
      .from("meal_cooks")
      .insert(cook_ids.map((member_id) => ({ household_id, meal_id, member_id })));
    return error?.message ?? null;
  };

  // Variations: upsert kept ones, archive removed ones (keeps their log history).
  // One at a time, in order, so renames can't trip over each other.
  const saveVariations = async (): Promise<{ error: string } | { ids: string[] }> => {
    const { data: existing } = await supabase.from("meal_variations").select("id").eq("meal_id", meal_id);
    const keepIds = new Set(variations.map((v) => v.id).filter(Boolean));
    const removed = (existing ?? []).map((v) => v.id as string).filter((vid) => !keepIds.has(vid));
    if (removed.length) {
      await supabase.from("meal_variations").update({ archived: true }).in("id", removed);
    }
    const ids: string[] = [];
    for (const [idx, v] of variations.entries()) {
      const row = { name: v.name, notes: v.notes, method: v.method, sort_order: idx, archived: false };
      if (v.id) {
        const { error } = await supabase.from("meal_variations").update(row).eq("id", v.id);
        if (error) return { error: error.message };
        ids.push(v.id);
      } else {
        const { data, error } = await supabase
          .from("meal_variations")
          .insert({ ...row, household_id, meal_id })
          .select("id")
          .single();
        if (error) return { error: error.message.includes("duplicate") ? `Two variations called “${v.name}”` : error.message };
        ids.push(data.id as string);
      }
    }
    return { ids };
  };

  // These don't depend on each other, so run them side by side.
  const [cooksError, vars, dictionary] = await Promise.all([
    saveCooks(),
    saveVariations(),
    getDictionary(supabase, household_id),
  ]);
  if (cooksError) return { ok: false, error: cooksError };
  if ("error" in vars) return { ok: false, error: vars.error };
  const variationIds = vars.ids;

  // Ingredients: replace wholesale, linked to the dictionary.
  const index = buildIndex(dictionary);
  await supabase.from("meal_ingredients").delete().eq("meal_id", meal_id);
  const rows = [
    ...ingredientRows(ingredients, { household_id, meal_id: mealId, variation_id: null }, index, fields.kind === "ready"),
    ...variations.flatMap((v, idx) =>
      ingredientRows(v.ingredients, { household_id, meal_id: mealId!, variation_id: variationIds[idx] }, index, fields.kind === "ready"),
    ),
  ];
  if (rows.length) {
    const { error } = await supabase.from("meal_ingredients").insert(rows);
    if (error) return { ok: false, error: error.message };
  } else if (fields.source_url) {
    // A recipe link but no ingredients typed: fetch them from the link.
    await fillFromLink(supabase, household_id, mealId);
  }

  revalidatePath("/library");
  revalidatePath(`/library/${mealId}`);
  // An edit: the form goes back to the meal page it came from (refreshed by
  // the revalidation above), so history doesn't gain a second copy of it.
  if (id) return { ok: true, id };
  // A new meal: replace the form with the meal page, in this same response.
  redirect(`/library/${mealId}`, RedirectType.replace);
}

type Db = Awaited<ReturnType<typeof requireHousehold>>["supabase"];

/**
 * Fill a meal's ingredients from its recipe link (and any empty method, time,
 * servings, picture or cuisine). Leaves existing ingredients alone.
 */
async function fillFromLink(supabase: Db, household_id: string, mealId: string): Promise<{ name: string; count: number } | { name: string; error: string }> {
  const { data: meal } = await supabase.from("meals").select("*").eq("id", mealId).single();
  if (!meal) return { name: "?", error: "Meal not found" };
  if (!meal.source_url) return { name: meal.name, error: "No recipe link" };
  const { count } = await supabase.from("meal_ingredients").select("id", { count: "exact", head: true }).eq("meal_id", mealId);
  if (count) return { name: meal.name, count: 0 };

  let recipe: ImportedRecipe;
  try {
    recipe = await importRecipeFromUrl(meal.source_url);
  } catch (e) {
    return { name: meal.name, error: e instanceof Error ? e.message : "Couldn't read the link" };
  }
  const index = buildIndex(await getDictionary(supabase, household_id));
  const rows = ingredientRows(recipe.ingredients, { household_id, meal_id: mealId, variation_id: null }, index);
  if (!rows.length) return { name: meal.name, error: "The page had no ingredient list" };
  const { error } = await supabase.from("meal_ingredients").insert(rows);
  if (error) return { name: meal.name, error: error.message };

  await supabase
    .from("meals")
    .update({
      method: meal.method ?? recipe.method,
      // The quantities are the recipe's, so its serving count is what they're for.
      servings: recipe.servings ?? meal.servings,
      total_minutes: meal.total_minutes ?? recipe.total_minutes,
      image_url: meal.image_url ?? recipe.image_url,
      cuisine: meal.cuisine ?? recipe.cuisine,
      source_name: meal.source_name ?? recipe.source_name,
      needs_recipe: false,
    })
    .eq("id", mealId);
  return { name: meal.name, count: rows.length };
}

/**
 * Fetch ingredients from recipe links for the given meals (or every linked
 * meal that has none). Returns what worked and what didn't.
 */
export async function fillFromLinks(mealIds?: string[]): Promise<{ filled: { name: string; count: number }[]; failed: { name: string; error: string }[] }> {
  const { supabase, household } = await requireHousehold();
  let q = supabase.from("meals").select("id").eq("household_id", household.id).not("source_url", "is", null).eq("archived", false);
  if (mealIds?.length) q = q.in("id", mealIds);
  const { data: meals } = await q;
  const results = await Promise.all((meals ?? []).map((m) => fillFromLink(supabase, household.id, m.id)));
  revalidatePath("/library");
  revalidatePath("/plan");
  revalidatePath("/list");
  for (const m of meals ?? []) revalidatePath(`/library/${m.id}`);
  return {
    filled: results.filter((r): r is { name: string; count: number } => "count" in r && r.count > 0),
    failed: results.filter((r): r is { name: string; error: string } => "error" in r && r.error !== "No recipe link"),
  };
}

export async function archiveMeal(id: string) {
  const { supabase } = await requireHousehold();
  await supabase.from("meals").update({ archived: true }).eq("id", id);
  revalidatePath("/library");
  redirect("/library");
}

export async function importFromUrl(url: string): Promise<{ ok: true; recipe: ImportedRecipe } | { ok: false; error: string }> {
  await requireHousehold();
  try {
    return { ok: true, recipe: await importRecipeFromUrl(url.trim()) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Import failed" };
  }
}

/**
 * A new library meal straight from a recipe link (used by "Try something new"):
 * the recipe's details, plus its ingredients linked to the dictionary.
 */
export async function addMealFromRecipeUrl(url: string, extra: { tags?: string[] } = {}): Promise<{ ok: true; id: string; name: string } | { ok: false; error: string }> {
  const { supabase, household, user } = await requireHousehold();
  let recipe: ImportedRecipe;
  try {
    recipe = await importRecipeFromUrl(url.trim());
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Import failed" };
  }
  const { effortFor } = await import("@/lib/try-new");
  const effort = effortFor(recipe.total_minutes);
  const { data, error } = await supabase
    .from("meals")
    .insert({
      household_id: household.id, created_by: user.id, name: recipe.name, kind: "recipe", course: "main",
      description: recipe.description, method: recipe.method, cuisine: recipe.cuisine, protein: recipe.protein, effort,
      tags: extra.tags ?? [], servings: recipe.servings, total_minutes: recipe.total_minutes,
      weeknight_ok: recipe.total_minutes === null || recipe.total_minutes <= 60,
      source_url: recipe.source_url, source_name: recipe.source_name, image_url: recipe.image_url, needs_recipe: false,
    })
    .select("id")
    .single();
  if (error) return { ok: false, error: error.message };
  const index = buildIndex(await getDictionary(supabase, household.id));
  const rows = ingredientRows(recipe.ingredients, { household_id: household.id, meal_id: data.id, variation_id: null }, index);
  if (rows.length) {
    const { error: iErr } = await supabase.from("meal_ingredients").insert(rows);
    if (iErr) return { ok: false, error: iErr.message };
  }
  revalidatePath("/library");
  return { ok: true, id: data.id as string, name: recipe.name };
}

const LogInput = z.object({
  meal_id: z.string().uuid(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  variation_id: z.string().uuid().nullable(),
  cook_member_id: z.string().uuid().nullable(),
  make_again: z.enum(["yes", "maybe", "no"]).nullable(),
  notes: nullableText,
  plan_slot_id: z.string().uuid().nullable().optional(),
  ratings: z.array(z.object({ member_id: z.string().uuid(), rating: z.union([z.literal(-1), z.literal(0), z.literal(1)]) })),
});

export async function logMeal(input: z.input<typeof LogInput>): Promise<{ ok: boolean; error?: string }> {
  const parsed = LogInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message };
  const { supabase, household } = await requireHousehold();
  const { ratings, ...entry } = parsed.data;

  // One dinner per night: logging a date replaces whatever was there.
  const { data, error } = await supabase
    .from("meal_log")
    .upsert({ ...entry, household_id: household.id, slot_type: "cook" }, { onConflict: "household_id,date" })
    .select("id")
    .single();
  if (error) return { ok: false, error: error.message };

  await supabase.from("meal_feedback").delete().eq("log_id", data.id);
  if (ratings.length) {
    const { error: fErr } = await supabase
      .from("meal_feedback")
      .insert(ratings.map((r) => ({ ...r, household_id: household.id, log_id: data.id })));
    if (fErr) return { ok: false, error: fErr.message };
  }
  revalidatePath("/library");
  revalidatePath(`/library/${entry.meal_id}`);
  revalidatePath("/plan");
  return { ok: true };
}

export async function deleteLog(id: string, mealId: string) {
  const { supabase } = await requireHousehold();
  await supabase.from("meal_log").delete().eq("id", id);
  revalidatePath("/library");
  revalidatePath(`/library/${mealId}`);
}

// ---------- quick edit (the sheet over the plan, list or meal page) ----------

export interface QuickEditData {
  id: string;
  name: string;
  target_interval_days: number | null;
  effort: "quick" | "medium" | "project";
  prep_note: string | null;
  cook_ids: string[];
  /** Ingredients shared by every version of the meal, as editable lines. */
  ingredients: { text: string; section: string; optional: boolean }[];
  variationCount: number;
  members: { id: string; name: string; colour: string | null; is_cook: boolean }[];
  dictionary: import("@/lib/normalise").DictEntry[];
}

/** Everything the quick-edit sheet needs, in one round trip. */
export async function getMealForEdit(id: string): Promise<QuickEditData | null> {
  const { supabase, household, members } = await requireHousehold();
  const [meal, ings, cooks, vars, dictionary] = await Promise.all([
    supabase.from("meals").select("id, name, target_interval_days, effort, prep_note").eq("id", id).maybeSingle(),
    supabase.from("meal_ingredients").select("name, quantity, unit, note, section, optional").eq("meal_id", id).is("variation_id", null).order("sort_order"),
    supabase.from("meal_cooks").select("member_id").eq("meal_id", id),
    supabase.from("meal_variations").select("id", { count: "exact", head: true }).eq("meal_id", id).eq("archived", false),
    getDictionary(supabase, household.id),
  ]);
  if (!meal.data) return null;
  const { formatIngredient } = await import("@/lib/ingredients");
  return {
    ...meal.data,
    cook_ids: (cooks.data ?? []).map((c) => c.member_id),
    ingredients: (ings.data ?? []).map((i) => ({
      text: formatIngredient({ ...i, quantity: i.quantity === null ? null : Number(i.quantity) }),
      section: i.section,
      optional: i.optional,
    })),
    variationCount: vars.count ?? 0,
    members: members.map((m) => ({ id: m.id, name: m.name, colour: m.colour, is_cook: m.is_cook })),
    dictionary,
  };
}

const QuickInput = z.object({
  id: z.string().uuid(),
  target_interval_days: z.number().int().positive().nullable(),
  effort: z.enum(["quick", "medium", "project"]),
  prep_note: nullableText,
  cook_ids: z.array(z.string().uuid()),
  ingredients: z.array(IngredientInput),
});

/**
 * Save what the quick-edit sheet edits. Permanent: it changes the meal
 * everywhere. Only the shared ingredients are replaced; variations are untouched.
 */
export async function quickSaveMeal(input: z.input<typeof QuickInput>): Promise<{ ok: true } | { ok: false; error: string }> {
  const parsed = QuickInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the form" };
  const { supabase, household } = await requireHousehold();
  const { id, cook_ids, ingredients, ...fields } = parsed.data;
  const household_id = household.id;

  const [dictionary, { data: kindRow }] = await Promise.all([
    getDictionary(supabase, household_id),
    supabase.from("meals").select("kind").eq("id", id).single(),
  ]);
  const rows = ingredientRows(ingredients, { household_id, meal_id: id, variation_id: null }, buildIndex(dictionary), kindRow?.kind === "ready");

  const [mealRes] = await Promise.all([
    supabase.from("meals").update({ ...fields, ...(rows.length ? { needs_recipe: false } : {}) }).eq("id", id),
    (async () => {
      await supabase.from("meal_cooks").delete().eq("meal_id", id);
      if (cook_ids.length) await supabase.from("meal_cooks").insert(cook_ids.map((member_id) => ({ household_id, meal_id: id, member_id })));
    })(),
  ]);
  if (mealRes.error) return { ok: false, error: mealRes.error.message };

  await supabase.from("meal_ingredients").delete().eq("meal_id", id).is("variation_id", null);
  if (rows.length) {
    const { error } = await supabase.from("meal_ingredients").insert(rows);
    if (error) return { ok: false, error: error.message };
  }

  revalidatePath("/plan");
  revalidatePath("/list");
  revalidatePath("/library");
  revalidatePath(`/library/${id}`);
  return { ok: true };
}

// ---------- meal sheet (view a meal over the plan or list) ----------

/** A meal's details plus the household's serving size, for the meal sheet. */
export async function getMealPeek(id: string): Promise<{ detail: import("@/lib/data").MealDetail; servings: number } | null> {
  const { getMeal } = await import("@/lib/data");
  const [{ household }, detail] = await Promise.all([requireHousehold(), getMeal(id)]);
  return detail ? { detail, servings: household.default_servings } : null;
}
