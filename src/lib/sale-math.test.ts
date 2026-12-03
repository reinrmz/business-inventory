import { describe, expect, it } from "vitest";
import {
  allocateProRata,
  computeSale,
  effectiveUnitCost,
  lineCurrentRevenue,
  lineNeedsCostReview,
  lineProfit,
  describeDiscount,
  marginPct,
  parseDiscountRequest,
  parsePercentInput,
  refundForReturn,
  resolveDiscount,
  SaleMathError,
  saleStatus,
  saleOutstanding,
  isOverdue,
} from "./sale-math";
import { calendarDateInZone, daysBetween, todayInZone } from "./timezone";

describe("parseDiscountRequest", () => {
  it("treats missing, empty and zero as no discount", () => {
    expect(parseDiscountRequest(undefined)).toBeNull();
    expect(parseDiscountRequest(null)).toBeNull();
    expect(parseDiscountRequest({ type: "AMOUNT", value: "  " })).toBeNull();
    expect(parseDiscountRequest({ type: "AMOUNT", value: "0" })).toBeNull();
    expect(parseDiscountRequest({ type: "PERCENT", value: "0.00" })).toBeNull();
  });

  it("parses amounts and percentages", () => {
    expect(parseDiscountRequest({ type: "AMOUNT", value: " 50 " })).toEqual({ type: "AMOUNT", value: 50 });
    expect(parseDiscountRequest({ type: "PERCENT", value: "12.5" })).toEqual({ type: "PERCENT", value: 1250 });
  });

  it("rejects bad input", () => {
    for (const value of ["-5", "5.5", "abc", "1e3"]) {
      expect(() => parseDiscountRequest({ type: "AMOUNT", value }), value).toThrow(SaleMathError);
    }
    expect(() => parseDiscountRequest({ type: "PERCENT", value: "101" })).toThrow(SaleMathError);
    expect(() => parseDiscountRequest({ type: "BOGUS" as "AMOUNT", value: "5" })).toThrow(SaleMathError);
  });
});

describe("saleStatus", () => {
  it("derives status from quantities", () => {
    expect(saleStatus([{ qty: 2, voidedQty: 0 }, { qty: 1, voidedQty: 0 }])).toBe("COMPLETED");
    expect(saleStatus([{ qty: 2, voidedQty: 1 }, { qty: 1, voidedQty: 0 }])).toBe("PARTIALLY_RETURNED");
    expect(saleStatus([{ qty: 2, voidedQty: 2 }, { qty: 1, voidedQty: 0 }])).toBe("PARTIALLY_RETURNED");
    expect(saleStatus([{ qty: 2, voidedQty: 2 }, { qty: 1, voidedQty: 1 }])).toBe("CANCELLED");
  });
});

describe("saleOutstanding / isOverdue", () => {
  const items = [
    { lineTotal: 500, voidedAmount: 250 },
    { lineTotal: 300, voidedAmount: 0 },
  ];
  it("is the current value while unpaid, 0 once paid", () => {
    expect(saleOutstanding({ paidAt: null, items })).toBe(550);
    expect(saleOutstanding({ paidAt: new Date(), items })).toBe(0);
  });

  it("a fully returned unpaid sale owes nothing and is never overdue", () => {
    const owed = saleOutstanding({ paidAt: null, items: [{ lineTotal: 300, voidedAmount: 300 }] });
    expect(owed).toBe(0);
    expect(isOverdue(owed, 400, 90)).toBe(false);
  });

  it("becomes overdue on the threshold day, not before", () => {
    expect(isOverdue(100, 89, 90)).toBe(false);
    expect(isOverdue(100, 90, 90)).toBe(true);
  });

  it("overdue flips at business midnight, not UTC midnight", () => {
    // Sold 2026-09-04 23:30 Manila (= 15:30Z). 90 calendar days later is
    // 2026-12-03 in Manila.
    const soldAt = new Date("2026-09-04T15:30:00Z");
    const tz = "Asia/Manila";
    const age = (nowIso: string) =>
      daysBetween(calendarDateInZone(soldAt, tz), todayInZone(tz, new Date(nowIso)));
    // 2026-12-02 23:59 Manila: 89 days
    expect(isOverdue(100, age("2026-12-02T15:59:00Z"), 90)).toBe(false);
    // 2026-12-03 00:01 Manila (still Dec 2 in UTC): 90 days
    expect(isOverdue(100, age("2026-12-02T16:01:00Z"), 90)).toBe(true);
  });
});

