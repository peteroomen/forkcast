"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireHousehold } from "@/lib/data";
import { localDate } from "@/lib/notifications";
import { guessSection } from "@/lib/sections";
import { buildLists, normName } from "@/lib/shopping";
import { getDictionary } from "@/lib/dictionary";
import { buildIndex, matchExact, matchIngredient } from "@/lib/normalise";
import { DEFAULT_SHOP, SHOP_IDS } from "@/lib/shops";
import { tidyName } from "@/lib/shopping";
import { listFromStock } from "@/lib/stock";
import { getStock } from "@/lib/stock-data";

type Result = { ok: true } | { ok: false; error: string };

/**
 * Build (or rebuild) the main and top-up lists for a plan. Manual items and
 * anything already ticked off or answered are kept.
 */
export async function buildShopping(planId: string): Promise<Result & { missing?: { meal_id: string; name: string }[] }> {
  const { supabase, household } = await requireHousehold();
  const hid = household.id;
  const today = localDate(new Date(), household.timezone);

  const { data: plan } = await supabase.from("plans").select("id, start_date, length_days, plan_slots(*)").eq("id", planId).single();
  if (!plan) return { ok: false, error: "Plan not found" };
  const slots = plan.plan_slots as { id: string; date: string; slot_type: "cook" | "leftovers" | "takeaway" | "out"; meal_id: string | null; variation_id: string | null; leftovers_of_slot_id: string | null }[];
  const mealIds = [...new Set(slots.map((s) => s.meal_id).filter(Boolean))] as string[];

  const [mealsRes, ingRes, pantryRes] = await Promise.all([
    mealIds.length ? supabase.from("meals").select("id, name, servings, kind").in("id", mealIds) : Promise.resolve({ data: [] }),
    mealIds.length ? supabase.from("meal_ingredients").select("meal_id, variation_id, name, quantity, unit, section, optional, ingredient_id").in("meal_id", mealIds) : Promise.resolve({ data: [] }),
    supabase.from("pantry_items").select("name, tier, section, regular_quantity").eq("household_id", hid),
  ]);
  const dictionary = await getDictionary(supabase, hid);

  const built = buildLists({
    slots,
    meals: mealsRes.data ?? [],
    ingredients: (ingRes.data ?? []).map((i) => ({ ...i, quantity: i.quantity === null ? null : Number(i.quantity) })),
    pantry: pantryRes.data ?? [],
    dictionary,
    aisleOrder: household.aisle_order,
    servings: household.default_servings,
    startDate: plan.start_date,
    lengthDays: plan.length_days,
    from: plan.start_date > today ? plan.start_date : today,
  });

  // What's in the house, soonest shop first.
  const ordered = [...built.items].sort((a, b) => Number(a.list === "top_up") - Number(b.list === "top_up"));
  const answers = listFromStock(ordered, await getStock(supabase, hid), today);
  const inHouse = new Map(ordered.map((item, i) => [item, answers[i]]));

  for (const kind of ["main", "top_up"] as const) {
    const wanted = built.items.filter((i) => i.list === kind);
    const { data: existing } = await supabase.from("shopping_lists").select("id").eq("plan_id", planId).eq("kind", kind).maybeSingle();
    if (!wanted.length && !existing) continue;

    let listId = existing?.id as string | undefined;
    const shopOn = kind === "top_up" ? built.topUpOn : plan.start_date > today ? plan.start_date : today;
    if (!listId) {
      const { data, error } = await supabase
        .from("shopping_lists")
        .insert({ household_id: hid, plan_id: planId, kind, shop_on: shopOn, status: "open", built_at: new Date().toISOString() })
        .select("id")
        .single();
      if (error) return { ok: false, error: error.message };
      listId = data.id;
    } else {
      await supabase.from("shopping_lists").update({ shop_on: shopOn, status: "open", built_at: new Date().toISOString() }).eq("id", listId);
    }

    // Keep manual items and anything already dealt with; replace the rest.
    const { data: current } = await supabase.from("shopping_items").select("id, name, source, checked, have, needs_check, have_amount, have_some, ingredient_id, from_stock").eq("list_id", listId);
    // "We have some" answers survive a rebuild.
    const partial = new Map(
      (current ?? []).filter((i) => !i.from_stock && (i.have_some || i.have_amount !== null)).map((i) => [i.ingredient_id ?? normName(i.name), i]),
    );
    const settled = (current ?? []).filter((i) => i.source === "manual" || i.checked || (i.have && !i.from_stock));
    const settledNames = new Set(settled.map((i) => normName(i.name)));
    const stale = (current ?? []).filter((i) => !settled.includes(i)).map((i) => i.id);
    if (stale.length) await supabase.from("shopping_items").delete().in("id", stale);

    const rows = wanted
      .filter((i) => !settledNames.has(normName(i.name)))
      .map((i, idx) => ({
        household_id: hid, list_id: listId, name: i.name, quantity: i.quantity, section: i.section, source: i.source,
        meal_ids: i.meal_ids, needs_check: i.needs_check, note: i.note, sort_order: idx,
        ingredient_id: i.ingredient_id, need_amount: i.need_amount, need_unit: i.need_unit, shop: i.shop,
        ...(() => {
          const prev = partial.get(i.ingredient_id ?? normName(i.name));
          if (prev) return { needs_check: false, have_some: prev.have_some, have_amount: prev.have_amount, have: false, from_stock: false };
          const stocked = inHouse.get(i);
          return { have_some: false, have_amount: null, have: false, from_stock: Boolean(stocked), ...stocked };
        })(),
      }));
    if (rows.length) {
      const { error } = await supabase.from("shopping_items").insert(rows);
      if (error) return { ok: false, error: error.message };
    }
  }

  revalidatePath("/list");
  return { ok: true, missing: built.missing };
}

