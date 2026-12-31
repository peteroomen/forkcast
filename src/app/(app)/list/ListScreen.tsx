"use client";

import { useBackToClose } from "@/lib/use-back-to-close";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { AlertTriangle, ArrowUpDown, Check, ChevronDown, Loader2, MoreVertical, Package, Plus, RefreshCw, Refrigerator, ShoppingBasket } from "lucide-react";
import type { ListPageData, ShopItem, ShopList } from "@/lib/list-data";
import { SECTIONS, sectionOrder, sectionRank } from "@/lib/sections";
import { addDays, dayLabel } from "@/lib/notifications";
import { fillFromLinks } from "../library/actions";
import { addItem, alwaysHave, answerCheck, buildShopping, ensureAdhocList, finishList, haveSome, removeItem, setChecked, setItemShop } from "./actions";
import { SHOPS, SHOP_LABEL } from "@/lib/shops";
import { formatAmount, remainingLabel } from "@/lib/shopping";
import { MealQuickEdit } from "@/components/MealQuickEdit";
import { MealPeek } from "@/components/MealPeek";
import { PantrySheet } from "./PantrySheet";
import { AisleOrderSheet } from "@/components/AisleOrderSheet";

const SECTION_LABEL = Object.fromEntries(SECTIONS.map((s) => [s.id, s.label]));

