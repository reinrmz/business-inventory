import { prisma } from "@/lib/prisma";
import { requireBusinessContext } from "@/lib/auth";
import { getSettings } from "@/lib/settings";
import { getReceivables, parsePaymentFilter } from "@/lib/payments";
import { dayRangeFilter, formatDateTimeForCsv } from "@/lib/timezone";
import {
  describeDiscount,
  lineCurrentRevenue,
  SALE_STATUS_LABEL,
  saleGrossTotal,
  saleStatus,
} from "@/lib/sale-math";

function csvEscape(value: string | number) {
  const s = String(value);
  if (/[",\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export async function GET(request: Request) {
  const { businessId } = await requireBusinessContext();
  const { searchParams } = new URL(request.url);
  const from = searchParams.get("from") ?? undefined;
  const to = searchParams.get("to") ?? undefined;
  const payment = parsePaymentFilter(searchParams.get("payment"));

  // Same business-timezone day range as the Sales page, so the file always
  // matches what the owner was looking at.
  const settings = await getSettings(businessId);
  const timeZone = settings.timezone;
  const soldAtFilter = dayRangeFilter(from, to, timeZone);

  // Same shared receivables helper (and overdue rule) as the Sales page.
  const receivables = await getReceivables(businessId, timeZone, settings.arOverdueDays);
  const receivableById = new Map(receivables.map((r) => [r.saleId, r]));
  const filteredIds = payment
    ? receivables.filter((r) => payment === "unpaid" || r.overdue).map((r) => r.saleId)
    : undefined;

  const where = {
    businessId,
    ...(soldAtFilter.gte || soldAtFilter.lt ? { soldAt: soldAtFilter } : {}),
    ...(filteredIds ? { id: { in: filteredIds } } : {}),
  };

  const sales = await prisma.sale.findMany({
    where,
    orderBy: { soldAt: "desc" },
    include: { paymentMethod: true, items: { include: { variant: { include: { product: true } } } } },
  });

  const rows = [
    [
      `Date (${timeZone})`,
      "Customer",
      "Items",
      "Before discount",
      "Discount",
      "Total",
      "Returned",
      "Net",
      "Status",
      "Payment",
      `Paid at (${timeZone})`,
      "Outstanding",
      "Overdue",
      "Note",
    ].join(","),
    ...sales.map((s) => {
      const gross = saleGrossTotal(s.items);
      const returned = s.items.reduce((sum, i) => sum + i.voidedAmount, 0);
      const net = s.items.reduce((sum, i) => sum + lineCurrentRevenue(i), 0);
      const owed = receivableById.get(s.id);
      return [
        csvEscape(formatDateTimeForCsv(s.soldAt, timeZone)),
        csvEscape(s.customer ?? ""),
        csvEscape(
          s.items
            .map((i) => {
              const off = describeDiscount(i.lineDiscountType, i.lineDiscountInput, "");
              const notes = [off && `-${off}`, i.voidedQty > 0 && `${i.voidedQty} returned`].filter(Boolean);
              return `${i.qty}x ${i.variant.product.name}${notes.length ? ` (${notes.join(", ")})` : ""}`;
            })
            .join("; "),
        ),
        csvEscape(gross),
        csvEscape(gross - s.totalAmount),
        csvEscape(s.totalAmount),
        csvEscape(returned),
        csvEscape(net),
        csvEscape(SALE_STATUS_LABEL[saleStatus(s.items)]),
        csvEscape(s.paidAt ? (s.paymentMethod?.name ?? "Paid (method unknown)") : "Unpaid"),
        csvEscape(s.paidAt ? formatDateTimeForCsv(s.paidAt, timeZone) : ""),
        csvEscape(owed?.outstanding ?? 0),
        csvEscape(owed?.overdue ? `Yes (${owed.ageDays} days)` : "No"),
        csvEscape(s.note ?? ""),
      ].join(",");
    }),
  ];

  const csv = rows.join("\n");
  const filenameParts = ["sales", from ?? "all", to ?? "present", ...(payment ? [payment] : [])];

  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filenameParts.join("_")}.csv"`,
    },
  });
}
