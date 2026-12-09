"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Copy, Loader2, Share2, X } from "lucide-react";
import { useBackToClose } from "@/lib/use-back-to-close";
import { createInvite } from "./invite-actions";

/** Make a single-use join link for someone in the household, ready to send. */
export function InviteSheet({ memberId, name, onClose }: { memberId: string; name: string; onClose: () => void }) {
  useBackToClose(onClose);
  const [link, setLink] = useState<string | null>(null);
  const [expires, setExpires] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  useEffect(() => {
    let live = true;
    createInvite(memberId).then((res) => {
      if (!live) return;
      if (!res.ok) return setError(res.error);
      setLink(`${window.location.origin}/join/${res.token}`);
      setExpires(new Date(res.expires_at).toLocaleDateString("en-NZ", { weekday: "short", day: "numeric", month: "short" }));
    });
    return () => {
      live = false;
    };
  }, [memberId]);

  async function copy() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Couldn't copy. Press and hold the link to copy it.");
    }
  }

  async function share() {
    if (!link) return;
    try {
      await navigator.share({ title: "Forkcast", text: `Here's your Forkcast link, ${name}. It signs you in to our meal plan.`, url: link });
    } catch {
      // Cancelled: nothing to do.
    }
  }

  // On <body>, so the bottom nav can't sit on top of it.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" onClick={onClose}>
      <div
        role="dialog"
        aria-label={`Invite ${name}`}
        className="w-full max-w-md rounded-t-3xl bg-surface p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <h2 className="font-display text-xl font-semibold">Invite {name}</h2>
          <button className="grid size-9 place-items-center text-muted" onClick={onClose} aria-label="Close">
            <X className="size-5" />
          </button>
        </div>
        <p className="mt-1 text-[14px] text-muted">
          Send {name} this link. They sign in with Google or their email and land straight in your household, with the same
          access as you. It works once{expires ? `, until ${expires}` : ""}.
        </p>

        <div className="mt-4 rounded-xl border border-line bg-surface-2 p-3 font-mono text-[13px] break-all select-all" data-testid="invite-link">
          {link ?? (error ? "—" : <Loader2 className="size-4 animate-spin" />)}
        </div>

        <div className="mt-3 flex gap-2">
          {canShare && (
            <button className="btn-primary flex-1" onClick={share} disabled={!link}>
              <Share2 className="size-4" /> Share
            </button>
          )}
          <button className={`${canShare ? "btn-ghost" : "btn-primary"} flex-1`} onClick={copy} disabled={!link}>
            {copied ? <Check className="size-4" /> : <Copy className="size-4" />} {copied ? "Copied" : "Copy link"}
          </button>
        </div>
        {error && <p className="mt-2 text-[13px] text-accent">{error}</p>}
      </div>
    </div>,
    document.body,
  );
}