describe("describeDiscount", () => {
  it("labels stored discounts", () => {
    expect(describeDiscount("PERCENT", 1000, "₱")).toBe("10%");
    expect(describeDiscount("PERCENT", 1250, "₱")).toBe("12.5%");
    expect(describeDiscount("AMOUNT", 50, "₱")).toBe("₱50");
    expect(describeDiscount(null, null, "₱")).toBeNull();
  });
});

describe("parsePercentInput", () => {
  it("converts to basis points", () => {
    expect(parsePercentInput("10")).toBe(1000);
    expect(parsePercentInput("12.5")).toBe(1250);
    expect(parsePercentInput("12.50")).toBe(1250);
    expect(parsePercentInput("7.25")).toBe(725);
    expect(parsePercentInput("100")).toBe(10000);
    expect(parsePercentInput(" 0 ")).toBe(0);
  });

  it("rejects bad input", () => {
    for (const bad of ["", "abc", "-5", "12.345", "100.01", "150", "1e2"]) {
      expect(() => parsePercentInput(bad), bad).toThrow(SaleMathError);
    }
  });
});

describe("resolveDiscount", () => {
  it("returns 0 for no discount", () => {
    expect(resolveDiscount(500, null)).toBe(0);
  });

  it("applies a fixed amount up to the base", () => {
    expect(resolveDiscount(500, { type: "AMOUNT", value: 50 })).toBe(50);
    expect(resolveDiscount(500, { type: "AMOUNT", value: 500 })).toBe(500);
    expect(() => resolveDiscount(500, { type: "AMOUNT", value: 501 })).toThrow(SaleMathError);
  });

  it("rounds percentages half-up", () => {
    expect(resolveDiscount(1, { type: "PERCENT", value: 5000 })).toBe(1); // 50% of 1 = 0.5 -> 1
    expect(resolveDiscount(7, { type: "PERCENT", value: 1250 })).toBe(1); // 0.875 -> 1
    expect(resolveDiscount(3, { type: "PERCENT", value: 1000 })).toBe(0); // 0.3 -> 0
    expect(resolveDiscount(300, { type: "PERCENT", value: 10000 })).toBe(300);
  });

  it("handles a zero base", () => {
    expect(resolveDiscount(0, { type: "PERCENT", value: 5000 })).toBe(0);
    expect(resolveDiscount(0, { type: "AMOUNT", value: 0 })).toBe(0);
    expect(() => resolveDiscount(0, { type: "AMOUNT", value: 1 })).toThrow(SaleMathError);
  });

  it("rejects negative and fractional values", () => {
    expect(() => resolveDiscount(100, { type: "AMOUNT", value: -1 })).toThrow(SaleMathError);
    expect(() => resolveDiscount(100, { type: "AMOUNT", value: 1.5 })).toThrow(SaleMathError);
    expect(() => resolveDiscount(100, { type: "PERCENT", value: 10001 })).toThrow(SaleMathError);
  });
});

describe("allocateProRata", () => {
  it("gives a one-unit discount over three equal lines to the first line", () => {
    expect(allocateProRata(1, [1, 1, 1])).toEqual([1, 0, 0]);
    expect(allocateProRata(2, [1, 1, 1])).toEqual([1, 1, 0]);
  });

  it("splits proportionally and sums exactly", () => {
    const shares = allocateProRata(100, [300, 200, 500]);
    expect(shares).toEqual([30, 20, 50]);
    const odd = allocateProRata(8, [3, 3, 3]); // 2.67 each: floors 2,2,2, two left over
    expect(odd.reduce((s, x) => s + x, 0)).toBe(8);
    expect(odd).toEqual([3, 3, 2]);
  });

  it("gives zero-base lines nothing", () => {
    expect(allocateProRata(5, [0, 10, 0])).toEqual([0, 5, 0]);
    expect(allocateProRata(0, [0, 0])).toEqual([0, 0]);
  });

  it("never gives a line more than its base", () => {
    for (let total = 0; total <= 17; total++) {
      const bases = [1, 2, 3, 0, 11];
      const shares = allocateProRata(total, bases);
      expect(shares.reduce((s, x) => s + x, 0)).toBe(total);
      shares.forEach((s, i) => expect(s).toBeLessThanOrEqual(bases[i]));
    }
  });

  it("rejects allocating more than the bases hold", () => {
    expect(() => allocateProRata(4, [1, 1, 1])).toThrow(SaleMathError);
  });
});

