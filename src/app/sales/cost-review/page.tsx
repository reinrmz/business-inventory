import Link from "next/link";
import { requireBusinessContext } from "@/lib/auth";
import { getSettings } from "@/lib/settings";
import { currencySymbolFor } from "@/lib/currency";
import { countReviewedCostLines, getPendingCostLines, getReviewedCostLines } from "@/lib/cost-review";
import { formatDateInZone, formatTimeInZone } from "@/lib/timezone";
import { CostReviewTable } from "./cost-review-table";

export const dynamic = "force-dynamic";

export default async function CostReviewPage() {
  const { businessId } = await requireBusinessContext();
  const settings = await getSettings(businessId);
  const cur = currencySymbolFor(settings.currency);
  const [pending, reviewed, reviewedTotal] = await Promise.all([
    getPendingCostLines(businessId),
    getReviewedCostLines(businessId),
    countReviewedCostLines(businessId),
  ]);

  const toRow = (l: (typeof pending)[number]) => ({
    ...l,
    soldDateLabel: formatDateInZone(l.soldAt, settings.timezone),
    soldTimeLabel: formatTimeInZone(l.soldAt, settings.timezone),
    soldAt: undefined,
    costReviewedAt: undefined,
  });

  return (
    <div className="space-y-6">
      <div>
        <Link href="/sales" className="text-xs font-medium text-accent hover:underline">
          ← Sales
        </Link>
        <h1 className="font-display text-2xl font-bold">Sales with no cost</h1>
        <p className="mt-1 max-w-2xl text-sm text-ink-muted">
          These items were sold before a cost was set, so they&apos;re left out of profit. For each one, enter
          what it cost you, confirm it cost nothing, or exclude it from profit (the right choice for the
          opening balance imported from Excel). The original sale is never changed.
        </p>
      </div>

      <CostReviewTable
        pending={pending.map(toRow)}
        reviewed={reviewed.map(toRow)}
        reviewedTotal={reviewedTotal}
        currencySymbol={cur}
      />
    </div>
  );
}
