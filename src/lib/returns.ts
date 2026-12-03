// Cancel / return (CLAUDE.md section 11, decision 2). A return is one or
// more SaleItemVoid events; the line's voidedQty/voidedAmount counters are
// running totals of them. The original sale is never edited: totalAmount
// and lineTotal stay as the original invoice.
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "./prisma";
import { assertUnderDemoCap } from "./demo-limits";
import { refundForReturn, SaleMathError } from "./sale-math";

/** A problem the user can fix; its message is safe to show. */
export class ReturnError extends Error {}

/** Another return changed the line between our read and write - retry. */
class ReturnConflict extends Error {}

export type ReturnRequest = {
  saleId: number;
  /** Units to return per line. Ignored when wholeSale is true. */
  lines: { saleItemId: number; qty: number }[];
  /** Cancel everything still held: every remaining unit of every line. */
  wholeSale?: boolean;
  /** Put the units back in stock (off for damaged/expired goods). */
  restock: boolean;
  reason: string | null;
  /** Client-generated per attempt; a replay returns the first result. */
  requestId: string;
};

export type ReturnResult = { units: number; amount: number; replayed: boolean };

const REQUEST_ID = /^[A-Za-z0-9-]{8,64}$/;
const MAX_ATTEMPTS = 3;

// Each event's requestId is "<request>:<saleItemId>", so one request that
// returns several lines stays idempotent as a whole.
function eventRequestId(requestId: string, saleItemId: number) {
  return `${requestId}:${saleItemId}`;
}

async function findReplay(businessId: number, requestId: string): Promise<ReturnResult | null> {
  const events = await prisma.saleItemVoid.findMany({
    where: { businessId, requestId: { startsWith: `${requestId}:` } },
    select: { qty: true, amount: true },
  });
  if (events.length === 0) return null;
  return {
    units: events.reduce((s, e) => s + e.qty, 0),
    amount: events.reduce((s, e) => s + e.amount, 0),
    replayed: true,
  };
}

function isBusy(e: unknown) {
  const message = e instanceof Error ? e.message : String(e);
  return /SQLITE_BUSY|database is locked/i.test(message);
}

export async function returnSaleItems(businessId: number, request: ReturnRequest): Promise<ReturnResult> {
  if (!REQUEST_ID.test(request.requestId)) {
    throw new ReturnError("Invalid request. Reload the page and try again.");
  }
  const reason = request.reason?.trim().slice(0, 200) || null;

  const earlier = await findReplay(businessId, request.requestId);
  if (earlier) return earlier;

  for (let attempt = 1; ; attempt++) {
    try {
      return await attemptReturn(businessId, request, reason);
    } catch (e) {
      // A concurrent replay of this same request won the unique requestId.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        const replay = await findReplay(businessId, request.requestId);
        if (replay) return replay;
      }
      if ((e instanceof ReturnConflict || isBusy(e)) && attempt < MAX_ATTEMPTS) {
        continue; // recompute from fresh state
      }
      if (e instanceof ReturnConflict || isBusy(e)) {
        throw new ReturnError("This sale was changed by another return at the same time. Please try again.");
      }
      if (e instanceof SaleMathError) throw new ReturnError(e.message);
      throw e;
    }
  }
}

async function attemptReturn(businessId: number, request: ReturnRequest, reason: string | null): Promise<ReturnResult> {
  return prisma.$transaction(async (tx) => {
    // Ownership: the sale must belong to this business; its items are then
    // this business's by construction.
    const sale = await tx.sale.findFirst({
      where: { id: request.saleId, businessId },
      include: { items: true },
    });
    if (!sale) {
      throw new ReturnError("Sale not found.");
    }
    if (sale.isOpeningBalance) {
      throw new ReturnError(
        "The opening balance imported from Excel can't be returned - its stock was never deducted.",
      );
    }

    const itemById = new Map(sale.items.map((i) => [i.id, i]));
    let wanted: { saleItemId: number; qty: number }[];

    if (request.wholeSale) {
      wanted = sale.items
        .filter((i) => i.qty - i.voidedQty > 0)
        .map((i) => ({ saleItemId: i.id, qty: i.qty - i.voidedQty }));
      if (wanted.length === 0) {
        throw new ReturnError("Everything on this sale has already been returned.");
      }
    } else {
      const seen = new Set<number>();
      wanted = [];
      for (const line of request.lines) {
        if (!Number.isSafeInteger(line.qty) || line.qty < 0) {
          throw new ReturnError("Return quantities must be whole numbers.");
        }
        if (line.qty === 0) continue;
        // Every submitted line must be on THIS sale - reject the whole
        // request otherwise, never return a partial subset.
        const item = itemById.get(line.saleItemId);
        if (!item) {
          throw new ReturnError("An item in this return isn't on the sale. Reload the page and try again.");
        }
        if (seen.has(item.id)) {
          throw new ReturnError("The same item was listed twice.");
        }
        seen.add(item.id);
        const remaining = item.qty - item.voidedQty;
        if (line.qty > remaining) {
          throw new ReturnError(
            remaining === 0
              ? "One of the items has already been fully returned."
              : `Only ${remaining} unit(s) of one item are left to return.`,
          );
        }
        wanted.push({ saleItemId: item.id, qty: line.qty });
      }
      if (wanted.length === 0) {
        throw new ReturnError("Choose at least one unit to return.");
      }
    }

    try {
      await assertUnderDemoCap(businessId, "saleItemVoid", wanted.length, tx);
    } catch (e) {
      throw new ReturnError(e instanceof Error ? e.message : "Demo limit reached.");
    }

    let units = 0;
    let amount = 0;
    for (const { saleItemId, qty } of wanted) {
      const item = itemById.get(saleItemId)!;
      const refund = refundForReturn({
        lineTotal: item.lineTotal,
        qty: item.qty,
        voidedQty: item.voidedQty,
        voidedAmount: item.voidedAmount,
        returnQty: qty,
      });

      // Optimistic guard: only applies if nobody returned from this line
      // since we read it. Otherwise roll back and retry from fresh state.
      const { count } = await tx.saleItem.updateMany({
        where: { id: item.id, businessId, voidedQty: item.voidedQty },
        data: { voidedQty: { increment: qty }, voidedAmount: { increment: refund } },
      });
      if (count === 0) throw new ReturnConflict();

      let stockAdjustmentId: number | null = null;
      if (request.restock) {
        // variantId comes from the verified line, never from the request.
        await tx.variant.update({
          where: { id: item.variantId, businessId },
          data: { stockQty: { increment: qty } },
        });
        const adjustment = await tx.stockAdjustment.create({
          data: {
            businessId,
            variantId: item.variantId,
            delta: qty,
            reason: "return",
            note: `Returned from sale #${sale.id}`,
          },
        });
        stockAdjustmentId = adjustment.id;
      }

      await tx.saleItemVoid.create({
        data: {
          businessId,
          saleItemId: item.id,
          qty,
          amount: refund,
          restocked: request.restock,
          reason,
          requestId: eventRequestId(request.requestId, item.id),
          stockAdjustmentId,
        },
      });

      units += qty;
      amount += refund;
    }

    return { units, amount, replayed: false };
  });
}