export async function setChecked(id: string, checked: boolean): Promise<Result> {
  const { supabase } = await requireHousehold();
  const { error } = await supabase.from("shopping_items").update({ checked, checked_at: checked ? new Date().toISOString() : null }).eq("id", id);
  return error ? { ok: false, error: error.message } : { ok: true };
}

/** Answer a "got this?" pantry check. */
export async function answerCheck(id: string, have: boolean): Promise<Result> {
  const { supabase } = await requireHousehold();
  const { error } = await supabase.from("shopping_items").update({ needs_check: false, have, from_stock: false }).eq("id", id);
  return error ? { ok: false, error: error.message } : { ok: true };
}

/**
 * "We have some": with an amount (in the item's unit), the list shows only the
 * rest, and an item fully covered counts as had. Without one, it's flagged.
 */
export async function haveSome(id: string, amount: number | null): Promise<Result> {
  const { supabase } = await requireHousehold();
  const { data: item } = await supabase.from("shopping_items").select("need_amount").eq("id", id).single();
  if (!item) return { ok: false, error: "Item not found" };
  const covered = amount !== null && item.need_amount !== null && amount >= Number(item.need_amount);
  const { error } = await supabase
    .from("shopping_items")
    .update({ needs_check: false, have_amount: amount, have_some: amount === null, have: covered, from_stock: false })
    .eq("id", id);
  revalidatePath("/list");
  return error ? { ok: false, error: error.message } : { ok: true };
}

/** Add something by hand. Known things take their section and usual shop, unless a shop tab is open. */
export async function addItem(listId: string, text: string, shop?: string): Promise<Result> {
  const name = text.trim();
  if (!name) return { ok: false, error: "Type something to add" };
  const { supabase, household } = await requireHousehold();
  const dictionary = await getDictionary(supabase, household.id);
  const m = dictionary.length ? matchIngredient(name, buildIndex(dictionary)) : null;
  const known = m?.confidence === "auto" ? m.entry : null;
  const { error } = await supabase.from("shopping_items").insert({
    household_id: household.id, list_id: listId, name: name.charAt(0).toUpperCase() + name.slice(1),
    section: known?.section ?? guessSection(name), source: "manual", sort_order: 999,
    ingredient_id: known?.id ?? null,
    shop: shop && (SHOP_IDS as readonly string[]).includes(shop) ? shop : known?.shop ?? DEFAULT_SHOP,
  });
  revalidatePath("/list");
  return error ? { ok: false, error: error.message } : { ok: true };
}

/** A list for things that aren't tied to a plan (or before any plan exists). */
export async function ensureAdhocList(): Promise<Result & { id?: string }> {
  const { supabase, household } = await requireHousehold();
  const { data: existing } = await supabase.from("shopping_lists").select("id").eq("household_id", household.id).eq("kind", "adhoc").eq("status", "open").maybeSingle();
  if (existing) return { ok: true, id: existing.id };
  const { data, error } = await supabase.from("shopping_lists").insert({ household_id: household.id, kind: "adhoc", status: "open" }).select("id").single();
  revalidatePath("/list");
  return error ? { ok: false, error: error.message } : { ok: true, id: data.id };
}

