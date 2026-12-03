import { prisma } from "./prisma";
import {
  effectiveUnitCost,
  lineCurrentRevenue,
  lineNeedsCostReview,
  lineProfit,
  lineRetainedQty,
  marginPct as computeMarginPct,
  type SaleLineForReporting,
} from "./sale-math";
import {
  addDays,
  calendarDateInZone,
  daysBetween,
  formatYmdShort,
  startOfDayInZone,
  startOfWeek,
  storedCalendarDate,
  todayInZone,
} from "./timezone";

// The SaleItem columns every revenue/profit calculation needs - select these
// and hand the rows to summarizeSaleLines / the sale-math helpers rather
// than summing lineTotal or (unitPrice - unitCost) directly.
export const REPORTING_LINE_SELECT = {
  qty: true,
  lineTotal: true,
  unitCost: true,
  voidedQty: true,
  voidedAmount: true,
  reviewedUnitCost: true,
  costExcluded: true,
} as const;

export type SaleLineSummary = {
  /** current revenue of every line (net of discounts and returns) */
  revenue: number;
  /** profit of lines with a known cost that aren't excluded */
  profit: number;
  /** revenue and cost of just those profit-eligible lines */
  costedRevenue: number;
  cost: number;
  costedLineCount: number;
  /** lines with no cost yet that still need review, and their revenue */
  pendingReviewCount: number;
  pendingReviewRevenue: number;
};

// The one profit definition (CLAUDE.md section 11): lines with no known cost
// are left out of profit instead of being counted as 100% margin.
export function summarizeSaleLines(lines: SaleLineForReporting[]): SaleLineSummary {
  const summary: SaleLineSummary = {
    revenue: 0,
    profit: 0,
    costedRevenue: 0,
    cost: 0,
    costedLineCount: 0,
    pendingReviewCount: 0,
    pendingReviewRevenue: 0,
  };
  for (const line of lines) {
    const revenue = lineCurrentRevenue(line);
    summary.revenue += revenue;
    const profit = lineProfit(line);
    if (profit !== null) {
      summary.profit += profit;
      summary.costedRevenue += revenue;
      summary.cost += (effectiveUnitCost(line) ?? 0) * lineRetainedQty(line);
      summary.costedLineCount += 1;
    }
    if (lineNeedsCostReview(line)) {
      summary.pendingReviewCount += 1;
      summary.pendingReviewRevenue += revenue;
    }
  }
  return summary;
}

// One calendar day ("YYYY-MM-DD", business timezone) or week (its Sunday).
// revenue = sales - returns for the period, so it can be negative.
export type TrendPoint = { label: string; day: string; revenue: number; sales: number; returns: number };
// Shared scope filter: productId narrows to one product, attributeValueId
// narrows to variants carrying that attribute value (e.g. "50 ML") across
// whichever product(s) have it - the two compose with AND when both are set.
function variantScopeWhere(productId?: number, attributeValueId?: number) {
  return {
    ...(productId ? { productId } : {}),
    ...(attributeValueId ? { attributes: { some: { attributeValueId } } } : {}),
  };
}

function saleItemScopeWhere(productId?: number, attributeValueId?: number) {
  if (!productId && !attributeValueId) return {};
  return { variant: variantScopeWhere(productId, attributeValueId) };
}

// Daily (last 30 days) or weekly (last 12 weeks) revenue trend, bucketed by
// period of activity: a sale counts on its sale date (original line total),
// a return counts NEGATIVE on the date it happened (CLAUDE.md section 11,
// decision 3) - so a return never silently rewrites an earlier period.
// Bucketed by
// CALENDAR day/week in the business timezone (CLAUDE.md section 11,
// decision 6) - not server-local midnights stepped by fixed 24h, which
// mis-bucketed sales on Vercel (UTC) and across DST. SQLite has no clean
// DATE_TRUNC via Prisma, so rows are fetched in range and bucketed in JS -
// fine at this data scale (a few hundred rows per business).
export async function getSalesTrend(
  businessId: number,
  granularity: "daily" | "weekly",
  timeZone: string,
  productId?: number,
  attributeValueId?: number,
) {
  const today = todayInZone(timeZone);
  const bucketCount = granularity === "daily" ? 30 : 12;
  const stepDays = granularity === "daily" ? 1 : 7;
  const bucketOf = (ymd: string) => (granularity === "daily" ? ymd : startOfWeek(ymd));

  const lastBucket = bucketOf(today);
  const firstBucket = addDays(lastBucket, -(bucketCount - 1) * stepDays);

  const rangeStart = startOfDayInZone(firstBucket, timeZone);
  // The two date ranges are queried independently: a return inside the
  // window may belong to a sale from before it, and vice versa.
  const [items, voids] = await Promise.all([
    prisma.saleItem.findMany({
      where: {
        businessId,
        sale: { soldAt: { gte: rangeStart } },
        ...saleItemScopeWhere(productId, attributeValueId),
      },
      select: { lineTotal: true, sale: { select: { soldAt: true } } },
    }),
    prisma.saleItemVoid.findMany({
      where: {
        businessId,
        createdAt: { gte: rangeStart },
        ...(productId || attributeValueId ? { saleItem: saleItemScopeWhere(productId, attributeValueId) } : {}),
      },
      select: { amount: true, createdAt: true },
    }),
  ]);

  const buckets = new Map<string, { sales: number; returns: number }>();
  for (let i = 0; i < bucketCount; i++) {
    buckets.set(addDays(firstBucket, i * stepDays), { sales: 0, returns: 0 });
  }

  for (const item of items) {
    const bucket = buckets.get(bucketOf(calendarDateInZone(item.sale.soldAt, timeZone)));
    if (bucket) bucket.sales += item.lineTotal;
  }
  for (const v of voids) {
    const bucket = buckets.get(bucketOf(calendarDateInZone(v.createdAt, timeZone)));
    if (bucket) bucket.returns += v.amount;
  }

  // Map preserves insertion order, which is already oldest -> newest.
  const points: TrendPoint[] = [...buckets.entries()].map(([day, { sales, returns }]) => ({
    label: formatYmdShort(day),
    day,
    revenue: sales - returns,
    sales,
    returns,
  }));

  return points;
}
export type ProductRevenue = { productId: number; productName: string; revenue: number; qty: number };

