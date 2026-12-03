// Shared demo-business seed/reset function - CLAUDE.md section 9.
// Used both at initial setup and by the periodic reset (Vercel Cron route
// at src/app/api/cron/reset-demo/route.ts). Deleting-then-reseeding the same
// businessId keeps "what the demo looks like" defined in exactly one place.
//
// The demo shows every feature with ~4 months of history: discounts, partial
// and full returns (restocked and not), payment methods (one archived),
// receivables (paid later, open, overdue), sales with no cost waiting for
// review, low stock, expiring stock, price history and a retired product.
// Events go through the SAME library functions the app uses (recordSale,
// returnSaleItems, markSalePaid...) so discounts, refunds, stock and debts
// are computed exactly as in real use; each event is then backdated.
// Deterministic: no randomness, dates relative to "today" in the demo zone.
import "dotenv/config";
import bcrypt from "bcryptjs";
import { prisma } from "../src/lib/prisma";
import { recordSaleForBusiness, type SaleLineRequest, type SaleRequest } from "../src/lib/sales";
import { returnSaleItems } from "../src/lib/returns";
import { markSalePaidForBusiness, setPaymentMethodActive } from "../src/lib/payments";
import type { DiscountRequest } from "../src/lib/sale-math";
import { addDays, startOfDayInZone, todayInZone } from "../src/lib/timezone";

export const DEMO_EMAIL = "demo@vessel.app";
export const DEMO_PASSWORD = "demodemo";
const DEMO_BUSINESS_NAME = "Demo Boutique";
const TZ = "America/New_York";

async function ensureDemoUserAndBusiness() {
  let user = await prisma.user.findUnique({ where: { email: DEMO_EMAIL } });
  if (!user) {
    const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);
    user = await prisma.user.create({
      data: { email: DEMO_EMAIL, passwordHash, isAdmin: false, status: "APPROVED", name: "Demo" },
    });
  }

  let business = await prisma.business.findFirst({ where: { name: DEMO_BUSINESS_NAME } });
  if (!business) {
    business = await prisma.business.create({
      data: { name: DEMO_BUSINESS_NAME, status: "APPROVED" },
    });
  }

  const membership = await prisma.membership.findUnique({
    where: { userId_businessId: { userId: user.id, businessId: business.id } },
  });
  if (!membership) {
    await prisma.membership.create({ data: { userId: user.id, businessId: business.id } });
  }

  return business.id;
}

async function clearBusinessData(businessId: number) {
  // Order matters - delete children before parents to satisfy FK constraints.
  // Return events reference both sale items and stock adjustments, so they
  // go first; payment methods go after the sales that point at them.
  await prisma.saleItemVoid.deleteMany({ where: { businessId } });
  await prisma.saleItem.deleteMany({ where: { businessId } });
  await prisma.sale.deleteMany({ where: { businessId } });
  await prisma.paymentMethod.deleteMany({ where: { businessId } });
  await prisma.priceHistory.deleteMany({ where: { businessId } });
  await prisma.stockAdjustment.deleteMany({ where: { businessId } });
  await prisma.variantAttribute.deleteMany({ where: { businessId } });
  await prisma.variant.deleteMany({ where: { businessId } });
  await prisma.product.deleteMany({ where: { businessId } });
  await prisma.attributeValue.deleteMany({ where: { businessId } });
  await prisma.attribute.deleteMany({ where: { businessId } });
  await prisma.category.deleteMany({ where: { businessId } });
  await prisma.setting.deleteMany({ where: { businessId } });
}

// ---- Catalogue -------------------------------------------------------------

type VariantSpec = {
  value: string;
  price: number;
  cost: number | null;
  stock: number;
  reorderLevel?: number;
  expiresInDays?: number;
  sku?: string;
};
type ProductSpec = {
  name: string;
  category: "Candles" | "Diffusers";
  variants: VariantSpec[];
  retired?: boolean;
};

