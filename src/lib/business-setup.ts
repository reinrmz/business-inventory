import { prisma } from "./prisma";

// Payment methods every new business starts with (CLAUDE.md section 11).
// Owners can add, rename, or archive them later in Settings.
export const DEFAULT_PAYMENT_METHODS = ["Cash", "GCash", "Bank", "QRPh"] as const;

/** Nested-create payload for `business.create({ data: { paymentMethods } })`,
 * so the business and its methods are written in one atomic statement. */
export function defaultPaymentMethodsCreate() {
  return {
    create: DEFAULT_PAYMENT_METHODS.map((name, sortOrder) => ({ name, sortOrder })),
  };
}

/** Idempotent: adds any default method the business doesn't have yet (by
 * name, archived ones included). For seed scripts that find-or-create a
 * business; app code should use defaultPaymentMethodsCreate instead. */
export async function ensureDefaultPaymentMethods(businessId: number) {
  const existing = await prisma.paymentMethod.findMany({ where: { businessId }, select: { name: true } });
  const have = new Set(existing.map((m) => m.name));
  const missing = DEFAULT_PAYMENT_METHODS.map((name, sortOrder) => ({ name, sortOrder })).filter(
    (m) => !have.has(m.name),
  );
  if (missing.length > 0) {
    await prisma.paymentMethod.createMany({ data: missing.map((m) => ({ ...m, businessId })) });
  }
}