export async function removeItem(id: string): Promise<Result> {
  const { supabase } = await requireHousehold();
  const { error } = await supabase.from("shopping_items").delete().eq("id", id);
  revalidatePath("/list");
  return error ? { ok: false, error: error.message } : { ok: true };
}

/** "We always have this": add to the always-have pantry and drop it from the list. */
export async function alwaysHave(itemId: string): Promise<Result> {
  const { supabase, household } = await requireHousehold();
  const { data: item } = await supabase.from("shopping_items").select("name, section").eq("id", itemId).single();
  if (!item) return { ok: false, error: "Item not found" };
  await savePantry({ name: item.name, tier: "always", section: item.section, regular_quantity: null });
  await supabase.from("shopping_items").delete().eq("id", itemId);
  void household;
  revalidatePath("/list");
  return { ok: true };
}

export async function finishList(listId: string): Promise<Result> {
  const { supabase } = await requireHousehold();
  const { error } = await supabase.from("shopping_lists").update({ status: "done" }).eq("id", listId);
  revalidatePath("/list");
  return error ? { ok: false, error: error.message } : { ok: true };
}

const Pantry = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1, "Give it a name"),
  tier: z.enum(["always", "usually", "regular"]),
  section: z.string().nullable().optional(),
  regular_quantity: z.string().trim().nullable().optional(),
});

export async function savePantry(input: z.input<typeof Pantry>): Promise<Result> {
  const p = Pantry.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Check the item" };
  const { supabase, household } = await requireHousehold();
  const row = {
    household_id: household.id,
    name: p.data.name.charAt(0).toUpperCase() + p.data.name.slice(1),
    tier: p.data.tier,
    section: p.data.section || guessSection(p.data.name),
    regular_quantity: p.data.regular_quantity || null,
  };
  let error;
  if (p.data.id) ({ error } = await supabase.from("pantry_items").update(row).eq("id", p.data.id));
  else {
    // Same name already there? Update its tier instead of failing on the unique name.
    const { data: same } = await supabase.from("pantry_items").select("id").eq("household_id", household.id).ilike("name", p.data.name).maybeSingle();
    ({ error } = same ? await supabase.from("pantry_items").update(row).eq("id", same.id) : await supabase.from("pantry_items").insert(row));
  }
  revalidatePath("/list");
  revalidatePath("/list/pantry");
  return error ? { ok: false, error: error.message } : { ok: true };
}

export async function deletePantry(id: string): Promise<Result> {
  const { supabase } = await requireHousehold();
  const { error } = await supabase.from("pantry_items").delete().eq("id", id);
  revalidatePath("/list/pantry");
  return error ? { ok: false, error: error.message } : { ok: true };
}

// ---------- ingredient dictionary ----------

/**
 * Link every meal ingredient that isn't linked yet (or was only a guess) to the
 * dictionary. Confident matches are linked and re-filed; guesses wait for review.
 */
export async function relinkIngredients(): Promise<{ ok: boolean; linked: number; review: number; unmatched: number }> {
  const { supabase, household } = await requireHousehold();
  const index = buildIndex(await getDictionary(supabase, household.id));
  const { data: rows } = await supabase
    .from("meal_ingredients")
    .select("id, name, quantity, unit, match_status, meals(kind)")
    .eq("household_id", household.id)
    .or("ingredient_id.is.null,match_status.eq.review");
  let linked = 0, review = 0, unmatched = 0;
  const updates: { id: string; patch: { ingredient_id: string; match_status: string; section?: string } }[] = [];
  for (const r of rows ?? []) {
    const ready = (r.meals as unknown as { kind: string } | null)?.kind === "ready";
    const m = ready ? matchExact(r.name, index) : matchIngredient(r.name, index, r.quantity === null ? null : Number(r.quantity), r.unit);
    if (!m.entry) {
      unmatched++;
      continue;
    }
    const patch = m.confidence === "auto"
      ? { ingredient_id: m.entry.id, match_status: "auto", section: m.entry.section }
      : { ingredient_id: m.entry.id, match_status: "review" };
    updates.push({ id: r.id, patch });
    if (m.confidence === "auto") linked++;
    else review++;
  }
  // A few at a time rather than one round trip after another.
  for (let i = 0; i < updates.length; i += 10) {
    await Promise.all(updates.slice(i, i + 10).map((u) => supabase.from("meal_ingredients").update(u.patch).eq("id", u.id)));
  }
  revalidatePath("/list/pantry");
  return { ok: true, linked, review, unmatched };
}

