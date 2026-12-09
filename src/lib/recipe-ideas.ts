import "server-only";
import { requireHousehold } from "./data";
import { localDate } from "./notifications";
import { isWeekendNight, normaliseUrl, parseWpPosts, pickIdea, placeSuggestion, searchTerms, tasteProfile, type PlacementDay, type RecipeIdea } from "./try-new";

type Db = Awaited<ReturnType<typeof requireHousehold>>["supabase"];

export interface PlanSuggestion {
  id: string;
  plan_id: string;
  slot_id: string;
  title: string;
  url: string;
  image_url: string | null;
  query: string | null;
  status: "suggested" | "accepted" | "dismissed";
  meal_id: string | null;
  seen_urls: string[];
}

const SITE = "https://www.recipetineats.com";
/** Generic and descriptive: no personal details. */
const USER_AGENT = "ForkcastMealPlanner/1.0 (family meal planner; occasional recipe ideas)";
const CACHE_DAYS = 7;

/**
 * Search RecipeTin Eats (its WordPress REST API: small pages, only the fields
 * we use), cached per household for a week.
 */
export async function searchRecipeTin(supabase: Db, householdId: string, query: string): Promise<RecipeIdea[]> {
  const q = query.trim().toLowerCase();
  const { data: cached } = await supabase
    .from("recipe_idea_cache")
    .select("results, fetched_at")
    .eq("household_id", householdId)
    .eq("query", q)
    .maybeSingle();
  if (cached && Date.now() - new Date(cached.fetched_at).getTime() < CACHE_DAYS * 86400000) return cached.results as RecipeIdea[];

  const url = `${SITE}/wp-json/wp/v2/posts?search=${encodeURIComponent(q)}&per_page=10&_fields=link,title,class_list,yoast_head_json.og_image`;
  const res = await fetch(url, { headers: { "User-Agent": USER_AGENT, Accept: "application/json" }, signal: AbortSignal.timeout(8000), cache: "no-store" });
  if (!res.ok) throw new Error(`RecipeTin Eats returned ${res.status}`);
  const results = parseWpPosts(await res.json());
  await supabase.from("recipe_idea_cache").upsert({ household_id: householdId, query: q, results, fetched_at: new Date().toISOString() });
  return results;
}

/**
 * Find and store this plan's new idea. Picks the night (or keeps [slotId]),
 * searches with terms from what the family likes, and skips anything already
 * in the library, dismissed, or offered before in this plan.
 * Returns null when there's no suitable night or nothing new turned up.
 */
export async function findSuggestion(opts: { planId: string; slotId?: string; seed?: number }): Promise<PlanSuggestion | null> {
  const { supabase, household, members } = await requireHousehold();
  const hid = household.id;
  const today = localDate(new Date(), household.timezone);
  const primary = members.find((m) => m.is_cook)?.id ?? null;

  const [slotsRes, mealsRes, statsRes, dismissedRes, currentRes] = await Promise.all([
    supabase.from("plan_slots").select("id, date, slot_type, cook_member_id, is_busy_night, meal_id").eq("plan_id", opts.planId).order("date"),
    supabase.from("meals").select("id, course, cuisine, protein, source_url").eq("household_id", hid),
    supabase.from("meal_stats").select("meal_id, days_since, avg_rating, latest_make_again").eq("household_id", hid),
    supabase.from("recipe_idea_dismissals").select("url").eq("household_id", hid),
    supabase.from("plan_suggestions").select("*").eq("plan_id", opts.planId).maybeSingle(),
  ]);
  const slots = (slotsRes.data ?? []) as (PlacementDay & { id: string })[];
  const current = currentRes.data as PlanSuggestion | null;

  let index = opts.slotId ? slots.findIndex((s) => s.id === opts.slotId) : -1;
  if (index < 0) index = placeSuggestion(slots, primary, today) ?? -1;
  if (index < 0) return null;
  const slot = slots[index];

  const stats = new Map((statsRes.data ?? []).map((s) => [s.meal_id, s]));
  const meals = (mealsRes.data ?? []).map((m) => {
    const s = stats.get(m.id);
    return {
      course: m.course, cuisine: m.cuisine, protein: m.protein, days_since: s?.days_since ?? null,
      avg_rating: s?.avg_rating == null ? null : Number(s.avg_rating), latest_make_again: s?.latest_make_again ?? null,
    };
  });
  const exclude = [
    ...(mealsRes.data ?? []).map((m) => m.source_url).filter((u): u is string => !!u),
    ...(dismissedRes.data ?? []).map((d) => d.url),
    ...(current?.seen_urls ?? []),
    ...(current ? [current.url] : []),
  ];
  const seed = opts.seed ?? (current?.seen_urls.length ?? 0) + 1;
  const weekend = isWeekendNight(slot.date);

  let idea: RecipeIdea | null = null;
  let query: string | null = null;
  for (const term of searchTerms(tasteProfile(meals), seed, 3)) {
    try {
      idea = pickIdea(await searchRecipeTin(supabase, hid, term), { exclude, weekend, seed, query: term });
    } catch (e) {
      console.error("RecipeTin Eats search failed", e);
      break; // the site's down or blocking: don't keep trying
    }
    if (idea) {
      query = term;
      break;
    }
  }
  if (!idea) return null;

  const seen = [...new Set([...(current?.seen_urls ?? []), ...(current ? [normaliseUrl(current.url)] : [])])];
  const { data, error } = await supabase
    .from("plan_suggestions")
    .upsert(
      {
        household_id: hid, plan_id: opts.planId, slot_id: slot.id, title: idea.title, url: idea.url, image_url: idea.image_url,
        query, status: "suggested", meal_id: null, seen_urls: seen, updated_at: new Date().toISOString(),
      },
      { onConflict: "plan_id" },
    )
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return data as PlanSuggestion;
}
