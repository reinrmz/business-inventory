"use server";

import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import {
  hashPassword,
  verifyPassword,
  createSession,
  destroySession,
  setActiveBusiness,
  getCurrentUser,
} from "@/lib/auth";
import { defaultPaymentMethodsCreate } from "@/lib/business-setup";
import { DEFAULT_TIMEZONE, isValidTimeZone } from "@/lib/timezone";

const DEMO_EMAIL = "demo@vessel.app";
const SUPPORTED_CURRENCIES = ["PHP", "USD", "EUR", "GBP"];

// Settings a new business starts with. The timezone comes from the owner's
// browser (BrowserTimezoneInput); anything missing or invalid falls back to
// the default, changeable later in Settings.
function initialSettings(currency: string, formData: FormData) {
  const submitted = String(formData.get("timezone") ?? "");
  const timezone = isValidTimeZone(submitted) ? submitted : DEFAULT_TIMEZONE;
  return [
    { key: "currency", value: currency },
    { key: "timezone", value: timezone },
  ];
}

export async function signup(formData: FormData): Promise<{ error: string } | void> {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  const name = String(formData.get("name") ?? "").trim() || null;
  const businessName = String(formData.get("businessName") ?? "").trim();
  const currency = String(formData.get("currency") ?? "PHP");

  if (!email || !password || !businessName) {
    return { error: "Email, password, and business name are required." };
  }
  if (!SUPPORTED_CURRENCIES.includes(currency)) {
    return { error: "Please choose a valid currency." };
  }

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    return { error: "An account with that email already exists." };
  }

  const passwordHash = await hashPassword(password);

  // One transaction: a failure partway through must not leave a user
  // without a business, or a business without its settings/payment methods.
  await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: { email, passwordHash, name },
      // status defaults to PENDING - see CLAUDE.md section 9
    });

    await tx.business.create({
      data: {
        name: businessName, // status defaults to PENDING
        memberships: { create: { userId: user.id } },
        settings: { create: initialSettings(currency, formData) },
        paymentMethods: defaultPaymentMethodsCreate(),
      },
    });
  });

  redirect("/pending-approval?reason=pending");
}

export async function login(formData: FormData): Promise<{ error: string } | void> {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");

  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    return { error: "Invalid email or password." };
  }

  await createSession(user.id);

  if (user.status !== "APPROVED") {
    redirect(`/pending-approval?reason=${user.status.toLowerCase()}`);
  }

  // Default to the user's first membership so they land somewhere useful.
  const membership = await prisma.membership.findFirst({
    where: { userId: user.id },
    orderBy: { createdAt: "asc" },
  });
  if (membership) {
    await setActiveBusiness(membership.businessId);
  }

  redirect("/");
}

export async function loginAsDemo() {
  const demoUser = await prisma.user.findUnique({ where: { email: DEMO_EMAIL } });
  if (!demoUser) {
    throw new Error("Demo account isn't set up yet.");
  }

  await createSession(demoUser.id);

  const membership = await prisma.membership.findFirst({ where: { userId: demoUser.id } });
  if (membership) {
    await setActiveBusiness(membership.businessId);
  }

  redirect("/");
}

export async function logout() {
  await destroySession();
  redirect("/login");
}

export async function createBusiness(formData: FormData) {
  const { user } = await getCurrentUser();
  if (!user) {
    redirect("/login");
  }

  const name = String(formData.get("name") ?? "").trim();
  const currency = String(formData.get("currency") ?? "PHP");
  if (!name) {
    throw new Error("Business name is required.");
  }
  if (!SUPPORTED_CURRENCIES.includes(currency)) {
    throw new Error("Please choose a valid currency.");
  }

  // Single nested create = one atomic write (business + membership +
  // currency setting + default payment methods).
  await prisma.business.create({
    data: {
      name,
      memberships: { create: { userId: user.id } },
      settings: { create: initialSettings(currency, formData) },
      paymentMethods: defaultPaymentMethodsCreate(),
    },
  });

  redirect("/pending-approval?reason=pending");
}

export async function switchBusiness(formData: FormData) {
  const { user } = await getCurrentUser();
  if (!user) {
    redirect("/login");
  }

  const businessId = Number(formData.get("businessId"));
  const membership = await prisma.membership.findUnique({
    where: { userId_businessId: { userId: user.id, businessId } },
  });
  if (!membership) {
    throw new Error("You don't belong to that business.");
  }

  await setActiveBusiness(businessId);
  redirect("/");
}
