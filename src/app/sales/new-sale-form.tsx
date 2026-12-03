"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { recordSale } from "./actions";
import { Combobox, type ComboboxOption } from "@/components/combobox";
import {
  computeSale,
  parseDiscountRequest,
  SaleMathError,
  type ComputedSale,
  type DiscountRequest,
  type DiscountType,
} from "@/lib/sale-math";

type VariantOption = {
  id: number;
  label: string;
  sku: string | null;
  price: number;
  stockQty: number;
  hasCost: boolean;
};

type DiscountDraft = { type: DiscountType; value: string };

/** discount null = no discount field shown for this line */
type Line = { variantId: number; qty: number; discount: DiscountDraft | null };

const EMPTY_LINE: Line = { variantId: 0, qty: 1, discount: null };

const FIELD =
  "w-full rounded-lg border bg-bg px-3 py-2 text-sm outline-none transition-standard focus:border-accent";
const LINK = "text-xs text-ink-muted underline decoration-border underline-offset-2 hover:text-ink";

function DiscountField({
  draft,
  onChange,
  onRemove,
  currencySymbol,
  label,
}: {
  draft: DiscountDraft;
  onChange: (d: DiscountDraft) => void;
  onRemove: () => void;
  currencySymbol: string;
  label: string;
}) {
  return (
    <div className="flex items-center gap-1" role="group" aria-label={label}>
      <select
        aria-label={`${label} type`}
        value={draft.type}
        onChange={(e) => onChange({ ...draft, type: e.target.value as DiscountType })}
        className="rounded-lg border border-border bg-bg px-2 py-2 text-sm outline-none focus:border-accent"
      >
        <option value="AMOUNT">{currencySymbol}</option>
        <option value="PERCENT">%</option>
      </select>
      <input
        aria-label={`${label} value`}
        inputMode="decimal"
        autoFocus
        value={draft.value}
        placeholder={draft.type === "PERCENT" ? "10" : "50"}
        onChange={(e) => onChange({ ...draft, value: e.target.value })}
        className="tnum w-20 rounded-lg border border-border bg-bg px-2 py-2 text-sm outline-none focus:border-accent"
      />
      <button type="button" onClick={onRemove} aria-label={`Remove ${label.toLowerCase()}`} className={LINK}>
        ×
      </button>
    </div>
  );
}

function toRequest(d: DiscountDraft | null): DiscountRequest {
  return d ? { type: d.type, value: d.value } : null;
}

type PaymentType = "PAID" | "RECEIVABLE";

