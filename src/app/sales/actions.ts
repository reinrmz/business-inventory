"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireBusinessContext } from "@/lib/auth";
import { recordSaleForBusiness, type SaleLineRequest } from "@/lib/sales";

// Auth + cache wrapper; the atomic, oversell-blocking logic lives in
// src/lib/sales.ts.
export async function recordSale(lines: SaleLineRequest[], customer: string | null, note: string | null) {
  const { businessId } = await requireBusinessContext();

  await recordSaleForBusiness(businessId, lines, customer, note);

  revalidatePath("/sales");
  revalidatePath("/inventory");
  revalidatePath("/");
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
