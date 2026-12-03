// Payment methods, receivables and settlement (CLAUDE.md section 11,
// decisions 4 and 5). A sale is either paid (paidAt + method) or a
// receivable (paidAt null). One settlement per sale, no installments.
import { prisma } from "./prisma";
import { assertUnderDemoCap } from "./demo-limits";
import { isOverdue, saleOutstanding } from "./sale-math";
import { calendarDateInZone, daysBetween, todayInZone } from "./timezone";

/** A problem the user can fix; its message is safe to show. */
export class PaymentError extends Error {}

export const MAX_METHOD_NAME_LENGTH = 40;
export const LEGACY_METHOD_LABEL = "Unknown (legacy)";

// ---------------------------------------------------------------- receivables

export type Receivable = {
  saleId: number;
  soldAt: Date;
  customer: string | null;
  outstanding: number;
  ageDays: number;
  overdue: boolean;
};

/**
 * Every sale with money still owed, oldest first. Business-wide by design:
 * dashboard product filters don't apply to what customers owe. This is the
 * single source for the dashboard panel, header badge, Sales filter and
 * CSV, so they always agree.
 */
export async function getReceivables(
  businessId: number,
  timeZone: string,
  overdueDays: number,
  now: Date = new Date(),
): Promise<Receivable[]> {
  const sales = await prisma.sale.findMany({
    where: { businessId, paidAt: null },
    select: {
      id: true,
      soldAt: true,
      customer: true,
      paidAt: true,
      items: { select: { lineTotal: true, voidedAmount: true } },
    },
    orderBy: { soldAt: "asc" },
  });

  const today = todayInZone(timeZone, now);
  return sales
    .map((s) => {
      const outstanding = saleOutstanding(s);
      const ageDays = daysBetween(calendarDateInZone(s.soldAt, timeZone), today);
      return {
        saleId: s.id,
        soldAt: s.soldAt,
        customer: s.customer,
        outstanding,
        ageDays,
        overdue: isOverdue(outstanding, ageDays, overdueDays),
      };
    })
    .filter((r) => r.outstanding > 0);
}

export type PaymentFilter = "unpaid" | "overdue";

export function parsePaymentFilter(value: string | undefined | null): PaymentFilter | undefined {
  return value === "unpaid" || value === "overdue" ? value : undefined;
}

/** Sale ids matching a Sales-list payment filter, for an `id: { in }` where. */
export async function saleIdsForPaymentFilter(
  businessId: number,
  filter: PaymentFilter,
  timeZone: string,
  overdueDays: number,
): Promise<number[]> {
  const receivables = await getReceivables(businessId, timeZone, overdueDays);
  return receivables.filter((r) => filter === "unpaid" || r.overdue).map((r) => r.saleId);
}

// -------------------------------------------------------------- collected

export type CollectedByMethod = { methodId: number | null; name: string; archived: boolean; amount: number };

/**
 * Current value (after returns) of paid sales, grouped by method ID -
 * archived methods included, and sales from before payment methods existed
 * under "Unknown (legacy)". Labels are the methods' CURRENT names.
 */
export async function getCollectedByMethod(businessId: number): Promise<CollectedByMethod[]> {
  const [sales, methods] = await Promise.all([
    prisma.sale.findMany({
      where: { businessId, paidAt: { not: null } },
      select: { paymentMethodId: true, items: { select: { lineTotal: true, voidedAmount: true } } },
    }),
    prisma.paymentMethod.findMany({ where: { businessId }, orderBy: [{ sortOrder: "asc" }, { id: "asc" }] }),
  ]);

  const amountByMethod = new Map<number | null, number>();
  for (const s of sales) {
    const value = s.items.reduce((sum, i) => sum + i.lineTotal - i.voidedAmount, 0);
    amountByMethod.set(s.paymentMethodId, (amountByMethod.get(s.paymentMethodId) ?? 0) + value);
  }

  const rows: CollectedByMethod[] = methods
    .filter((m) => amountByMethod.has(m.id))
    .map((m) => ({ methodId: m.id, name: m.name, archived: !m.active, amount: amountByMethod.get(m.id)! }));
  if (amountByMethod.has(null)) {
    rows.push({ methodId: null, name: LEGACY_METHOD_LABEL, archived: false, amount: amountByMethod.get(null)! });
  }
  return rows;
}

