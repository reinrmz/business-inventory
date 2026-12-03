"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireBusinessContext, hashPassword, verifyPassword } from "@/lib/auth";
import { DEFAULT_AR_OVERDUE_DAYS, SUPPORTED_CURRENCIES } from "@/lib/settings";
import { isValidTimeZone } from "@/lib/timezone";
import {
  addPaymentMethod,
  PaymentError,
  renamePaymentMethod,
  setPaymentMethodActive,
} from "@/lib/payments";

export type SettingsResult = { error?: string; ok?: boolean };

export async function saveSettings(formData: FormData): Promise<SettingsResult> {
  const { businessId } = await requireBusinessContext();

  const currency = String(formData.get("currency") ?? "PHP");
  const goalMinRaw = String(formData.get("reinvestmentGoalMin") ?? "").trim();
  const goalMaxRaw = String(formData.get("reinvestmentGoalMax") ?? "").trim();
  const lowStockRaw = String(formData.get("lowStockThreshold") ?? "").trim();
  const expiryDaysRaw = String(formData.get("expirySoonDays") ?? "").trim();
  const overdueDaysRaw = String(formData.get("arOverdueDays") ?? "").trim();

  if (!SUPPORTED_CURRENCIES.includes(currency)) {
    return { error: "Please choose a valid currency." };
  }

  const timezone = String(formData.get("timezone") ?? "");
  if (!isValidTimeZone(timezone)) {
    return { error: "Please choose a valid timezone." };
  }

  const goalMin = goalMinRaw === "" ? 0 : Number(goalMinRaw);
  const goalMax = goalMaxRaw === "" ? 0 : Number(goalMaxRaw);
  const lowStock = lowStockRaw === "" ? 3 : Number(lowStockRaw);
  const expiryDays = expiryDaysRaw === "" ? 7 : Number(expiryDaysRaw);
  const overdueDays = overdueDaysRaw === "" ? DEFAULT_AR_OVERDUE_DAYS : Number(overdueDaysRaw);
  if (!Number.isSafeInteger(overdueDays) || overdueDays < 1) {
    return { error: "Overdue after must be a whole number of days, 1 or more." };
  }

  if ([goalMin, goalMax, lowStock, expiryDays].some((n) => !Number.isFinite(n) || n < 0)) {
    return { error: "Numeric values must be zero or greater." };
  }
  if (goalMax > 0 && goalMin > goalMax) {
    return { error: "Goal minimum cannot exceed the maximum." };
  }
  if (lowStock < 0 || expiryDays < 0) {
    return { error: "Thresholds cannot be negative." };
  }

  await prisma.$transaction([
    prisma.setting.upsert({
      where: { businessId_key: { businessId, key: "currency" } },
      create: { businessId, key: "currency", value: currency },
      update: { value: currency },
    }),
    prisma.setting.upsert({
      where: { businessId_key: { businessId, key: "reinvestment_goal_min" } },
      create: { businessId, key: "reinvestment_goal_min", value: String(goalMin) },
      update: { value: String(goalMin) },
    }),
    prisma.setting.upsert({
      where: { businessId_key: { businessId, key: "reinvestment_goal_max" } },
      create: { businessId, key: "reinvestment_goal_max", value: String(goalMax) },
      update: { value: String(goalMax) },
    }),
    prisma.setting.upsert({
      where: { businessId_key: { businessId, key: "low_stock_threshold" } },
      create: { businessId, key: "low_stock_threshold", value: String(lowStock) },
      update: { value: String(lowStock) },
    }),
    prisma.setting.upsert({
      where: { businessId_key: { businessId, key: "expiry_soon_days" } },
      create: { businessId, key: "expiry_soon_days", value: String(expiryDays) },
      update: { value: String(expiryDays) },
    }),
    prisma.setting.upsert({
      where: { businessId_key: { businessId, key: "ar_overdue_days" } },
      create: { businessId, key: "ar_overdue_days", value: String(overdueDays) },
      update: { value: String(overdueDays) },
    }),
    prisma.setting.upsert({
      where: { businessId_key: { businessId, key: "timezone" } },
      create: { businessId, key: "timezone", value: timezone },
      update: { value: timezone },
    }),
  ]);

  revalidatePath("/settings");
  revalidatePath("/inventory");
  revalidatePath("/sales");
  revalidatePath("/");
  return { ok: true };
}

async function runMethodAction(fn: (businessId: number) => Promise<void>): Promise<SettingsResult> {
  const { businessId } = await requireBusinessContext();
  try {
    await fn(businessId);
  } catch (e) {
    if (e instanceof PaymentError) return { error: e.message };
    throw e;
  }
  revalidatePath("/settings");
  revalidatePath("/sales");
  revalidatePath("/");
  return { ok: true };
}

export async function addMethod(name: string): Promise<SettingsResult> {
  return runMethodAction((businessId) => addPaymentMethod(businessId, name));
}

export async function renameMethod(methodId: number, name: string): Promise<SettingsResult> {
  return runMethodAction((businessId) => renamePaymentMethod(businessId, methodId, name));
}

export async function setMethodActive(methodId: number, active: boolean): Promise<SettingsResult> {
  return runMethodAction((businessId) => setPaymentMethodActive(businessId, methodId, active));
}

export async function changePassword(formData: FormData): Promise<SettingsResult> {
  const { user } = await requireBusinessContext();

  const currentPassword = String(formData.get("currentPassword") ?? "");
  const newPassword = String(formData.get("newPassword") ?? "");
  const confirmPassword = String(formData.get("confirmPassword") ?? "");

  if (!currentPassword || !newPassword || !confirmPassword) {
    return { error: "All fields are required." };
  }
  if (newPassword.length < 8) {
    return { error: "New password must be at least 8 characters." };
  }
  if (newPassword !== confirmPassword) {
    return { error: "New password and confirmation do not match." };
  }

  const valid = await verifyPassword(currentPassword, user.passwordHash);
  if (!valid) {
    return { error: "Current password is incorrect." };
  }

  const passwordHash = await hashPassword(newPassword);
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash } });

  return { ok: true };
}
