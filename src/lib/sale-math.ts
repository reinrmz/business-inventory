// Single source of truth for sale money math (CLAUDE.md section 11, "Core
// money definitions"). Pure functions only - no database access - so every
// rule here is unit-tested in sale-math.test.ts and every screen that shows
// revenue, profit, discounts, or refunds derives them the same way.
//
// All money is whole currency units (integers), matching the schema.
// Percentages are integer basis points: 12.5% = 1250, 100% = 10000.

export class SaleMathError extends Error {}

export type DiscountType = "AMOUNT" | "PERCENT";

/** What the user typed: a whole amount, or a percentage in basis points. */
export type DiscountInput = { type: DiscountType; value: number } | null;

export const FULL_PERCENT_BP = 10_000;

function assertWholeNonNegative(n: number, label: string) {
  if (!Number.isSafeInteger(n) || n < 0) {
    throw new SaleMathError(`${label} must be a whole number of 0 or more.`);
  }
}

/**
 * Parses a percentage typed by the user ("12.5", "10", "7.25") into basis
 * points. At most 2 decimal places, between 0 and 100 inclusive.
 */
export function parsePercentInput(text: string): number {
  const trimmed = text.trim();
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(trimmed)) {
    throw new SaleMathError("Enter a percentage like 10 or 12.5 (at most 2 decimals).");
  }
  const [whole, frac = ""] = trimmed.split(".");
  const bp = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  if (bp > FULL_PERCENT_BP) {
    throw new SaleMathError("A percentage discount can't be more than 100%.");
  }
  return bp;
}

/** A discount as the form sends it: the raw text the user typed. */
export type DiscountRequest = { type: DiscountType; value: string } | null;

/**
 * Turns what the user typed into a DiscountInput. Used by both the form's
 * live preview and the server, so they accept exactly the same input. An
 * empty field or a zero means "no discount" (null).
 */
export function parseDiscountRequest(req: DiscountRequest | undefined): DiscountInput {
  if (!req) return null;
  const text = String(req.value ?? "").trim();
  if (text === "") return null;

  if (req.type === "AMOUNT") {
    if (!/^\d+$/.test(text)) {
      throw new SaleMathError("Enter the discount as a whole amount, like 50.");
    }
    const value = Number(text);
    if (!Number.isSafeInteger(value)) {
      throw new SaleMathError("That discount amount is too large.");
    }
    return value === 0 ? null : { type: "AMOUNT", value };
  }

  if (req.type === "PERCENT") {
    const bp = parsePercentInput(text);
    return bp === 0 ? null : { type: "PERCENT", value: bp };
  }

  throw new SaleMathError("Unknown discount type.");
}

/** Sum of qty x unitPrice over a sale's lines: the price before any
 * discount. gross - Sale.totalAmount = total discount given. */
export function saleGrossTotal(items: { qty: number; unitPrice: number }[]): number {
  return items.reduce((s, i) => s + i.qty * i.unitPrice, 0);
}

/** Short label for a stored discount: "10%", "12.5%", or "₱50". */
export function describeDiscount(type: string | null, input: number | null, currencySymbol: string): string | null {
  if (!type || input === null) return null;
  if (type === "PERCENT") {
    return `${(input / 100).toLocaleString(undefined, { maximumFractionDigits: 2 })}%`;
  }
  return `${currencySymbol}${input.toLocaleString()}`;
}

/**
 * Resolves a discount against the amount it applies to, returning the whole
 * currency amount taken off. Percentages round half-up (12.5% of 7 = 0.875
 * -> 1). A fixed amount larger than its base is rejected, as is any fixed
 * amount on a zero base; a percentage of a zero base is simply 0.
 */
export function resolveDiscount(base: number, discount: DiscountInput): number {
  assertWholeNonNegative(base, "Discount base");
  if (discount === null) return 0;

  if (discount.type === "AMOUNT") {
    assertWholeNonNegative(discount.value, "Discount amount");
    if (discount.value > base) {
      throw new SaleMathError(`Discount of ${discount.value} is more than the ${base} it applies to.`);
    }
    return discount.value;
  }

  if (discount.type === "PERCENT") {
    assertWholeNonNegative(discount.value, "Discount percentage");
    if (discount.value > FULL_PERCENT_BP) {
      throw new SaleMathError("A percentage discount can't be more than 100%.");
    }
    // Half-up: floor(base * bp / 10000 + 0.5), in integer arithmetic.
    return Math.floor((base * discount.value + FULL_PERCENT_BP / 2) / FULL_PERCENT_BP);
  }

  throw new SaleMathError(`Unknown discount type.`);
}

