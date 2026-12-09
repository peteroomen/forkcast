/**
 * Claiming nights: who gets nudged to claim one, and what the household hears
 * when someone does. Pure functions so they can be tested; the cron route and
 * the claim action do the fetching and sending.
 */
import { addDays, timeToMinutes, type NotificationPayload } from "./notifications";

export interface NudgePlan {
  id: string;
  start_date: string;
  length_days: number;
  created_by: string | null;
}
export interface NudgeSlot { plan_id: string; date: string; slot_type: string; cook_member_id: string | null }
export interface NudgeMember { id: string; name: string; user_id: string | null; is_cook: boolean }

/** A plan needs this many nights left (today on) before a nudge is worth it. */
export const MIN_NIGHTS_LEFT = 2;

/** Nights from today to the plan's end. */
export function nightsLeft(plan: Pick<NudgePlan, "start_date" | "length_days">, today: string): number {
  const end = addDays(plan.start_date, plan.length_days);
  const from = plan.start_date > today ? plan.start_date : today;
  return Math.max(0, Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000));
}

/**
 * Who to ask "want a night?" about a plan: cooks with their own login, not
 * the household's main cook, not whoever made the plan, and not anyone who
 * already has a night coming up in it.
 */
export function claimNudgeTargets(
  plan: NudgePlan,
  slots: NudgeSlot[],
  members: NudgeMember[],
  primaryCookId: string | null,
  today: string,
): NudgeMember[] {
  if (nightsLeft(plan, today) < MIN_NIGHTS_LEFT) return [];
  const upcoming = slots.filter((s) => s.plan_id === plan.id && s.date >= today);
  return members.filter(
    (m) =>
      m.is_cook &&
      m.user_id !== null &&
      m.id !== primaryCookId &&
      m.user_id !== plan.created_by &&
      !upcoming.some((s) => s.slot_type === "cook" && s.cook_member_id === m.id),
  );
}

/** Sent once per plan per person (ref is the plan id). */
export function claimNudgeMessage(plan: Pick<NudgePlan, "id" | "length_days">): NotificationPayload {
  return {
    kind: "claim",
    ref: plan.id,
    title: `Want a night this ${plan.length_days <= 7 ? "week" : "fortnight"}?`,
    body: "Pick a night and what you'll cook, and it goes straight on the plan.",
    url: "/plan?claim=1",
  };
}

/** Nudges wait for waking hours: from the morning reminder to two hours after the evening one. */
export function nudgeWindowOpen(nowMinutes: number, morningAt: string, eveningAt: string): boolean {
  return nowMinutes >= timeToMinutes(morningAt) && nowMinutes < timeToMinutes(eveningAt) + 120;
}

/** "tonight", "tomorrow", "Thursday", or "Thursday 17 Dec" beyond the coming week. */
export function nightLabel(date: string, today: string): string {
  if (date === today) return "tonight";
  if (date === addDays(today, 1)) return "tomorrow";
  const d = new Date(`${date}T12:00:00Z`);
  const weekday = d.toLocaleDateString("en-NZ", { weekday: "long", timeZone: "UTC" });
  if (date < addDays(today, 7)) return weekday;
  return `${weekday} ${d.getUTCDate()} ${d.toLocaleDateString("en-NZ", { month: "short", timeZone: "UTC" })}`;
}

/** "Megan's cooking Thursday: Butter chicken", for everyone else. */
export function claimedMessage(cookName: string, mealName: string, date: string, today: string): NotificationPayload {
  return {
    kind: "claimed",
    ref: `${date}:${cookName}:${mealName}`,
    title: `${cookName}'s cooking ${nightLabel(date, today)}: ${mealName}`,
    body: "It's on the plan. Rebuild the shopping list if you've already made it.",
    url: "/plan",
  };
}

/** Everyone with a device signed up, except the person claiming and anyone who turned these off. */
export function claimedRecipients(
  subs: { user_id: string }[],
  prefs: { user_id: string; claims?: boolean | null }[],
  claimerUserId: string,
): string[] {
  const off = new Set(prefs.filter((p) => p.claims === false).map((p) => p.user_id));
  return [...new Set(subs.map((s) => s.user_id))].filter((u) => u !== claimerUserId && !off.has(u));
}
