"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Logo } from "./Logo";

/**
 * Hands off to the planner when there's a session cookie, else to sign-in.
 * Only the cookie's presence is checked (no Supabase client to download and
 * start): if it has expired, middleware refreshes it or sends us to /login.
 */
export function Launch() {
  const router = useRouter();
  useEffect(() => {
    const signedIn = /(?:^|;\s*)sb-[^=]+-auth-token(?:\.0)?=/.test(document.cookie);
    router.replace(signedIn ? "/plan" : "/login");
  }, [router]);
  return (
    <main className="grid min-h-dvh place-items-center">
      <Logo />
    </main>
  );
}
