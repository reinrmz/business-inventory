"use server";

import { revalidatePath } from "next/cache";
import { requireBusinessContext } from "@/lib/auth";
import { CostReviewError, reviewCostLines, undoCostReviews, type CostReviewRequest } from "@/lib/cost-review";

type Result = { error: string } | { ok: true; count: number };

function revalidate() {
  revalidatePath("/sales/cost-review");
  revalidatePath("/");
}

export async function reviewCosts(request: CostReviewRequest): Promise<Result> {
  const { businessId } = await requireBusinessContext();
  try {
    const count = await reviewCostLines(businessId, request);
    revalidate();
    return { ok: true, count };
  } catch (e) {
    if (e instanceof CostReviewError) return { error: e.message };
    throw e;
  }
}

/** Puts reviewed lines back to review: a list of lines, or "ALL". */
export async function undoReviews(saleItemIds: number[] | "ALL"): Promise<Result> {
  const { businessId } = await requireBusinessContext();
  try {
    const count = await undoCostReviews(businessId, saleItemIds);
    revalidate();
    return { ok: true, count };
  } catch (e) {
    if (e instanceof CostReviewError) return { error: e.message };
    throw e;
  }
}
