"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { returnSale } from "./actions";
import { refundForReturn } from "@/lib/sale-math";

export type ReturnableLine = {
  id: number;
  label: string;
  qty: number;
  voidedQty: number;
  voidedAmount: number;
  lineTotal: number;
};

function previewRefund(line: ReturnableLine, returnQty: number): number {
  if (returnQty <= 0) return 0;
  try {
    return refundForReturn({ ...line, returnQty });
  } catch {
    return 0;
  }
}

function newRequestId() {
  return crypto.randomUUID();
}

export function ReturnDialog({
  saleId,
  lines,
  paid,
  currencySymbol,
}: {
  saleId: number;
  lines: ReturnableLine[];
  /** Unpaid sale: a return reduces what the customer owes, no money back. */
  paid: boolean;
  currencySymbol: string;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const [qtys, setQtys] = useState<Record<number, number>>({});
  const [restock, setRestock] = useState(true);
  const [reason, setReason] = useState("");
  const [requestId, setRequestId] = useState(newRequestId);
  const [error, setError] = useState<string | null>(null);
  // "Cancel entire sale" can't be undone, so it takes a second click.
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [isPending, startTransition] = useTransition();

  const money = (n: number) => `${currencySymbol}${n.toLocaleString()}`;
  const remaining = (l: ReturnableLine) => l.qty - l.voidedQty;
  const open = lines.filter((l) => remaining(l) > 0);

  const selectedUnits = open.reduce((s, l) => s + (qtys[l.id] ?? 0), 0);
  const selectedRefund = open.reduce((s, l) => s + previewRefund(l, qtys[l.id] ?? 0), 0);
  const wholeRefund = open.reduce((s, l) => s + previewRefund(l, remaining(l)), 0);
  const moneyVerb = paid ? "Refund" : "Reduces amount owed by";

  function show() {
    setQtys({});
    setRestock(true);
    setReason("");
    setError(null);
    setConfirmingCancel(false);
    setRequestId(newRequestId()); // one id per attempt; a double submit replays it
    dialogRef.current?.showModal();
  }

  function close() {
    dialogRef.current?.close();
  }

  function submit(wholeSale: boolean) {
    setError(null);
    startTransition(async () => {
      try {
        const result = await returnSale({
          saleId,
          wholeSale,
          lines: open.map((l) => ({ saleItemId: l.id, qty: qtys[l.id] ?? 0 })),
          restock,
          reason: reason.trim() || null,
          requestId,
        });
        if ("error" in result) {
          setError(result.error);
          setRequestId(newRequestId()); // the next try is a new attempt
          return;
        }
        close();
        router.refresh();
      } catch {
        setError("Failed to record the return. Please try again.");
      }
    });
  }

  if (open.length === 0) return null;

  return (
    <>
      <button
        type="button"
        onClick={show}
        className="text-xs text-ink-muted underline decoration-border underline-offset-2 hover:text-ink"
      >
        Return…
      </button>
      <dialog
        ref={dialogRef}
        aria-labelledby={`return-title-${saleId}`}
        className="m-auto w-full max-w-lg rounded-xl border border-border bg-surface p-0 text-ink shadow-xl backdrop:bg-black/40"
      >
        <div className="space-y-4 p-5">
          <h2 id={`return-title-${saleId}`} className="font-display text-lg font-bold">
            Return items — sale #{saleId}
          </h2>

          {error && <p className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p>}

          <table className="w-full text-sm">
            <thead className="text-left text-xs text-ink-muted">
              <tr>
                <th className="pb-2 font-medium">Item</th>
                <th className="pb-2 text-right font-medium">Left</th>
                <th className="pb-2 text-right font-medium">Return</th>
                <th className="pb-2 text-right font-medium">{paid ? "Refund" : "Owed −"}</th>
              </tr>
            </thead>
            <tbody>
              {open.map((l) => {
                const q = qtys[l.id] ?? 0;
                return (
                  <tr key={l.id} className="border-t border-border">
                    <td className="py-2 pr-2">
                      {l.label}
                      {l.voidedQty > 0 && (
                        <span className="block text-xs text-ink-muted">{l.voidedQty} already returned</span>
                      )}
                    </td>
                    <td className="tnum py-2 text-right text-ink-muted">{remaining(l)}</td>
                    <td className="py-2 text-right">
                      <input
                        type="number"
                        min={0}
                        max={remaining(l)}
                        aria-label={`Units of ${l.label} to return`}
                        value={q}
                        onChange={(e) => {
                          const n = Math.max(0, Math.min(remaining(l), Math.floor(Number(e.target.value) || 0)));
                          setQtys((prev) => ({ ...prev, [l.id]: n }));
                        }}
                        className="tnum w-16 rounded-lg border border-border bg-bg px-2 py-1 text-right text-sm outline-none focus:border-accent"
                      />
                    </td>
                    <td className="tnum py-2 text-right">{q > 0 ? money(previewRefund(l, q)) : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              checked={restock}
              onChange={(e) => setRestock(e.target.checked)}
              className="mt-0.5 accent-[var(--accent)]"
            />
            <span>
              Return to stock
              <span className="block text-xs text-ink-muted">
                Untick for damaged or expired goods - they won&apos;t be added back to inventory.
              </span>
            </span>
          </label>

          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={200}
            placeholder="Reason (optional)"
            aria-label="Reason for return"
            className="w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm outline-none focus:border-accent"
          />

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
            <button
              type="button"
              disabled={isPending}
              onClick={() => (confirmingCancel ? submit(true) : setConfirmingCancel(true))}
              className="rounded-lg border border-danger px-3 py-2 text-sm font-medium text-danger transition-standard hover:bg-danger-soft disabled:opacity-50"
            >
              {confirmingCancel
                ? `Confirm: cancel all - ${moneyVerb.toLowerCase()} ${money(wholeRefund)}`
                : "Cancel entire sale…"}
            </button>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={close}
                className="rounded-lg px-3 py-2 text-sm text-ink-muted hover:text-ink"
              >
                Close
              </button>
              <button
                type="button"
                disabled={isPending || selectedUnits === 0}
                onClick={() => submit(false)}
                className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-accent-ink transition-standard hover:opacity-90 disabled:opacity-50"
              >
                {isPending
                  ? "Saving…"
                  : selectedUnits === 0
                    ? "Return selected"
                    : `Return ${selectedUnits} · ${moneyVerb.toLowerCase()} ${money(selectedRefund)}`}
              </button>
            </div>
          </div>
        </div>
      </dialog>
    </>
  );
}
