import postgres from "postgres";
import type { Household, Member } from "../types";
import type { PlanMeal, PlanSlot } from "../plan-data";
import type { ShopIngredient } from "../shopping";

export type Tx = postgres.TransactionSql;
let pool: postgres.Sql | undefined;

export class InputError extends Error {}

export async function transaction<T>(user: string, action: (sql: Tx, home: Household) => Promise<T>) {
  if (!process.env.MCP_DATABASE_URL) throw new Error("Missing MCP_DATABASE_URL");
  const ca = process.env.MCP_DATABASE_CA?.replace(/\\n/g, "\n");
  pool ??= postgres(process.env.MCP_DATABASE_URL, {
    prepare: false, max: 3, idle_timeout: 20, ssl: { ca, rejectUnauthorized: true },
  });
  return pool.begin(sql => asUser(sql, user, action));
}

export async function asUser<T>(sql: Tx, user: string, action: (sql: Tx, home: Household) => Promise<T>) {
  await sql`set local role authenticated`;
  await sql`set local search_path = forkcast, pg_catalog`;
  await sql`set local statement_timeout = '5s'`;
  await sql`select set_config('request.jwt.claim.sub', ${user}, true)`;
  const homes = await sql<Household[]>`
    select h.* from households h join household_users u on h.id = u.household_id where u.user_id = ${user}`;
  if (homes.length !== 1) throw new InputError("Expected membership in one household.");
  return action(sql, homes[0]);
}

export async function library(sql: Tx, home: Household, planned: string[] = []) {
  const meals = await sql<(PlanMeal & { archived: boolean; servings: number | null })[]>`
    select m.id, m.name, m.archived, m.kind, m.course, m.effort, m.total_minutes, m.weeknight_ok, m.fresh_heavy,
      m.batch_friendly, m.protein, m.cuisine, m.target_interval_days, m.prep_note, m.prep_lead_hours,
      m.servings, s.days_since, s.avg_rating::float, s.latest_make_again,
      array(select c.member_id from meal_cooks c where c.meal_id=m.id) cook_ids,
      exists(select 1 from meal_ingredients i where i.meal_id=m.id) has_ingredients,
      coalesce((select json_agg(json_build_object('id',v.id,'name',v.name) order by v.sort_order)
        from meal_variations v where v.meal_id=m.id and not v.archived),'[]') variations
    from meals m join meal_stats s on s.meal_id=m.id
    where m.household_id=${home.id} and (not m.archived or m.id = any(${planned}::uuid[])) order by m.name, m.id`;
  const ingredients = await sql<ShopIngredient[]>`
    select meal_id, variation_id, name, quantity::float, unit, section, optional, ingredient_id
    from meal_ingredients where household_id=${home.id} order by sort_order, id`;
  return { meals, ingredients };
}

export async function members(sql: Tx, home: Household) {
  return sql<Pick<Member, "id" | "name" | "is_cook" | "gives_feedback">[]>`
    select id, name, is_cook, gives_feedback from members where household_id=${home.id} order by sort_order`;
}

export async function slots(sql: Tx, home: Household, plan: string) {
  return sql<PlanSlot[]>`
    select id, plan_id, date::text, slot_type, meal_id, variation_id, cook_member_id,
      leftovers_of_slot_id, is_busy_night, note from plan_slots
    where household_id=${home.id} and plan_id=${plan} order by date`;
}
