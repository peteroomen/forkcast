"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireHousehold } from "@/lib/data";
import { localDate } from "@/lib/notifications";
import { claimedMessage, claimedRecipients } from "@/lib/nudges";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendPush, type StoredSubscription } from "@/lib/push";

type Result = { ok: true } | { ok: false; error: string };

/**
 * "I'll cook this night": the meal goes straight on the plan with the signed-in
 * person as cook, replacing what was there. Everyone else with notifications
 * on hears about it (after the response, so a push problem never blocks this).
 */
export async function claimNight(slotId: string, mealId: string): Promise<Result> {
  if (!z.string().uuid().safeParse(slotId).success || !z.string().uuid().safeParse(mealId).success) {
    return { ok: false, error: "Pick a night and a meal" };
  }
  const { supabase, household, members, user } = await requireHousehold();
  const me = members.find((m) => m.user_id === user.id);
  if (!me?.is_cook) return { ok: false, error: "Only cooks can claim a night" };

  const [slotRes, mealRes] = await Promise.all([
    supabase.from("plan_slots").select("id, date").eq("id", slotId).eq("household_id", household.id).maybeSingle(),
    supabase.from("meals").select("id, name").eq("id", mealId).eq("household_id", household.id).maybeSingle(),
  ]);
  const slot = slotRes.data;
  const meal = mealRes.data;
  if (!slot || !meal) return { ok: false, error: "That night or meal has gone. Refresh and try again." };
  const today = localDate(new Date(), household.timezone);
  if (slot.date < today) return { ok: false, error: "That night's been and gone" };

  const { error } = await supabase
    .from("plan_slots")
    .update({ slot_type: "cook", meal_id: meal.id, variation_id: null, cook_member_id: me.id, leftovers_of_slot_id: null })
    .eq("id", slot.id);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/plan");

  after(() => tellHousehold(household.id, user.id, claimedMessage(me.name, meal.name, slot.date, today)));
  return { ok: true };
}

async function tellHousehold(householdId: string, claimerUserId: string, message: ReturnType<typeof claimedMessage>) {
  try {
    // Other people's devices aren't visible through RLS; the service role reads them.
    const db = createAdminClient();
    const [subs, prefs] = await Promise.all([
      db.from("push_subscriptions").select("id, endpoint, p256dh, auth, user_id").eq("household_id", householdId),
      db.from("notification_prefs").select("user_id, claims").eq("household_id", householdId),
    ]);
    const to = new Set(claimedRecipients(subs.data ?? [], prefs.data ?? [], claimerUserId));
    const devices = (subs.data ?? []).filter((s) => to.has(s.user_id)) as StoredSubscription[];
    if (!devices.length) return;
    await sendPush(db, devices, message);
  } catch (e) {
    console.error("claim notification failed", (e as Error).message);
  }
}
