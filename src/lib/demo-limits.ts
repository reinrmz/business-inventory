import { prisma } from "./prisma";

const DEMO_BUSINESS_NAME = "Demo Boutique";

const CAPS = {
  category: 20,
  product: 200,
  attribute: 20,
  attributeValue: 100,
  variant: 500,
  sale: 500,
  saleItemVoid: 1000,
  paymentMethod: 20, // archived ones included
} as const;

type CappedTable = keyof typeof CAPS;

// The subset of the Prisma client the counts need - the global client or an
// interactive-transaction client, so a cap can be checked inside the same
// transaction that adds the rows. EVERY query here must go through it:
// SQLite (libsql) has one connection, so a query on the global client while
// an interactive transaction is open waits for that transaction - forever,
// until the transaction times out.
type CountClient = Pick<
  typeof prisma,
  | "business"
  | "category"
  | "product"
  | "attribute"
  | "attributeValue"
  | "variant"
  | "sale"
  | "saleItemVoid"
  | "paymentMethod"
>;

let demoBusinessId: number | null | undefined;

async function getDemoBusinessId(client: CountClient): Promise<number | null> {
  if (demoBusinessId !== undefined) return demoBusinessId;
  const business = await client.business.findFirst({ where: { name: DEMO_BUSINESS_NAME } });
  demoBusinessId = business?.id ?? null;
  return demoBusinessId;
}

async function countForTable(client: CountClient, table: CappedTable, businessId: number): Promise<number> {
  switch (table) {
    case "category":
      return client.category.count({ where: { businessId } });
    case "product":
      return client.product.count({ where: { businessId } });
    case "attribute":
      return client.attribute.count({ where: { businessId } });
    case "attributeValue":
      return client.attributeValue.count({ where: { businessId } });
    case "variant":
      return client.variant.count({ where: { businessId } });
    case "sale":
      return client.sale.count({ where: { businessId } });
    case "saleItemVoid":
      return client.saleItemVoid.count({ where: { businessId } });
    case "paymentMethod":
      return client.paymentMethod.count({ where: { businessId } });
  }
}

// Blocks further inserts once the demo business hits a per-table cap, so a
// spamming visitor can't bloat Turso storage or degrade the shared demo for
// everyone else before the nightly reset runs. No-op for real businesses.
// `adding` is how many rows the caller is about to insert (a whole-sale
// cancel adds one return event per line).
export async function assertUnderDemoCap(
  businessId: number,
  table: CappedTable,
  adding = 1,
  client: CountClient = prisma,
) {
  const demoId = await getDemoBusinessId(client);
  if (demoId === null || businessId !== demoId) return;

  const count = await countForTable(client, table, businessId);

  if (count + adding > CAPS[table]) {
    throw new Error(
      `Demo limit reached (${CAPS[table]} ${table}s). This resets nightly - try again later, or sign up for your own business.`,
    );
  }
}