describe("computeSale", () => {
  it("prices a plain sale with no discounts", () => {
    const sale = computeSale(
      [
        { unitPrice: 300, qty: 2, discount: null },
        { unitPrice: 100, qty: 1, discount: null },
      ],
      null,
    );
    expect(sale.totalAmount).toBe(700);
    expect(sale.lines.map((l) => l.lineTotal)).toEqual([600, 100]);
  });

  it("applies line discounts first, then splits the sale discount", () => {
    const sale = computeSale(
      [
        { unitPrice: 300, qty: 2, discount: { type: "AMOUNT", value: 100 } }, // 600 -> 500
        { unitPrice: 500, qty: 1, discount: { type: "PERCENT", value: 1000 } }, // 500 -> 450
      ],
      { type: "PERCENT", value: 1000 }, // 10% of 950 = 95
    );
    expect(sale.subtotal).toBe(950);
    expect(sale.saleDiscountAmount).toBe(95);
    expect(sale.lines.map((l) => l.saleDiscountShare)).toEqual([50, 45]);
    expect(sale.lines.map((l) => l.lineTotal)).toEqual([450, 405]);
    expect(sale.totalAmount).toBe(855);
  });

  it("allocates a one-unit sale discount over three one-unit lines", () => {
    const sale = computeSale(
      [1, 1, 1].map((p) => ({ unitPrice: p, qty: 1, discount: null })),
      { type: "AMOUNT", value: 1 },
    );
    expect(sale.lines.map((l) => l.lineTotal)).toEqual([0, 1, 1]);
    expect(sale.totalAmount).toBe(2);
  });

  it("allows a 100% discount (free sale)", () => {
    const sale = computeSale([{ unitPrice: 200, qty: 3, discount: null }], { type: "PERCENT", value: 10000 });
    expect(sale.totalAmount).toBe(0);
  });

  it("handles all-free lines", () => {
    const free = [{ unitPrice: 0, qty: 2, discount: null }];
    expect(computeSale(free, { type: "PERCENT", value: 5000 }).totalAmount).toBe(0);
    expect(() => computeSale(free, { type: "AMOUNT", value: 1 })).toThrow(SaleMathError);
  });

  it("rejects bad lines", () => {
    expect(() => computeSale([], null)).toThrow(SaleMathError);
    expect(() => computeSale([{ unitPrice: 100, qty: 0, discount: null }], null)).toThrow(SaleMathError);
    expect(() => computeSale([{ unitPrice: 100, qty: 1.5, discount: null }], null)).toThrow(SaleMathError);
    expect(() => computeSale([{ unitPrice: -1, qty: 1, discount: null }], null)).toThrow(SaleMathError);
    expect(() =>
      computeSale([{ unitPrice: 100, qty: 1, discount: { type: "AMOUNT", value: 150 } }], null),
    ).toThrow(SaleMathError);
  });
});

