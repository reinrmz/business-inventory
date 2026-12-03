"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { recordSale } from "./actions";
import { Combobox, type ComboboxOption } from "@/components/combobox";

type VariantOption = {
  id: number;
  label: string;
  sku: string | null;
  price: number;
  stockQty: number;
  hasCost: boolean;
};

type Line = { variantId: number; qty: number };

const FIELD =
  "w-full rounded-lg border bg-bg px-3 py-2 text-sm outline-none transition-standard focus:border-accent";

export function NewSaleForm({
  variants,
  customerNames,
  currencySymbol,
}: {
  variants: VariantOption[];
  customerNames: string[];
  currencySymbol: string;
}) {
  const [lines, setLines] = useState<Line[]>([{ variantId: 0, qty: 1 }]);
  const [customer, setCustomer] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const router = useRouter();

  const variantById = useMemo(() => new Map(variants.map((v) => [v.id, v])), [variants]);

  const itemOptions: ComboboxOption[] = useMemo(
    () =>
      variants.map((v) => ({
        value: String(v.id),
        label: v.label,
        detail:
          `${currencySymbol}${v.price.toLocaleString()} · ` +
          (v.stockQty > 0 ? `${v.stockQty} in stock` : "out of stock") +
          (v.hasCost ? "" : " · no cost"),
        keywords: v.sku ?? undefined,
        disabled: v.stockQty <= 0,
      })),
    [variants, currencySymbol],
  );

  const customerOptions: ComboboxOption[] = useMemo(
    () => customerNames.map((name) => ({ value: name, label: name })),
    [customerNames],
  );

  // Total requested per variant across ALL lines - the same aggregate the
  // server checks, so two lines of one item can't each look fine.
  const requestedByVariant = new Map<number, number>();
  for (const l of lines) {
    if (l.variantId) requestedByVariant.set(l.variantId, (requestedByVariant.get(l.variantId) ?? 0) + l.qty);
  }

  const total = lines.reduce((sum, l) => {
    const v = variantById.get(l.variantId);
    return v ? sum + v.price * l.qty : sum;
  }, 0);

  const uncostedLines = lines.filter((l) => {
    const v = variantById.get(l.variantId);
    return v !== undefined && !v.hasCost;
  }).length;

  function updateLine(index: number, patch: Partial<Line>) {
    setLines((prev) => prev.map((l, i) => (i === index ? { ...l, ...patch } : l)));
  }

  function addLine() {
    setLines((prev) => [...prev, { variantId: 0, qty: 1 }]);
  }

  function removeLine(index: number) {
    setLines((prev) => (prev.length === 1 ? [{ variantId: 0, qty: 1 }] : prev.filter((_, i) => i !== index)));
  }

  function submit() {
    setError(null);
    if (lines.some((l) => !l.variantId)) {
      setError("Pick an item for every line, or remove the empty line.");
      return;
    }
    startTransition(async () => {
      try {
        await recordSale(lines, customer.trim() || null, null);
        setLines([{ variantId: 0, qty: 1 }]);
        setCustomer("");
        router.refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to record sale.");
      }
    });
  }

  return (
    <section className="label-card label-card--overflow space-y-4 p-5">
      <h2 className="font-display text-lg font-bold">New sale</h2>

      {error && <p className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p>}

      <div className="space-y-2">
        {lines.map((line, i) => {
          const selected = variantById.get(line.variantId);
          const requestedTotal = requestedByVariant.get(line.variantId) ?? 0;
          const overStock = selected ? requestedTotal > selected.stockQty : false;
          return (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <Combobox
                mode="select"
                aria-label={`Item for line ${i + 1}`}
                options={itemOptions}
                value={line.variantId ? String(line.variantId) : null}
                onChange={(value) => updateLine(i, { variantId: value ? Number(value) : 0 })}
                placeholder="Type to search items…"
                emptyText="No items match"
                className="min-w-[16rem] flex-1"
                inputClassName={`${FIELD} border-border`}
              />
              <input
                type="number"
                min={1}
                aria-label={`Quantity for line ${i + 1}`}
                value={line.qty}
                onChange={(e) => updateLine(i, { qty: Number(e.target.value) })}
                className={`tnum w-20 rounded-lg border bg-bg px-3 py-2 text-sm outline-none transition-standard focus:border-accent ${
                  overStock ? "border-danger" : "border-border"
                }`}
              />
              {selected && (
                <span className="tnum text-xs text-ink-muted">
                  {currencySymbol}
                  {(selected.price * line.qty).toLocaleString()}
                </span>
              )}
              {overStock && <span className="text-xs text-danger">only {selected!.stockQty} available</span>}
              <button
                type="button"
                onClick={() => removeLine(i)}
                className="text-xs text-ink-muted underline decoration-border underline-offset-2"
              >
                Remove
              </button>
            </div>
          );
        })}
      </div>

      {uncostedLines > 0 && (
        <p className="text-xs text-ink-muted">
          {uncostedLines === 1 ? "1 item has" : `${uncostedLines} items have`}
          {" no cost set. The sale records normally, but those lines won't count toward profit until a cost is entered for them."}
        </p>
      )}

      <button
        type="button"
        onClick={addLine}
        className="text-sm font-medium text-accent transition-standard hover:opacity-80"
      >
        + Add item
      </button>

      <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
        <Combobox
          mode="freeText"
          aria-label="Customer"
          options={customerOptions}
          value={customer}
          onChange={setCustomer}
          placeholder="Customer (optional)"
          className="w-64"
          inputClassName={`${FIELD} border-border`}
        />
        <span className="tnum text-sm font-medium">
          Total: {currencySymbol}
          {total.toLocaleString()}
        </span>
        <button
          type="button"
          disabled={isPending}
          onClick={submit}
          className="ml-auto rounded-lg bg-accent px-5 py-2 text-sm font-medium text-accent-ink transition-standard hover:opacity-90 disabled:opacity-50"
        >
          {isPending ? "Saving…" : "Record sale"}
        </button>
      </div>
    </section>
  );
}