/**
 * Splits `total` across lines in proportion to `bases`, using the largest
 * remainder method so the shares sum to exactly `total`. Ties go to the
 * earlier line (input order). A zero-base line always gets 0, and no line's
 * share ever exceeds its base.
 */
export function allocateProRata(total: number, bases: number[]): number[] {
  assertWholeNonNegative(total, "Amount to allocate");
  bases.forEach((b) => assertWholeNonNegative(b, "Allocation base"));

  const sum = bases.reduce((s, b) => s + b, 0);
  if (total > sum) {
    throw new SaleMathError(`Can't allocate ${total} across lines worth ${sum}.`);
  }
  if (total === 0 || sum === 0) return bases.map(() => 0);

  const shares = bases.map((b) => Math.floor((total * b) / sum));
  const remainders = bases.map((b, i) => ({ i, rem: (total * b) % sum }));
  let left = total - shares.reduce((s, x) => s + x, 0);

  // Stable sort: equal remainders keep input order, so ties favor earlier lines.
  remainders.sort((a, b) => b.rem - a.rem);
  for (const { i } of remainders) {
    if (left === 0) break;
    shares[i] += 1;
    left -= 1;
  }
  return shares;
}

export type SaleLineInput = {
  unitPrice: number;
  qty: number;
  discount: DiscountInput;
};

export type ComputedLine = {
  /** qty x unitPrice, before any discount */
  gross: number;
  lineDiscountAmount: number;
  saleDiscountShare: number;
  /** what the customer pays for this line: gross - line discount - sale share */
  lineTotal: number;
};

export type ComputedSale = {
  lines: ComputedLine[];
  /** sum of gross, before any discount */
  grossTotal: number;
  /** after line discounts, before the sale discount */
  subtotal: number;
  saleDiscountAmount: number;
  /** sum of lineTotal - the stored Sale.totalAmount */
  totalAmount: number;
};

/**
 * Prices a whole sale. Order: each line's own discount applies to its gross
 * (qty x unitPrice); the sale-level discount then applies to the subtotal
 * after line discounts and is split across lines pro-rata. Throws on any
 * invalid input rather than clamping, and asserts every invariant before
 * returning so callers can store the result as-is.
 */
export function computeSale(lines: SaleLineInput[], saleDiscount: DiscountInput): ComputedSale {
  if (lines.length === 0) {
    throw new SaleMathError("A sale needs at least one line.");
  }

  const afterLine = lines.map((line) => {
    assertWholeNonNegative(line.unitPrice, "Unit price");
    if (!Number.isSafeInteger(line.qty) || line.qty <= 0) {
      throw new SaleMathError("Quantity must be a whole number of 1 or more.");
    }
    const gross = line.unitPrice * line.qty;
    const lineDiscountAmount = resolveDiscount(gross, line.discount);
    return { gross, lineDiscountAmount, net: gross - lineDiscountAmount };
  });

  const subtotal = afterLine.reduce((s, l) => s + l.net, 0);
  const saleDiscountAmount = resolveDiscount(subtotal, saleDiscount);
  const shares = allocateProRata(
    saleDiscountAmount,
    afterLine.map((l) => l.net),
  );

  const computed: ComputedLine[] = afterLine.map((l, i) => ({
    gross: l.gross,
    lineDiscountAmount: l.lineDiscountAmount,
    saleDiscountShare: shares[i],
    lineTotal: l.net - shares[i],
  }));

  const grossTotal = computed.reduce((s, l) => s + l.gross, 0);
  const totalAmount = computed.reduce((s, l) => s + l.lineTotal, 0);

  // Invariants - a failure here is a bug in this module, never user error.
  const shareSum = computed.reduce((s, l) => s + l.saleDiscountShare, 0);
  if (shareSum !== saleDiscountAmount) throw new Error("sale-math: shares do not sum to the sale discount");
  if (computed.some((l) => l.lineTotal < 0)) throw new Error("sale-math: negative line total");
  if (totalAmount !== subtotal - saleDiscountAmount) throw new Error("sale-math: lines do not sum to the total");

  return { lines: computed, grossTotal, subtotal, saleDiscountAmount, totalAmount };
}

/**
 * Refund owed for returning `returnQty` more units of a line.
 *
 * Uses cumulative entitlement: after r units in total have been returned,
 * the customer is owed floor(lineTotal x r / qty) in total. Each return pays
 * the difference from what was already refunded. This never overpays, gives
 * the same total no matter how returns are split (two singles = one double),
 * and the last unit brings the total to exactly lineTotal.
 */
