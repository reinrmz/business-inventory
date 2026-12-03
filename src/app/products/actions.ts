"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireBusinessContext } from "@/lib/auth";
import { assertUnderDemoCap } from "@/lib/demo-limits";
import { findSimilarProducts, normalizeName, type SimilarProduct } from "@/lib/product-names";

export type ProductFormResult =
  | { ok: true }
  | { error: string }
  | { warning: { name: string; matches: SimilarProduct[] } };

// IDs picked from a dropdown arrive from the form, so each one is checked
// against the caller's business - otherwise a crafted request could attach a
// product to another business's category, or a variant to another business's
// attribute value (the FK alone only proves the row exists). A product's
// categoryId is checked inline in createProduct / updateProduct. An
// attribute value must belong to this business AND to its attribute.
// Not exported: every export of a "use server" file becomes a callable action.
async function assertAttributeValueOwned(businessId: number, attributeId: number, attributeValueId: number) {
  const value = await prisma.attributeValue.findFirst({
    where: { id: attributeValueId, businessId, attributeId },
  });
  if (!value) {
    throw new Error("Attribute value not found.");
  }
}

// Near-duplicate names (CLAUDE.md section 11, decision 8): before writing,
// the action returns a warning listing look-alike products of THIS business
// (active and retired). The form shows it and, if the owner confirms,
// resubmits with `confirmedName` equal to the same name - only then is the
// check skipped. Advisory: it never blocks a confirmed name.
async function similarProductsFor(businessId: number, name: string, excludeId?: number) {
  const products = await prisma.product.findMany({
    where: { businessId },
    select: { id: true, name: true, active: true },
  });
  return findSimilarProducts(name, products, excludeId);
}

function nameConfirmed(formData: FormData, name: string) {
  return String(formData.get("confirmedName") ?? "").trim() === name;
}

export async function createProduct(formData: FormData): Promise<ProductFormResult> {
  const { businessId } = await requireBusinessContext();

  const name = String(formData.get("name") ?? "").trim();
  const categoryId = Number(formData.get("categoryId"));
  const notes = String(formData.get("notes") ?? "").trim() || null;

  if (!name || !categoryId) {
    return { error: "Name and category are required." };
  }
  const category = await prisma.category.findFirst({ where: { id: categoryId, businessId } });
  if (!category) {
    return { error: "Category not found. Reload the page and try again." };
  }

  if (!nameConfirmed(formData, name)) {
    const matches = await similarProductsFor(businessId, name);
    if (matches.length > 0) return { warning: { name, matches } };
  }

  try {
    await assertUnderDemoCap(businessId, "product");
  } catch (e) {
    return { error: (e as Error).message };
  }

  await prisma.product.create({
    data: { businessId, name, categoryId, notes },
  });

  revalidatePath("/products");
  return { ok: true };
}

export async function updateProduct(formData: FormData): Promise<ProductFormResult> {
  const { businessId } = await requireBusinessContext();

  const id = Number(formData.get("id"));
  const name = String(formData.get("name") ?? "").trim();
  const categoryId = Number(formData.get("categoryId"));

  if (!id || !name || !categoryId) {
    return { error: "Name and category are required." };
  }

  const existing = await prisma.product.findFirst({ where: { id, businessId } });
  if (!existing) {
    return { error: "Product not found. Reload the page." };
  }
  const category = await prisma.category.findFirst({ where: { id: categoryId, businessId } });
  if (!category) {
    return { error: "Category not found. Reload the page and try again." };
  }

  // Only a real rename is checked - changing just the category or the
  // capitalisation of the same name never warns.
  const renamed = normalizeName(name) !== normalizeName(existing.name);
  if (renamed && !nameConfirmed(formData, name)) {
    const matches = await similarProductsFor(businessId, name, id);
    if (matches.length > 0) return { warning: { name, matches } };
  }

  // Notes aren't edited inline, so they're only written when the form sends them.
  const notes = formData.has("notes") ? String(formData.get("notes") ?? "").trim() || null : undefined;
  await prisma.product.update({
    where: { id },
    data: { name, categoryId, ...(notes !== undefined ? { notes } : {}) },
  });

  revalidatePath("/products");
  return { ok: true };
}