export async function getTopProducts(
  businessId: number,
  limit = 5,
  productId?: number,
  attributeValueId?: number,
) {
  const items = await prisma.saleItem.findMany({
    where: { businessId, ...saleItemScopeWhere(productId, attributeValueId) },
    select: {
      ...REPORTING_LINE_SELECT,
      variant: { select: { product: { select: { id: true, name: true } } } },
    },
  });

  // Current figures: revenue after returns, units the customers kept.
  // Grouped by product ID, not name: two distinct products can share a
  // display name, and must not merge into one row.
  const byProduct = new Map<number, { productName: string; revenue: number; qty: number }>();
  for (const item of items) {
    const { id, name } = item.variant.product;
    const entry = byProduct.get(id) ?? { productName: name, revenue: 0, qty: 0 };
    entry.revenue += lineCurrentRevenue(item);
    entry.qty += lineRetainedQty(item);
    byProduct.set(id, entry);
  }

  const sorted: ProductRevenue[] = [...byProduct.entries()]
    .map(([productId, v]) => ({ productId, ...v }))
    .filter((p) => p.revenue > 0 || p.qty > 0) // fully returned = not a top seller
    .sort((a, b) => b.revenue - a.revenue);

  return sorted.slice(0, limit);
}

export type CategoryRevenue = { categoryId: number; categoryName: string; revenue: number };

export async function getCategoryBreakdown(businessId: number, productId?: number, attributeValueId?: number) {
  const items = await prisma.saleItem.findMany({
    where: { businessId, ...saleItemScopeWhere(productId, attributeValueId) },
    select: {
      ...REPORTING_LINE_SELECT,
      variant: { select: { product: { select: { category: { select: { id: true, name: true } } } } } },
    },
  });

  const byCategory = new Map<number, { categoryName: string; revenue: number }>();
  for (const item of items) {
    const { id, name } = item.variant.product.category;
    const entry = byCategory.get(id) ?? { categoryName: name, revenue: 0 };
    entry.revenue += lineCurrentRevenue(item);
    byCategory.set(id, entry);
  }

  const sorted: CategoryRevenue[] = [...byCategory.entries()]
    .map(([categoryId, v]) => ({ categoryId, ...v }))
    .filter((c) => c.revenue > 0)
    .sort((a, b) => b.revenue - a.revenue);

  return sorted;
}

export type LowStockVariant = {
  id: number;
  productName: string;
  attributeLabel: string;
  stockQty: number;
  reorderLevel: number | null;
};

// Flags a variant if it's at/below the business low-stock threshold, at/below
// its own configured reorder level, OR simply out of stock (stockQty === 0) -
// out-of-stock is always worth surfacing even when no threshold was set (e.g.
// the Excel import never populated reorderLevel for any Fragrenz variant).
export async function getLowStockVariants(
  businessId: number,
  threshold: number,
  productId?: number,
  attributeValueId?: number,
) {
  const variants = await prisma.variant.findMany({
    where: { businessId, active: true, ...variantScopeWhere(productId, attributeValueId) },
    include: {
      product: true,
      attributes: { include: { attributeValue: true } },
    },
    orderBy: { stockQty: "asc" },
  });

  return variants
    .filter(
      (v) =>
        v.stockQty === 0 ||
        v.stockQty <= threshold ||
        (v.reorderLevel !== null && v.stockQty <= v.reorderLevel),
    )
    .map((v) => ({
      id: v.id,
      productName: v.product.name,
      attributeLabel: v.attributes.map((a) => a.attributeValue.value).join(" · "),
      stockQty: v.stockQty,
      reorderLevel: v.reorderLevel,
    }));
}

export type ExpiringVariant = {
  id: number;
  productName: string;
  attributeLabel: string;
  stockQty: number;
  expiresAt: Date;
  daysUntil: number; // negative = already expired
};