// -------------------------------------------------------------- settlement

/**
 * Marks a receivable as paid, once, with an active method of this
 * business. Runs in a transaction so it serializes with returns, and the
 * `paidAt: null` condition makes a second click a no-op error rather than
 * a second settlement.
 */
export async function markSalePaidForBusiness(businessId: number, saleId: number, methodId: number) {
  return prisma.$transaction(async (tx) => {
    const sale = await tx.sale.findFirst({
      where: { id: saleId, businessId },
      select: { id: true, paidAt: true, items: { select: { lineTotal: true, voidedAmount: true } } },
    });
    if (!sale) throw new PaymentError("Sale not found.");
    if (sale.paidAt !== null) throw new PaymentError("This sale is already marked as paid.");
    if (saleOutstanding(sale) <= 0) {
      throw new PaymentError("Nothing is owed on this sale - everything was returned.");
    }

    const method = await tx.paymentMethod.findFirst({ where: { id: methodId, businessId, active: true } });
    if (!method) throw new PaymentError("Choose an active payment method.");

    const { count } = await tx.sale.updateMany({
      where: { id: saleId, businessId, paidAt: null },
      data: { paidAt: new Date(), paymentMethodId: method.id },
    });
    if (count === 0) throw new PaymentError("This sale is already marked as paid.");
  });
}

// --------------------------------------------------------- method management

function cleanName(raw: string): string {
  const name = raw.trim().replace(/\s+/g, " ");
  if (!name) throw new PaymentError("Enter a name for the payment method.");
  if (name.length > MAX_METHOD_NAME_LENGTH) {
    throw new PaymentError(`Keep the name to ${MAX_METHOD_NAME_LENGTH} characters or fewer.`);
  }
  return name;
}

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

// Active names are unique per business, ignoring case.
async function assertNameFree(tx: Tx, businessId: number, name: string, exceptId?: number) {
  const active = await tx.paymentMethod.findMany({ where: { businessId, active: true }, select: { id: true, name: true } });
  const clash = active.find((m) => m.id !== exceptId && m.name.toLowerCase() === name.toLowerCase());
  if (clash) throw new PaymentError(`There is already an active method called "${clash.name}".`);
}

export async function addPaymentMethod(businessId: number, rawName: string) {
  const name = cleanName(rawName);
  await prisma.$transaction(async (tx) => {
    try {
      await assertUnderDemoCap(businessId, "paymentMethod", 1, tx);
    } catch (e) {
      throw new PaymentError(e instanceof Error ? e.message : "Demo limit reached.");
    }
    await assertNameFree(tx, businessId, name);
    const last = await tx.paymentMethod.findFirst({ where: { businessId }, orderBy: { sortOrder: "desc" } });
    await tx.paymentMethod.create({ data: { businessId, name, sortOrder: (last?.sortOrder ?? -1) + 1 } });
  });
}

/** Renaming relabels every past sale too - labels are current, by design. */
export async function renamePaymentMethod(businessId: number, methodId: number, rawName: string) {
  const name = cleanName(rawName);
  await prisma.$transaction(async (tx) => {
    const method = await tx.paymentMethod.findFirst({ where: { id: methodId, businessId } });
    if (!method) throw new PaymentError("Payment method not found.");
    if (method.active) await assertNameFree(tx, businessId, name, method.id);
    await tx.paymentMethod.update({ where: { id: method.id }, data: { name } });
  });
}

/** Archive (hide from new sales, keep on past ones) or bring back. */
export async function setPaymentMethodActive(businessId: number, methodId: number, active: boolean) {
  await prisma.$transaction(async (tx) => {
    const method = await tx.paymentMethod.findFirst({ where: { id: methodId, businessId } });
    if (!method) throw new PaymentError("Payment method not found.");
    if (method.active === active) return;
    if (!active) {
      const activeCount = await tx.paymentMethod.count({ where: { businessId, active: true } });
      if (activeCount <= 1) throw new PaymentError("Keep at least one active payment method.");
    } else {
      await assertNameFree(tx, businessId, method.name, method.id);
    }
    await tx.paymentMethod.update({ where: { id: method.id }, data: { active } });
  });
}