export function ListScreen({ data, receipts }: { data: ListPageData; receipts?: React.ReactNode }) {
  const router = useRouter();
  const [lists, setLists] = useState(data.lists);
  useEffect(() => setLists(data.lists), [data.lists]);
  // The household's aisle order; changed optimistically from the Aisle order sheet.
  const [aisleOrder, setAisleOrder] = useState(data.aisleOrder);
  useEffect(() => setAisleOrder(data.aisleOrder), [data.aisleOrder]);
  const order = useMemo(() => sectionOrder(aisleOrder), [aisleOrder]);
  const [aislesOpen, setAislesOpen] = useState(false);

  // Live updates from other phones. A changed item (a tick, "got it") carries
  // its new row, so it is applied in place; added or removed items refetch the
  // page (debounced). When the channel (re)connects, the items are re-read
  // straight from the database, since changes made while we weren't listening
  // (or while this screen sat in the router cache) never arrive as events.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listsRef = useRef(lists);
  listsRef.current = lists;
  useEffect(() => {
    let stopped = false;
    let unsubscribe = () => {};
    const refresh = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => router.refresh(), 400);
    };
    const onChange = (payload: { eventType: string; new: unknown }) => {
      const row = payload.eventType === "UPDATE" ? (payload.new as ShopItem) : null;
      // Not an update, or an item we don't have (a list we haven't loaded): refetch.
      if (!row?.id || !listsRef.current.some((l) => l.id === row.list_id && l.items.some((i) => i.id === row.id))) return refresh();
      setLists((ls) => ls.map((l) => (l.id !== row.list_id ? l : { ...l, items: l.items.map((i) => (i.id === row.id ? { ...i, ...row } : i)) })));
    };
    // The realtime client is loaded once the list is on screen, not before it.
    import("@/lib/supabase/client").then(({ createClient }) => {
      if (stopped) return;
      const supabase = createClient();
      const channel = supabase
        .channel(`shopping-${data.householdId}`)
        .on("postgres_changes", { event: "*", schema: "forkcast", table: "shopping_items", filter: `household_id=eq.${data.householdId}` }, onChange)
        .subscribe(async (status) => {
          if (status !== "SUBSCRIBED") return;
          const ids = listsRef.current.map((l) => l.id);
          const [open, items] = await Promise.all([
            supabase.from("shopping_lists").select("id").eq("household_id", data.householdId).eq("status", "open"),
            supabase.from("shopping_items").select("*").in("list_id", ids),
          ]);
          if (stopped || open.error || items.error) return;
          // A list was built or finished meanwhile: that needs the whole page.
          const openIds = new Set(open.data.map((l) => l.id as string));
          if (openIds.size !== ids.length || ids.some((id) => !openIds.has(id))) return refresh();
          const fresh = (items.data as ShopItem[]).sort((a, b) => a.sort_order - b.sort_order);
          setLists((ls) => ls.map((l) => ({ ...l, items: fresh.filter((i) => i.list_id === l.id) })));
        });
      unsubscribe = () => void supabase.removeChannel(channel);
    });
    return () => {
      stopped = true;
      if (timer.current) clearTimeout(timer.current);
      unsubscribe();
    };
  }, [data.householdId, router]);

  // Which plan are we shopping for: the next one with meals but no list yet, else the latest with a list.
  const planOptions = data.plans.filter((p) => p.planned > 0);
  const withLists = new Set(lists.map((l) => l.plan_id));
  const defaultPlan = planOptions.find((p) => withLists.has(p.id)) ?? planOptions.find((p) => !withLists.has(p.id)) ?? null;
  const [planId, setPlanId] = useState<string | null>(defaultPlan?.id ?? null);
  const plan = planOptions.find((p) => p.id === planId) ?? null;
  const planLists = lists.filter((l) => l.plan_id === planId);
  const adhoc = lists.find((l) => l.kind === "adhoc") ?? null;

  const [chosenTab, setTab] = useState<"main" | "top_up" | "adhoc">("main");
  // Without plan lists, the only list is Extras.
  const tab = planLists.length ? chosenTab : "adhoc";
  const shown: ShopList | null =
    tab === "adhoc" ? adhoc : planLists.find((l) => l.kind === tab) ?? planLists.find((l) => l.kind === "main") ?? null;

  // Shop tabs, when this list has things from more than one shop.
  const [chosenShop, setShop] = useState<string>("all");
  const active = shown?.items.filter((i) => !i.have && !i.needs_check) ?? [];
  const shopsHere = SHOPS.filter((sh) => active.some((i) => (i.shop ?? "supermarket") === sh.id));
  const shop = chosenShop !== "all" && shopsHere.some((sh) => sh.id === chosenShop) ? chosenShop : "all";

  const [building, startBuild] = useTransition();
  const [missingOverride, setMissing] = useState<{ meal_id: string; name: string }[] | null>(null);
  const [quickEdit, setQuickEdit] = useState<string | null>(null);
  const [peek, setPeek] = useState<string | null>(null);
  const [pantryOpen, setPantryOpen] = useState(false);
  const missing = missingOverride ?? plan?.missing ?? [];
  const [error, setError] = useState<string | null>(null);

  function build() {
    if (!planId) return;
    setError(null);
    startBuild(async () => {
      // buildShopping revalidates /list: the new list comes back with it.
      const res = await buildShopping(planId);
      if (!res.ok) return setError(res.error);
      setMissing(res.missing ?? []);
      setTab("main");
    });
  }

  const [fetchNote, setFetchNote] = useState<string | null>(null);

  /** Pull ingredients for flagged meals that have recipe links, then rebuild the list. */
  function fetchLinks() {
    if (!planId) return;
    setFetchNote(null);
    startBuild(async () => {
      const res = await fillFromLinks(missing.map((m) => m.meal_id));
      const rebuilt = await buildShopping(planId);
      if (rebuilt.ok) setMissing(rebuilt.missing ?? []);
      const parts = [
        res.filled.length ? `Got ingredients for ${res.filled.map((f) => f.name).join(", ")}.` : "No recipe links to read for these.",
        ...res.failed.map((f) => `${f.name}: ${f.error}`),
      ];
      setFetchNote(parts.join(" "));
    });
  }

  const [someFor, setSomeFor] = useState<ShopItem | null>(null);

  /** Record "we have some", optimistically. */
  function saveSome(item: ShopItem, amount: number | null) {
    const covered = amount !== null && item.need_amount !== null && amount >= Number(item.need_amount);
    patchItem(item.id, { needs_check: false, have_amount: amount, have_some: amount === null, have: covered });
    setSomeFor(null);
    haveSome(item.id, amount);
  }

  /** Optimistic item change. */
  function patchItem(id: string, patch: Partial<ShopItem> | null) {
    setLists((ls) =>
      ls.map((l) => ({
        ...l,
        items: patch === null ? l.items.filter((i) => i.id !== id) : l.items.map((i) => (i.id === id ? { ...i, ...patch } : i)),
      })),
    );
  }

  const checks = planLists
    .flatMap((l) => l.items.filter((i) => i.needs_check))
    .sort((a, b) => sectionRank(order, a.section) - sectionRank(order, b.section) || a.sort_order - b.sort_order);
  const stocked = planLists.flatMap((l) => l.items.filter((i) => i.have && i.from_stock)).map((i) => i.name);
  const assumed = data.pantry.filter((p) => p.tier === "always").map((p) => p.name);

  return (
    <div className="mx-auto max-w-2xl">
      <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-2">
        <h1 className="font-display text-3xl font-semibold tracking-tight">Shopping</h1>
        <div className="flex gap-2">
          <Link href="/list/stock" className="btn-ghost px-3 py-1.5 text-[14px]">
            <Refrigerator className="size-4" /> In the house
          </Link>
          <button onClick={() => setPantryOpen(true)} className="btn-ghost px-3 py-1.5 text-[14px]">
            <Package className="size-4" /> Pantry
          </button>
        </div>
      </div>

      {receipts}

      {planOptions.length > 1 && (
        <div className="mt-4 flex rounded-xl border border-line bg-surface p-1 text-[14px]">
          {planOptions.map((p) => (
            <button key={p.id} onClick={() => setPlanId(p.id)} className={`flex-1 rounded-lg px-3 py-1.5 font-medium ${p.id === planId ? "bg-brand-soft text-brand" : "text-muted"}`}>
              Plan from {dayLabel(p.start_date)}
            </button>
          ))}
        </div>
      )}

      {!plan && (
        <div className="card mt-4 p-5 text-[15px] text-muted">
          No plan with meals yet. <Link href="/plan" className="text-brand underline">Plan some dinners</Link> and the list builds itself from them. You can still jot things down below.
        </div>
      )}

      {plan && planLists.length === 0 && (
        <section className="card mt-4 p-5">
          <div className="flex items-start gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand"><ShoppingBasket className="size-5" /></span>
            <div>
              <p className="text-[16px] font-semibold">Make the list for {dayLabel(plan.start_date)} – {dayLabel(addDays(plan.start_date, plan.length_days - 1))}</p>
              <p className="text-[13px] text-muted">
                From {plan.planned} planned dinners, scaled for the family, plus your regulars.
                {plan.length_days === 14 ? " Fresh things for week two go on a top-up list." : ""}
              </p>
            </div>
          </div>
          <button className="btn-primary mt-4 w-full" onClick={build} disabled={building}>
            {building ? <Loader2 className="size-4 animate-spin" /> : <ShoppingBasket className="size-4" />} Build shopping list
          </button>
        </section>
      )}

      {error && <p className="mt-3 rounded-xl bg-accent-soft p-3 text-[14px] text-accent">{error}</p>}

      {missing.length > 0 && planLists.length > 0 && (
        <div className="mt-3 rounded-xl bg-warn-soft p-3 text-[14px] text-warn">
          <p className="flex items-center gap-1.5 font-semibold"><AlertTriangle className="size-4" /> No ingredients written down for:</p>
          <p className="mt-1">
            {missing.map((m, i) => (
              <span key={m.meal_id}>
                {i > 0 && ", "}
                <button className="underline" onClick={() => setQuickEdit(m.meal_id)}>{m.name}</button>
              </span>
            ))}
          </p>
          <p className="mt-1 text-[13px]">Tap a meal to add its ingredients; the list updates when you save.</p>
          <button className="btn-ghost mt-2 w-full border-warn/40 py-2 text-[14px]" onClick={fetchLinks} disabled={building}>
            {building ? <Loader2 className="size-4 animate-spin" /> : null} Get ingredients from recipe links
          </button>
          {fetchNote && <p className="mt-2 text-[13px]">{fetchNote}</p>}
        </div>
      )}

      {checks.length > 0 && (
        <PantryCheck
          items={checks}
          onAnswer={(id, have) => { patchItem(id, { needs_check: false, have }); answerCheck(id, have); }}
          onSome={(i) => (i.need_amount !== null ? setSomeFor(i) : saveSome(i, null))}
        />
      )}
      {peek && <MealPeek mealId={peek} onClose={() => setPeek(null)} />}
      {pantryOpen && <PantrySheet onClose={() => setPantryOpen(false)} />}
      {aislesOpen && (
        <AisleOrderSheet
          order={aisleOrder}
          onChange={(next, err) => { setAisleOrder(next); if (err) setError(err); }}
          onClose={() => setAislesOpen(false)}
        />
      )}
      {quickEdit && (
        <MealQuickEdit
          mealId={quickEdit}
          focusIngredients
          onClose={() => setQuickEdit(null)}
          // Saving changes the meal; rebuild this plan's list so it shows up here.
          onSaved={async () => {
            if (!planId) return;
            const res = await buildShopping(planId);
            if (res.ok) setMissing(res.missing ?? []);
          }}
        />
      )}
      {someFor && <HaveSomeSheet item={someFor} onSave={(amount) => saveSome(someFor, amount)} onClose={() => setSomeFor(null)} />}

      {(planLists.length > 0 || adhoc || !plan) && (
        <div className="mt-4 flex gap-2 text-[14px]">
          {planLists.some((l) => l.kind === "main") && <Tab on={tab === "main"} onClick={() => setTab("main")} label="Main shop" count={countLeft(planLists.find((l) => l.kind === "main"))} />}
          {planLists.some((l) => l.kind === "top_up") && <Tab on={tab === "top_up"} onClick={() => setTab("top_up")} label="Top-up" count={countLeft(planLists.find((l) => l.kind === "top_up"))} />}
          <Tab on={tab === "adhoc"} onClick={() => setTab("adhoc")} label="Extras" count={countLeft(adhoc ?? undefined)} />
          {plan && planLists.length > 0 && (
            <button className="ml-auto inline-flex items-center gap-1 text-[13px] text-muted" onClick={build} disabled={building} title="Rebuild from the current plan, keeping ticked and hand-added items">
              <RefreshCw className={`size-3.5 ${building ? "animate-spin" : ""}`} /> Update
            </button>
          )}
        </div>
      )}

      {shopsHere.length > 1 && (
        <div className="mt-3 flex gap-2 overflow-x-auto text-[14px]" role="tablist" aria-label="Shops">
          <Tab on={shop === "all"} onClick={() => setShop("all")} label="All shops" count={0} />
          {shopsHere.map((sh) => (
            <Tab
              key={sh.id}
              on={shop === sh.id}
              onClick={() => setShop(sh.id)}
              label={sh.label}
              count={active.filter((i) => !i.checked && (i.shop ?? "supermarket") === sh.id).length}
            />
          ))}
        </div>
      )}

      {shown?.kind === "top_up" && shown.shop_on && (
        <p className="mt-2 text-[13px] text-muted">Fresh things for week two. Best bought around {dayLabel(shown.shop_on)}.</p>
      )}

      <ItemList
        list={shown}
        mealNames={data.mealNames}
        order={order}
        onReorder={() => setAislesOpen(true)}
        onAddNeedsList={async () => (await ensureAdhocList()).id ?? null}
        onToggle={(i) => { patchItem(i.id, { checked: !i.checked }); setChecked(i.id, !i.checked); }}
        onRemove={(i) => { patchItem(i.id, null); removeItem(i.id); }}
        onAlways={(i) => { patchItem(i.id, null); alwaysHave(i.id); }}
        onSome={(i) => (i.need_amount !== null ? setSomeFor(i) : saveSome(i, null))}
        onViewMeal={setPeek}
        shop={shop}
        onShop={(i, to) => {
          // Everything for the same thing moves with it.
          setLists((ls) => ls.map((l) => ({ ...l, items: l.items.map((x) => (x.id === i.id || (i.ingredient_id && x.ingredient_id === i.ingredient_id) ? { ...x, shop: to } : x)) })));
          setItemShop(i.id, to);
        }}
        onFinish={(l) => void finishList(l.id)}
      />

      {stocked.length > 0 && (
        <p className="mt-6 text-[13px] text-muted">
          Not listed because it&apos;s in the house: {[...new Set(stocked)].join(", ")}. <Link href="/list/stock" className="underline">Not right?</Link>
        </p>
      )}
      {assumed.length > 0 && planLists.length > 0 && (
        <p className="mt-6 text-[13px] text-muted">
          Not listed because you always have them: {assumed.join(", ")}. <button onClick={() => setPantryOpen(true)} className="underline">Change</button>
        </p>
      )}
    </div>
  );
}

