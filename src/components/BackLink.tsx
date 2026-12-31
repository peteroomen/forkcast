"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { previousPath } from "./NavHistory";

const LABELS: [RegExp, string][] = [
  [/^\/plan/, "Plan"],
  [/^\/list\/pantry/, "Pantry"],
  [/^\/list\/stock/, "In the house"],
  [/^\/list/, "Shopping"],
  [/^\/library\/[^/]+$/, "Meal"],
  [/^\/library/, "Meals"],
  [/^\/settings/, "Settings"],
];

/**
 * "← Back" that returns to wherever you came from inside the app (Plan,
 * Shopping, Meals...), named after it. Opened directly (a link, a
 * notification), it goes to [fallback] instead.
 */
export function BackLink({ fallback, className = "" }: { fallback: string; className?: string }) {
  const router = useRouter();
  // Known only in the browser, after the page appears (keeps server and client renders the same).
  const [prev, setPrev] = useState<string | null>(null);
  useEffect(() => setPrev(previousPath()), []);
  const label = LABELS.find(([re]) => re.test(prev ?? fallback))?.[1] ?? "Back";
  return (
    <button
      onClick={() => (previousPath() ? router.back() : router.push(fallback))}
      className={`-ml-2 inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[14px] text-muted hover:text-ink ${className}`}
    >
      <ArrowLeft className="size-4" /> {label}
    </button>
  );
}
