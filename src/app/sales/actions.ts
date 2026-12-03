"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireBusinessContext } from "@/lib/auth";
import { recordSaleForBusiness, SaleError, type SaleRequest } from "@/lib/sales";
import { returnSaleItems, ReturnError, type ReturnRequest } from "@/lib/returns";

// Auth + cache wrapper; the atomic, oversell-blocking logic lives in
// src/lib/sales.ts. Problems the user can fix come back as { error }
// rather than a throw: Next.js replaces thrown server-action messages with
// a generic one in production, which would hide "Not enough stock ...".
export async function recordSale(request: SaleRequest): Promise<{ error: string } | { ok: true }> {
  const { businessId } = await requireBusinessContext();

  try {
    await recordSaleForBusiness(businessId, request);
  } catch (e) {
    if (e instanceof SaleError) return { error: e.message };
    throw e;
  }

  revalidatePath("/sales");
  revalidatePath("/inventory");
  revalidatePath("/");
  return { ok: true };
}

export async function returnSale(
  request: ReturnRequest,
): Promise<{ error: string } | { ok: true; units: number; amount: number }> {
  const { businessId } = await requireBusinessContext();

  let result;
  try {
    result = await returnSaleItems(businessId, request);
  } catch (e) {
    if (e instanceof ReturnError) return { error: e.message };
    throw e;
  }

  revalidatePath("/sales");
  revalidatePath("/inventory");
  revalidatePath("/");
  return { ok: true, units: result.units, amount: result.amount };
}

export async function updateSaleCustomer(saleId: number, customer: string | null) {
  const { businessId } = await requireBusinessContext();

  const { count } = await prisma.sale.updateMany({
    where: { id: saleId, businessId },
    data: { customer: customer || null },
  });
  if (count === 0) {
    throw new Error("Sale not found.");
  }

  revalidatePath("/sales");
}
