import { prisma } from "./prisma";
import { DEFAULT_TIMEZONE, isValidTimeZone } from "./timezone";

// Central place for the per-business Setting keys the app reads, with their
// defaults. Settings are stored as string k/v rows (see CLAUDE.md section 4);
// this module maps them to typed values so callers don't re-parse everywhere.

export const DEFAULT_LOW_STOCK_THRESHOLD = 3;
export const DEFAULT_EXPIRY_SOON_DAYS = 7;
export const DEFAULT_AR_OVERDUE_DAYS = 90;

export const SUPPORTED_CURRENCIES = ["PHP", "USD", "EUR", "GBP"];

export type BusinessSettings = {
  currency: string;
  reinvestmentGoalMin: number;
  reinvestmentGoalMax: number;
  lowStockThreshold: number;
  expirySoonDays: number;
  /** An unpaid sale is overdue at this many calendar days old (section 11, decision 5). */
  arOverdueDays: number;
  /** IANA zone every date boundary uses (CLAUDE.md section 11, decision 6). */
  timezone: string;
};

function toInt(value: string | undefined, fallback: number) {
  if (value === undefined) return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function resolveTimezone(value: string | undefined) {
  return value && isValidTimeZone(value) ? value : DEFAULT_TIMEZONE;
}

/** Just the business timezone, for pages that need nothing else. */
export async function getBusinessTimezone(businessId: number): Promise<string> {
  const row = await prisma.setting.findUnique({ where: { businessId_key: { businessId, key: "timezone" } } });
  return resolveTimezone(row?.value);
}

// One query, all settings resolved to typed values with defaults applied.
export async function getSettings(businessId: number): Promise<BusinessSettings> {
  const rows = await prisma.setting.findMany({ where: { businessId } });
  const map = new Map(rows.map((r) => [r.key, r.value]));

  return {
    currency: map.get("currency") ?? "PHP",
    reinvestmentGoalMin: toInt(map.get("reinvestment_goal_min"), 0),
    reinvestmentGoalMax: toInt(map.get("reinvestment_goal_max"), 0),
    lowStockThreshold: toInt(map.get("low_stock_threshold"), DEFAULT_LOW_STOCK_THRESHOLD),
    expirySoonDays: toInt(map.get("expiry_soon_days"), DEFAULT_EXPIRY_SOON_DAYS),
    arOverdueDays: Math.max(1, toInt(map.get("ar_overdue_days"), DEFAULT_AR_OVERDUE_DAYS)),
    timezone: resolveTimezone(map.get("timezone")),
  };
}