const CATALOGUE: ProductSpec[] = [
  {
    name: "Vanilla Bean",
    category: "Candles",
    variants: [
      { value: "8 oz", price: 18, cost: 7, stock: 20, reorderLevel: 4, sku: "VB-08" },
      { value: "12 oz", price: 24, cost: 10, stock: 24, reorderLevel: 4, sku: "VB-12" },
      { value: "16 oz", price: 30, cost: 12, stock: 10, sku: "VB-16" },
    ],
  },
  {
    name: "Sandalwood Amber",
    category: "Candles",
    variants: [
      { value: "8 oz", price: 20, cost: 8, stock: 16, sku: "SA-08" },
      { value: "12 oz", price: 26, cost: 10, stock: 12, sku: "SA-12" },
      { value: "16 oz", price: 32, cost: 13, stock: 6, reorderLevel: 3, sku: "SA-16" },
    ],
  },
  {
    name: "Sea Salt & Sage",
    category: "Candles",
    variants: [
      { value: "8 oz", price: 18, cost: 7, stock: 18, sku: "SS-08" },
      { value: "12 oz", price: 24, cost: 10, stock: 20, sku: "SS-12" },
      { value: "16 oz", price: 30, cost: 12, stock: 8, sku: "SS-16" },
    ],
  },
  {
    name: "Fig & Cedar",
    category: "Candles",
    variants: [
      { value: "8 oz", price: 22, cost: 9, stock: 12, sku: "FC-08" },
      // Sells out - shows "out of stock" in the picker and the low-stock panel.
      { value: "16 oz", price: 34, cost: 14, stock: 3, reorderLevel: 2, sku: "FC-16" },
    ],
  },
  {
    name: "Citrus Grove",
    category: "Diffusers",
    variants: [
      { value: "100 ml", price: 28, cost: 11, stock: 4, expiresInDays: 40, sku: "CG-100" },
      { value: "200 ml", price: 45, cost: 18, stock: 6, expiresInDays: 5, sku: "CG-200" },
    ],
  },
  {
    // New supplier, cost not entered yet - its sales wait in "Sales with no cost".
    name: "Eucalyptus Mint",
    category: "Diffusers",
    variants: [
      { value: "100 ml", price: 28, cost: null, stock: 10, sku: "EM-100" },
      { value: "200 ml", price: 45, cost: 18, stock: 6, sku: "EM-200" },
    ],
  },
  {
    // Retired after its last sale: typing "lavender fields" when adding a
    // product offers "Reactivate instead?".
    name: "Lavender Fields",
    category: "Candles",
    retired: true,
    variants: [{ value: "8 oz", price: 18, cost: 7, stock: 6, sku: "LF-08" }],
  },
];

// ---- Event script ------------------------------------------------------------
// Days are "days ago" in the demo time zone; returns/payments refer back to a
// sale by its `ref`. Items are "Product|Value".

type Line = [item: string, qty: number, discount?: DiscountRequest];
type Event =
  | {
      type: "sale";
      ref?: string;
      day: number;
      hour: number;
      lines: Line[];
      method?: string; // omitted = receivable
      customer?: string;
      note?: string;
      discount?: DiscountRequest;
    }
  | { type: "return"; day: number; hour: number; sale: string; item?: string; qty?: number; restock: boolean; reason: string }
  | { type: "pay"; day: number; hour: number; sale: string; method: string }
  | { type: "restock"; day: number; item: string; qty: number; note: string }
  | { type: "price"; day: number; item: string; price: number }
  | { type: "archive"; method: string }
  | { type: "retire"; product: string };

const pct = (value: string): DiscountRequest => ({ type: "PERCENT", value });
const amt = (value: string): DiscountRequest => ({ type: "AMOUNT", value });

