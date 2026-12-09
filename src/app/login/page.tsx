"use client";

import { useEffect, useState } from "react";
import { Mail } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Logo } from "@/components/Logo";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [joining, setJoining] = useState(false);

  // Arriving from an invite (/join/<token>): come back there after signing in.
  useEffect(() => {
    setJoining(rememberNext().startsWith("/join/"));
  }, []);

  async function google() {
    setError(null);
    const { error } = await createClient().auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: `${window.location.origin}/auth/callback` },
    });
    if (error) setError(error.message);
  }

  async function magicLink(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    const { error } = await createClient().auth.signInWithOtp({
      email,
      // Only an invite can make a new account.
      options: { emailRedirectTo: `${window.location.origin}/auth/callback`, shouldCreateUser: rememberNext().startsWith("/join/") },
    });
    setLoading(false);
    if (error) setError(error.message);
    else setSent(true);
  }

  return (
    <main className="flex min-h-dvh items-center justify-center px-4">
      <div className="card w-full max-w-sm p-6">
        <Logo />
        <p className="mt-2 mb-6 text-[15px] text-muted">
          {joining ? "You've been invited to a household. Sign in to join it." : "Dinner, sorted a fortnight at a time."}
        </p>

        <button onClick={google} className="btn-ghost w-full">
          <svg viewBox="0 0 24 24" className="size-4" aria-hidden>
            <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.8z" />
            <path fill="#34A853" d="M12 24c3.2 0 6-1.1 7.9-2.9l-3.9-3a7.2 7.2 0 0 1-10.8-3.8h-4v3.1A12 12 0 0 0 12 24z" />
            <path fill="#FBBC05" d="M5.2 14.3a7.2 7.2 0 0 1 0-4.6V6.6h-4a12 12 0 0 0 0 10.8l4-3.1z" />
            <path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.2 6.6l4 3.1A7.2 7.2 0 0 1 12 4.8z" />
          </svg>
          Continue with Google
        </button>

        <div className="my-5 flex items-center gap-3 text-xs text-muted">
          <span className="h-px flex-1 bg-line" /> or <span className="h-px flex-1 bg-line" />
        </div>

        {sent ? (
          <p className="rounded-xl bg-brand-soft p-3 text-[15px] text-brand">Check your email for a sign-in link.</p>
        ) : (
          <form onSubmit={magicLink} className="space-y-3">
            <input
              type="email"
              required
              className="input"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <button className="btn-primary w-full" disabled={loading}>
              <Mail className="size-4" /> Email me a link
            </button>
          </form>
        )}
        {error && <p className="mt-3 text-sm text-accent">{error}</p>}
      </div>
    </main>
  );
}

/**
 * Where to go after signing in (`?next=`), kept in a short-lived cookie that
 * /auth/callback reads. A cookie rather than a query on the redirect URL, so
 * Supabase's redirect allow-list doesn't need to change.
 */
function rememberNext(): string {
  const next = new URLSearchParams(window.location.search).get("next") ?? "";
  if (!next.startsWith("/") || next.startsWith("//")) {
    document.cookie = "fc_next=; path=/; max-age=0";
    return "";
  }
  document.cookie = `fc_next=${encodeURIComponent(next)}; path=/; max-age=3600; samesite=lax`;
  return next;
}