// Soft-delete: keeps historical sale links intact (CLAUDE.md section 2/4).
export async function setProductActive(formData: FormData) {
  const { businessId } = await requireBusinessContext();

  const id = Number(formData.get("id"));
  const active = formData.get("active") === "true";

  const existing = await prisma.product.findFirst({ where: { id, businessId } });
  if (!existing) {
    throw new Error("Product not found.");
  }

  await prisma.product.update({
    where: { id },
    data: { active },
  });

  revalidatePath("/products");
}

export async function createCategory(formData: FormData) {
  const { businessId } = await requireBusinessContext();

  const name = String(formData.get("name") ?? "").trim();
  if (!name) {
    throw new Error("Category name is required.");
  }

  await assertUnderDemoCap(businessId, "category");

  await prisma.category.create({ data: { businessId, name } });

  revalidatePath("/products");
}

export async function createAttribute(formData: FormData) {
  const { businessId } = await requireBusinessContext();

  const name = String(formData.get("name") ?? "").trim();
  const unit = String(formData.get("unit") ?? "").trim() || null;
  if (!name) {
    throw new Error("Attribute name is required.");
  }

  await assertUnderDemoCap(businessId, "attribute");

  await prisma.attribute.create({ data: { businessId, name, unit } });

  revalidatePath("/products");
  revalidatePath("/settings");
}

// Renames an attribute and/or changes its unit label (e.g. "ML" -> "L") -
// this is the "define your own measurement" hook: unit is free text, not an
// enum, so any business's dimension (size, length, weight...) fits without a
// schema change (CLAUDE.md section 3).
export async function updateAttribute(formData: FormData) {
  const { businessId } = await requireBusinessContext();

  const id = Number(formData.get("id"));
  const name = String(formData.get("name") ?? "").trim();
  const unit = String(formData.get("unit") ?? "").trim() || null;

  if (!id || !name) {
    throw new Error("Attribute name is required.");
  }

  const existing = await prisma.attribute.findFirst({ where: { id, businessId } });
  if (!existing) {
    throw new Error("Attribute not found.");
  }

  await prisma.attribute.update({ where: { id }, data: { name, unit } });

  revalidatePath("/products");
  revalidatePath("/settings");
}

// Attributes already in use by a variant can't be deleted - that would
// silently strip a dimension off existing SKUs. Rename instead.
export async function deleteAttribute(formData: FormData) {
  const { businessId } = await requireBusinessContext();

  const id = Number(formData.get("id"));
  if (!id) {
    throw new Error("Valid attribute is required.");
  }

  const existing = await prisma.attribute.findFirst({ where: { id, businessId } });
  if (!existing) {
    throw new Error("Attribute not found.");
  }

  const inUse = await prisma.variantAttribute.findFirst({
    where: { attributeValue: { attributeId: id } },
  });
  if (inUse) {
    throw new Error("Can't delete an attribute that's used by existing variants. Rename it instead.");
  }

  await prisma.$transaction([
    prisma.attributeValue.deleteMany({ where: { attributeId: id } }),
    prisma.attribute.delete({ where: { id } }),
  ]);

  revalidatePath("/products");
  revalidatePath("/settings");
}

export async function createAttributeValue(formData: FormData) {
  const { businessId } = await requireBusinessContext();

  const attributeId = Number(formData.get("attributeId"));
  const value = String(formData.get("value") ?? "").trim();
  if (!attributeId || !value) {
    throw new Error("Value is required.");
  }

  const attribute = await prisma.attribute.findFirst({ where: { id: attributeId, businessId } });
  if (!attribute) {
    throw new Error("Attribute not found.");
  }

  await assertUnderDemoCap(businessId, "attributeValue");

  const maxSort = await prisma.attributeValue.aggregate({
    where: { attributeId },
    _max: { sortOrder: true },
  });

  await prisma.attributeValue.create({
    data: { businessId, attributeId, value, sortOrder: (maxSort._max.sortOrder ?? -1) + 1 },
  });

  revalidatePath("/products");
  revalidatePath("/settings");
}

