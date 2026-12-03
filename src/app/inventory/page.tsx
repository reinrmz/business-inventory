import { prisma } from "@/lib/prisma";
import { requireBusinessContext } from "@/lib/auth";
import { getCurrencySymbol } from "@/lib/currency";
import { getSettings } from "@/lib/settings";
import { addDays, todayInZone } from "@/lib/timezone";
import { InventoryTable } from "./inventory-table";
import { InventoryFilters } from "./inventory-filters";
import { SearchBox } from "@/components/search-box";
import { Pagination } from "@/components/pagination";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 25;

export default async function InventoryPage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string;
    page?: string;
    stock?: string;
    expiry?: string;
    variant?: string;
    cost?: string;
  }>;
}) {
  const { businessId } = await requireBusinessContext();
  const { q, page: pageRaw, stock, expiry, variant: variantAttrRaw, cost } = await searchParams;
  const page = Math.max(1, Number(pageRaw) || 1);
  const variantAttributeValueId = variantAttrRaw ? Number(variantAttrRaw) : null;

  const settings = await getSettings(businessId);

  // expiresAt is a calendar date stored at UTC midnight (see updateExpiration
  // in actions.ts), so compare against TODAY IN THE BUSINESS TIMEZONE stored
  // the same way - date-to-date, flipping at the owner's midnight, not UTC's.
  const today = todayInZone(settings.timezone);
  const todayUtc = new Date(`${today}T00:00:00.000Z`);
  const soonCutoff = new Date(`${addDays(today, settings.expirySoonDays)}T00:00:00.000Z`);

  // Stock filter: "low" = 1..threshold (has some, running down); "out" = 0.
  const stockWhere =
    stock === "low"
      ? { stockQty: { gte: 1, lte: settings.lowStockThreshold } }
      : stock === "out"
        ? { stockQty: 0 }
        : {};

  // Expiry filter: "soon" = dated within the window and not yet past;
  // "expired" = dated before today. Both require an expiration set.
  const expiryWhere =
    expiry === "soon"
      ? { expiresAt: { gte: todayUtc, lte: soonCutoff } }
      : expiry === "expired"
        ? { expiresAt: { lt: todayUtc } }
        : {};

  const where = {
    businessId,
    active: true,
    ...(q ? { product: { name: { contains: q } } } : {}),
    ...stockWhere,
    ...expiryWhere,
    // "Missing cost": sales of these would be left out of profit.
    ...(cost === "missing" ? { cost: null } : {}),
    ...(variantAttributeValueId
      ? { attributes: { some: { attributeValueId: variantAttributeValueId } } }
      : {}),
  };

  const [variants, totalCount, allActiveVariants, cur, availableAttributeValues] = await Promise.all([
    prisma.variant.findMany({
      where,
      include: {
        product: true,
        attributes: {
          include: { attributeValue: { include: { attribute: true } } },
        },
      },
      orderBy: [{ product: { name: "asc" } }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    prisma.variant.count({ where }),
    // Stock value reflects ALL inventory, not just the current search/page.
    prisma.variant.findMany({ where: { businessId, active: true }, select: { stockQty: true, price: true } }),
    getCurrencySymbol(businessId),
    // Distinct attribute values actually in use by an active variant, for the
    // "Variant" filter dropdown - not every AttributeValue ever defined.
    prisma.attributeValue.findMany({
      where: { businessId, variantLinks: { some: { variant: { active: true } } } },
      include: { attribute: true },
      orderBy: [{ attribute: { name: "asc" } }, { sortOrder: "asc" }],
    }),
  ]);

  const filtersActive = Boolean(stock || expiry || variantAttrRaw || cost);

  const stockValue = allActiveVariants.reduce((sum, v) => sum + v.stockQty * v.price, 0);
  const pageCount = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-accent">Stock</p>
          <h1 className="font-display text-2xl font-bold">Inventory</h1>
          <p className="mt-1 text-sm text-ink-muted">
            Stock on hand per SKU. Click price or stock to edit.
          </p>
        </div>
        <div className="label-card px-4 py-2 text-right">
          <p className="text-xs uppercase tracking-wide text-ink-muted">Stock value</p>
          <p className="tnum font-display text-xl font-bold">{cur}{stockValue.toLocaleString()}</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <SearchBox placeholder="Search by product…" />
          <InventoryFilters
            lowStockThreshold={settings.lowStockThreshold}
            expirySoonDays={settings.expirySoonDays}
            attributeValues={availableAttributeValues.map((av) => ({
              id: av.id,
              value: av.value,
              attributeName: av.attribute.name,
            }))}
          />
        </div>
        <p className="text-xs text-ink-muted">
          {totalCount} variant{totalCount === 1 ? "" : "s"}
        </p>
      </div>

      <section className="overflow-hidden rounded-xl border border-border bg-surface">
        <InventoryTable
          currencySymbol={cur}
          lowStockThreshold={settings.lowStockThreshold}
          expirySoonDays={settings.expirySoonDays}
          today={today}
          emptyMessage={
            q
              ? `No inventory matches "${q}".`
              : filtersActive
                ? "No variants match the selected filters."
                : "No inventory yet."
          }
          variants={variants.map((v) => ({
            id: v.id,
            productName: v.product.name,
            attributeLabel: v.attributes.map((a) => a.attributeValue.value).join(" · "),
            price: v.price,
            cost: v.cost,
            stockQty: v.stockQty,
            reorderLevel: v.reorderLevel,
            expiresAt: v.expiresAt,
          }))}
        />
        <Pagination
          page={page}
          pageCount={pageCount}
          basePath="/inventory"
          searchParams={{ q, stock, expiry, variant: variantAttrRaw, cost }}
        />
      </section>
    </div>
  );
}