const countLeft = (l?: ShopList) => (l ? l.items.filter((i) => !i.checked && !i.have && !i.needs_check).length : 0);

function Tab({ on, onClick, label, count }: { on: boolean; onClick: () => void; label: string; count: number }) {
  return (
    <button onClick={onClick} className="chip py-1.5" data-on={on}>
      {label}
      {count > 0 && <span className={`rounded-full px-1.5 text-[11px] ${on ? "bg-brand text-brand-ink" : "bg-surface-2"}`}>{count}</span>}
    </button>
  );
}

function PantryCheck({ items, onAnswer, onSome }: { items: ShopItem[]; onAnswer: (id: string, have: boolean) => void; onSome: (i: ShopItem) => void }) {
  return (
    <section className="card mt-4 p-4">
      <p className="text-[16px] font-semibold">Got these already?</p>
      <p className="text-[13px] text-muted">Things you usually have, or might have left. Got it, some, or need to buy?</p>
      <ul className="mt-3 divide-y divide-line">
        {items.map((i) => (
          <li key={i.id} className="flex items-center justify-between gap-3 py-2">
            <span className="min-w-0">
              <span className="block text-[15px] font-medium">{i.name}</span>
              {i.quantity && <span className="block text-[12px] text-muted">{i.quantity}</span>}
            </span>
            <span className="flex shrink-0 gap-1">
              <button className="chip py-1.5 text-ink" onClick={() => onAnswer(i.id, true)}>Got it</button>
              <button className="chip py-1.5 text-ink" onClick={() => onSome(i)}>Some</button>
              <button className="chip py-1.5 text-ink" onClick={() => onAnswer(i.id, false)}>Need it</button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ItemList({
  list, mealNames, order, onReorder, onAddNeedsList, onToggle, onRemove, onAlways, onSome, onViewMeal, onFinish, shop, onShop,
}: {
  /** Section id → position in the shop (the household's aisle order). */
  order: Map<string, number>;
  onReorder: () => void;
  /** "all", or the shop tab that's open. */
  shop: string;
  onShop: (i: ShopItem, shop: string) => void;
  list: ShopList | null;
  mealNames: Record<string, string>;
  onAddNeedsList: () => Promise<string | null>;
  onToggle: (i: ShopItem) => void;
  onRemove: (i: ShopItem) => void;
  onAlways: (i: ShopItem) => void;
  onSome: (i: ShopItem) => void;
  onViewMeal: (mealId: string) => void;
  onFinish: (l: ShopList) => void;
}) {
  const [text, setText] = useState("");
  const [adding, startAdd] = useTransition();
  const [showDone, setShowDone] = useState(false);
  const [menu, setMenu] = useState<string | null>(null);

  const items = list?.items.filter((i) => !i.have && !i.needs_check && (shop === "all" || (i.shop ?? "supermarket") === shop)) ?? [];
  const todo = items.filter((i) => !i.checked);
  const done = items.filter((i) => i.checked);
  const groups = useMemo(() => {
    const m = new Map<string, ShopItem[]>();
    for (const i of todo) m.set(i.section, [...(m.get(i.section) ?? []), i]);
    return [...m.entries()].sort((a, b) => sectionRank(order, a[0]) - sectionRank(order, b[0]));
  }, [todo, order]);

  function add(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim()) return;
    const value = text;
    setText("");
    startAdd(async () => {
      const id = list?.id ?? (await onAddNeedsList());
      if (id) await addItem(id, value, shop === "all" ? undefined : shop); // revalidates /list
    });
  }

  const row = (i: ShopItem) => (
    <li key={i.id} className="relative flex items-center gap-3 py-1">
      <button onClick={() => onToggle(i)} className="flex min-w-0 flex-1 items-center gap-3 py-2 text-left" aria-pressed={i.checked}>
        <span className={`grid size-6 shrink-0 place-items-center rounded-full border-2 ${i.checked ? "border-brand bg-brand text-brand-ink" : "border-line"}`}>
          {i.checked && <Check className="size-4" />}
        </span>
        <span className="min-w-0">
          <span className={`block text-[16px] ${i.checked ? "text-muted line-through" : "font-medium"}`}>
            {i.name}
            {remainingLabel(i) && <span className="font-normal text-muted"> · {remainingLabel(i)}</span>}
            {i.note && <span className="font-normal text-muted"> ({i.note})</span>}
            {shop === "all" && i.shop && i.shop !== "supermarket" && (
              <span className="ml-1.5 rounded-full bg-surface-2 px-2 py-0.5 align-middle text-[11px] font-medium text-muted">{SHOP_LABEL[i.shop]}</span>
            )}
          </span>
          {!i.checked && i.meal_ids.length > 0 && (
            <span className="block truncate text-[12px] text-muted">{i.meal_ids.map((id) => mealNames[id]).filter(Boolean).join(", ")}</span>
          )}
        </span>
      </button>
      <button className="p-2 text-muted" onClick={() => setMenu(menu === i.id ? null : i.id)} aria-label={`More for ${i.name}`}>
        <MoreVertical className="size-4" />
      </button>
      {menu === i.id && (
        <div className="absolute top-10 right-0 z-20 w-60 rounded-xl border border-line bg-surface p-1 text-[14px] shadow-lg">
          <button className="w-full rounded-lg px-3 py-2 text-left hover:bg-surface-2" onClick={() => { setMenu(null); onAlways(i); }}>
            We always have this
          </button>
          <button className="w-full rounded-lg px-3 py-2 text-left hover:bg-surface-2" onClick={() => { setMenu(null); onSome(i); }}>
            We have some…
          </button>
          <div className="px-3 pt-2 pb-1">
            <p className="text-[12px] text-muted">Buy at</p>
            <div className="mt-1 flex flex-wrap gap-1">
              {SHOPS.map((sh) => (
                <button
                  key={sh.id}
                  className="chip px-2 py-1 text-[12px]"
                  data-on={(i.shop ?? "supermarket") === sh.id}
                  onClick={() => { setMenu(null); if ((i.shop ?? "supermarket") !== sh.id) onShop(i, sh.id); }}
                >
                  {sh.label}
                </button>
              ))}
            </div>
          </div>
          {i.meal_ids.filter((id) => mealNames[id]).map((id) => (
            <button key={id} className="w-full truncate rounded-lg px-3 py-2 text-left text-muted hover:bg-surface-2" onClick={() => { setMenu(null); onViewMeal(id); }}>
              View {mealNames[id]}
            </button>
          ))}
          <button className="w-full rounded-lg px-3 py-2 text-left text-accent hover:bg-surface-2" onClick={() => { setMenu(null); onRemove(i); }}>
            Remove
          </button>
        </div>
      )}
    </li>
  );

  return (
    <section className="mt-3">
      <form onSubmit={add} className="flex gap-2">
        <input className="input" placeholder="Add something (e.g. dishwasher tablets)" value={text} onChange={(e) => setText(e.target.value)} />
        <button className="btn-primary shrink-0 px-3" disabled={adding || !text.trim()} aria-label="Add">
          {adding ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
        </button>
      </form>

      {items.length === 0 ? (
        <p className="mt-6 text-center text-[14px] text-muted">{list ? "Nothing on this list." : "Nothing here yet."}</p>
      ) : (
        <>
          {groups.map(([section, list], gi) => (
            <div key={section} className="mt-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[12px] font-semibold tracking-wide text-muted uppercase">{SECTION_LABEL[section] ?? section}</p>
                {gi === 0 && (
                  <button onClick={onReorder} className="-my-1 inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[13px] text-muted">
                    <ArrowUpDown className="size-3.5" /> Reorder aisles
                  </button>
                )}
              </div>
              <ul className="divide-y divide-line">{list.map(row)}</ul>
            </div>
          ))}
          {todo.length === 0 && (
            <div className="card mt-4 p-4 text-center">
              <p className="text-[16px] font-semibold">All done 🎉</p>
              {list && list.kind !== "adhoc" && (
                <button className="btn-ghost mt-2" onClick={() => onFinish(list)}>Finish this list</button>
              )}
            </div>
          )}
          {done.length > 0 && (
            <div className="mt-5">
              <button className="flex items-center gap-1 text-[13px] font-semibold text-muted" onClick={() => setShowDone(!showDone)}>
                <ChevronDown className={`size-4 transition ${showDone ? "" : "-rotate-90"}`} /> In the trolley ({done.length})
              </button>
              {showDone && <ul className="divide-y divide-line">{done.map(row)}</ul>}
            </div>
          )}
        </>
      )}
    </section>
  );
}

const UNIT_LABEL: Record<string, string> = { g: "g", ml: "ml", count: "" };

/** "How much do you have?" with quick fractions of what the plan needs. */
function HaveSomeSheet({ item, onSave, onClose }: { item: ShopItem; onSave: (amount: number | null) => void; onClose: () => void }) {
  useBackToClose(onClose);
  const need = Number(item.need_amount);
  const unit = item.need_unit ?? "count";
  const [value, setValue] = useState(item.have_amount !== null ? String(item.have_amount) : "");
  const amount = Number(value);
  const valid = value.trim() !== "" && Number.isFinite(amount) && amount >= 0;
  const unitLabel = UNIT_LABEL[unit] ?? unit;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" onClick={onClose}>
      <div className="w-full max-w-md rounded-t-3xl bg-surface p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <p className="text-[13px] text-muted">The plan needs {formatAmount(need, unit)}</p>
        <h2 className="font-display text-xl font-semibold">How much {item.name.toLowerCase()} do you have?</h2>
        <div className="mt-4 flex items-center gap-2">
          <input
            className="input text-[18px]"
            inputMode="decimal"
            autoFocus
            placeholder="0"
            value={value}
            onChange={(e) => setValue(e.target.value.replace(/[^\d.]/g, ""))}
          />
          {unitLabel && <span className="text-[16px] text-muted">{unitLabel}</span>}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {[0.25, 0.5, 0.75].map((f) => {
            const v = unit === "count" || !["g", "ml"].includes(unit) ? Math.max(1, Math.round(need * f)) : Math.round((need * f) / 10) * 10;
            return (
              <button key={f} className="chip py-1.5" onClick={() => setValue(String(v))}>
                {f === 0.25 ? "¼" : f === 0.5 ? "½" : "¾"} · {formatAmount(v, unit)}
              </button>
            );
          })}
        </div>
        {valid && <p className="mt-3 text-[14px] text-brand">{amount >= need ? "That covers it: off the list." : `Buy ${formatAmount(need - amount, unit)} more.`}</p>}
        <div className="mt-4 flex gap-2">
          <button className="btn-ghost flex-1" onClick={() => onSave(null)}>Not sure how much</button>
          <button className="btn-primary flex-1" disabled={!valid} onClick={() => onSave(amount)}>Save</button>
        </div>
      </div>
    </div>
  );
}
