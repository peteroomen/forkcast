"use client";

import { useState } from "react";
import { ExternalLink, Loader2, Shuffle, Sparkles, X } from "lucide-react";
import type { PlanSuggestion } from "@/lib/recipe-ideas";
import { acceptSuggestion, dismissSuggestion, swapSuggestion } from "./try-new-actions";

/**
 * "Something new" on its night: a RecipeTin Eats recipe the family hasn't
 * tried. Accept brings it into the library and onto the night; Another idea
 * swaps it; Not for us drops it for good.
 */
export function TryNewCard({
  suggestion, replacing, onChange, onAccepted,
}: {
  suggestion: PlanSuggestion;
  /** The meal already on this night, if any (accepting replaces it). */
  replacing?: string;
  onChange: (s: PlanSuggestion | null) => void;
  onAccepted: (mealId: string, slotId: string) => void;
}) {
  const [busy, setBusy] = useState<"accept" | "swap" | "dismiss" | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Plain async (not a transition) so the optimistic dismiss shows at once.
  async function run(kind: "accept" | "swap" | "dismiss") {
    setBusy(kind);
    setError(null);
    if (kind === "accept") {
      const res = await acceptSuggestion(suggestion.id);
      // On success keep showing progress until the plan swaps the card for the meal.
      if (res.ok) return onAccepted(res.mealId, res.slotId);
      setError(res.error);
    } else if (kind === "swap") {
      const res = await swapSuggestion(suggestion.id);
      if (res.ok) onChange(res.suggestion);
      else setError(res.error);
    } else {
      const before = suggestion;
      onChange(null); // optimistic: the night goes back to normal straight away
      const res = await dismissSuggestion(suggestion.id);
      if (!res.ok) onChange(before);
    }
    setBusy(null);
  }

  return (
    <div className="mt-2 rounded-xl border border-dashed border-brand/60 bg-brand-soft/50 p-2.5" data-testid="try-new">
      <p className="flex items-center gap-1 text-[12px] font-semibold tracking-wide text-brand uppercase">
        <Sparkles className="size-3.5" /> Something new{replacing ? ` · instead of ${replacing}?` : ""}
      </p>
      <div className="mt-1.5 flex gap-2.5">
        {suggestion.image_url && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={suggestion.image_url} alt="" className="size-14 shrink-0 rounded-lg object-cover" loading="lazy" referrerPolicy="no-referrer" />
        )}
        <a href={suggestion.url} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1">
          <span className="line-clamp-2 text-[15px] leading-snug font-semibold">{suggestion.title}</span>
          <span className="mt-0.5 inline-flex items-center gap-1 text-[12px] text-muted">
            RecipeTin Eats <ExternalLink className="size-3" />
          </span>
        </a>
      </div>
      {busy === "accept" ? (
        <p className="mt-2 flex items-center gap-2 text-[13px] text-muted" role="status">
          <Loader2 className="size-4 animate-spin" /> Adding it to your meals…
        </p>
      ) : (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <button className="btn-primary px-3 py-1.5 text-[13px]" onClick={() => run("accept")} disabled={!!busy}>
            Let&apos;s try it
          </button>
          <button className="btn-ghost px-3 py-1.5 text-[13px]" onClick={() => run("swap")} disabled={!!busy}>
            {busy === "swap" ? <Loader2 className="size-3.5 animate-spin" /> : <Shuffle className="size-3.5" />} Another idea
          </button>
          <button className="ml-auto inline-flex items-center gap-1 px-1 py-1.5 text-[13px] text-muted" onClick={() => run("dismiss")} disabled={!!busy}>
            <X className="size-3.5" /> Not for us
          </button>
        </div>
      )}
      {error && <p className="mt-1.5 text-[13px] text-accent">{error}</p>}
    </div>
  );
}
