"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { ChefHat, ChevronLeft, ChevronRight, Hand, Search, X } from "lucide-react";
import type { Member } from "@/lib/types";
import type { PlanPageData, PlanSlot } from "@/lib/plan-data";
import { dayLabel } from "@/lib/notifications";
import { useBackToClose } from "@/lib/use-back-to-close";
import { claimNight } from "./claim-actions";

type Overrides = Record<string, Partial<PlanSlot>>;

/**
 * Claimed nights show straight away: the plan data is overlaid with the claim
 * until the server's copy (which includes it) comes back. `rev` changes on
 * each claim so the editor re-reads its slots.
 */
export function useClaimOverlay(server: PlanPageData) {
  const [over, setOver] = useState<Overrides>({});
  const [rev, setRev] = useState(0);
  useEffect(() => setOver({}), [server]);
  const data = useMemo(
    () =>
      Object.keys(over).length
        ? { ...server, plans: server.plans.map((p) => ({ ...p, slots: p.slots.map((s) => (over[s.id] ? { ...s, ...over[s.id] } : s)) })) }
        : server,
    [server, over],
  );
  return {
    data,
    rev,
    set(slotId: string, patch: Partial<PlanSlot> | null) {
      setOver((o) => {
        const { [slotId]: _drop, ...rest } = o;
        return patch ? { ...rest, [slotId]: patch } : rest;
      });
      setRev((r) => r + 1);
    },
  };
}

type Overlay = ReturnType<typeof useClaimOverlay>;

/** "Claim a night" for cooks other than the main one. */
export function ClaimNight({ overlay, members, meId }: { overlay: Overlay; members: Member[]; meId: string | null }) {
  const { data } = overlay;
  const me = members.find((m) => m.id === meId) ?? null;
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [, start] = useTransition();

  const nights = useMemo(
    () => data.plans.flatMap((p) => p.slots).filter((s) => s.date >= data.today && !data.logged[s.date]),
    [data],
  );
  const canClaim = !!me && me.is_cook && me.id !== data.primaryCookId && nights.length > 0;

  // Opened from the "Want a night?" notification (/plan?claim=1).
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("claim") !== "1") return;
    url.searchParams.delete("claim");
    window.history.replaceState(window.history.state, "", url.pathname + url.search);
    if (canClaim) setOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!canClaim || !me) return null;

  function choose(slot: PlanSlot, mealId: string) {
    setOpen(false);
    setError(null);
    overlay.set(slot.id, { slot_type: "cook", meal_id: mealId, variation_id: null, cook_member_id: me!.id, leftovers_of_slot_id: null });
    start(async () => {
      const res = await claimNight(slot.id, mealId);
      if (!res.ok) {
        overlay.set(slot.id, null);
        setError(res.error);
      }
    });
  }

  return (
    <>
      <button className="btn-ghost mt-4 w-full" onClick={() => setOpen(true)}>
        <Hand className="size-4" /> Claim a night
      </button>
      {error && <p className="mt-2 text-[13px] text-accent">{error}</p>}
      {open && <ClaimSheet data={data} nights={nights} members={members} me={me} onChoose={choose} onClose={() => setOpen(false)} />}
    </>
  );
}

