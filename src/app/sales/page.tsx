import { prisma } from "@/lib/prisma";
import { requireBusinessContext } from "@/lib/auth";
import { getCurrencySymbol } from "@/lib/currency";
import { NewSaleForm } from "./new-sale-form";
import { DateRangeFilter } from "@/components/date-range-filter";
import { Pagination } from "@/components/pagination";
import { CustomerCell } from "./customer-cell";
import { ExportButton } from "./export-button";
import { getSettings } from "@/lib/settings";
import { getReceivables, parsePaymentFilter } from "@/lib/payments";
import { PaymentFilter } from "./payment-filter";
import { MarkPaid } from "./mark-paid";
import { dayRangeFilter, formatDateInZone, formatTimeInZone } from "@/lib/timezone";
import {
  describeDiscount,
  lineCurrentRevenue,
  SALE_STATUS_LABEL,
  saleGrossTotal,
  saleStatus,
} from "@/lib/sale-math";
import { ReturnDialog } from "./return-dialog";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 25;

export default async function SalesPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string; page?: string; payment?: string }>;
}) {
  const { businessId } = await requireBusinessContext();
  const { from, to, page: pageRaw, payment: paymentRaw } = await searchParams;
  const payment = parsePaymentFilter(paymentRaw);
  const page = Math.max(1, Number(pageRaw) || 1);

  // from/to are calendar dates in the BUSINESS timezone; the range covers
  // whole local days, inclusive of `to` (not the server's UTC days).
  const settings = await getSettings(businessId);
  const timeZone = settings.timezone;
  const soldAtFilter = dayRangeFilter(from, to, timeZone);

  // Receivables come from the one shared helper, so the Unpaid/Overdue
  // filter, the overdue badge, the CSV and the dashboard always agree.
  const receivables = await getReceivables(businessId, timeZone, settings.arOverdueDays);
  const receivableById = new Map(receivables.map((r) => [r.saleId, r]));
  const overdueCount = receivables.filter((r) => r.overdue).length;
  const filteredIds = payment
    ? receivables.filter((r) => payment === "unpaid" || r.overdue).map((r) => r.saleId)
    : undefined;

  const where = {
    businessId,
    ...(soldAtFilter.gte || soldAtFilter.lt ? { soldAt: soldAtFilter } : {}),
    ...(filteredIds ? { id: { in: filteredIds } } : {}),
  };

  const [variants, sales, totalCount, cur, customerRows, methods] = await Promise.all([
    // Zero-stock items are included (shown disabled in the picker) so the
    // owner sees "out of stock" instead of wondering where the item went.
    prisma.variant.findMany({
      where: { businessId, active: true, product: { active: true } },
      include: {
        product: true,
        attributes: { include: { attributeValue: true } },
      },
      orderBy: [{ product: { name: "asc" } }],
    }),
    prisma.sale.findMany({
      where,
      orderBy: { soldAt: "desc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: {
        paymentMethod: true,
        items: {
          orderBy: { id: "asc" },
          include: {
            variant: { include: { product: true, attributes: { include: { attributeValue: true } } } },
          },
        },
      },
    }),
    prisma.sale.count({ where }),
    getCurrencySymbol(businessId),
    // Past customer names for autocomplete, most recent first.
    prisma.sale.findMany({
      where: { businessId, customer: { not: null } },
      select: { customer: true },
      distinct: ["customer"],
      orderBy: { soldAt: "desc" },
      take: 500,
    }),
    prisma.paymentMethod.findMany({ where: { businessId }, orderBy: [{ sortOrder: "asc" }, { id: "asc" }] }),
  ]);
  const activeMethods = methods.filter((m) => m.active).map((m) => ({ id: m.id, name: m.name }));

  const pageCount = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));

  const variantOptions = variants.map((v) => ({
    id: v.id,
    label: `${v.product.name} (${v.attributes.map((a) => a.attributeValue.value).join(" · ")})`,
    sku: v.sku,
    price: v.price,
    stockQty: v.stockQty,
    hasCost: v.cost !== null,
  }));
  const customerNames = customerRows
    .map((r) => r.customer?.trim() ?? "")
    .filter((name, i, all) => name !== "" && all.indexOf(name) === i);

  return (
    <div className="space-y-8">
      <div>
        <p className="text-xs font-medium uppercase tracking-wide text-accent">Transactions</p>
        <h1 className="font-display text-2xl font-bold">Sales</h1>
        <p className="mt-1 text-sm text-ink-muted">
          Record a sale. Stock is deducted immediately; oversell is blocked.
        </p>
      </div>

      <NewSaleForm
        variants={variantOptions}
        customerNames={customerNames}
        paymentMethods={activeMethods}
        currencySymbol={cur}
      />

      <section className="overflow-hidden rounded-xl border border-border bg-surface">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
          <h2 className="font-display text-lg font-bold">
            Sales <span className="text-ink-muted font-normal">({totalCount})</span>
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <PaymentFilter overdueCount={overdueCount} />
            <DateRangeFilter timeZone={timeZone} />
            <ExportButton />
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-border bg-surface-alt text-left text-xs font-semibold uppercase tracking-wide text-accent">
              <tr>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3">Items</th>
                <th className="px-4 py-3 text-right">Total</th>
                <th className="px-4 py-3 text-right">Returned</th>
                <th className="px-4 py-3 text-right">Net</th>
                <th className="py-3 pl-4 pr-6">Status</th>
              </tr>
            </thead>
            <tbody>
              {sales.map((s) => (
                <tr key={s.id} className="border-b border-border last:border-0 even:bg-surface-alt">
                  <td className="whitespace-nowrap px-4 py-3 text-ink-muted">
                    {formatDateInZone(s.soldAt, timeZone)}
                    <span className="block text-xs">{formatTimeInZone(s.soldAt, timeZone)}</span>
                  </td>
                  <td className="px-4 py-3">
                    <CustomerCell saleId={s.id} customer={s.customer} />
                  </td>
                  <td className="min-w-48 px-4 py-3 text-ink-muted">
                    {s.items
                      .map((i) => {
                        const off = describeDiscount(i.lineDiscountType, i.lineDiscountInput, cur);
                        const notes = [off && `−${off}`, i.voidedQty > 0 && `${i.voidedQty} returned`].filter(Boolean);
                        return `${i.qty}× ${i.variant.product.name}${notes.length ? ` (${notes.join(", ")})` : ""}`;
                      })
                      .join(", ")}
                  </td>
                  <td className="tnum whitespace-nowrap px-4 py-3 text-right font-medium">
                    {cur}{s.totalAmount.toLocaleString()}
                    {(() => {
                      const discount = saleGrossTotal(s.items) - s.totalAmount;
                      if (discount <= 0) return null;
                      const saleOff = describeDiscount(s.discountType, s.discountInput, cur);
                      return (
                        <span className="block whitespace-nowrap text-xs font-normal text-ink-muted">
                          −{cur}{discount.toLocaleString()} discount
                          {saleOff && <span className="block">{saleOff} off whole sale</span>}
                        </span>
                      );
                    })()}
                  </td>
                  {(() => {
                    const returned = s.items.reduce((sum, i) => sum + i.voidedAmount, 0);
                    const net = s.items.reduce((sum, i) => sum + lineCurrentRevenue(i), 0);
                    const status = saleStatus(s.items);
                    return (
                      <>
                        <td className="tnum whitespace-nowrap px-4 py-3 text-right text-ink-muted">
                          {returned > 0 ? `−${cur}${returned.toLocaleString()}` : "—"}
                        </td>
                        <td className="tnum whitespace-nowrap px-4 py-3 text-right font-medium">
                          {cur}
                          {net.toLocaleString()}
                        </td>
                        <td className="whitespace-nowrap py-3 pl-4 pr-6">
                          <span
                            className={`block whitespace-nowrap text-xs font-medium ${
                              status === "CANCELLED"
                                ? "text-danger"
                                : status === "PARTIALLY_RETURNED"
                                  ? "text-gold"
                                  : "text-ink-muted"
                            }`}
                          >
                            {SALE_STATUS_LABEL[status]}
                          </span>
                          {(() => {
                            const owed = receivableById.get(s.id);
                            if (s.paidAt !== null) {
                              return (
                                <span className="block whitespace-nowrap text-xs text-ink-muted">
                                  Paid{s.paymentMethod ? ` · ${s.paymentMethod.name}` : ""}
                                </span>
                              );
                            }
                            if (!owed) {
                              return <span className="block text-xs text-ink-muted">Unpaid · nothing owed</span>;
                            }
                            return (
                              <>
                                <span
                                  className={`block whitespace-nowrap text-xs font-medium ${owed.overdue ? "text-danger" : "text-gold"}`}
                                >
                                  {owed.overdue ? "Overdue" : "Unpaid"} · {cur}
                                  {owed.outstanding.toLocaleString()}
                                  {owed.overdue && ` · ${owed.ageDays}d`}
                                </span>
                                <MarkPaid saleId={s.id} methods={activeMethods} />
                              </>
                            );
                          })()}
                          {s.isOpeningBalance ? (
                            <span className="block text-xs text-ink-muted">Opening balance</span>
                          ) : (
                            <ReturnDialog
                              saleId={s.id}
                              paid={s.paidAt !== null}
                              currencySymbol={cur}
                              lines={s.items.map((i) => ({
                                id: i.id,
                                label: `${i.variant.product.name} (${i.variant.attributes
                                  .map((a) => a.attributeValue.value)
                                  .join(" · ")})`,
                                qty: i.qty,
                                voidedQty: i.voidedQty,
                                voidedAmount: i.voidedAmount,
                                lineTotal: i.lineTotal,
                              }))}
                            />
                          )}
                        </td>
                      </>
                    );
                  })()}
                </tr>
              ))}
              {sales.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-ink-muted">
                    {payment
                      ? payment === "overdue"
                        ? "No overdue receivables."
                        : "No unpaid sales."
                      : from || to
                        ? "No sales in this date range."
                        : "No sales yet."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <Pagination page={page} pageCount={pageCount} basePath="/sales" searchParams={{ from, to, payment }} />
      </section>
    </div>
  );
}
