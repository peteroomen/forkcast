"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Check, Loader2, Plus, RefreshCw } from "lucide-react";
import { SECTIONS } from "@/lib/sections";
import { confirmIngredient, relinkIngredients } from "../actions";

export interface ReviewGroup {
  key: string;
  names: string[];
  meals: string[];
  guess: { id: string; name: string; section: string } | null;
}

type Dict = { id: string; name: string; section: string }[];

/** Ingredients the matcher couldn't place (or only guessed): settle them once, for every meal. */
export function IngredientReview({ groups, dictionary }: { groups: ReviewGroup[]; dictionary: Dict }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [note, setNote] = useState<string | null>(null);

  function rematch() {
    setNote(null);
    start(async () => {
      const r = await relinkIngredients();
      setNote(`Linked ${r.linked} automatically${r.review ? `, ${r.review} to check` : ""}${r.unmatched ? `, ${r.unmatched} not recognised` : ""}.`);
      router.refresh();
    });
  }

  return (
    <section className="card p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-semibold">Ingredients to check</h2>
          <p className="text-[13px] text-muted">
            Names Forkcast couldn&apos;t place. Settle each once and every meal using it is fixed.
          </p>
        </div>
        <button className="btn-ghost shrink-0 px-3 py-1.5 text-[13px]" onClick={rematch} disabled={pending} title="Match every meal's ingredients again">
          {pending ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />} Re-match
        </button>
      </div>
      {note && <p className="mt-2 text-[13px] text-brand">{note}</p>}
      {groups.length === 0 ? (
        <p className="mt-3 text-[14px] text-muted">All clear: every ingredient is matched. 🎉</p>
      ) : (
        <ul className="mt-3 divide-y divide-line">
          {groups.map((g) => (
            <ReviewRow key={g.key} group={g} dictionary={dictionary} onDone={() => router.refresh()} />
          ))}
        </ul>
      )}
    </section>
  );
}

function ReviewRow({ group, dictionary, onDone }: { group: ReviewGroup; dictionary: Dict; onDone: () => void }) {
  const [mode, setMode] = useState<"idle" | "pick" | "new">("idle");
  const [pick, setPick] = useState("");
  const [newName, setNewName] = useState(group.names[0]);
  const [section, setSection] = useState(group.guess?.section ?? "pantry");
  const [buy, setBuy] = useState<"weight" | "volume" | "count" | "pack" | "bottle">("pack");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function run(target: Parameters<typeof confirmIngredient>[1]) {
    setError(null);
    start(async () => {
      const res = await confirmIngredient(group.names, target);
      if (!res.ok) setError(res.error);
      else onDone();
    });
  }
  const picked = dictionary.find((d) => d.name.toLowerCase() === pick.trim().toLowerCase());

  return (
    <li className="py-3">
      <p className="text-[15px] font-medium">“{group.names[0]}”</p>
      <p className="truncate text-[12px] text-muted">In {group.meals.join(", ") || "a meal"}</p>

      {mode === "idle" && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {group.guess && (
            <button className="chip py-1.5 text-ink" data-on onClick={() => run({ id: group.guess!.id })} disabled={pending}>
              <Check className="size-3.5" /> It&apos;s {group.guess.name}
            </button>
          )}
          <button className="chip py-1.5 text-ink" onClick={() => setMode("pick")}>{group.guess ? "Something else" : "Pick the item"}</button>
          <button className="chip py-1.5 text-ink" onClick={() => setMode("new")}><Plus className="size-3.5" /> New item</button>
          {pending && <Loader2 className="size-4 animate-spin text-muted" />}
        </div>
      )}

      {mode === "pick" && (
        <div className="mt-2 flex gap-2">
          <input className="input py-2" list={`dict-${group.key}`} placeholder="Search the dictionary" value={pick} onChange={(e) => setPick(e.target.value)} autoFocus />
          <datalist id={`dict-${group.key}`}>{dictionary.map((d) => <option key={d.id} value={d.name} />)}</datalist>
          <button className="btn-primary shrink-0 px-3 py-2" disabled={!picked || pending} onClick={() => picked && run({ id: picked.id })}>Link</button>
          <button className="btn-ghost shrink-0 px-3 py-2" onClick={() => setMode("idle")}>Cancel</button>
        </div>
      )}

      {mode === "new" && (
        <div className="mt-2 space-y-2">
          <input className="input py-2" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="What you'd call it" />
          <div className="flex gap-2">
            <select className="input py-2" value={section} onChange={(e) => setSection(e.target.value)} aria-label="Section">
              {SECTIONS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
            <select className="input py-2" value={buy} onChange={(e) => setBuy(e.target.value as typeof buy)} aria-label="Bought by">
              <option value="pack">By the pack/tin</option>
              <option value="count">By the each</option>
              <option value="weight">By weight</option>
              <option value="volume">By volume</option>
              <option value="bottle">A bottle/jar (no amount)</option>
            </select>
          </div>
          <div className="flex gap-2">
            <button className="btn-primary flex-1 py-2" disabled={pending || !newName.trim()} onClick={() => run({ name: newName, section, buy_as: buy })}>Add to dictionary</button>
            <button className="btn-ghost py-2" onClick={() => setMode("idle")}>Cancel</button>
          </div>
        </div>
      )}
      {error && <p className="mt-1 text-[13px] text-accent">{error}</p>}
    </li>
  );
}
