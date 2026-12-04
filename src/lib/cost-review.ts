// Review of sale lines recorded without a cost (CLAUDE.md section 11,
// decision 9). Such lines are left out of profit until the owner either
// enters the cost, confirms it was zero, or excludes the line (expected for
// the Excel opening balance). The sale-time snapshot `unitCost` is NEVER
// written here - review fills `reviewedUnitCost` / `costExcluded` and stamps
// `costReviewedAt`, so "edits never rewrite the past" still holds.
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "./prisma";
import { lineCurrentRevenue, lineNeedsCostReview, lineRetainedQty } from "./sale-math";

/** A problem the user can fix; its message is safe to show. */
export class CostReviewError extends Error {}

export const MAX_UNIT_COST = 100_000_000;

// A line is still pending only while nobody has decided anything about it.
const PENDING_WHERE = { unitCost: null, reviewedUnitCost: null, costExcluded: false } as const;
// A line someone decided about (cost entered, zero confirmed, or excluded).
const REVIEWED_WHERE = {
  unitCost: null,
  OR: [{ reviewedUnitCost: { not: null } }, { costExcluded: true }],
} satisfies Prisma.SaleItemWhereInput;

const LINE_INCLUDE = {
  sale: { select: { id: true, soldAt: true, customer: true, isOpeningBalance: true } },
  variant: {
    select: {
      cost: true,
      product: { select: { name: true } },
      attributes: { select: { attributeValue: { select: { value: true } } } },
    },
  },
} as const;

export type CostReviewLine = {
  saleItemId: number;
  saleId: number;
  soldAt: Date;
  customer: string | null;
  isOpeningBalance: boolean;
  label: string;
  retainedQty: number;
  revenue: number;
  /** The SKU's cost today - a suggestion only, never applied silently. */
  currentCost: number | null;
  reviewedUnitCost: number | null;
  costExcluded: boolean;
  costReviewedAt: Date | null;
};

type LineRow = Awaited<ReturnType<typeof fetchLines>>[number];

function fetchLines(where: object, take?: number) {
  return prisma.saleItem.findMany({
    where,
    include: LINE_INCLUDE,
    orderBy: [{ sale: { soldAt: "desc" } }, { id: "asc" }],
    ...(take ? { take } : {}),
  });
}

function toReviewLine(l: LineRow): CostReviewLine {
  return {
    saleItemId: l.id,
    saleId: l.sale.id,
    soldAt: l.sale.soldAt,
    customer: l.sale.customer,
    isOpeningBalance: l.sale.isOpeningBalance,
    label: `${l.variant.product.name} (${l.variant.attributes.map((a) => a.attributeValue.value).join(" · ")})`,
    retainedQty: lineRetainedQty(l),
    revenue: lineCurrentRevenue(l),
    currentCost: l.variant.cost,
    reviewedUnitCost: l.reviewedUnitCost,
    costExcluded: l.costExcluded,
    costReviewedAt: l.costReviewedAt,
  };
}

/** Lines waiting for review - the same rule as the dashboard warning. */
export async function getPendingCostLines(businessId: number): Promise<CostReviewLine[]> {
  const rows = await fetchLines({ businessId, ...PENDING_WHERE });
  return rows.filter((l) => lineNeedsCostReview(l)).map(toReviewLine);
}

/** Recently decided lines, so a mistake can be undone. */
export async function getReviewedCostLines(businessId: number, take = 100): Promise<CostReviewLine[]> {
  const rows = await fetchLines({ businessId, ...REVIEWED_WHERE }, take);
  return rows.map(toReviewLine);
}

/** How many lines have been reviewed in total (the list above is capped). */
export function countReviewedCostLines(businessId: number): Promise<number> {
  return prisma.saleItem.count({ where: { businessId, ...REVIEWED_WHERE } });
}

export type CostReviewRequest =
  | { action: "COST"; items: { saleItemId: number; unitCost: number }[] }
  | { action: "ZERO" | "EXCLUDE"; saleItemIds: number[] };

/**
 * Applies one review decision to one or more lines, all or nothing. Every
 * line must belong to this business AND still be pending - a line that
 * already has a known cost (including a confirmed 0) or was excluded is
 * refused, so a bulk action can never overwrite an earlier decision.
 */
export async function reviewCostLines(businessId: number, request: CostReviewRequest): Promise<number> {
  const targets =
    request.action === "COST"
      ? request.items.map((i) => ({ saleItemId: i.saleItemId, unitCost: i.unitCost }))
      : request.saleItemIds.map((id) => ({ saleItemId: id, unitCost: request.action === "ZERO" ? 0 : null }));

  if (targets.length === 0) throw new CostReviewError("Select at least one line.");
  const ids = targets.map((t) => t.saleItemId);
  if (new Set(ids).size !== ids.length) throw new CostReviewError("The same line was listed twice.");
  for (const t of targets) {
    if (!Number.isSafeInteger(t.saleItemId) || t.saleItemId <= 0) {
      throw new CostReviewError("Invalid line. Reload the page and try again.");
    }
    if (t.unitCost !== null && (!Number.isSafeInteger(t.unitCost) || t.unitCost < 0 || t.unitCost > MAX_UNIT_COST)) {
      throw new CostReviewError("Enter the cost as a whole amount of 0 or more.");
    }
  }

  const now = new Date();
  return prisma.$transaction(async (tx) => {
    const found = await tx.saleItem.count({ where: { id: { in: ids }, businessId, ...PENDING_WHERE } });
    if (found !== ids.length) {
      throw new CostReviewError(
        "Some of these lines were already reviewed or aren't yours. Reload the page and try again.",
      );
    }
    for (const t of targets) {
      // Conditional on still pending, so a concurrent review can't be overwritten.
      const { count } = await tx.saleItem.updateMany({
        where: { id: t.saleItemId, businessId, ...PENDING_WHERE },
        data:
          request.action === "EXCLUDE"
            ? { costExcluded: true, costReviewedAt: now }
            : { reviewedUnitCost: t.unitCost, costReviewedAt: now },
      });
      if (count === 0) throw new CostReviewError("A line was reviewed at the same time. Reload and try again.");
    }
    return targets.length;
  });
}

const UNDO_DATA = { reviewedUnitCost: null, costExcluded: false, costReviewedAt: null } as const;

/**
 * Puts reviewed lines back to pending. Never touches the sale-time cost.
 * A list of lines is all or nothing: every line must belong to this business
 * and still be reviewed. "ALL" undoes every reviewed line of the business.
 */
export async function undoCostReviews(businessId: number, saleItemIds: number[] | "ALL"): Promise<number> {
  if (saleItemIds === "ALL") {
    const { count } = await prisma.saleItem.updateMany({ where: { businessId, ...REVIEWED_WHERE }, data: UNDO_DATA });
    if (count === 0) throw new CostReviewError("There's nothing to undo. Reload the page.");
    return count;
  }
  if (saleItemIds.length === 0) throw new CostReviewError("Select at least one line.");
  if (new Set(saleItemIds).size !== saleItemIds.length) throw new CostReviewError("The same line was listed twice.");
  if (saleItemIds.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
    throw new CostReviewError("Invalid line. Reload the page and try again.");
  }
  return prisma.$transaction(async (tx) => {
    const { count } = await tx.saleItem.updateMany({
      where: { id: { in: saleItemIds }, businessId, ...REVIEWED_WHERE },
      data: UNDO_DATA,
    });
    // Throwing rolls the whole transaction back - nothing is half undone.
    if (count !== saleItemIds.length) {
      throw new CostReviewError("Some of these lines aren't reviewed any more. Reload the page and try again.");
    }
    return count;
  });
}