// Variants whose expiration is within `withinDays` (default 7) or already
// past. Only active variants with an expiration set and stock still on hand
// (stockQty > 0) - an out-of-stock expired variant needs no action.
export async function getExpiringVariants(
  businessId: number,
  withinDays: number,
  timeZone: string,
  productId?: number,
  attributeValueId?: number,
) {
  const variants = await prisma.variant.findMany({
    where: {
      businessId,
      active: true,
      expiresAt: { not: null },
      stockQty: { gt: 0 },
      ...variantScopeWhere(productId, attributeValueId),
    },
    include: {
      product: true,
      attributes: { include: { attributeValue: true } },
    },
  });

  // Expiry is a calendar date (stored at UTC midnight); "today" is today in
  // the business timezone, so the countdown flips at the owner's midnight.
  const today = todayInZone(timeZone);

  return variants
    .map((v) => {
      const e = v.expiresAt as Date;
      const days = daysBetween(today, storedCalendarDate(e));
      return {
        id: v.id,
        productName: v.product.name,
        attributeLabel: v.attributes.map((a) => a.attributeValue.value).join(" · "),
        stockQty: v.stockQty,
        expiresAt: e,
        daysUntil: days,
      };
    })
    .filter((v) => v.daysUntil <= withinDays)
    .sort((a, b) => a.daysUntil - b.daysUntil);
}

// Unfiltered: average current sale value (after returns). Filtered by
// product/variant: no single "order total" concept applies to one item
// within a multi-item sale, so this falls back to average current line
// value for that scope instead. Fully cancelled sales/lines are left out -
// they aren't orders any more, and would drag the average toward 0.
export async function getAverageOrderValue(businessId: number, productId?: number, attributeValueId?: number) {
  const items = await prisma.saleItem.findMany({
    where: { businessId, ...saleItemScopeWhere(productId, attributeValueId) },
    select: { ...REPORTING_LINE_SELECT, saleId: true },
  });
  const kept = items.filter((i) => lineRetainedQty(i) > 0);
  if (productId || attributeValueId) {
    if (kept.length === 0) return 0;
    return Math.round(kept.reduce((sum, i) => sum + lineCurrentRevenue(i), 0) / kept.length);
  }
  const bySale = new Map<number, number>();
  for (const i of kept) bySale.set(i.saleId, (bySale.get(i.saleId) ?? 0) + lineCurrentRevenue(i));
  if (bySale.size === 0) return 0;
  return Math.round([...bySale.values()].reduce((a, b) => a + b, 0) / bySale.size);
}

export type ProductMargin = {
  productId: number;
  productName: string;
  revenue: number;
  cost: number;
  profit: number;
  marginPct: number | null; // profit / revenue x 100; null when revenue is 0
};

export type CostAnalysis = {
  products: ProductMargin[];
  revenue: number;
  cost: number;
  profit: number;
  marginPct: number | null;
  costedLineCount: number;
  totalLineCount: number;
};

// Margin analysis per product over profit-eligible lines only: a known cost
// (sale-time snapshot, or one set later in cost review) and not excluded.
// Lines with no cost - e.g. the Excel opening-balance import - stay out;
// costedLineCount vs totalLineCount lets the UI disclose the coverage. Uses
// summarizeSaleLines, so the totals here always match the dashboard tile.
export async function getCostAnalysis(
  businessId: number,
  limit = 5,
  productId?: number,
  attributeValueId?: number,
): Promise<CostAnalysis> {
  const items = await prisma.saleItem.findMany({
    where: { businessId, ...saleItemScopeWhere(productId, attributeValueId) },
    select: {
      ...REPORTING_LINE_SELECT,
      variant: { select: { product: { select: { id: true, name: true } } } },
    },
  });

  const byProduct = new Map<number, { productName: string; lines: typeof items }>();
  for (const item of items) {
    const { id, name } = item.variant.product;
    const entry = byProduct.get(id) ?? { productName: name, lines: [] };
    entry.lines.push(item);
    byProduct.set(id, entry);
  }

  const products: ProductMargin[] = [...byProduct.entries()]
    .map(([productId, { productName, lines }]) => ({ productId, productName, s: summarizeSaleLines(lines) }))
    .filter(({ s }) => s.costedLineCount > 0) // products with no costed lines are left out
    .sort((a, b) => b.s.costedRevenue - a.s.costedRevenue)
    .slice(0, limit)
    .map(({ productId, productName, s }) => ({
      productId,
      productName,
      revenue: s.costedRevenue,
      cost: s.cost,
      profit: s.profit,
      marginPct: computeMarginPct(s.costedRevenue, s.profit),
    }));

  const total = summarizeSaleLines(items);

  return {
    products,
    revenue: total.costedRevenue,
    cost: total.cost,
    profit: total.profit,
    marginPct: computeMarginPct(total.costedRevenue, total.profit),
    costedLineCount: total.costedLineCount,
    totalLineCount: items.length,
  };
}