const EVENTS: Event[] = [
  // Wholesale order on account, 10% off - never paid, so it's overdue.
  { type: "sale", ref: "harbor1", day: 112, hour: 11, customer: "Harbor Gift Shop", note: "Wholesale order",
    lines: [["Vanilla Bean|12 oz", 6], ["Sea Salt & Sage|12 oz", 6]], discount: pct("10") },
  // On account, partly returned - the return reduces what's owed. Still overdue.
  { type: "sale", ref: "maple", day: 96, hour: 14, customer: "Maple Street Cafe",
    lines: [["Sandalwood Amber|8 oz", 4]] },
  { type: "return", day: 90, hour: 10, sale: "maple", item: "Sandalwood Amber|8 oz", qty: 1, restock: true,
    reason: "Duplicate in the order" },
  { type: "sale", day: 84, hour: 16, method: "Cash", lines: [["Lavender Fields|8 oz", 2], ["Vanilla Bean|8 oz", 1]] },
  { type: "sale", day: 70, hour: 12, method: "Check", customer: "Rosa Diaz", lines: [["Sandalwood Amber|16 oz", 1]] },
  { type: "archive", method: "Check" },
  { type: "retire", product: "Lavender Fields" },
  { type: "sale", day: 58, hour: 15, method: "Card", lines: [["Sea Salt & Sage|8 oz", 2], ["Fig & Cedar|8 oz", 1]] },
  { type: "sale", day: 49, hour: 11, method: "Venmo", customer: "Priya Shah", lines: [["Vanilla Bean|16 oz", 1]] },
  // On account, settled three weeks later by bank transfer.
  { type: "sale", ref: "harbor2", day: 41, hour: 10, customer: "Harbor Gift Shop", note: "Restock order",
    lines: [["Fig & Cedar|8 oz", 4], ["Citrus Grove|100 ml", 2]], discount: amt("10") },
  { type: "price", day: 33, item: "Fig & Cedar|16 oz", price: 34 },
  { type: "sale", day: 29, hour: 13, method: "Card", lines: [["Vanilla Bean|8 oz", 2], ["Sandalwood Amber|12 oz", 1]] },
  { type: "sale", day: 27, hour: 17, method: "Cash", lines: [["Citrus Grove|200 ml", 1]] },
  { type: "sale", day: 25, hour: 12, method: "Card", customer: "Priya Shah",
    lines: [["Sea Salt & Sage|16 oz", 1], ["Vanilla Bean|12 oz", 2, pct("15")]] },
  { type: "sale", day: 23, hour: 15, method: "Venmo", lines: [["Fig & Cedar|16 oz", 1]] },
  { type: "pay", day: 20, hour: 9, sale: "harbor2", method: "Bank transfer" },
  { type: "sale", day: 19, hour: 11, method: "Cash", lines: [["Sandalwood Amber|8 oz", 2]] },
  { type: "sale", day: 17, hour: 14, method: "Card", lines: [["Eucalyptus Mint|200 ml", 1], ["Vanilla Bean|8 oz", 1]] },
  { type: "restock", day: 16, item: "Citrus Grove|100 ml", qty: 6, note: "Supplier delivery" },
  { type: "sale", day: 15, hour: 16, method: "Card", customer: "Marcus Webb", note: "Birthday gift set",
    lines: [["Vanilla Bean|16 oz", 1], ["Sandalwood Amber|16 oz", 1], ["Sea Salt & Sage|16 oz", 1]], discount: amt("12") },
  { type: "sale", ref: "wrongScent", day: 13, hour: 12, method: "Card",
    lines: [["Sea Salt & Sage|12 oz", 2], ["Citrus Grove|100 ml", 1]] },
  { type: "return", day: 11, hour: 15, sale: "wrongScent", item: "Sea Salt & Sage|12 oz", qty: 1, restock: true,
    reason: "Wrong scent" },
  { type: "sale", day: 10, hour: 13, method: "Venmo", lines: [["Eucalyptus Mint|100 ml", 2]] },
  { type: "sale", day: 9, hour: 11, method: "Cash", lines: [["Fig & Cedar|8 oz", 2], ["Vanilla Bean|12 oz", 1]] },
  // Open receivable, not overdue yet.
  { type: "sale", day: 8, hour: 17, customer: "Jordan Lee", lines: [["Sandalwood Amber|12 oz", 2], ["Citrus Grove|200 ml", 1]] },
  { type: "sale", ref: "changedMind", day: 7, hour: 14, method: "Card", customer: "Ava Brooks",
    lines: [["Vanilla Bean|16 oz", 1], ["Sea Salt & Sage|8 oz", 2]] },
  { type: "return", day: 6, hour: 10, sale: "changedMind", restock: true, reason: "Customer changed their mind" },
  { type: "sale", day: 5, hour: 12, method: "Cash", lines: [["Eucalyptus Mint|100 ml", 1], ["Fig & Cedar|16 oz", 1]] },
  { type: "sale", ref: "cracked", day: 4, hour: 15, method: "Card", lines: [["Sandalwood Amber|16 oz", 2]] },
  { type: "return", day: 3, hour: 11, sale: "cracked", item: "Sandalwood Amber|16 oz", qty: 1, restock: false,
    reason: "Jar arrived cracked" },
  { type: "sale", day: 2, hour: 16, method: "Venmo", customer: "Priya Shah", lines: [["Vanilla Bean|8 oz", 3, amt("4")]] },
  { type: "sale", day: 1, hour: 13, method: "Card", lines: [["Fig & Cedar|16 oz", 1], ["Citrus Grove|100 ml", 1]] },
  { type: "sale", day: 0, hour: 10, method: "Cash", lines: [["Sea Salt & Sage|8 oz", 1], ["Vanilla Bean|12 oz", 1]] },
];

