"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireBusinessContext } from "@/lib/auth";
import { recordSaleForBusiness, SaleError, type SaleRequest } from "@/lib/sales";
import { returnSaleItems, ReturnError, type ReturnRequest } from "@/lib/returns";
import { markSalePaidForBusiness, PaymentError } from "@/lib/payments";
import { saleOutstanding } from "@/lib/sale-math";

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

export async function markSalePaid(saleId: number, methodId: number): Promise<{ error: string } | { ok: true }> {
  const { businessId } = await requireBusinessContext();

  try {
    await markSalePaidForBusiness(businessId, saleId, methodId);
  } catch (e) {
    if (e instanceof PaymentError) return { error: e.message };
    throw e;
  }

  revalidatePath("/sales");
  revalidatePath("/");
  return { ok: true };
}

export async function updateSaleCustomer(
  saleId: number,
  customer: string | null,
): Promise<{ error: string } | { ok: true }> {
  const { businessId } = await requireBusinessContext();
  const name = customer?.trim() || null;

  const sale = await prisma.sale.findFirst({
    where: { id: saleId, businessId },
    select: { paidAt: true, items: { select: { lineTotal: true, voidedAmount: true } } },
  });
  if (!sale) return { error: "Sale not found." };
  // Can't clear the debtor of a sale that is still owed.
  if (!name && saleOutstanding(sale) > 0) {
    return { error: "This sale is still unpaid - it needs a customer name." };
  }

  await prisma.sale.updateMany({ where: { id: saleId, businessId }, data: { customer: name } });

  revalidatePath("/sales");
  revalidatePath("/");
  return { ok: true };
}
