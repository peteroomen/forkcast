import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { claimNudgeMessage, claimNudgeTargets, type NudgeMember, type NudgePlan, type NudgeSlot } from "./nudges";
import { addDays, type NotificationPayload } from "./notifications";

/**
 * "Want a night?" nudges due in a household, by user id. The cron's send log
 * (kind "claim", ref = plan id) makes each one go out once per plan per person.
 */
export async function claimNudgesFor(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: SupabaseClient<any, "forkcast", any>,
  householdId: string,
  today: string,
): Promise<Map<string, NotificationPayload[]>> {
  const out = new Map<string, NotificationPayload[]>();
  const [plans, members] = await Promise.all([
    db.from("plans").select("id, start_date, length_days, created_by").eq("household_id", householdId).gte("start_date", addDays(today, -14)),
    db.from("members").select("id, name, user_id, is_cook, sort_order").eq("household_id", householdId).order("sort_order"),
  ]);
  const open = ((plans.data ?? []) as NudgePlan[]).filter((p) => addDays(p.start_date, p.length_days) > today);
  if (!open.length || !members.data?.length) return out;
  const { data: slots } = await db
    .from("plan_slots")
    .select("plan_id, date, slot_type, cook_member_id")
    .in("plan_id", open.map((p) => p.id))
    .gte("date", today);
  const ms = members.data as (NudgeMember & { sort_order: number })[];
  const primaryCookId = ms.find((m) => m.is_cook)?.id ?? null;
  for (const plan of open) {
    for (const m of claimNudgeTargets(plan, (slots ?? []) as NudgeSlot[], ms, primaryCookId, today)) {
      out.set(m.user_id!, [...(out.get(m.user_id!) ?? []), claimNudgeMessage(plan)]);
    }
  }
  return out;
}
