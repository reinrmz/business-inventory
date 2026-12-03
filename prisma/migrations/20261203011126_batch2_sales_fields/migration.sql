-- CreateTable
CREATE TABLE "SaleItemVoid" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "businessId" INTEGER NOT NULL,
    "saleItemId" INTEGER NOT NULL,
    "qty" INTEGER NOT NULL,
    "amount" INTEGER NOT NULL,
    "restocked" BOOLEAN NOT NULL,
    "reason" TEXT,
    "requestId" TEXT NOT NULL,
    "stockAdjustmentId" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SaleItemVoid_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SaleItemVoid_saleItemId_fkey" FOREIGN KEY ("saleItemId") REFERENCES "SaleItem" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SaleItemVoid_stockAdjustmentId_fkey" FOREIGN KEY ("stockAdjustmentId") REFERENCES "StockAdjustment" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "PaymentMethod" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "businessId" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "PaymentMethod_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Sale" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "businessId" INTEGER NOT NULL,
    "soldAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "customer" TEXT,
    "totalAmount" INTEGER NOT NULL,
    "note" TEXT,
    "discountType" TEXT,
    "discountInput" INTEGER,
    "discountAmount" INTEGER NOT NULL DEFAULT 0,
    "paidAt" DATETIME,
    "paymentMethodId" INTEGER,
    "isOpeningBalance" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "Sale_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Sale_paymentMethodId_fkey" FOREIGN KEY ("paymentMethodId") REFERENCES "PaymentMethod" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Sale" ("businessId", "customer", "id", "note", "soldAt", "totalAmount") SELECT "businessId", "customer", "id", "note", "soldAt", "totalAmount" FROM "Sale";
DROP TABLE "Sale";
ALTER TABLE "new_Sale" RENAME TO "Sale";
CREATE TABLE "new_SaleItem" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "businessId" INTEGER NOT NULL,
    "saleId" INTEGER NOT NULL,
    "variantId" INTEGER NOT NULL,
    "qty" INTEGER NOT NULL,
    "unitPrice" INTEGER NOT NULL,
    "unitCost" INTEGER,
    "lineTotal" INTEGER NOT NULL,
    "lineDiscountType" TEXT,
    "lineDiscountInput" INTEGER,
    "lineDiscountAmount" INTEGER NOT NULL DEFAULT 0,
    "saleDiscountShare" INTEGER NOT NULL DEFAULT 0,
    "voidedQty" INTEGER NOT NULL DEFAULT 0,
    "voidedAmount" INTEGER NOT NULL DEFAULT 0,
    "reviewedUnitCost" INTEGER,
    "costReviewedAt" DATETIME,
    "costExcluded" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "SaleItem_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SaleItem_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "Sale" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SaleItem_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "Variant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_SaleItem" ("businessId", "id", "lineTotal", "qty", "saleId", "unitCost", "unitPrice", "variantId") SELECT "businessId", "id", "lineTotal", "qty", "saleId", "unitCost", "unitPrice", "variantId" FROM "SaleItem";
DROP TABLE "SaleItem";
ALTER TABLE "new_SaleItem" RENAME TO "SaleItem";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE UNIQUE INDEX "SaleItemVoid_requestId_key" ON "SaleItemVoid"("requestId");

-- CreateIndex
CREATE UNIQUE INDEX "SaleItemVoid_stockAdjustmentId_key" ON "SaleItemVoid"("stockAdjustmentId");


-- ---------------------------------------------------------------------------
-- Backfill (CLAUDE.md section 11). Runs once, at migration time, so it only
-- touches rows that existed before batch 2 - apply during a write pause.

-- Every sale that exists now was paid in full (client-confirmed 2026-12-03).
-- The method was never recorded, so it stays null ("Unknown (legacy)").
-- Copying soldAt verbatim keeps the datetime text format consistent per row.
UPDATE "Sale" SET "paidAt" = "soldAt" WHERE "paidAt" IS NULL;

-- Flag the Excel opening-balance sale by the exact note prisma/seed.ts writes.
UPDATE "Sale" SET "isOpeningBalance" = 1
WHERE "note" = 'Opening balance (migrated from SALES AND INVENTORY.xlsx)';

-- Default payment methods for every existing business.
INSERT INTO "PaymentMethod" ("businessId", "name", "active", "sortOrder")
SELECT b."id", m."name", 1, m."sortOrder"
FROM "Business" b
CROSS JOIN (
    SELECT 'Cash' AS "name", 0 AS "sortOrder"
    UNION ALL SELECT 'GCash', 1
    UNION ALL SELECT 'Bank', 2
    UNION ALL SELECT 'QRPh', 3
) m;
