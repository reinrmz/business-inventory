import { prisma } from "@/lib/prisma";
import { requireBusinessContext } from "@/lib/auth";
import { getBusinessTimezone } from "@/lib/settings";
import { dayRangeFilter, formatDateTimeForCsv } from "@/lib/timezone";
import { describeDiscount, saleGrossTotal } from "@/lib/sale-math";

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

  // Same business-timezone day range as the Sales page, so the file always
  // matches what the owner was looking at.
  const timeZone = await getBusinessTimezone(businessId);
  const soldAtFilter = dayRangeFilter(from, to, timeZone);

  const where = {
    businessId,
    ...(soldAtFilter.gte || soldAtFilter.lt ? { soldAt: soldAtFilter } : {}),
  };

  const sales = await prisma.sale.findMany({
    where,
    orderBy: { soldAt: "desc" },
    include: { items: { include: { variant: { include: { product: true } } } } },
  });

  const rows = [
    [`Date (${timeZone})`, "Customer", "Items", "Before discount", "Discount", "Total", "Note"].join(","),
    ...sales.map((s) => {
      const gross = saleGrossTotal(s.items);
      return [
        csvEscape(formatDateTimeForCsv(s.soldAt, timeZone)),
        csvEscape(s.customer ?? ""),
        csvEscape(
          s.items
            .map((i) => {
              const off = describeDiscount(i.lineDiscountType, i.lineDiscountInput, "");
              return `${i.qty}x ${i.variant.product.name}${off ? ` (-${off})` : ""}`;
            })
            .join("; "),
        ),
        csvEscape(gross),
        csvEscape(gross - s.totalAmount),
        csvEscape(s.totalAmount),
        csvEscape(s.note ?? ""),
      ].join(",");
    }),
  ];

  const csv = rows.join("\n");
  const filenameParts = ["sales", from ?? "all", to ?? "present"];

  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filenameParts.join("_")}.csv"`,
    },
  });
}
