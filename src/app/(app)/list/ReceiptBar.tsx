"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Camera, ChevronRight, Loader2, Plus, ReceiptText, X } from "lucide-react";
import { dayLabel } from "@/lib/notifications";
import type { ReceiptHead } from "@/lib/receipt-data";
import { MAX_PHOTOS, shrinkPhoto } from "@/lib/shrink-photo";
import { scanReceipt } from "./receipt/actions";

/** Scan a receipt after the shop, and any that are waiting to be put away. */
export function ReceiptBar({ receipts }: { receipts: ReceiptHead[] }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const urls = useRef<string[]>([]);
  const [photos, setPhotos] = useState<{ file: File; url: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [reading, start] = useTransition();
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  function add(files: FileList | null) {
    const next = Array.from(files ?? []).map((file) => ({ file, url: URL.createObjectURL(file) }));
    urls.current.push(...next.map((p) => p.url));
    setError(photos.length + next.length > MAX_PHOTOS ? `Use ${MAX_PHOTOS} photos or fewer for one receipt.` : null);
    setPhotos([...photos, ...next].slice(0, MAX_PHOTOS));
    if (input.current) input.current.value = "";
  }

  function read() {
    setError(null);
    start(async () => {
      try {
        const form = new FormData();
        for (const { file } of photos) form.append("photos", await shrinkPhoto(file, photos.length));
        const res = await scanReceipt(form);
        if (!res.ok) return setError(res.error);
        router.push(`/list/receipt/${res.id}`);
      } catch {
        setError("Couldn't read those photos. Try again.");
      }
    });
  }

  return (
    <section className="mt-4 space-y-2">
      <input ref={input} type="file" accept="image/*" multiple className="sr-only" tabIndex={-1} aria-label="Receipt photos" onChange={(e) => add(e.target.files)} />
      {receipts.map((r) => (
        <Link key={r.id} href={`/list/receipt/${r.id}`} className="card flex items-center gap-3 p-3">
          <ReceiptText className="size-5 shrink-0 text-brand" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[15px] font-medium">Put away: {r.store ?? "a shop"}</span>
            {r.purchased_on && <span className="block text-[13px] text-muted">{dayLabel(r.purchased_on)}</span>}
          </span>
          <ChevronRight className="size-4 shrink-0 text-muted" />
        </Link>
      ))}
      {photos.length === 0 ? (
        <button className="btn-ghost w-full" onClick={() => input.current?.click()}><Camera className="size-4" /> Scan a receipt</button>
      ) : (
        <div className="card p-4">
          <p className="text-[14px] text-muted">Long receipt? Add more photos from top to bottom, overlapping a little.</p>
          <ul className="mt-3 flex flex-wrap gap-2">
            {photos.map((p, i) => (
              <li key={p.url} className="relative">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.url} alt={`Photo ${i + 1}`} className="h-28 w-20 rounded-lg border border-line object-cover" />
                <button className="absolute top-1 right-1 rounded-full bg-surface p-1 text-ink" aria-label={`Remove photo ${i + 1}`} disabled={reading} onClick={() => setPhotos(photos.filter((x) => x !== p))}>
                  <X className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex gap-2">
            <button className="btn-primary flex-1" disabled={reading} onClick={read}>
              {reading && <Loader2 className="size-4 animate-spin" />} {reading ? "Reading…" : "Read receipt"}
            </button>
            <button className="btn-ghost" disabled={reading || photos.length >= MAX_PHOTOS} onClick={() => input.current?.click()}><Plus className="size-4" /> Photo</button>
          </div>
          {reading && <p role="status" className="mt-2 text-[13px] text-muted">A long receipt can take a minute.</p>}
        </div>
      )}
      {error && <p role="alert" className="rounded-xl bg-accent-soft p-3 text-[14px] text-accent">{error}</p>}
    </section>
  );
}