export async function updateAttributeValue(formData: FormData) {
  const { businessId } = await requireBusinessContext();

  const id = Number(formData.get("id"));
  const value = String(formData.get("value") ?? "").trim();
  if (!id || !value) {
    throw new Error("Value is required.");
  }

  const existing = await prisma.attributeValue.findFirst({ where: { id, businessId } });
  if (!existing) {
    throw new Error("Attribute value not found.");
  }

  await prisma.attributeValue.update({ where: { id }, data: { value } });

  revalidatePath("/products");
  revalidatePath("/settings");
}

// Values already in use by a variant can't be deleted - same reasoning as
// deleteAttribute.
export async function deleteAttributeValue(formData: FormData) {
  const { businessId } = await requireBusinessContext();

  const id = Number(formData.get("id"));
  if (!id) {
    throw new Error("Valid attribute value is required.");
  }

  const existing = await prisma.attributeValue.findFirst({ where: { id, businessId } });
  if (!existing) {
    throw new Error("Attribute value not found.");
  }

  const inUse = await prisma.variantAttribute.findFirst({ where: { attributeValueId: id } });
  if (inUse) {
    throw new Error("Can't delete a value that's used by existing variants.");
  }

  await prisma.attributeValue.delete({ where: { id } });

  revalidatePath("/products");
  revalidatePath("/settings");
}

// Moves a value up or down in display order (swaps sortOrder with its
// neighbor). Order affects how values list in the variant-attribute dropdown.
export async function reorderAttributeValue(formData: FormData) {
  const { businessId } = await requireBusinessContext();

  const id = Number(formData.get("id"));
  const direction = String(formData.get("direction") ?? "");
  if (!id || (direction !== "up" && direction !== "down")) {
    throw new Error("Valid value and direction are required.");
  }

  const current = await prisma.attributeValue.findFirst({ where: { id, businessId } });
  if (!current) {
    throw new Error("Attribute value not found.");
  }

  const siblings = await prisma.attributeValue.findMany({
    where: { attributeId: current.attributeId },
    orderBy: { sortOrder: "asc" },
  });
  const index = siblings.findIndex((s) => s.id === id);
  const swapIndex = direction === "up" ? index - 1 : index + 1;
  if (swapIndex < 0 || swapIndex >= siblings.length) return;

  const neighbor = siblings[swapIndex];

  await prisma.$transaction([
    prisma.attributeValue.update({ where: { id: current.id }, data: { sortOrder: neighbor.sortOrder } }),
    prisma.attributeValue.update({ where: { id: neighbor.id }, data: { sortOrder: current.sortOrder } }),
  ]);

  revalidatePath("/products");
  revalidatePath("/settings");
}

