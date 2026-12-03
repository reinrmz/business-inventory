import { prisma } from "./prisma";
import { assertUnderDemoCap } from "./demo-limits";
import { computeSale, parseDiscountRequest, SaleMathError, type DiscountRequest } from "./sale-math";

/** A problem the user can fix (bad input, not enough stock). Its message is
 * safe to show. Anything else thrown is a bug and gets a generic message. */
export class SaleError extends Error {}

export type SaleLineRequest = { variantId: number; qty: number; discount?: DiscountRequest };

/** Paid on the spot with a method, or a receivable settled later. */
export type SalePayment = { type: "PAID"; methodId: number } | { type: "RECEIVABLE" };

export type SaleRequest = {
  lines: SaleLineRequest[];
  payment: SalePayment;
  customer: string | null;
  note: string | null;
  /** Discount on the whole sale, applied after line discounts. */
  discount?: DiscountRequest;
};

// Records a sale for an already-authenticated business as one atomic
// transaction: validates stock for every variant BEFORE writing anything,
// then inserts sale + items and decrements stock. Oversell is blocked
// (CLAUDE.md section 6) - the whole sale is rejected if any variant is
// short. Lives outside the "use server" action file so it can be exercised
// directly by scripts/tests; the action adds auth and cache revalidation.
//
// Prices and discounts are computed HERE from the database's current prices
// (CLAUDE.md section 11, decision 1); the form's preview uses the same
// sale-math functions but is never trusted.
export async function recordSaleForBusiness(businessId: number, request: SaleRequest) {
  // A line with no item picked is an empty row in the form - ignore it.
  const lines = request.lines.filter((l) => l.variantId);
  if (lines.length === 0) {
    throw new SaleError("Add at least one item to the sale.");
  }
  if (lines.some((l) => !Number.isSafeInteger(l.qty) || l.qty <= 0)) {
    throw new SaleError("Each quantity must be a whole number of 1 or more.");
  }

  const customer = request.customer?.trim() || null;
  const payment = request.payment;
  if (payment?.type === "RECEIVABLE") {
    // Someone has to owe it: a receivable needs a customer name.
    if (!customer) throw new SaleError("Enter the customer's name for a sale paid later.");
  } else if (payment?.type === "PAID") {
    if (!Number.isSafeInteger(payment.methodId) || payment.methodId <= 0) {
      throw new SaleError("Choose how the customer paid.");
    }
  } else {
    throw new SaleError("Choose whether the sale is paid now or later.");
  }

  let lineDiscounts, saleDiscount;
  try {
    lineDiscounts = lines.map((l) => parseDiscountRequest(l.discount));
    saleDiscount = parseDiscountRequest(request.discount);
  } catch (e) {
    if (e instanceof SaleMathError) throw new SaleError(e.message);
    throw e;
  }

  try {
    await assertUnderDemoCap(businessId, "sale");
  } catch (e) {
    throw new SaleError(e instanceof Error ? e.message : "Demo limit reached.");
  }

  // The same variant may legitimately appear on several lines (e.g. with
  // different line discounts), so stock is checked against the TOTAL qty
  // requested per variant, not line by line - otherwise two lines of 3
  // against stock 5 would each pass and drive stock to -1.
  const qtyByVariant = new Map<number, number>();
  for (const line of lines) {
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
        throw new SaleError("One of the items was not found. Reload the page and try again.");
      }
      if (!variant.active || !variant.product.active) {
        throw new SaleError(`"${variant.product.name}" is no longer active and can't be sold.`);
      }
      if (variant.stockQty < requested) {
        throw new SaleError(
          `Not enough stock for "${variant.product.name}": ${variant.stockQty} available, ${requested} requested.`,
        );
      }
    }

    let priced;
    try {
      priced = computeSale(
        lines.map((line, i) => ({
          unitPrice: variantById.get(line.variantId)!.price,
          qty: line.qty,
          discount: lineDiscounts[i],
        })),
        saleDiscount,
      );
    } catch (e) {
      // e.g. a fixed discount bigger than what it applies to
      if (e instanceof SaleMathError) throw new SaleError(e.message);
      throw e;
    }

    if (payment.type === "RECEIVABLE" && priced.totalAmount === 0) {
      throw new SaleError("Nothing is owed on a free sale - record it as paid.");
    }

    // The method must be one of THIS business's active methods.
    let paymentMethodId: number | null = null;
    if (payment.type === "PAID") {
      const method = await tx.paymentMethod.findFirst({
        where: { id: payment.methodId, businessId, active: true },
      });
      if (!method) throw new SaleError("That payment method isn't available. Reload the page and try again.");
      paymentMethodId = method.id;
    }

    const itemsData = lines.map((line, i) => {
      const variant = variantById.get(line.variantId)!;
      const computed = priced.lines[i];
      return {
        businessId,
        variantId: variant.id,
        qty: line.qty,
        unitPrice: variant.price,
        unitCost: variant.cost,
        lineDiscountType: lineDiscounts[i]?.type ?? null,
        lineDiscountInput: lineDiscounts[i]?.value ?? null,
        lineDiscountAmount: computed.lineDiscountAmount,
        saleDiscountShare: computed.saleDiscountShare,
        lineTotal: computed.lineTotal,
      };
    });

    // Paid now: soldAt and paidAt come from one instant so they compare
    // equal. Receivable: paidAt stays null until marked paid.
    const now = new Date();
    const sale = await tx.sale.create({
      data: {
        businessId,
        customer,
        note: request.note || null,
        totalAmount: priced.totalAmount,
        discountType: saleDiscount?.type ?? null,
        discountInput: saleDiscount?.value ?? null,
        discountAmount: priced.saleDiscountAmount,
        soldAt: now,
        paidAt: payment.type === "PAID" ? now : null,
        paymentMethodId,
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
        throw new SaleError("Stock changed while saving this sale. Please try again.");
      }
    }

    return sale;
  });
}
