"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { reviewCosts, undoReviews } from "./actions";
import type { CostReviewRequest } from "@/lib/cost-review";

type Row = {
  saleItemId: number;
  saleId: number;
  soldDateLabel: string;
  soldTimeLabel: string;
  customer: string | null;
  isOpeningBalance: boolean;
  label: string;
  retainedQty: number;
  revenue: number;
  currentCost: number | null;
  reviewedUnitCost: number | null;
  costExcluded: boolean;
};

const LINK = "text-xs text-ink-muted underline decoration-border underline-offset-2 hover:text-ink";
const CHECKBOX = "accent-[var(--accent)]";

export function CostReviewTable({
  pending,
  reviewed,
  reviewedTotal,
  currencySymbol,
}: {
  pending: Row[];
  reviewed: Row[];
  /** every reviewed line, not just the ones listed */
  reviewedTotal: number;
  currencySymbol: string;
}) {
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [costs, setCosts] = useState<Record<number, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Lines the last review action changed, so the notice can offer Undo.
  const [undoIds, setUndoIds] = useState<number[] | null>(null);
  const [confirmUndoAll, setConfirmUndoAll] = useState(false);
  const [isPending, startTransition] = useTransition();
  const router = useRouter();
  const money = (n: number) => `${currencySymbol}${n.toLocaleString()}`;

  const pendingRevenue = pending.reduce((s, r) => s + r.revenue, 0);
  const selectedRows = pending.filter((r) => selected.has(r.saleItemId));
  const allSelected = pending.length > 0 && selectedRows.length === pending.length;

  function run(
    fn: () => Promise<{ error: string } | { ok: true; count: number }>,
    done: string,
    undoable: number[] | null = null,
  ) {
    setError(null);
    setNotice(null);
    setUndoIds(null);
    setConfirmUndoAll(false);
    startTransition(async () => {
      try {
        const result = await fn();
        if ("error" in result) {
          setError(result.error);
          return;
        }
        setSelected(new Set());
        setNotice(done.replace("{n}", String(result.count)));
        setUndoIds(undoable);
        router.refresh();
      } catch {
        setError("Something went wrong. Please try again.");
      }
    });
  }

  function review(request: CostReviewRequest, done: string) {
    const ids = request.action === "COST" ? request.items.map((i) => i.saleItemId) : request.saleItemIds;
    run(() => reviewCosts(request), done, ids);
  }

  function undo(ids: number[] | "ALL", done: string) {
    run(() => undoReviews(ids), done);
  }

  function saveCost(row: Row) {
    const text = (costs[row.saleItemId] ?? "").trim();
    if (!/^\d+$/.test(text)) {
      setError(`Enter the cost of "${row.label}" as a whole amount, like 120.`);
      return;
    }
    review({ action: "COST", items: [{ saleItemId: row.saleItemId, unitCost: Number(text) }] }, "Cost saved.");
  }

  function toggle(id: number) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const withCurrentCost = selectedRows.filter((r) => r.currentCost !== null);

  return (
    <div className="space-y-6">
      {error && (
        <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="flex flex-wrap items-center gap-3 rounded-lg bg-accent-soft px-3 py-2 text-sm text-accent">
          {notice}
          {undoIds && (
            <button
              type="button"
              disabled={isPending}
              onClick={() => undo(undoIds, "Undone - {n} line(s) moved back to review.")}
              className="rounded-md border border-accent/40 px-2 py-0.5 text-xs font-medium hover:bg-accent/10 disabled:opacity-50"
            >
              Undo
            </button>
          )}
        </p>
      )}

      <section className="overflow-hidden rounded-xl border border-border bg-surface">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
          <h2 className="font-display text-lg font-bold">
            Waiting for review <span className="font-normal text-ink-muted">({pending.length})</span>
          </h2>
          {pending.length > 0 && (
            <span className="tnum text-sm text-ink-muted">{money(pendingRevenue)} of sales left out of profit</span>
          )}
        </div>

        {selectedRows.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 border-b border-border bg-accent-soft/50 px-5 py-3 text-sm">
            <span className="font-medium">{selectedRows.length} selected</span>
            <button
              type="button"
              disabled={isPending || withCurrentCost.length === 0}
              onClick={() =>
                review(
                  {
                    action: "COST",
                    items: withCurrentCost.map((r) => ({ saleItemId: r.saleItemId, unitCost: r.currentCost! })),
                  },
                  "Current cost applied to {n} line(s).",
                )
              }
              className="rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-medium disabled:opacity-50"
              title="Uses each item's cost as it is set today"
            >
              Use today&apos;s cost ({withCurrentCost.length})
            </button>
            <button
              type="button"
              disabled={isPending}
              onClick={() =>
                review(
                  { action: "ZERO", saleItemIds: selectedRows.map((r) => r.saleItemId) },
                  "{n} line(s) confirmed as zero cost.",
                )
              }
              className="rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-medium disabled:opacity-50"
            >
              Cost was zero
            </button>
            <button
              type="button"
              disabled={isPending}
              onClick={() =>
                review(
                  { action: "EXCLUDE", saleItemIds: selectedRows.map((r) => r.saleItemId) },
                  "{n} line(s) excluded from profit.",
                )
              }
              className="rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-medium disabled:opacity-50"
            >
              Exclude from profit
            </button>
            {withCurrentCost.length < selectedRows.length && (
              <span className="text-xs text-ink-muted">
                {selectedRows.length - withCurrentCost.length} selected item(s) have no cost set today.
              </span>
            )}
          </div>
        )}

        {pending.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-ink-muted">
            Nothing left to review.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className={`w-full text-sm ${isPending ? "opacity-60" : ""}`}>
              <thead className="border-b border-border bg-surface-alt text-left text-xs font-semibold uppercase tracking-wide text-accent">
                <tr>
                  <th className="px-3 py-3">
                    <input
                      type="checkbox"
                      aria-label="Select all"
                      className={CHECKBOX}
                      checked={allSelected}
                      onChange={() =>
                        setSelected(allSelected ? new Set() : new Set(pending.map((r) => r.saleItemId)))
                      }
                    />
                  </th>
                  <th className="px-3 py-3">Sold</th>
                  <th className="px-3 py-3">Item</th>
                  <th className="px-3 py-3 text-right">Kept</th>
                  <th className="px-3 py-3 text-right">Revenue</th>
                  <th className="px-3 py-3">Cost per unit</th>
                  <th className="px-3 py-3" />
                </tr>
              </thead>
              <tbody>
                {pending.map((r) => (
                  <tr key={r.saleItemId} className="border-b border-border last:border-0 even:bg-surface-alt">
                    <td className="px-3 py-3">
                      <input
                        type="checkbox"
                        aria-label={`Select ${r.label} from sale ${r.saleId}`}
                        className={CHECKBOX}
                        checked={selected.has(r.saleItemId)}
                        onChange={() => toggle(r.saleItemId)}
                      />
                    </td>
                    <td className="px-3 py-3 text-ink-muted">
                      <span className="block whitespace-nowrap">{r.soldDateLabel}</span>
                      <span className="block text-xs">
                        <span className="whitespace-nowrap">{r.soldTimeLabel}</span> · #{r.saleId}
                        {r.isOpeningBalance ? " · Opening balance" : r.customer ? ` · ${r.customer}` : ""}
                      </span>
                    </td>
                    <td className="px-3 py-3">{r.label}</td>
                    <td className="tnum px-3 py-3 text-right">{r.retainedQty}</td>
                    <td className="tnum px-3 py-3 text-right">{money(r.revenue)}</td>
                    <td className="px-3 py-3">
                      <div className="flex items-center gap-2">
                        <input
                          inputMode="numeric"
                          aria-label={`Cost per unit of ${r.label} from sale ${r.saleId}`}
                          value={costs[r.saleItemId] ?? ""}
                          placeholder="Amount"
                          onChange={(e) => setCosts((prev) => ({ ...prev, [r.saleItemId]: e.target.value }))}
                          onKeyDown={(e) => e.key === "Enter" && saveCost(r)}
                          className="tnum w-24 rounded-lg border border-border bg-bg px-2 py-1 text-sm outline-none focus:border-accent"
                        />
                        {r.currentCost !== null && (costs[r.saleItemId] ?? "") === "" && (
                          <button
                            type="button"
                            className={LINK}
                            onClick={() => setCosts((prev) => ({ ...prev, [r.saleItemId]: String(r.currentCost) }))}
                            title="Fill in the cost this item has today - you still need to save"
                          >
                            Use today&apos;s {money(r.currentCost)}
                          </button>
                        )}
                      </div>
                    </td>
                    <td className="py-3 pl-3 pr-5">
                      <div className="flex items-center justify-end gap-3 whitespace-nowrap">
                        <button
                          type="button"
                          disabled={isPending || (costs[r.saleItemId] ?? "").trim() === ""}
                          onClick={() => saveCost(r)}
                          className="rounded-lg bg-accent px-3 py-1 text-xs font-medium text-accent-ink disabled:opacity-40"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          disabled={isPending}
                          className={LINK}
                          onClick={() =>
                            review({ action: "ZERO", saleItemIds: [r.saleItemId] }, "Confirmed as zero cost.")
                          }
                        >
                          Zero
                        </button>
                        <button
                          type="button"
                          disabled={isPending}
                          className={LINK}
                          onClick={() =>
                            review({ action: "EXCLUDE", saleItemIds: [r.saleItemId] }, "Excluded from profit.")
                          }
                        >
                          Exclude
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {reviewed.length > 0 && (
        <section className="overflow-hidden rounded-xl border border-border bg-surface">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
            <h2 className="font-display text-lg font-bold">
              Recently reviewed <span className="font-normal text-ink-muted">({reviewedTotal})</span>
            </h2>
            {confirmUndoAll ? (
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <span className="text-ink-muted">Move all {reviewedTotal} back to review?</span>
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => undo("ALL", "Undone - {n} line(s) moved back to review.")}
                  className="rounded-lg bg-danger px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
                >
                  Yes, undo all
                </button>
                <button type="button" className={LINK} onClick={() => setConfirmUndoAll(false)}>
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={isPending}
                onClick={() => setConfirmUndoAll(true)}
                className="rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-medium disabled:opacity-50"
              >
                Undo all ({reviewedTotal})
              </button>
            )}
          </div>
          <table className="w-full text-sm">
            <tbody>
              {reviewed.map((r) => (
                <tr key={r.saleItemId} className="border-b border-border last:border-0">
                  <td className="whitespace-nowrap px-5 py-2 text-ink-muted">
                    {r.soldDateLabel}
                    <span className="text-xs">
                      {" "}
                      · {r.soldTimeLabel} · #{r.saleId}
                    </span>
                  </td>
                  <td className="px-5 py-2">{r.label}</td>
                  <td className="tnum px-5 py-2">
                    {r.costExcluded ? (
                      <span className="text-ink-muted">Excluded from profit</span>
                    ) : (
                      <>Cost {money(r.reviewedUnitCost ?? 0)} each</>
                    )}
                  </td>
                  <td className="px-5 py-2 text-right">
                    <button
                      type="button"
                      disabled={isPending}
                      className={LINK}
                      onClick={() => undo([r.saleItemId], "Moved back to review.")}
                    >
                      Undo
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