// Creates a variant (sellable SKU) for a product, along with any brand-new
// attribute values typed inline (e.g. a new Size not seen before) - see
// CLAUDE.md section 4 on variant_attribute. Existing attribute dimensions are
// optional per variant: a business may leave one blank for a given SKU.
export async function createVariant(formData: FormData) {
  const { businessId } = await requireBusinessContext();

  const productId = Number(formData.get("productId"));
  const sku = String(formData.get("sku") ?? "").trim() || null;
  const price = Number(formData.get("price"));
  const costRaw = formData.get("cost");
  const cost = costRaw === null || costRaw === "" ? null : Number(costRaw);
  const stockQty = Number(formData.get("stockQty") ?? 0);
  const reorderRaw = formData.get("reorderLevel");
  const reorderLevel = reorderRaw === null || reorderRaw === "" ? null : Number(reorderRaw);

  if (!productId || Number.isNaN(price)) {
    throw new Error("Valid product and price are required.");
  }

  const product = await prisma.product.findFirst({ where: { id: productId, businessId } });
  if (!product) {
    throw new Error("Product not found.");
  }

  await assertUnderDemoCap(businessId, "variant");

  const attributes = await prisma.attribute.findMany({ where: { businessId } });

  // For each business attribute, the form submits either
  // `attrValue_<attributeId>` (an existing AttributeValue id) or
  // `attrNew_<attributeId>` (free text for a brand-new value).
  const attributeValueIds: number[] = [];
  for (const attr of attributes) {
    const existingId = formData.get(`attrValue_${attr.id}`);
    const newValue = String(formData.get(`attrNew_${attr.id}`) ?? "").trim();

    if (newValue) {
      await assertUnderDemoCap(businessId, "attributeValue");
      const created = await prisma.attributeValue.create({
        data: { businessId, attributeId: attr.id, value: newValue },
      });
      attributeValueIds.push(created.id);
    } else if (existingId && String(existingId).length > 0) {
      await assertAttributeValueOwned(businessId, attr.id, Number(existingId));
      attributeValueIds.push(Number(existingId));
    }
  }

  await prisma.$transaction(async (tx) => {
    const variant = await tx.variant.create({
      data: { businessId, productId, sku, price, cost, stockQty, reorderLevel },
    });

    if (attributeValueIds.length > 0) {
      await tx.variantAttribute.createMany({
        data: attributeValueIds.map((attributeValueId) => ({
          businessId,
          variantId: variant.id,
          attributeValueId,
        })),
      });
    }

    if (stockQty !== 0) {
      await tx.stockAdjustment.create({
        data: { businessId, variantId: variant.id, delta: stockQty, reason: "initial" },
      });
    }
  });

  revalidatePath("/products");
  revalidatePath("/inventory");
}

// Edits a variant's SKU and attribute values only - price/cost/stock stay
// editable from the Inventory page (CLAUDE.md section 2: editable pricing &
// stock lives there). Re-links attributes from scratch each save, same
// new-value-inline support as createVariant.
export async function updateVariant(formData: FormData) {
  const { businessId } = await requireBusinessContext();

  const variantId = Number(formData.get("variantId"));
  const sku = String(formData.get("sku") ?? "").trim() || null;

  if (!variantId) {
    throw new Error("Valid variant is required.");
  }

  const variant = await prisma.variant.findFirst({ where: { id: variantId, businessId } });
  if (!variant) {
    throw new Error("Variant not found.");
  }

  const attributes = await prisma.attribute.findMany({ where: { businessId } });

  const attributeValueIds: number[] = [];
  for (const attr of attributes) {
    const existingId = formData.get(`attrValue_${attr.id}`);
    const newValue = String(formData.get(`attrNew_${attr.id}`) ?? "").trim();

    if (newValue) {
      await assertUnderDemoCap(businessId, "attributeValue");
      const created = await prisma.attributeValue.create({
        data: { businessId, attributeId: attr.id, value: newValue },
      });
      attributeValueIds.push(created.id);
    } else if (existingId && String(existingId).length > 0) {
      await assertAttributeValueOwned(businessId, attr.id, Number(existingId));
      attributeValueIds.push(Number(existingId));
    }
  }

  await prisma.$transaction(async (tx) => {
    await tx.variant.update({ where: { id: variantId }, data: { sku } });
    await tx.variantAttribute.deleteMany({ where: { variantId } });
    if (attributeValueIds.length > 0) {
      await tx.variantAttribute.createMany({
        data: attributeValueIds.map((attributeValueId) => ({
          businessId,
          variantId,
          attributeValueId,
        })),
      });
    }
  });

  revalidatePath("/products");
  revalidatePath("/inventory");
}

// Soft-delete, mirrors setProductActive: keeps historical sale_item links
// intact for a retired SKU (CLAUDE.md section 2/4).
export async function setVariantActive(formData: FormData) {
  const { businessId } = await requireBusinessContext();

  const variantId = Number(formData.get("variantId"));
  const active = formData.get("active") === "true";

  const variant = await prisma.variant.findFirst({ where: { id: variantId, businessId } });
  if (!variant) {
    throw new Error("Variant not found.");
  }

  await prisma.variant.update({ where: { id: variantId }, data: { active } });

  revalidatePath("/products");
  revalidatePath("/inventory");
}
