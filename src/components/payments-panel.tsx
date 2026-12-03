import Link from "next/link";
import type { CollectedByMethod, Receivable } from "@/lib/payments";

function Metric({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "danger" }) {
  return (
    <div>
      <p className="text-xs font-medium uppercase tracking-wide text-ink-muted">{label}</p>
      <p className={`tnum mt-1 font-display text-2xl font-bold ${tone === "danger" ? "text-danger" : ""}`}>{value}</p>
      {sub && <p className="mt-0.5 text-xs text-ink-muted">{sub}</p>}
    </div>
  );
}

// Money in (collected, by payment method) vs money still owed. Always
// business-wide: a product filter doesn't narrow what customers owe.
export function PaymentsPanel({
  collected,
  receivables,
  overdueDays,
  currencySymbol,
  isFiltered,
}: {
  collected: CollectedByMethod[];
  receivables: Receivable[];
  overdueDays: number;
  currencySymbol: string;
  isFiltered: boolean;
}) {
  const money = (n: number) => `${currencySymbol}${n.toLocaleString()}`;
  const collectedTotal = collected.reduce((s, c) => s + c.amount, 0);
  const owedTotal = receivables.reduce((s, r) => s + r.outstanding, 0);
  const overdue = receivables.filter((r) => r.overdue).sort((a, b) => b.ageDays - a.ageDays);
  const overdueTotal = overdue.reduce((s, r) => s + r.outstanding, 0);

  return (
    <section className="label-card p-5" aria-labelledby="payments-title">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="payments-title" className="font-display text-lg font-bold">
          Cash &amp; receivables
        </h2>
        {isFiltered && <span className="text-xs text-ink-muted">Whole business - the filter doesn&apos;t apply here</span>}
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Metric label="Collected" value={money(collectedTotal)} sub="Paid sales, after returns" />
        <Metric
          label="Receivables"
          value={money(owedTotal)}
          sub={`${receivables.length} unpaid ${receivables.length === 1 ? "sale" : "sales"}`}
        />
        <Metric
          label="Overdue"
          value={money(overdueTotal)}
          sub={`${overdue.length} unpaid ${overdueDays}+ days`}
          tone={overdue.length > 0 ? "danger" : undefined}
        />
      </div>

      <div className="mt-5 grid grid-cols-1 gap-6 border-t border-border pt-4 lg:grid-cols-2">
        <div>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-muted">Collected by method</h3>
          {collected.length === 0 ? (
            <p className="text-sm text-ink-muted">No paid sales yet.</p>
          ) : (
            <ul className="space-y-1.5 text-sm">
              {collected.map((c) => (
                <li key={c.methodId ?? "legacy"} className="flex justify-between gap-3">
                  <span className={c.methodId === null ? "text-ink-muted" : ""}>
                    {c.name}
                    {c.archived && <span className="ml-1.5 text-xs text-ink-muted">(archived)</span>}
                  </span>
                  <span className="tnum">{money(c.amount)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-muted">
            Overdue receivables
          </h3>
          {overdue.length === 0 ? (
            <p className="text-sm text-ink-muted">Nothing overdue.</p>
          ) : (
            <>
              <ul className="space-y-1.5 text-sm">
                {overdue.slice(0, 5).map((r) => (
                  <li key={r.saleId} className="flex justify-between gap-3">
                    <span>
                      {r.customer ?? "—"}
                      <span className="ml-1.5 text-xs text-danger">{r.ageDays} days</span>
                    </span>
                    <span className="tnum">{money(r.outstanding)}</span>
                  </li>
                ))}
              </ul>
              <Link
                href="/sales?payment=overdue"
                className="mt-2 inline-block text-xs font-medium text-accent hover:underline"
              >
                {overdue.length > 5 ? `View all ${overdue.length} in Sales →` : "View in Sales →"}
              </Link>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
