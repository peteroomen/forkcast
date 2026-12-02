import { BookOpen, Brain, Microwave } from "lucide-react";
import type { MealKind } from "@/lib/types";

export const KIND_LABEL: Record<MealKind, string> = { head: "From my head", recipe: "Recipe", ready: "Ready-made" };
/** Background + text classes for each kind's badge. */
export const KIND_TONE: Record<MealKind, string> = {
  head: "bg-brand-soft text-brand",
  recipe: "bg-accent-soft text-accent",
  ready: "bg-warn-soft text-warn",
};

export function KindIcon({ kind, className = "size-3.5" }: { kind: MealKind; className?: string }) {
  if (kind === "recipe") return <BookOpen className={className} />;
  if (kind === "ready") return <Microwave className={className} />;
  return <Brain className={className} />;
}

/** The "Recipe / From my head / Ready-made" pill. */
export function KindBadge({ kind }: { kind: MealKind }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 ${KIND_TONE[kind]}`}>
      <KindIcon kind={kind} /> {KIND_LABEL[kind]}
    </span>
  );
}

/** What the method is called for each kind. */
export const METHOD_LABEL: Record<MealKind, string> = { head: "How I make it", recipe: "Method", ready: "How to heat it" };