const PAYMENT_METHODS = ["Cash", "Card", "Venmo", "Bank transfer", "Check"];

export async function seedDemoBusinessData() {
  const businessId = await ensureDemoUserAndBusiness();
  await clearBusinessData(businessId);

  const now = new Date();
  const today = todayInZone(TZ, now);
  // Backdated instant: `day` days ago at `hour`:00 local time, never in the future.
  const at = (day: number, hour: number) =>
    new Date(Math.min(startOfDayInZone(addDays(today, -day), TZ).getTime() + hour * 3_600_000, now.getTime() - 60_000));
  const openedAt = at(120, 9);

  await prisma.setting.createMany({
    data: [
      { businessId, key: "currency", value: "USD" },
      { businessId, key: "reinvestment_goal_min", value: "1000" },
      { businessId, key: "reinvestment_goal_max", value: "1500" },
      { businessId, key: "timezone", value: TZ },
      { businessId, key: "low_stock_threshold", value: "3" },
      { businessId, key: "expiry_soon_days", value: "14" },
      { businessId, key: "ar_overdue_days", value: "90" },
    ],
  });

  await prisma.paymentMethod.createMany({
    data: PAYMENT_METHODS.map((name, sortOrder) => ({ businessId, name, sortOrder })),
  });
  const methods = new Map(
    (await prisma.paymentMethod.findMany({ where: { businessId } })).map((m) => [m.name, m.id]),
  );

  const categories = new Map<string, number>();
  for (const name of ["Candles", "Diffusers"]) {
    categories.set(name, (await prisma.category.create({ data: { businessId, name } })).id);
  }

  const attributeValueIds = new Map<string, number>();
  const attributes = [
    { name: "Size", unit: "oz", values: ["8 oz", "12 oz", "16 oz"] },
    { name: "Volume", unit: "ml", values: ["100 ml", "200 ml"] },
  ];
  for (const a of attributes) {
    const attr = await prisma.attribute.create({ data: { businessId, name: a.name, unit: a.unit } });
    for (const [sortOrder, value] of a.values.entries()) {
      const v = await prisma.attributeValue.create({ data: { businessId, attributeId: attr.id, value, sortOrder } });
      attributeValueIds.set(value, v.id);
    }
  }

  const variants = new Map<string, number>();
  const products = new Map<string, number>();
  for (const p of CATALOGUE) {
    const product = await prisma.product.create({
      data: { businessId, categoryId: categories.get(p.category)!, name: p.name },
    });
    products.set(p.name, product.id);
    for (const v of p.variants) {
      // Fig & Cedar 16 oz starts at its old price; the "price" event raises it.
      const price = p.name === "Fig & Cedar" && v.value === "16 oz" ? 32 : v.price;
      const variant = await prisma.variant.create({
        data: {
          businessId,
          productId: product.id,
          sku: v.sku ?? null,
          price,
          cost: v.cost,
          stockQty: v.stock,
          reorderLevel: v.reorderLevel ?? null,
          expiresAt: v.expiresInDays !== undefined ? new Date(`${addDays(today, v.expiresInDays)}T00:00:00.000Z`) : null,
          attributes: { create: [{ businessId, attributeValueId: attributeValueIds.get(v.value)! }] },
        },
      });
      variants.set(`${p.name}|${v.value}`, variant.id);
      await prisma.stockAdjustment.create({
        data: { businessId, variantId: variant.id, delta: v.stock, reason: "initial", createdAt: openedAt },
      });
      await prisma.priceHistory.create({
        data: { businessId, variantId: variant.id, price, cost: v.cost, changedAt: openedAt },
      });
    }
  }

  const variantId = (item: string) => {
    const id = variants.get(item);
    if (!id) throw new Error(`Demo seed: unknown item ${item}`);
    return id;
  };
  const sales = new Map<string, number>();

  for (const e of EVENTS) {
    switch (e.type) {
      case "sale": {
        const lines: SaleLineRequest[] = e.lines.map(([item, qty, discount]) => ({
          variantId: variantId(item),
          qty,
          ...(discount ? { discount } : {}),
        }));
        const request: SaleRequest = {
          lines,
          payment: e.method ? { type: "PAID", methodId: methods.get(e.method)! } : { type: "RECEIVABLE" },
          customer: e.customer ?? null,
          note: e.note ?? null,
          ...(e.discount ? { discount: e.discount } : {}),
        };
        const sale = await recordSaleForBusiness(businessId, request);
        const when = at(e.day, e.hour);
        await prisma.sale.update({
          where: { id: sale.id },
          data: { soldAt: when, paidAt: e.method ? when : null },
        });
        if (e.ref) sales.set(e.ref, sale.id);
        break;
      }
      case "return": {
        const saleId = sales.get(e.sale)!;
        const requestId = `demo-${e.sale}-${e.day}`;
        const items = await prisma.saleItem.findMany({ where: { saleId } });
        await returnSaleItems(businessId, {
          saleId,
          wholeSale: !e.item,
          lines: e.item
            ? [{ saleItemId: items.find((i) => i.variantId === variantId(e.item!))!.id, qty: e.qty ?? 1 }]
            : [],
          restock: e.restock,
          reason: e.reason,
          requestId,
        });
        const when = at(e.day, e.hour);
        const voids = await prisma.saleItemVoid.findMany({
          where: { businessId, requestId: { startsWith: `${requestId}:` } },
        });
        await prisma.saleItemVoid.updateMany({ where: { id: { in: voids.map((v) => v.id) } }, data: { createdAt: when } });
        const adjustmentIds = voids.map((v) => v.stockAdjustmentId).filter((id): id is number => id !== null);
        await prisma.stockAdjustment.updateMany({ where: { id: { in: adjustmentIds } }, data: { createdAt: when } });
        break;
      }
      case "pay": {
        const saleId = sales.get(e.sale)!;
        await markSalePaidForBusiness(businessId, saleId, methods.get(e.method)!);
        await prisma.sale.update({ where: { id: saleId }, data: { paidAt: at(e.day, e.hour) } });
        break;
      }
      case "restock": {
        const id = variantId(e.item);
        await prisma.variant.update({ where: { id }, data: { stockQty: { increment: e.qty } } });
        await prisma.stockAdjustment.create({
          data: { businessId, variantId: id, delta: e.qty, reason: "restock", note: e.note, createdAt: at(e.day, 9) },
        });
        break;
      }
      case "price": {
        const id = variantId(e.item);
        const v = await prisma.variant.update({ where: { id }, data: { price: e.price } });
        await prisma.priceHistory.create({
          data: { businessId, variantId: id, price: e.price, cost: v.cost, changedAt: at(e.day, 9) },
        });
        break;
      }
      case "archive":
        await setPaymentMethodActive(businessId, methods.get(e.method)!, false);
        break;
      case "retire":
        await prisma.product.update({ where: { id: products.get(e.product)! }, data: { active: false } });
        break;
    }
  }

  return businessId;
}

// Manual CLI entry point: `npx tsx prisma/seed-demo.ts`
if (require.main === module) {
  seedDemoBusinessData()
    .then((businessId) => {
      console.log(`Demo business (id ${businessId}) seeded/reset.`);
    })
    .catch((e) => {
      console.error(e);
      process.exit(1);
    })
    .finally(() => prisma.$disconnect());
}