export function NewSaleForm({
  variants,
  customerNames,
  paymentMethods,
  currencySymbol,
}: {
  variants: VariantOption[];
  customerNames: string[];
  /** Active methods only, in display order. */
  paymentMethods: { id: number; name: string }[];
  currencySymbol: string;
}) {
  const [lines, setLines] = useState<Line[]>([EMPTY_LINE]);
  const [saleDiscount, setSaleDiscount] = useState<DiscountDraft | null>(null);
  const [customer, setCustomer] = useState("");
  const [paymentType, setPaymentType] = useState<PaymentType>("PAID");
  const [methodId, setMethodId] = useState<number>(paymentMethods[0]?.id ?? 0);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const router = useRouter();

  const variantById = useMemo(() => new Map(variants.map((v) => [v.id, v])), [variants]);
  const money = (n: number) => `${currencySymbol}${n.toLocaleString()}`;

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

  // Live preview with the SAME sale-math the server uses (the server
  // recomputes from current prices and is authoritative).
  const pickedIndexes = lines.flatMap((l, i) => (variantById.has(l.variantId) ? [i] : []));
  let preview: ComputedSale | null = null;
  let previewError: string | null = null;
  if (pickedIndexes.length > 0) {
    try {
      preview = computeSale(
        pickedIndexes.map((i) => ({
          unitPrice: variantById.get(lines[i].variantId)!.price,
          qty: lines[i].qty,
          discount: parseDiscountRequest(toRequest(lines[i].discount)),
        })),
        parseDiscountRequest(toRequest(saleDiscount)),
      );
    } catch (e) {
      previewError = e instanceof SaleMathError ? e.message : "Check the quantities and discounts.";
    }
  }
  const previewByLine = new Map(pickedIndexes.map((lineIndex, k) => [lineIndex, preview?.lines[k]]));
  const lineDiscountTotal = preview ? preview.grossTotal - preview.subtotal : 0;

  const uncostedLines = lines.filter((l) => {
    const v = variantById.get(l.variantId);
    return v !== undefined && !v.hasCost;
  }).length;

  function updateLine(index: number, patch: Partial<Line>) {
    setLines((prev) => prev.map((l, i) => (i === index ? { ...l, ...patch } : l)));
  }

  function addLine() {
    setLines((prev) => [...prev, EMPTY_LINE]);
  }

  function removeLine(index: number) {
    setLines((prev) => (prev.length === 1 ? [EMPTY_LINE] : prev.filter((_, i) => i !== index)));
  }

  function submit() {
    setError(null);
    if (lines.some((l) => !l.variantId)) {
      setError("Pick an item for every line, or remove the empty line.");
      return;
    }
    if (previewError) {
      setError(previewError);
      return;
    }
    if (paymentType === "RECEIVABLE" && !customer.trim()) {
      setError("Enter the customer's name for a sale paid later.");
      return;
    }
    if (paymentType === "PAID" && !methodId) {
      setError("Choose how the customer paid.");
      return;
    }
    startTransition(async () => {
      try {
        const result = await recordSale({
          lines: lines.map((l) => ({ variantId: l.variantId, qty: l.qty, discount: toRequest(l.discount) })),
          customer: customer.trim() || null,
          note: null,
          discount: toRequest(saleDiscount),
          payment: paymentType === "PAID" ? { type: "PAID", methodId } : { type: "RECEIVABLE" },
        });
        if ("error" in result) {
          setError(result.error);
          return;
        }
        setLines([EMPTY_LINE]);
        setSaleDiscount(null);
        setCustomer("");
        setPaymentType("PAID");
        router.refresh();
      } catch {
        setError("Failed to record the sale. Please try again.");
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
          const computed = previewByLine.get(i);
          const lineNet = computed ? computed.gross - computed.lineDiscountAmount : null;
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
              {line.discount ? (
                <DiscountField
                  label={`Discount for line ${i + 1}`}
                  draft={line.discount}
                  currencySymbol={currencySymbol}
                  onChange={(d) => updateLine(i, { discount: d })}
                  onRemove={() => updateLine(i, { discount: null })}
                />
              ) : (
                <button
                  type="button"
                  onClick={() => updateLine(i, { discount: { type: "AMOUNT", value: "" } })}
                  className={LINK}
                >
                  Discount
                </button>
              )}
              {computed && lineNet !== null && (
                <span className="tnum min-w-[4rem] text-right text-xs">
                  {computed.lineDiscountAmount > 0 && (
                    <s className="mr-1 text-ink-muted">{money(computed.gross)}</s>
                  )}
                  {money(lineNet)}
                </span>
              )}
              {overStock && <span className="text-xs text-danger">only {selected!.stockQty} available</span>}
              <button type="button" onClick={() => removeLine(i)} className={LINK}>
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

      <div className="flex flex-wrap items-center gap-4">
        <button
          type="button"
          onClick={addLine}
          className="text-sm font-medium text-accent transition-standard hover:opacity-80"
        >
          + Add item
        </button>
        {saleDiscount ? (
          <div className="flex items-center gap-2">
            <span className="text-xs text-ink-muted">Discount on whole sale</span>
            <DiscountField
              label="Sale discount"
              draft={saleDiscount}
              currencySymbol={currencySymbol}
              onChange={setSaleDiscount}
              onRemove={() => setSaleDiscount(null)}
            />
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setSaleDiscount({ type: "PERCENT", value: "" })}
            className="text-sm font-medium text-accent transition-standard hover:opacity-80"
          >
            + Discount on whole sale
          </button>
        )}
      </div>

      {previewError && <p className="text-xs text-danger">{previewError}</p>}

      {preview && (lineDiscountTotal > 0 || preview.saleDiscountAmount > 0) && (
        <dl className="tnum ml-auto w-full max-w-xs space-y-1 text-sm">
          <div className="flex justify-between text-ink-muted">
            <dt>Items</dt>
            <dd>{money(preview.grossTotal)}</dd>
          </div>
          {lineDiscountTotal > 0 && (
            <div className="flex justify-between text-ink-muted">
              <dt>Item discounts</dt>
              <dd>−{money(lineDiscountTotal)}</dd>
            </div>
          )}
          {preview.saleDiscountAmount > 0 && (
            <div className="flex justify-between text-ink-muted">
              <dt>Sale discount</dt>
              <dd>−{money(preview.saleDiscountAmount)}</dd>
            </div>
          )}
        </dl>
      )}

      <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
        <div role="radiogroup" aria-label="Payment" className="flex overflow-hidden rounded-lg border border-border text-sm">
          {(
            [
              ["PAID", "Paid now"],
              ["RECEIVABLE", "Pay later"],
            ] as const
          ).map(([type, label]) => (
            <button
              key={type}
              type="button"
              role="radio"
              aria-checked={paymentType === type}
              onClick={() => setPaymentType(type)}
              className={`px-3 py-2 transition-standard ${
                paymentType === type ? "bg-accent-soft font-medium text-accent" : "text-ink-muted hover:text-ink"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {paymentType === "PAID" && (
          <select
            aria-label="Payment method"
            value={methodId}
            onChange={(e) => setMethodId(Number(e.target.value))}
            className="rounded-lg border border-border bg-bg px-3 py-2 text-sm outline-none focus:border-accent"
          >
            {paymentMethods.length === 0 && <option value={0}>No payment methods - add one in Settings</option>}
            {paymentMethods.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        )}
        <Combobox
          mode="freeText"
          aria-label="Customer"
          options={customerOptions}
          value={customer}
          onChange={setCustomer}
          placeholder={paymentType === "RECEIVABLE" ? "Customer (required)" : "Customer (optional)"}
          className="w-64"
          inputClassName={`${FIELD} border-border`}
        />
        <span className="tnum text-sm font-medium">Total: {money(preview?.totalAmount ?? 0)}</span>
        <button
          type="button"
          disabled={isPending || previewError !== null}
          onClick={submit}
          className="ml-auto rounded-lg bg-accent px-5 py-2 text-sm font-medium text-accent-ink transition-standard hover:opacity-90 disabled:opacity-50"
        >
          {isPending ? "Saving…" : "Record sale"}
        </button>
      </div>
    </section>
  );
}