describe("refundForReturn", () => {
  // Replays a sequence of returns the way the server will, carrying the
  // running counters forward.
  function replay(lineTotal: number, qty: number, returns: number[]) {
    let voidedQty = 0;
    let voidedAmount = 0;
    const refunds: number[] = [];
    for (const returnQty of returns) {
      const refund = refundForReturn({ lineTotal, qty, voidedQty, voidedAmount, returnQty });
      refunds.push(refund);
      voidedQty += returnQty;
      voidedAmount += refund;
    }
    return { refunds, voidedQty, voidedAmount };
  }

  it("never overpays over ten one-unit returns of a 6-value line", () => {
    const { refunds, voidedAmount } = replay(6, 10, Array(10).fill(1));
    refunds.forEach((r) => expect(r).toBeGreaterThanOrEqual(0));
    expect(voidedAmount).toBe(6); // exactly the line total, never more
    let running = 0;
    for (const r of refunds) {
      running += r;
      expect(running).toBeLessThanOrEqual(6);
    }
  });

  it("gives the same total however returns are split", () => {
    const singles = replay(1000, 3, [1, 1]);
    const double = replay(1000, 3, [2]);
    expect(singles.voidedAmount).toBe(double.voidedAmount);
  });

  it("refunds exactly the line total on a full return", () => {
    expect(replay(855, 7, [3, 1, 3]).voidedAmount).toBe(855);
    expect(replay(855, 7, [7]).voidedAmount).toBe(855);
  });

  it("refunds 0 on a free line", () => {
    expect(replay(0, 2, [1, 1]).refunds).toEqual([0, 0]);
  });

  it("rejects returning more than remains", () => {
    expect(() =>
      refundForReturn({ lineTotal: 600, qty: 2, voidedQty: 1, voidedAmount: 300, returnQty: 2 }),
    ).toThrow(SaleMathError);
    expect(() =>
      refundForReturn({ lineTotal: 600, qty: 2, voidedQty: 0, voidedAmount: 0, returnQty: 0 }),
    ).toThrow(SaleMathError);
  });

  it("detects counters written outside this module", () => {
    expect(() =>
      refundForReturn({ lineTotal: 600, qty: 2, voidedQty: 1, voidedAmount: 250, returnQty: 1 }),
    ).toThrow(/inconsistent/);
  });
});

describe("reporting helpers", () => {
  const base = { qty: 2, lineTotal: 180, unitCost: 50 };

  it("nets returns out of revenue and profit", () => {
    const line = { ...base, voidedQty: 1, voidedAmount: 90 };
    expect(lineCurrentRevenue(line)).toBe(90);
    expect(lineProfit(line)).toBe(90 - 50 * 1);
  });

  it("treats rows without the new columns as un-returned", () => {
    expect(lineCurrentRevenue(base)).toBe(180);
    expect(lineProfit(base)).toBe(180 - 100);
  });

  it("gives a free retained item with cost a negative profit", () => {
    expect(lineProfit({ qty: 1, lineTotal: 0, unitCost: 30 })).toBe(-30);
  });

  it("excludes lines with no known cost from profit", () => {
    const uncosted = { qty: 3, lineTotal: 900, unitCost: null };
    expect(lineProfit(uncosted)).toBeNull();
    expect(lineNeedsCostReview(uncosted)).toBe(true);
  });

  it("uses a reviewed cost without touching the snapshot", () => {
    const reviewed = { qty: 3, lineTotal: 900, unitCost: null, reviewedUnitCost: 100 };
    expect(effectiveUnitCost(reviewed)).toBe(100);
    expect(lineProfit(reviewed)).toBe(600);
    expect(lineNeedsCostReview(reviewed)).toBe(false);
    // the sale-time snapshot wins over a review value
    expect(effectiveUnitCost({ ...reviewed, unitCost: 80 })).toBe(80);
  });

  it("respects a deliberate exclusion and a confirmed zero cost", () => {
    const excluded = { qty: 1, lineTotal: 300, unitCost: null, costExcluded: true };
    expect(lineProfit(excluded)).toBeNull();
    expect(lineNeedsCostReview(excluded)).toBe(false);
    expect(lineProfit({ qty: 1, lineTotal: 300, unitCost: null, reviewedUnitCost: 0 })).toBe(300);
  });

  it("does not ask to review a fully returned line", () => {
    expect(lineNeedsCostReview({ qty: 2, lineTotal: 200, unitCost: null, voidedQty: 2, voidedAmount: 200 })).toBe(false);
  });

  it("reports margin as null at zero revenue", () => {
    expect(marginPct(0, -30)).toBeNull();
    expect(marginPct(200, 50)).toBe(25);
  });
});
