"use server";

import { revalidatePath } from "next/cache";
import { requireBusinessContext } from "@/lib/auth";
import { CostReviewError, reviewCostLines, undoCostReview, type CostReviewRequest } from "@/lib/cost-review";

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

export async function undoReview(saleItemId: number): Promise<Result> {
  const { businessId } = await requireBusinessContext();
  try {
    await undoCostReview(businessId, saleItemId);
    revalidate();
    return { ok: true, count: 1 };
  } catch (e) {
    if (e instanceof CostReviewError) return { error: e.message };
    throw e;
  }
}
