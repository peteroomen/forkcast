"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { BackLink } from "@/components/BackLink";
import { dayLabel } from "@/lib/notifications";
import type { ReceiptReview } from "@/lib/receipt-data";
import type { ReceiptLine } from "@/lib/receipts";
import { lotLabel } from "@/lib/stock";
import { putAway, skipReceipt, type PutAway } from "../actions";

export function ReceiptReviewScreen({ receipt, lines, done, duplicate, tideLink }: ReceiptReview) {
  const router = useRouter();
  const [chosen, setChosen] = useState(() => new Set(lines.filter((l) => l.known).map((l) => l.item.id)));
  const [result, setResult] = useState<PutAway | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function toggle(id: string) {
    const next = new Set(chosen);
    if (!next.delete(id)) next.add(id);
    setChosen(next);
  }
  function save() {
    setError(null);
    start(async () => {
      const res = await putAway(receipt.id, [...chosen]);
      if (res.ok) setResult(res);
      else setError(res.error);
    });
  }
  function skip() {
    setError(null);
    start(async () => {
      const res = await skipReceipt(receipt.id);
      if (res.ok) router.push("/list");
      else setError(res.error);
    });
  }

  const known = lines.filter((l) => l.known);
  const food = lines.filter((l) => !l.known && l.item.kind === "food");
  const rest = lines.filter((l) => l.item.kind !== "food");

  return (
    <div className="mx-auto max-w-2xl">
      <BackLink fallback="/list" />
      <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight">{receipt.store ?? "Receipt"}</h1>
      {receipt.purchased_on && <p className="mt-1 text-[14px] text-muted">{dayLabel(receipt.purchased_on)}</p>}

      {result ? (
        <Done result={result} />
      ) : done ? (
        <p className="card mt-5 p-4 text-[15px] text-muted">This one has been put away. <Link href="/list/stock" className="text-brand underline">See what&apos;s in the house</Link></p>
      ) : duplicate ? (
        <div className="card mt-5 p-4">
          <p className="text-[16px] font-semibold">Scanned already?</p>
          <p className="mt-1 text-[15px] text-muted">This looks the same as a receipt you scanned before, so nothing has been put away. If it&apos;s a different shop, open it in Tide, tap “Looks right”, then come back.</p>
          {error && <p role="alert" className="mt-3 text-[14px] text-accent">{error}</p>}
          <div className="mt-4 flex gap-2">
            <button className="btn-primary flex-1" disabled={pending} onClick={skip}>Skip it</button>
            {tideLink && <a className="btn-ghost" href={tideLink} target="_blank" rel="noreferrer">Open in Tide</a>}
          </div>
        </div>
      ) : (
        <>
          <p className="mt-3 text-[15px]">Tick what to keep track of. Anything on your shopping list is ticked off either way.</p>
          <Group title="Used in meals" lines={known} chosen={chosen} onToggle={toggle} />
          <Group title="Other food" lines={food} chosen={chosen} onToggle={toggle} />
          {rest.length > 0 && <p className="mt-5 text-[13px] text-muted">Not food: {rest.map((l) => l.item.name).join(", ")}</p>}
          {error && <p role="alert" className="mt-4 rounded-xl bg-accent-soft p-3 text-[14px] text-accent">{error}</p>}
          <div className="mt-5 flex gap-2">
            <button className="btn-primary flex-1" disabled={pending} onClick={save}>{pending && <Loader2 className="size-4 animate-spin" />} Put away</button>
            <button className="btn-ghost" disabled={pending} onClick={skip}>Skip</button>
          </div>
        </>
      )}
    </div>
  );
}

function Group({ title, lines, chosen, onToggle }: { title: string; lines: ReceiptLine[]; chosen: Set<string>; onToggle: (id: string) => void }) {
  if (!lines.length) return null;
  return (
    <section className="mt-5">
      <h2 className="text-[12px] font-semibold tracking-wide text-muted uppercase">{title}</h2>
      <ul className="divide-y divide-line">
        {lines.map(({ item, lot }) => (
          <li key={item.id}>
            <label className="flex cursor-pointer items-center gap-3 py-2.5">
              <input type="checkbox" className="size-5 shrink-0 accent-brand" checked={chosen.has(item.id)} onChange={() => onToggle(item.id)} />
              <span className="min-w-0 flex-1">
                <span className="block text-[16px] font-medium">
                  {lot.name} <span className="font-normal text-muted">· {lotLabel(lot)}</span>
                  {item.unsure && <span className="ml-1.5 inline-block whitespace-nowrap rounded-full bg-warn-soft px-2 py-0.5 align-middle text-[11px] font-medium text-warn">Hard to read</span>}
                </span>
                <span className="block truncate text-[12px] text-muted">{item.raw_text}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Done({ result }: { result: PutAway }) {
  return (
    <section className="card mt-5 p-4" role="status">
      <p className="text-[16px] font-semibold">Put away</p>
      <p className="mt-1 text-[15px] text-muted">
        {result.added} {result.added === 1 ? "thing" : "things"} in the house, {result.ticked} off the shopping list.
      </p>
      {result.missing.length > 0 && (
        <div className="mt-3 rounded-xl bg-warn-soft p-3 text-[14px] text-warn">
          <p className="font-semibold">Still to get for planned meals:</p>
          <ul className="mt-1 list-disc pl-5">
            {result.missing.map((m) => <li key={m.name}>{m.name}{m.meals.length > 0 && ` (${m.meals.join(", ")})`}</li>)}
          </ul>
        </div>
      )}
      <Link href="/list" className="btn-primary mt-4 w-full">Back to shopping</Link>
    </section>
  );
}
