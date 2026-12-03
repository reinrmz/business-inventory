import { prisma } from "./prisma";
import { assertUnderDemoCap } from "./demo-limits";

export type SaleLineRequest = { variantId: number; qty: number };

// Records a sale for an already-authenticated business as one atomic
// transaction: validates stock for every variant BEFORE writing anything,
// then inserts sale + items and decrements stock. Oversell is blocked
// (CLAUDE.md section 6) - the whole sale is rejected if any variant is
// short. Lives outside the "use server" action file so it can be exercised
// directly by scripts/tests; the action adds auth and cache revalidation.
export async function recordSaleForBusiness(
  businessId: number,
  lines: SaleLineRequest[],
  customer: string | null,
  note: string | null,
) {
  const validLines = lines.filter((l) => l.variantId && Number.isInteger(l.qty) && l.qty > 0);
  if (validLines.length === 0) {
    throw new Error("Add at least one item to the sale.");
  }

  await assertUnderDemoCap(businessId, "sale");

  // The same variant may legitimately appear on several lines (e.g. with
  // different line discounts), so stock is checked against the TOTAL qty
  // requested per variant, not line by line - otherwise two lines of 3
  // against stock 5 would each pass and drive stock to -1.
  const qtyByVariant = new Map<number, number>();
  for (const line of validLines) {
    qtyByVariant.set(line.variantId, (qtyByVariant.get(line.variantId) ?? 0) + line.qty);
  }

  return prisma.$transaction(async (tx) => {
    const variantIds = [...qtyByVariant.keys()];
    // Scoping by businessId here also doubles as the ownership check: any
    // variantId that belongs to a different business simply won't be in
    // this map, and the loop below rejects it as "not found".
    const variants = await tx.variant.findMany({
      where: { id: { in: variantIds }, businessId },
      include: { product: { select: { name: true, active: true } } },
    });
    const variantById = new Map(variants.map((v) => [v.id, v]));

    for (const [variantId, requested] of qtyByVariant) {
      const variant = variantById.get(variantId);
      if (!variant) {
        throw new Error(`Variant ${variantId} not found.`);
      }
      if (!variant.active || !variant.product.active) {
        throw new Error(`"${variant.product.name}" is no longer active and can't be sold.`);
      }
      if (variant.stockQty < requested) {
        throw new Error(
          `Not enough stock for "${variant.product.name}": ${variant.stockQty} available, ${requested} requested.`,
        );
      }
    }

    let totalAmount = 0;
    const itemsData = validLines.map((line) => {
      const variant = variantById.get(line.variantId)!;
      const lineTotal = variant.price * line.qty;
      totalAmount += lineTotal;
      return {
        businessId,
        variantId: variant.id,
        qty: line.qty,
        unitPrice: variant.price,
        unitCost: variant.cost,
        lineTotal,
      };
    });

    // Until the payment UI lands (§11 build step 6), every sale is recorded
    // as paid on the spot with no method - the same meaning sales had before
    // batch 2. paidAt MUST be set: null now means "receivable / unpaid".
    // soldAt and paidAt come from one instant so they compare equal.
    const now = new Date();
    const sale = await tx.sale.create({
      data: {
        businessId,
        customer: customer || null,
        note: note || null,
        totalAmount,
        soldAt: now,
        paidAt: now,
        items: { create: itemsData },
      },
    });

    // Guarded decrement: the `stockQty >= requested` condition re-checks
    // stock at write time, so a concurrent sale that drained the variant
    // between the read above and this write makes the whole sale roll back
    // instead of overselling.
    for (const [variantId, requested] of qtyByVariant) {
      const { count } = await tx.variant.updateMany({
        where: { id: variantId, businessId, stockQty: { gte: requested } },
        data: { stockQty: { decrement: requested } },
      });
      if (count === 0) {
        throw new Error("Stock changed while saving this sale. Please try again.");
      }
    }

    return sale;
  });
}