function ClaimSheet({
  data, nights, members, me, onChoose, onClose,
}: {
  data: PlanPageData;
  nights: PlanSlot[];
  members: Member[];
  me: Member;
  onChoose: (slot: PlanSlot, mealId: string) => void;
  onClose: () => void;
}) {
  useBackToClose(onClose);
  const [night, setNight] = useState<PlanSlot | null>(null);
  const [q, setQ] = useState("");
  const mealName = new Map(data.meals.map((m) => [m.id, m.name]));
  const member = new Map(members.map((m) => [m.id, m]));

  const needle = q.trim().toLowerCase();
  const mains = data.meals.filter((m) => m.course === "main" && (!needle || m.name.toLowerCase().includes(needle)));
  const mine = mains.filter((m) => m.cook_ids.includes(me.id));
  const others = mains.filter((m) => !m.cook_ids.includes(me.id));

  function planned(s: PlanSlot): string {
    if (s.slot_type === "takeaway") return "Takeaway";
    if (s.slot_type === "out") return "Out";
    if (s.slot_type === "leftovers") return "Leftovers";
    return s.meal_id ? mealName.get(s.meal_id) ?? "A meal" : "Nothing yet";
  }

  const mealRow = (m: { id: string; name: string }) => (
    <li key={m.id}>
      <button className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-[15px] hover:bg-surface-2" onClick={() => onChoose(night!, m.id)}>
        <span className="min-w-0 truncate">{m.name}</span>
        <ChevronRight className="size-4 shrink-0 text-muted" />
      </button>
    </li>
  );
  const heading = (t: string) => <p className="px-3 pt-3 pb-1 text-[12px] font-semibold tracking-wide text-muted uppercase">{t}</p>;

  // On <body>, so the bottom nav can't sit on top of it.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" onClick={onClose}>
      <div
        role="dialog"
        aria-label="Claim a night"
        className="flex max-h-[88dvh] w-full max-w-md flex-col rounded-t-3xl bg-surface pb-[env(safe-area-inset-bottom)] sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2 p-4 pb-2">
          <div className="flex items-start gap-1">
            {night && (
              <button className="-ml-1 p-1 text-muted" onClick={() => { setNight(null); setQ(""); }} aria-label="Pick another night">
                <ChevronLeft className="size-5" />
              </button>
            )}
            <div>
              <p className="text-[13px] text-muted">{night ? `${dayLabel(night.date)} · you're cooking` : "It goes straight on the plan"}</p>
              <h2 className="font-display text-xl font-semibold">{night ? "What will you make?" : "Which night?"}</h2>
            </div>
          </div>
          <button onClick={onClose} className="p-1 text-muted" aria-label="Close"><X className="size-5" /></button>
        </div>

        {!night ? (
          <ul className="overflow-y-auto px-2 pb-3">
            {nights.map((s) => {
              const cook = s.slot_type === "cook" && s.cook_member_id ? member.get(s.cook_member_id) : null;
              const mineNight = cook?.id === me.id;
              const taken = !!cook && !mineNight && cook.id !== data.primaryCookId;
              return (
                <li key={s.id}>
                  <button
                    className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-surface-2 disabled:opacity-50"
                    onClick={() => setNight(s)}
                    disabled={taken}
                  >
                    <span className="w-24 shrink-0 text-[14px] font-medium">{dayLabel(s.date)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px]">{planned(s)}</span>
                      {cook && (
                        <span className="flex items-center gap-1 text-[12px] text-muted">
                          <span className="size-2 rounded-full" style={{ background: cook.colour ?? "var(--muted)" }} />
                          {mineNight ? "You" : cook.name}
                        </span>
                      )}
                    </span>
                    {mineNight ? (
                      <span className="chip shrink-0" data-on>Yours</span>
                    ) : taken ? (
                      <span className="chip shrink-0">{cook!.name}&apos;s</span>
                    ) : (
                      <ChevronRight className="size-4 shrink-0 text-muted" />
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <>
            <div className="relative px-4 pb-2">
              <Search className="pointer-events-none absolute top-1/2 left-7 size-4 -translate-y-[60%] text-muted" />
              <input className="input py-2 pl-9" placeholder="Search all meals" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            <div className="overflow-y-auto px-2 pb-3">
              {mine.length > 0 && (
                <>
                  {heading("Your meals")}
                  <ul>{mine.map(mealRow)}</ul>
                </>
              )}
              {others.length > 0 && (
                <>
                  {heading(mine.length ? "Everything else" : "All meals")}
                  <ul>{others.map(mealRow)}</ul>
                </>
              )}
              {!mine.length && !others.length && <p className="px-3 py-4 text-[14px] text-muted">No meals match “{q}”.</p>}
              {!needle && !mine.length && (
                <p className="flex items-center gap-1.5 px-3 pt-3 text-[12px] text-muted">
                  <ChefHat className="size-3.5" /> Meals you cook show first once they&apos;re marked as yours in the library.
                </p>
              )}
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
