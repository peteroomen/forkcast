"use client";

import { useRef, useState } from "react";
import { ChevronDown, ChevronUp, GripVertical, X } from "lucide-react";
import { useBackToClose } from "@/lib/use-back-to-close";
import { SECTION_LABEL, aisleOrderToSave, aisleSequence, DEFAULT_AISLE_ORDER } from "@/lib/sections";
import { saveAisleOrder } from "@/app/(app)/list/aisle-actions";

/**
 * "Aisle order": the shopping sections in the order you walk the shop. Drag a
 * row by its handle (mouse or touch), or use the arrows. Save is optimistic:
 * `onChange` gets the new order straight away, and the old one back (with an
 * error) if saving fails.
 */
export function AisleOrderSheet({
  order, onChange, onClose,
}: {
  order: string[] | null;
  onChange: (order: string[] | null, error?: string) => void;
  onClose: () => void;
}) {
  useBackToClose(onClose);
  const [items, setItems] = useState(() => aisleSequence(order));
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const drag = useRef<{ id: string; startY: number; rowH: number } | null>(null);
  const [dragging, setDragging] = useState<{ id: string; dy: number } | null>(null);

  const isDefault = items.every((id, i) => id === DEFAULT_AISLE_ORDER[i]);

  function move(id: string, by: number) {
    setItems((list) => {
      const from = list.indexOf(id);
      const to = from + by;
      if (from < 0 || to < 0 || to >= list.length) return list;
      const next = [...list];
      next.splice(from, 1);
      next.splice(to, 0, id);
      return next;
    });
  }

  function onPointerDown(e: React.PointerEvent<HTMLElement>, id: string) {
    if (e.button !== 0) return;
    e.preventDefault();
    const row = e.currentTarget.closest("li");
    if (!row) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id, startY: e.clientY, rowH: row.getBoundingClientRect().height };
    setDragging({ id, dy: 0 });
  }

  function onPointerMove(e: React.PointerEvent<HTMLElement>) {
    const d = drag.current;
    if (!d) return;
    let dy = e.clientY - d.startY;
    let list = itemsRef.current;
    let idx = list.indexOf(d.id);
    // Each time the row passes half a neighbour, it swaps places with it.
    while (dy > d.rowH / 2 && idx < list.length - 1) {
      list = [...list.slice(0, idx), list[idx + 1], d.id, ...list.slice(idx + 2)];
      idx++;
      d.startY += d.rowH;
      dy -= d.rowH;
    }
    while (dy < -d.rowH / 2 && idx > 0) {
      list = [...list.slice(0, idx - 1), d.id, list[idx - 1], ...list.slice(idx + 1)];
      idx--;
      d.startY -= d.rowH;
      dy += d.rowH;
    }
    if (list !== itemsRef.current) {
      itemsRef.current = list;
      setItems(list);
    }
    setDragging({ id: d.id, dy });
  }

  function onPointerUp() {
    drag.current = null;
    setDragging(null);
  }

  function save() {
    const next = aisleOrderToSave(items);
    const prev = order;
    onChange(next);
    onClose();
    saveAisleOrder(next)
      .then((res) => { if (!res.ok) onChange(prev, `Couldn't save the aisle order: ${res.error}`); })
      .catch(() => onChange(prev, "Couldn't save the aisle order. Check your connection and try again."));
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" onClick={onClose}>
      <div
        className="flex max-h-[92dvh] w-full max-w-md flex-col rounded-t-3xl bg-surface pb-[env(safe-area-inset-bottom)] sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Aisle order"
      >
        <div className="flex items-start justify-between gap-3 p-4 pb-2">
          <div>
            <h2 className="font-display text-2xl font-semibold">Aisle order</h2>
            <p className="text-[13px] text-muted">The order you walk the supermarket. The list follows it, for every shop.</p>
          </div>
          <button onClick={onClose} className="-mr-1 p-1 text-muted" aria-label="Close"><X className="size-5" /></button>
        </div>

        <ol className="overflow-y-auto px-4" aria-label="Sections in shopping order">
          {items.map((id, i) => {
            const label = SECTION_LABEL[id] ?? id;
            const isDragged = dragging?.id === id;
            return (
              <li
                key={id}
                className={`relative flex items-center gap-1 border-b border-line bg-surface py-1 ${isDragged ? "z-10 rounded-xl border-transparent shadow-lg ring-1 ring-line" : ""}`}
                style={isDragged ? { transform: `translateY(${dragging.dy}px)` } : undefined}
              >
                <span
                  className="grid size-10 shrink-0 cursor-grab touch-none place-items-center text-muted active:cursor-grabbing"
                  onPointerDown={(e) => onPointerDown(e, id)}
                  onPointerMove={onPointerMove}
                  onPointerUp={onPointerUp}
                  onPointerCancel={onPointerUp}
                  aria-hidden
                  data-drag-handle={id}
                >
                  <GripVertical className="size-5" />
                </span>
                <span className="w-6 shrink-0 text-[13px] text-muted tabular-nums">{i + 1}</span>
                <span className="min-w-0 flex-1 truncate text-[16px] font-medium select-none">{label}</span>
                <button
                  className="grid size-10 place-items-center rounded-lg text-muted disabled:opacity-30"
                  onClick={() => move(id, -1)}
                  disabled={i === 0}
                  aria-label={`Move ${label} up`}
                >
                  <ChevronUp className="size-5" />
                </button>
                <button
                  className="grid size-10 place-items-center rounded-lg text-muted disabled:opacity-30"
                  onClick={() => move(id, 1)}
                  disabled={i === items.length - 1}
                  aria-label={`Move ${label} down`}
                >
                  <ChevronDown className="size-5" />
                </button>
              </li>
            );
          })}
        </ol>

        <div className="flex gap-2 p-4">
          <button className="btn-ghost flex-1" onClick={() => setItems(DEFAULT_AISLE_ORDER)} disabled={isDefault}>
            Reset to default
          </button>
          <button className="btn-primary flex-1" onClick={save}>Save</button>
        </div>
      </div>
    </div>
  );
}
