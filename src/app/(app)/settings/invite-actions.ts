"use server";

import { randomBytes } from "node:crypto";
import { z } from "zod";
import { requireHousehold } from "@/lib/data";

/**
 * A fresh single-use link for a person in the household who has no login yet.
 * Earlier unused links for them stop working.
 */
export async function createInvite(memberId: string): Promise<{ ok: true; token: string; expires_at: string } | { ok: false; error: string }> {
  if (!z.string().uuid().safeParse(memberId).success) return { ok: false, error: "Save this person first" };
  const { supabase, household, members } = await requireHousehold();
  const m = members.find((x) => x.id === memberId);
  if (!m) return { ok: false, error: "Save this person first" };
  if (m.user_id) return { ok: false, error: `${m.name} can already sign in` };

  await supabase.from("household_invites").delete().eq("member_id", memberId).is("used_at", null);
  const token = randomBytes(24).toString("base64url");
  const { data, error } = await supabase
    .from("household_invites")
    .insert({ token, household_id: household.id, member_id: memberId })
    .select("expires_at")
    .single();
  if (error) return { ok: false, error: error.message };
  return { ok: true, token, expires_at: data.expires_at };
}
