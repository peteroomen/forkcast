"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

// The in-app path before the current one, so Back buttons know where they go.
let current: string | null = null;
let previous: string | null = null;

/**
 * Where you were before this page. Safe to call while a page first renders,
 * before this component has recorded the navigation: then the "current" path
 * is still the page you came from.
 */
export function previousPath(): string | null {
  if (typeof window === "undefined") return null;
  return current && current !== window.location.pathname ? current : previous;
}

/** Mount once in the app layout: records in-app navigation. */
export function NavHistory() {
  const path = usePathname();
  useEffect(() => {
    if (path === current) return;
    previous = current;
    current = path;
  }, [path]);
  return null;
}
