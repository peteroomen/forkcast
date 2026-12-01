"use client";

import { useEffect, useRef } from "react";

// history.back() is asynchronous. While a closed sheet's entry is still being
// popped, a sheet opening in its place (Swap → picker) must wait, or that pop
// would close the new sheet instead.
let pendingBacks = 0;
const waiting: (() => void)[] = [];
if (typeof window !== "undefined") {
  window.addEventListener("popstate", () => {
    if (pendingBacks === 0) return;
    pendingBacks--;
    if (pendingBacks === 0) waiting.splice(0).forEach((start) => start());
  });
}

/**
 * While a sheet is open, the phone's back gesture closes it instead of leaving
 * the page. Opening pushes a history entry (keeping Next's router state);
 * back pops it and closes the sheet. Closing any other way (✕, Save, tapping
 * outside) removes the entry again so history stays clean.
 */
export function useBackToClose(onClose: () => void) {
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const id = `sheet-${Math.random().toString(36).slice(2)}`;
    let active = true;
    let pushed = false;
    let poppedByBack = false;

    const onPop = () => {
      if (window.history.state?.forkcastSheet === id) return; // still ours: something above it closed
      if (!pushed || poppedByBack) return;
      poppedByBack = true;
      close.current();
    };
    const start = () => {
      if (!active) return;
      window.history.pushState({ ...window.history.state, forkcastSheet: id }, "");
      pushed = true;
      window.addEventListener("popstate", onPop);
    };
    if (pendingBacks > 0) waiting.push(start);
    else start();

    return () => {
      active = false;
      window.removeEventListener("popstate", onPop);
      if (pushed && !poppedByBack && window.history.state?.forkcastSheet === id) {
        pendingBacks++;
        window.history.back();
      }
    };
  }, []);
}