export function refundForReturn(params: {
  lineTotal: number;
  qty: number;
  voidedQty: number;
  voidedAmount: number;
  returnQty: number;
}): number {
  const { lineTotal, qty, voidedQty, voidedAmount, returnQty } = params;
  assertWholeNonNegative(lineTotal, "Line total");
  assertWholeNonNegative(voidedQty, "Returned quantity so far");
  assertWholeNonNegative(voidedAmount, "Refunded amount so far");
  if (!Number.isSafeInteger(qty) || qty <= 0) {
    throw new SaleMathError("Line quantity must be 1 or more.");
  }
  if (!Number.isSafeInteger(returnQty) || returnQty <= 0) {
    throw new SaleMathError("Return quantity must be a whole number of 1 or more.");
  }
  if (voidedQty + returnQty > qty) {
    throw new SaleMathError(`Only ${qty - voidedQty} unit(s) left to return on this line.`);
  }

  const entitlement = (r: number) => Math.floor((lineTotal * r) / qty);
  if (voidedAmount !== entitlement(voidedQty)) {
    // Counters out of step means data was written outside this module.
    throw new Error("sale-math: line refund counters are inconsistent");
  }
  return entitlement(voidedQty + returnQty) - voidedAmount;
}

/**
 * What the customer still owes on a sale: its current value (after
 * returns) while unpaid, otherwise 0. A return on an unpaid sale therefore
 * reduces the debt automatically.
 */
export function saleOutstanding(sale: {
  paidAt: Date | null;
  items: { lineTotal: number; voidedAmount?: number }[];
}): number {
  if (sale.paidAt !== null) return 0;
  return sale.items.reduce((s, i) => s + i.lineTotal - (i.voidedAmount ?? 0), 0);
}

/**
 * The ONE overdue rule (CLAUDE.md section 11, decision 5), shared by the
 * dashboard panel, header badge, Sales filter and CSV: something is still
 * owed AND the sale's calendar age in the business timezone has reached
 * the threshold. Age is in whole calendar days from the sale date.
 */
export function isOverdue(outstanding: number, ageDays: number, overdueDays: number): boolean {
  return outstanding > 0 && ageDays >= overdueDays;
}

export type SaleStatus ="COMPLETED" | "PARTIALLY_RETURNED" | "CANCELLED";

/** Derived from quantities, never stored: nothing returned = Completed,
 * every unit returned = Cancelled, anything in between = Partially returned. */
export function saleStatus(items: { qty: number; voidedQty: number }[]): SaleStatus {
  const sold = items.reduce((s, i) => s + i.qty, 0);
  const returned = items.reduce((s, i) => s + i.voidedQty, 0);
  if (returned === 0) return "COMPLETED";
  if (returned >= sold) return "CANCELLED";
  return "PARTIALLY_RETURNED";
}

export const SALE_STATUS_LABEL: Record<SaleStatus, string> = {
  COMPLETED: "Completed",
  PARTIALLY_RETURNED: "Partially returned",
  CANCELLED: "Cancelled",
};

/** Fields a sale line carries for revenue/profit. New columns are optional
 * so this also works on rows from before they existed (treated as 0/null). */
export type SaleLineForReporting = {
  qty: number;
  lineTotal: number;
  unitCost: number | null;
  voidedQty?: number;
  voidedAmount?: number;
  reviewedUnitCost?: number | null;
  costExcluded?: boolean;
};

/** Revenue this line still counts for, after returns. */
export function lineCurrentRevenue(line: SaleLineForReporting): number {
  return line.lineTotal - (line.voidedAmount ?? 0);
}

/** Units the customer kept. */
export function lineRetainedQty(line: SaleLineForReporting): number {
  return line.qty - (line.voidedQty ?? 0);
}

/** Sale-time cost if it was captured, else a cost set later in review. The
 * sale-time snapshot always wins and is never overwritten. */
export function effectiveUnitCost(line: SaleLineForReporting): number | null {
  return line.unitCost ?? line.reviewedUnitCost ?? null;
}

/**
 * Profit for one line, or null when the line is not eligible for profit
 * (no known cost, or deliberately excluded in cost review). A free item the
 * customer kept still costs money, so its profit is negative.
 */
export function lineProfit(line: SaleLineForReporting): number | null {
  if (line.costExcluded) return null;
  const cost = effectiveUnitCost(line);
  if (cost === null) return null;
  return lineCurrentRevenue(line) - cost * lineRetainedQty(line);
}

/** True when a line needs cost review: no known cost, not excluded, and
 * the customer still holds at least one unit. */
export function lineNeedsCostReview(line: SaleLineForReporting): boolean {
  return effectiveUnitCost(line) === null && !line.costExcluded && lineRetainedQty(line) > 0;
}

/** Margin as a percentage, or null when there is no revenue to divide by
 * (display "—", not 0%). */
export function marginPct(revenue: number, profit: number): number | null {
  return revenue > 0 ? (profit / revenue) * 100 : null;
}