/**
 * Settle every meal ingredient called [names] as [ingredientId] (or a new
 * dictionary entry), and remember the name as an alias so it matches next time.
 */
export async function confirmIngredient(
  names: string[],
  target: { id: string } | { name: string; section: string; buy_as: "weight" | "volume" | "count" | "pack" | "bottle" },
): Promise<Result> {
  const { supabase, household } = await requireHousehold();
  let entry: { id: string; name: string; section: string; aliases: string[] } | null = null;
  if ("id" in target) {
    const { data } = await supabase.from("ingredients").select("id, name, section, aliases").eq("id", target.id).single();
    entry = data;
  } else {
    const name = target.name.trim();
    if (!name) return { ok: false, error: "Give it a name" };
    const { data, error } = await supabase
      .from("ingredients")
      .insert({ household_id: household.id, name: name.charAt(0).toUpperCase() + name.slice(1), section: target.section, buy_as: target.buy_as })
      .select("id, name, section, aliases")
      .single();
    if (error) return { ok: false, error: error.message.includes("duplicate") ? `“${name}” is already in the dictionary` : error.message };
    entry = data;
  }
  if (!entry) return { ok: false, error: "Ingredient not found" };

  const lower = names.map((n) => n.toLowerCase());
  const aliases = [...new Set([...entry.aliases, ...lower.filter((n) => n !== entry!.name.toLowerCase())])];
  await supabase.from("ingredients").update({ aliases }).eq("id", entry.id);

  const { data: rows } = await supabase.from("meal_ingredients").select("id, name").eq("household_id", household.id);
  const ids = (rows ?? []).filter((r) => lower.includes(r.name.toLowerCase())).map((r) => r.id);
  if (ids.length) {
    const { error } = await supabase
      .from("meal_ingredients")
      .update({ ingredient_id: entry.id, match_status: "confirmed", section: entry.section })
      .in("id", ids);
    if (error) return { ok: false, error: error.message };
  }
  revalidatePath("/list/pantry");
  revalidatePath("/list");
  return { ok: true };
}

/** Pantry tiers and ingredients to check, for the Pantry sheet on the Shopping page. */
export async function loadPantry() {
  const { getPantryData } = await import("@/lib/pantry-data");
  return getPantryData();
}

/**
 * Buy this at another shop. Remembered on the dictionary entry, so it lands
 * there next time too. Something not in the dictionary yet is added to it.
 */
export async function setItemShop(itemId: string, shop: string): Promise<Result> {
  if (!(SHOP_IDS as readonly string[]).includes(shop)) return { ok: false, error: "Unknown shop" };
  const { supabase, household } = await requireHousehold();
  const { data: item } = await supabase.from("shopping_items").select("id, name, section, ingredient_id, meal_ids").eq("id", itemId).single();
  if (!item) return { ok: false, error: "Item not found" };

  let ingredientId = item.ingredient_id as string | null;
  if (ingredientId) {
    await supabase.from("ingredients").update({ shop }).eq("id", ingredientId);
  } else {
    const { data: existing } = await supabase.from("ingredients").select("id").eq("household_id", household.id).ilike("name", item.name).maybeSingle();
    if (existing) {
      ingredientId = existing.id;
      await supabase.from("ingredients").update({ shop }).eq("id", existing.id);
    } else {
      const { data: created, error } = await supabase
        .from("ingredients")
        .insert({ household_id: household.id, name: item.name, section: item.section, buy_as: "pack", shop })
        .select("id")
        .single();
      if (error) return { ok: false, error: error.message };
      ingredientId = created.id;
    }
    // Link the meal lines this item came from, so rebuilding keeps the shop.
    const mealIds = (item.meal_ids ?? []) as string[];
    if (mealIds.length) {
      const { data: lines } = await supabase.from("meal_ingredients").select("id, name").in("meal_id", mealIds).is("ingredient_id", null);
      const ids = (lines ?? []).filter((l) => normName(tidyName(l.name)) === normName(item.name)).map((l) => l.id);
      if (ids.length) await supabase.from("meal_ingredients").update({ ingredient_id: ingredientId, match_status: "confirmed" }).in("id", ids);
    }
  }
  // Every open item for the same thing moves too.
  const { error } = await supabase.from("shopping_items").update({ shop, ingredient_id: ingredientId }).or(`id.eq.${item.id},ingredient_id.eq.${ingredientId}`);
  revalidatePath("/list");
  return error ? { ok: false, error: error.message } : { ok: true };
}
