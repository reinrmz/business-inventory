# Inventory & Sales System

Central plan doc. A **generic** small-business inventory + sales web app. First
deployment is a perfume decanting/reselling business (migrating off
`SALES AND INVENTORY.xlsx`), but the data model is domain-agnostic — perfume is
just one dataset in a model that fits any small retail/inventory business.

Status: **core screens + multi-tenant auth built and working locally**
(Products, Inventory, Sales, Dashboard, login/signup, admin approval, demo
account). Not yet done: Turso/Vercel deploy.

---

## 1. Product Goals

- **Generic, flexible core** — not hardcoded to perfume. Any business defines its
  own product categories and variant dimensions (size, color, concentration,
  flavor, etc.) without schema changes.
- **Easy inventory upkeep** — client can add / remove / edit products, prices,
  stock any time via simple web UI.
- **Sales tracking** — per-transaction log, auto-decrement stock, cost/profit,
  history.
- **Edits never rewrite the past** — changing a price/cost/stock today does not
  alter any already-recorded sale.

Currency configurable (first client: PHP ₱). Reinvestment goal setting
(first client: ₱15,000–20,000).

---

## 2. Core Feature List

1. **Product management (CRUD)** — client adds/removes/edits products anytime.
   Soft-delete via `active` flag so historical sales keep their product link.
2. **Editable pricing & stock** — price, cost, and stock on each SKU are editable
   anytime. Edits are **forward-only**: past sales are frozen (see §3, snapshots).
3. **Flexible variant dimensions** — each product can have variants along
   arbitrary attributes (size, concentration, …) defined per business, no schema
   change needed.
4. **Sales entry** — record a transaction (one or many line items), auto-decrement
   stock in one atomic operation.
5. **Cost & profit** — track unit cost; dashboard shows revenue, profit, stock
   value, progress vs goal.
6. **Price history** — every price/cost change is recorded with a timestamp.
7. **Stock audit trail** — non-sale stock changes (restock/correction) logged.
8. **Low-stock alerts** — optional per-SKU reorder level.

---

## 3. Design Principles

- **Generic first**: perfume specifics live in *data* (categories, attributes),
  not in the schema. Reusable for any business.
- **Forward-only edits**: `variant` holds current price/cost/stock (editable).
  `sale_item` snapshots price+cost at sale time → past sales never change.
  `price_history` additionally records the change timeline.
- **Normalized rows, not a matrix**: adding a product/attribute is a data insert,
  never a schema change (the Excel used columns per size — brittle).

---

## 4. Data Model (generic) — 11 tables

Core chain: `category` → `product` → `variant` (sellable SKU). A variant's
dimensions are described by flexible `attribute` / `variant_attribute` rows, so
any business defines its own axes. Sales are transactions that deduct stock.

### `category`
Arbitrary product grouping (replaces perfume-specific "product line").
- `id`
- `name` — e.g. "Main Decants", "Oil Concentration", or any business's categories
- `active` (bool)

### `attribute` — a dimension a business tracks
- `id`
- `name` — e.g. "Size", "Concentration", "Color"
- `unit` — nullable (e.g. "ML", "%")

### `attribute_value` — allowed values for an attribute
- `id`
- `attribute_id` → attribute
- `value` — e.g. "50 ML", "25", "Red"
- `sort_order`

### `product`
- `id`
- `category_id` → category
- `name`
- `active` (bool)  ← soft-delete; keeps historical sale links intact
- `notes` (nullable)

### `variant` — sellable SKU (a product in a specific attribute combination)
- `id`
- `product_id` → product
- `sku` — nullable human/auto code
- `price` — current selling price (editable)
- `cost` — current unit cost (editable, nullable)
- `stock_qty` — current on-hand (editable)
- `reorder_level` — nullable (low-stock alert)
- `active` (bool)

### `variant_attribute` — links a variant to its attribute values
- `variant_id` → variant
- `attribute_value_id` → attribute_value
- (a variant = a unique set of these; e.g. Size=50 ML + Concentration=25)

### `price_history` — timeline of price/cost changes
- `id`
- `variant_id` → variant
- `price` , `cost`
- `changed_at` — datetime
- `changed_by` — nullable
- Written whenever a variant's price or cost is edited.

### `sale` — transaction header
- `id`
- `sold_at` — datetime (default now)
- `customer` — nullable
- `total_amount` — stored sum of items
- `note` — nullable

### `sale_item` — line in a sale (SNAPSHOT — the frozen past)
- `id`
- `sale_id` → sale
- `variant_id` → variant
- `qty`
- `unit_price` — captured at sale time (never changes when variant edited later)
- `unit_cost` — captured at sale time (profit at time of sale)
- `line_total` — qty × unit_price

On sale creation: insert sale + items **and decrement `variant.stock_qty`** in one
transaction. **Blocks** if qty requested > stock_qty (decided — see §6).

### `stock_adjustment` — audit trail for non-sale stock changes
- `id`, `variant_id`, `delta` (+/-), `reason` (enum: `restock`|`correction`|`initial`),
  `created_at`, `note`

### `setting` — k/v (per-deployment config)
- `key`, `value` — e.g. `currency=PHP`, `reinvestment_goal_min=15000`,
  `reinvestment_goal_max=20000`

### Derived (computed, not stored)
- Revenue = Σ `sale_item.line_total`
- Profit = Σ `(unit_price − unit_cost) × qty`
- Stock value = Σ `variant.stock_qty × price`
- Goal progress = revenue/profit vs `reinvestment_goal_*`

### How the two "history" mechanisms differ
- `sale_item` snapshot → guarantees a **past sale's** numbers never move.
- `price_history` → lets the client **see when prices changed** over time.
Both requested; they serve different questions.

---

## 5. First Dataset: Perfume Business (Excel decode)

The perfume business maps onto the generic model as **data**:

- Source: `C:\Users\Reinhard Ramirez BTG\Downloads\SALES AND INVENTORY.xlsx`.
  Two sheets (INVENTORY = on-hand, SALES = sold), matrix layout product × size.
- **Categories**: "Main Decants", "Oil Concentration".
- **Attributes**: `Size` (ML), `Concentration` (%).
- **Size values + default prices** (from Excel `qty*price` formulas):

  | Size | Price (₱) |
  |------|-----------|
  | 50 ML | 300 |
  | 30 ML | 200 |
  | 100 ML (type A) | 500 |
  | 100 ML (type B) | 450 |
  | Scraps | 200 |
  | 10 ML | 100 |
  | 10 ML (LP) | 80 |

  The two "100 ML" columns = **different bottle types** → two size values.
- **Main line**: 17 products × Size variants.
- **Oil line**: 5 products (Blooming Bouquet, Hawas Ice, Black Opium, SWYI, BDC),
  variants along Size + Concentration (20/25/30/35 %). **Own pricing scheme**,
  separate from the main-line size prices above (confirmed from `in PESO`
  formulas in both sheets, e.g. `INVENTORY!B29 =B28*220`):

  | Size | 20% | 25% | 30% | 35% |
  |------|-----|-----|-----|-----|
  | 50 ML | ₱220 | ₱270 | ₱300 | ₱350 |
  | 10 ML | *(blank — no price set)* | ₱100 | ₱135 | ₱175 |

  10 ML / 20% has no formula anywhere in the workbook — price is unset;
  client sets it manually in the Inventory screen after import.
- `in Pcs` / `in PESO` rows = derived rollups (not stored). `GOAL` → `setting`.
  `COSTS` row empty → cost now tracked per variant.

### Migration script (Python + openpyxl, available)
1. Seed `setting` (currency, goal), `category` rows, `attribute` + `attribute_value`
   rows (sizes with default prices, concentrations).
2. Main table rows 2–18 → products (Main); non-empty cells → variants with
   `stock_qty` from INVENTORY, `price` = size default, `variant_attribute`=size.
3. Oil sub-tables → products (Oil); cells → variants with Size + Concentration.
4. SALES-sheet totals → one **opening balance** `sale` (dated at import time),
   one `sale_item` per non-empty cell (`qty` from SALES sheet, `unit_price` =
   size default, `unit_cost` = null — no historical cost data exists).
5. Skip `in Pcs`/`in PESO`/`GOAL`/`COSTS` rows. Trim/normalize product names.

Verify:
- 17 main + 5 oil products; variant count = non-empty Excel cells.
- `stock_qty` per size totals match Excel `in Pcs` row.
- Σ `stock_qty × price` per size matches `in PESO` (50 ML: 64 → ₱19,200;
  grand total across both sheets → ₱38,865 stock value, ₱3,570 opening sale).
- Test sale decrements the right variant + writes snapshot `sale_item`;
  editing a variant price writes a `price_history` row and does not change the sale.
- Re-verified after adding opening-sale migration: extractor totals now match
  Excel exactly (revenue ₱3,570, stock value ₱38,865) — confirmed the oil-line
  pricing table above, not the main-line size price, applies to those variants.

---

## 6. Decisions Log (resolved)

- **Negative stock**: **block** the sale when qty > on-hand. Must restock first.
  Enforced atomically in the sale transaction (reject if any line oversells).
- **Historical sales**: **seeded as one lump "opening balance" sale** (revised
  from the original "skip" decision — client wants existing SALES totals
  reflected, not a ₱0 start). One `Sale` record per import run, dated at
  import time, one `SaleItem` per non-empty SALES-sheet cell (qty × default
  price). `unitCost` is `null` on these lines — Excel never tracked cost
  (`COSTS` row empty), so profit only accrues from cost-tracked sales going
  forward. The import is **single-use**: re-running the seed on a business
  that already has products skips the import (it used to silently duplicate
  the catalogue and the opening sale; fixed 2026-12-03, §11 Step 0).
- **Auth**: superseded — see §9. App is now **multi-tenant**: many businesses,
  a user can belong to several, one login per business (no in-business roles
  yet), both new users and new businesses need admin approval, plus a
  read/write demo account. `changed_by` fields stay nullable (no in-business
  roles = nothing meaningful to attribute yet).
- **Currency**: PHP (₱) for Fragrenz, USD for the demo business — both from
  `setting`, now scoped per business (see §9 schema changes).
- **Table count**: 11 domain tables (§4) + 4 auth tables (§9) + 2 batch-2
  tables (`SaleItemVoid`, `PaymentMethod`, §11) = 17.

- **Uncosted sales & profit** (2026-12-03): sale lines with no cost are
  excluded from profit until the owner reviews them (enter cost / confirm
  zero / exclude). Dashboard warns while any are pending. See §11.
- **Batch 2 features** (discount, cancel/return, payment methods +
  receivables, overdue alert, searchable picker, duplicate-name warning):
  decisions in §11.

### Still open (not blocking build)
- Multi-user + roles (later, if staff added).

---

## 7. Tech Stack

**Next.js + Prisma + Turso, deployed on Vercel.** One language (TypeScript),
one repo, free hosting + free DB, no server to manage.

| Layer | Choice | Why |
|-------|--------|-----|
| Framework | **Next.js** (App Router, React) | UI + API in one repo; server actions for mutations |
| UI | React + **Tailwind** | Fast, simple CRUD screens |
| ORM | **Prisma** | Schema maps §4 model directly; migrations; type-safe |
| DB | **Turso** (hosted libSQL/SQLite) | Free, serverless-compatible, SQLite-simple, no provisioning |
| Host | **Vercel** | Free tier, native Next.js, git-push deploy |
| Auth | Single shared login | Simple credential/session; NextAuth or a minimal middleware |
| Migration | **Python + openpyxl** (one-off) | Reads Excel → seeds Turso; language already available |

**Notes / gotchas**
- Plain-file SQLite does NOT persist on Vercel (ephemeral FS). Turso =
  SQLite-over-network → works on serverless. Connect via Prisma libSQL adapter
  (`@prisma/adapter-libsql` + `@libsql/client`), env: `TURSO_DATABASE_URL`,
  `TURSO_AUTH_TOKEN`.
- **Local dev does NOT need Turso.** Dev uses a plain local SQLite file
  (`prisma/dev.db`) — `npm run dev` → `http://localhost:3000`, hot-reload like
  Streamlit. Turso only matters at deploy time. Same Prisma schema, different
  connection string per environment (`.env` vs `.env.production`).
- If a switch to Postgres is ever needed (Neon/Vercel Postgres), Prisma makes it
  a provider swap — model unchanged.
- **`DATABASE_URL` must be an absolute path locally**, e.g.
  `file:E:/Files/projects/business-inventory/prisma/dev.db`. A relative
  `file:./dev.db` resolves differently depending on which tool reads it —
  Prisma CLI resolves relative to `prisma/schema.prisma`'s folder, but the
  Next.js dev server resolves relative to the project root — so the same
  string points at two different files and one side gets
  "Unable to open the database file". Absolute path avoids the ambiguity
  entirely. Not an issue in production (Turso URL is a network address, not
  a filesystem path).

### Build order
1. ~~`npx create-next-app` (TS + Tailwind), add Prisma + libSQL adapter.~~ done
2. ~~Define Prisma schema from §4; run first migration against local SQLite.~~ done
3. ~~Migration script: Excel → seed data; run §5 verification checks.~~ done
   — verified stock totals match Excel exactly (50 ML: 64 pcs, ₱19,200, etc.)
4. ~~Screens: Products CRUD → Inventory view/edit → Sale entry (atomic, block
   oversell) → Dashboard (revenue/profit/stock value/goal).~~ done — all 4
   pages built and smoke-tested locally (200 OK, correct data, oversell
   blocked, price edits don't rewrite past sales — verified end-to-end).
5. ~~UI design pass~~ done — "Vessel" visual identity (violet accent, gold for
   money, Space Grotesk display + Geist body, label-card motif, light/dark
   theme toggle). See §9 for what's still cosmetic-only (currency symbol is
   hardcoded ₱ regardless of business `setting`).
6. ~~Multi-tenant auth (users, businesses, admin approval, demo account)~~
   done — see §9. **← next: connect Turso; deploy to Vercel.**

---

## 8. For a Next.js / Prisma newcomer (client + dev context)

Dev on this project has a Python (Streamlit) + AngularJS background, new to
Next.js. Quick orientation, kept here so it isn't re-explained every session:

- **Next.js** ≈ React with file-based routing + built-in backend (API routes /
  server actions) in the same project. No separate Express server needed.
- **`npm run dev`** starts a local server at `localhost:3000` with hot-reload
  (edit-and-see, like Streamlit's auto-rerun).
- **Prisma** = the ORM. `schema.prisma` defines tables (§4); `npx prisma migrate dev`
  applies changes to the local SQLite DB; `npx prisma studio` opens a GUI to
  browse/edit rows (handy instead of raw SQL).
- **Server actions** replace what would be a separate REST API — a function
  marked `"use server"` runs on the server but is called directly from a React
  component, no manual fetch/endpoint wiring needed for simple CRUD.

---

## 9. Multi-Tenant Auth (built)

Client decided (mid-build) to support **multiple businesses**, not just
Fragrenz — real login, data isolation per business, and controlled
onboarding (not open self-service) since the client wants personal oversight
of who gets in.

### Decisions
- **Multi-tenant**: `Business` is the data boundary. One `User` can belong to
  many businesses (`Membership` join table) — e.g. one owner running two
  shops, switchable via a dropdown in the header.
- **One login per business** — no owner/staff roles within a business yet.
- **Both new users AND new businesses need admin approval** before they're
  usable. Reviewed via a simple `/admin` page (pending lists, Approve/Reject).
  Exactly one admin — a plain `isAdmin` boolean on `User`, not a role system.
- **Standard email + password** login, not Google/OAuth — simplest to build,
  no external account dependency, composes cleanly with approval gating.
- **Demo account**: a "Try the demo" button on `/login`, backed by a real,
  read/write `Business` ("Demo Boutique") with mock candle-shop data.
  Resets nightly via Vercel Cron so it doesn't degrade.

### Auth mechanism
Hand-rolled **database-backed sessions** (not NextAuth, not JWT) — the
"Database Sessions" pattern from Next.js's own docs. An httpOnly cookie
holds an opaque random token; a `Session` row (storing only a SHA-256 hash
of the token) maps it to a `User`. Passwords hashed with `bcryptjs`.
Rejected NextAuth (unneeded OAuth/adapter complexity, a second framework to
learn) and stateless JWT (can't cleanly support revocation/re-validation
when a business's approval status or membership changes mid-session).

`src/proxy.ts` (Next.js 16 renamed `middleware.ts` → `proxy.ts`) does only an
**optimistic cookie-presence check** — redirects to `/login` if the
`session` cookie is simply absent, no DB call. All real validation lives in
`src/lib/auth.ts`:
- `getCurrentUser()` — resolves session → user, checks `user.status`
  (`PENDING`/`REJECTED` block usage even though login itself succeeded).
- `getCurrentBusinessId(userId)` — reads the `activeBusinessId` cookie,
  re-validates a `Membership` exists **and** the business is `APPROVED` on
  every call (a user could edit the cookie to point at a business they
  don't belong to — never trusted blindly).
- `requireBusinessContext()` — convenience wrapper combining both, used at
  the top of every page/action; redirects to `/login`,
  `/pending-approval?reason=...`, or `/businesses/new` as appropriate.

### Schema additions (`prisma/schema.prisma`)
Four new models: `User`, `Business`, `Membership`, `Session`, plus
`UserStatus`/`BusinessStatus` enums (`PENDING | APPROVED | REJECTED`).
`businessId` (required `Int` FK) added directly to **all 11 existing domain
models** — not just "root" ones — so every scoped query is the same simple
`where: { businessId, ... }` shape, no nested relation-chain filters to get
right or forget. `Setting`'s primary key changed from `key @id` to
`id @id @default(autoincrement())` + `@@unique([businessId, key])`, since the
same key (e.g. `"currency"`) now exists once per business.

Scoping was done via **explicit `requireBusinessContext()` calls**, not a
Prisma Client Extension — an extension would need `AsyncLocalStorage`-based
request context to scope correctly against the shared `PrismaClient`
singleton, real complexity with a scary failure mode (cross-tenant leaks) if
ever wrong. An explicit helper call is greppable and matches the rest of the
codebase's style.

### Key files
- `src/lib/auth.ts` — session creation/validation, password hashing, the
  approval-aware `getCurrentUser`/`getCurrentBusinessId`/`requireBusinessContext`.
- `src/app/(auth)/actions.ts` — `signup`, `login`, `logout`, `loginAsDemo`,
  `createBusiness`, `switchBusiness`.
- `src/app/login/`, `src/app/signup/`, `src/app/pending-approval/`,
  `src/app/businesses/new/` — auth-facing pages.
- `src/app/admin/page.tsx` + `actions.ts` — pending-approval review UI.
- `src/app/header.tsx` — nav + business switcher + logout, replaces the old
  inline header in `layout.tsx`.
- `prisma/seed.ts` — now creates/reuses the Fragrenz business + a placeholder
  admin login (`admin@fragrenz.local` / `changeme123` — **change after first
  login**) before importing Excel data, all scoped to that business.
- `prisma/seed-demo.ts` — shared seed/reset function for the demo business
  (`demo@vessel.app` / `demodemo`); also the manual reset entry point
  (`npx tsx prisma/seed-demo.ts`).
- `src/app/api/cron/reset-demo/route.ts` + `vercel.json` — nightly demo reset
  via Vercel Cron, guarded by a `CRON_SECRET` env var.

### Dynamic currency (built)
`src/lib/currency.ts` maps a business's `Setting.currency` code (PHP/USD/
EUR/GBP) to a display symbol. `getCurrencySymbol(businessId)` for pages that
don't already have the settings loaded; `currencySymbolFor(code)` for pages
(like the dashboard) that already fetched `Setting` rows and just need the
mapping. All 4 pages (Dashboard, Inventory, Sales + its form) now render the
business's actual currency — verified Fragrenz shows ₱, demo shows $, no
cross-contamination.

A "+ New business…" option was added to the header's business-switcher
dropdown (`src/app/business-switcher-select.tsx`), navigating to
`/businesses/new` — previously that page existed but had no UI entry point.

### Known gaps (not blocking)
- No password-reset flow — v1 accepts "admin resets manually via Prisma
  Studio" for the rare case, given the small scale.
- Rejection (user or business) is terminal — no re-apply flow.

### Demo abuse hardening (partially done)
Done: per-table row caps on the demo business (`src/lib/demo-limits.ts`,
`assertUnderDemoCap`) — blocks further creates once demo hits 200 products /
20 categories / 20 attributes / 100 attribute values / 500 variants / 500
sales, no-ops for real businesses. Plus the existing nightly full reset via
Vercel Cron (`vercel.json`, 3am, `CRON_SECRET`-gated).

**Parked, not done**: request-level rate limiting (per-IP/session throttle
on writes and `loginAsDemo`). Caps stop storage bloat but not spam-volume
abuse — a script can still hammer write endpoints or the demo login with no
throttle, costing Vercel/Turso compute even though every write past the cap
fails. Needs a durable store (Upstash Redis free tier, since Vercel
functions are stateless/ephemeral — can't rate-limit in-memory across
invocations). Revisit if this becomes a real problem in practice.

---

## 10. Dashboard Analytics (built)

Added beyond the original revenue/profit/stock-value/goal tiles, using the
`dataviz` skill's method (form chosen by the data's job, color validated
computationally, not eyeballed):

- **Sales trend** — line chart, daily (30d) / weekly (12wk) toggle, hover
  crosshair + tooltip. `src/components/sales-trend-chart.tsx`.
- **Top products** — horizontal bar, top 5 by revenue, qty sold direct-labeled.
  `src/components/top-products-chart.tsx`.
- **Revenue by category** — horizontal **stacked bar**, not a donut. The skill
  flags a 2-slice pie as usually the wrong call for part-to-whole; a stacked
  bar reads faster and labels more precisely for Fragrenz's 2 categories.
  `src/components/category-breakdown-chart.tsx`.
- **Low stock panel** — variants at/below `reorderLevel`, **or simply at zero
  stock even with no reorder level configured** (fixed bug: Fragrenz's Excel
  import never populated `reorderLevel` on any variant, so the original
  `reorderLevel: { not: null }` filter silently hid every out-of-stock item).
  Status-red count badge (icon+label, not color-alone per the skill's
  status-color rule). `src/components/low-stock-panel.tsx`.
- **Avg order value** — new 4th stat tile.

**Currency picker on business creation** (fixed gap: currency was previously
only ever set by seed scripts, no UI existed — a signed-up business silently
fell back to PHP regardless of the owner's actual currency). Both `signup`
and `createBusiness` (`/businesses/new`) now include a currency dropdown
(PHP/USD/EUR/GBP), writing the `Setting` row at creation time. This is a
**display label only** — no forex/conversion, every stored number is a plain
integer in whatever currency the business operates in. Changing currency
after creation still requires Prisma Studio (no Settings page yet — scoped
out for this pass, along with the reinvestment goal which has the same gap).

Data layer: `src/lib/dashboard-data.ts` (`getSalesTrend`, `getTopProducts`,
`getCategoryBreakdown`, `getLowStockVariants`, `getAverageOrderValue`) — all
businessId-scoped, verified to sum consistently against raw `sale_item` totals
for both Fragrenz and the demo business.

**Categorical chart palette** — 5 hues, added to `globals.css` as
`--chart-1`..`--chart-5` (+ `--chart-grid`/`--chart-axis`), validated with the
dataviz skill's `validate_palette.js` against this app's own surfaces
(`#ffffff` light / `#1c1b22` dark), adjacent-pairs mode (correct for bar/stack
charts where marks sit in a fixed sequence, not scatter/map's all-pairs case):
light passes with one CVD WARN (6–8 floor band, mitigated by the mandatory
direct labels already used); dark passes clean. Fixed order, never cycled;
past 5 series, fold into "Other" rather than generating a 6th hue.

---

## 11. Client Request Batch 2 (planned 2026-12-03, revised after Codex review, not built yet)

Seven client features. All feasible; no blockers. A Codex design review
(2026-12-03) found the first draft unsafe on rounding, return dating,
migration rollout, tenant checks, and reporting coverage; this revision
folds in the accepted fixes. Several findings were **pre-existing bugs**
that get fixed first (Step 0).

### Core money definitions (single source of truth)
All revenue/profit/balance math lives in one module (`src/lib/sale-math.ts`,
pure functions, unit-tested) plus one query helper. No screen re-derives it.

- `Sale.totalAmount` = Σ original discounted `lineTotal`. **Immutable** —
  the original invoice.
- Line **current revenue** = `lineTotal − voidedAmount`.
- Line **retained units** = `qty − voidedQty`.
- Sale **current value** = Σ line current revenue.
- **Effective unit cost** = `unitCost ?? reviewedUnitCost` (null if neither).
- **Profit** (eligible lines only: effective cost known, not `costExcluded`)
  = current revenue − effective unit cost × retained units. A free retained
  item with cost 30 contributes −30. Used by the profit tile, goal bar, and
  both cost-analysis reductions — one definition everywhere.
- Margin at zero revenue displays "—", not 0%. Goal bar width is clamped to
  0–100% visually only.
- **Outstanding** = sale current value while `paidAt` is null, else 0.

### Decisions
1. **Discount** — per line and per sale, fixed amount or percentage.
   - Fixed amounts: whole, non-negative currency units. Percentages: stored
     as integer **basis points** (12.5% → 1250, max 2 decimals), not Float.
   - Each percentage resolves once to a whole amount, **round half-up**.
   - Order: line discount on the extended line (`qty × unitPrice`), then
     the sale discount on the post-line-discount subtotal.
   - Sale discount allocated pro-rata with integer quotient/remainder
     (largest remainder); ties broken by line input order; zero-base lines
     get 0. Zero subtotal: a % resolves to 0, a positive fixed amount is
     rejected.
   - Each discount ≤ its own base. Before commit assert: shares sum to the
     resolved sale discount, every line net ≥ 0, Σ line nets = header.
   - Server recomputes from DB prices; client preview uses the same
     `sale-math` functions but the server is authoritative.
2. **Cancel / return** — whole sale or any qty of a line, repeatable, no
   time limit.
   - **Refund rule (cumulative entitlement):** after `r` total units
     returned, entitlement = `floor(lineTotal × r / qty)`; each return pays
     `entitlement(r) − voidedAmount`. Never overpays; the final unit makes
     the total exactly `lineTotal`.
   - One transaction: verify the line and sale belong to the business,
     reject opening-balance sales, check positive whole qty ≤ remaining
     units, conditional update on the observed `voidedQty` (optimistic
     guard), insert the `SaleItemVoid` event, restock if chosen (see 2a),
     write the linked `StockAdjustment`. A whole-sale cancel processes only
     remaining units, all lines atomically.
   - Idempotent: each request carries a client-generated `requestId`
     (unique on `SaleItemVoid`); a replay returns the earlier result. On
     SQLite busy, retry a bounded number of times, recomputing from fresh
     state.
   - Status derived from quantities: Completed / Partially returned /
     Cancelled. Free items still restock even with a 0 refund.
   - **2a. Restock choice:** each return has a "Return to stock" checkbox,
     default on. Off (damaged/expired) → no stock increment. Stored as
     `SaleItemVoid.restocked`. *(Client-confirmed 2026-12-03.)*
3. **Return dating** — the dashboard **trend chart books returns on the
   return date** (`SaleItemVoid.createdAt`) as negative activity, and books
   sales on `soldAt`, querying both ranges independently. The chart must
   support negative buckets. The Sales list and CSV stay filtered by
   original sale date and show original total, returned amount, current
   net, and status as labelled columns. Fully cancelled sales stay visible.
   *(Client-confirmed 2026-12-03.)*
4. **Payment** — single settlement, no installments, no Payment table.
   - `Sale.paidAt` (null = receivable) + `paymentMethodId` → `PaymentMethod`.
   - Defaults per business: **Cash, GCash, Bank, QRPh**. Owner adds,
     renames, archives in Settings. Active names unique per business; at
     least one active method required; renaming relabels history (labels
     are current, by design).
   - Paid now: method required, `soldAt` and `paidAt` from the same
     instant. Receivable: customer name required, **also enforced on the
     inline customer edit** (can't clear the debtor of an unpaid sale).
   - Mark paid: once, only when outstanding > 0, with an active
     owned method, inside a transaction (serialized with returns).
   - A return on an unpaid sale reduces the debt; on a paid sale it is a
     refund through the original method.
   - Dashboard "Collected" = current net of paid sales grouped by method
     **ID** (archived methods included, plus an "Unknown (legacy)" bucket
     for pre-feature sales). "Receivables outstanding" = Σ outstanding.
     Receivables are business-wide; dashboard product filters don't apply.
   - Dated cash-flow reporting (cash in on date X) is **out of scope**.
5. **Overdue receivables** — outstanding > 0 AND calendar-day age ≥
   `arOverdueDays` (Setting, integer, default **90**, counted from the
   **sale date**). Age is computed in the business timezone (see 6).
   Shown as a dashboard panel, a header badge, and an "Overdue" Sales filter
   that survives pagination and is forwarded to CSV export, with one shared
   predicate for list, count, badge, and CSV.
6. **Business timezone** (new; fixes a pre-existing bug) — Setting
   `timezone` (IANA, Fragrenz = `Asia/Manila`). Every date boundary uses it:
   date-range presets (currently `toISOString()` shifts Manila midnight to
   the previous day), server `from`/`to` parsing (currently server-local,
   UTC on Vercel), trend buckets (calendar days, not fixed 24h steps),
   expiry days, and overdue age.
7. **Searchable item picker** — type-to-filter combobox replacing the
   `<select>` in `new-sale-form.tsx`. Data contract changes: include
   zero-stock active variants (shown disabled), add `sku` and `hasCost` to
   the option payload, require both product and variant active. Stock
   feedback uses the **aggregate** qty per variant across lines. Same
   component (free text allowed) for customer-name autocomplete.
8. **Near-duplicate product names** — advisory, warn + confirm, never
   block.
   - Normalize: lowercase, strip accents, punctuation → spaces, collapse.
     Compare on **whole tokens** (so "Oil" never matches "Soil"); keep size
     and concentration tokens meaningful.
   - Flag: identical token set (strong), one token set a subset of the
     other (soft), or Levenshtein ratio ≥ 0.85 on the normalized string
     (soft). Abbreviations like "BDC" vs "Bleu de Chanel" are a known miss —
     acceptable for an advisory check.
   - Scoped to the current business, active and inactive products, excluding
     the product itself on rename. Inactive match offers "Reactivate
     instead?".
   - The server action returns a structured warning before writing; the
     confirm resubmits the same name and target. The create and edit forms
     both need a warning state. The catalogue-wide scan is deferred.
   - **Prerequisite:** analytics group by product/category **ID**, not
     name (Step 0), or confirmed duplicates merge in the charts.
9. **Uncosted sales review** — lines with no effective cost are excluded
   from profit. The dashboard warns: "N sale lines (₱X) have no cost and
   are excluded from profit — Review". A line is **pending** when it has no
   effective cost, is not `costExcluded`, and has retained units > 0.
   - The sale-time snapshot `unitCost` is **never overwritten**. Review
     writes `reviewedUnitCost` + `costReviewedAt` (provenance). Known
     costs, including 0, can't be overwritten by bulk review.
   - Actions: enter cost (current SKU cost shown as a suggestion, must be
     confirmed), confirm zero, or exclude (expected for the Excel opening
     balance). This preserves §3 "edits never rewrite the past".
   - Prevent at source: the sale form flags items without cost; Inventory
     gets a "Missing cost" filter.
   - Expected local effect: profit drops 3,570 (Fragrenz) and 5 (demo);
     revenue unchanged.

### Step 0 — pre-existing bugs found by the review (fix first)
- **Oversell within one sale:** `recordSale` checks each line against the
  same loaded stock, so two lines of 3 against stock 5 both pass and stock
  hits −1. Fix: aggregate qty per variant, guarded decrement
  (`updateMany where stockQty >= n`), reject the whole sale on failure. Also
  require the product to be active, not only the variant.
- **Cross-tenant category:** `createProduct`/`updateProduct` write a
  submitted `categoryId` without checking it belongs to the business.
- **Timezone date boundaries** (see decision 6).
- **Charts group by name:** top products, cost analysis, category breakdown,
  and their chart keys group by display name. Switch to IDs.
- **Seed not idempotent:** re-running `seed.ts` creates duplicate products
  and a second opening sale (§6 says re-run replaces). Make it reject a
  re-run, or replace cleanly; set `isOpeningBalance` directly.

### Tenant-safety rules (every new write path)
Every action re-derives ownership inside its transaction: void/cost review
match `businessId` + `saleId` + every submitted `saleItemId`, rejecting the
whole request if any fails; `variantId` for restock comes from the verified
line, never from input; sale creation and mark-paid validate the method is
active and owned; method rename/archive, product rename/reactivate, duplicate
candidates, and customer suggestions are all scoped by `businessId`.

### Schema delta
- `Sale`: `discountType String?` ("AMOUNT"|"PERCENT"), `discountInput Int?`
  (amount, or basis points), `discountAmount Int @default(0)`,
  `paidAt DateTime?`, `paymentMethodId Int?` → `PaymentMethod`,
  `isOpeningBalance Boolean @default(false)`. No `subtotal` column — it is
  derivable from lines, and a required column without a default can't be
  added to a populated SQLite table.
- `SaleItem`: `lineDiscountType String?`, `lineDiscountInput Int?`,
  `lineDiscountAmount Int @default(0)`, `saleDiscountShare Int @default(0)`,
  `voidedQty Int @default(0)`, `voidedAmount Int @default(0)`,
  `reviewedUnitCost Int?`, `costReviewedAt DateTime?`,
  `costExcluded Boolean @default(false)`.
- New `SaleItemVoid`: `id, businessId, saleItemId, qty, amount, restocked,
  reason, requestId @unique, stockAdjustmentId?, createdAt`.
- New `PaymentMethod`: `id, businessId, name, active, sortOrder`.
- `Setting`: `arOverdueDays = 90`, `timezone`.
- Demo caps: add `SaleItemVoid` and `PaymentMethod` (archived included);
  count actual events a bulk cancel adds, inside the transaction.
- Demo reset order: void events → sale items → sales → payment methods.

### Migration & rollout (short write pause, not a staged rollout)
Single-owner app, so a maintenance window is simplest and safe:
1. Rehearse locally on a copy of the DB.
2. Production: pause writes (deploy off-hours), back up Turso, record the
   set of legacy sale IDs.
3. Apply the reviewed migration SQL through Turso's SQL path (the Prisma
   CLI reads `DATABASE_URL`; the runtime reads `TURSO_DATABASE_URL` —
   confirm the target before running).
4. Backfill only the recorded legacy IDs: `paidAt = soldAt`,
   `paymentMethodId = null`; set `isOpeningBalance` on the sale matching the
   exact seed note, the right business, and total ₱3,570; seed default
   methods per business; set timezone settings.
5. Audit `typeof(soldAt)` and encodings (local has both `…Z` and
   `…+00:00` text); normalize by ID through Prisma.
6. Verify: per-business row counts, header = Σ lines, opening flag, method
   counts, dashboard revenue unchanged. Deploy all writers, then reopen.
- Business creation (`signup`, `createBusiness`) creates the business +
  default methods + settings in **one transaction**.
- Legacy sales are all paid (client-confirmed 2026-12-03), so the
  `paidAt = soldAt` backfill is correct, not an assumption.

### Tests (new)
Add Vitest for `sale-math` (pure functions) with fixtures: three-way
one-unit sale discount, 50% on 1, all-free lines, ten repeated one-unit
returns, whole + partial return race, paid-after-partial-return, free
retained item with cost, opening-balance refusal, overdue at the
business-midnight boundary. Plus a DB reconcile script: Σ void events =
line counters, stock moved once per restocking return, dashboard / list /
CSV agree.

### Out of scope (noted)
Dated cash-flow reports; Customer table; email/SMS alerts; the catalogue-wide
duplicate scan; currency change relabels past amounts without conversion
(pre-existing, unchanged).

### Build order
0. ~~Step 0 bug fixes + `sale-math` module + Vitest setup.~~ done
   2026-12-03 (timezone fix moved into step 2). Also fixed: attribute
   value ids in `createVariant`/`updateVariant` weren't ownership-checked.
   Sale recording moved to `src/lib/sales.ts` (`recordSaleForBusiness`) so
   it can be exercised outside a request. `npm test` runs Vitest.
1. ~~Migration + backfill + query helper; profit fix + uncosted exclusion.~~
   done 2026-12-03. Migration `20261203011126_batch2_sales_fields` carries
   its own backfill SQL (paidAt = soldAt, opening flag, 4 default methods
   per business), so the same file runs on Turso. `inputOrder` was dropped
   from the plan (allocation happens once, at sale creation, from input
   order). Shared helpers: `REPORTING_LINE_SELECT` + `summarizeSaleLines`
   in `dashboard-data.ts`; default methods in `src/lib/business-setup.ts`
   (signup/createBusiness write business + methods atomically). Until step
   6, `recordSaleForBusiness` records every sale as paid now, method null.
   Verified: revenue identical; profit −3,570 Fragrenz / −5 demo (exactly
   the uncosted lines); cost analysis matches the tile; fresh DB migrates
   + seeds cleanly; demo reset works with the new tables.
2. ~~Business timezone setting + date boundary fixes.~~ done 2026-12-03.
   `src/lib/timezone.ts` (pure Intl, DST-safe, unit-tested): calendar
   dates are "YYYY-MM-DD" strings in the business zone; only edges become
   instants (`startOfDayInZone`, `dayRangeFilter`). Setting key `timezone`
   (default `Asia/Manila`; Settings picker; new businesses take the
   browser's zone via `BrowserTimezoneInput`; demo = America/New_York).
   Applied to: Sales list/CSV date filter + displayed times (CSV header
   names the zone), date presets, dashboard trend buckets, expiry
   countdown (dashboard panel, Inventory filter + rows). Verified with the
   dev server running under `TZ=UTC` (Vercel's zone): a 00:30-Manila sale
   lands in "Today", the right trend bucket, and the CSV — the old code
   dropped it.
3. ~~Searchable picker.~~ done 2026-12-03. `src/components/combobox.tsx`
   (WAI-ARIA combobox + listbox, keyboard: arrows/Enter/Escape; modes
   `select` and `freeText`). Filter: accent/case-insensitive, every typed
   word must match at a word start; a finished number matches whole ("10
   ml" excludes "100 ML") — unit-tested in `combobox.test.ts`. Item picker
   lists zero-stock active variants disabled ("out of stock"), searches
   SKU, flags "no cost" per option plus a note under the lines. Customer
   field = freeText combobox over past customer names. Card needs
   `label-card--overflow` so the popup isn't clipped. Verified in a real
   browser (Playwright): filter, keyboard select, disabled click ignored,
   Escape, customer suggestion + free text, empty-line guard, sale saved.
4. ~~Discount.~~ done 2026-12-03. Form sends discounts as typed text
   (`DiscountRequest`); `parseDiscountRequest` in `sale-math.ts` parses
   it for both the live preview and the server (empty/0 = none).
   `recordSaleForBusiness(businessId, { lines, customer, note, discount })`
   prices via `computeSale` from DB prices and stores type/input/amount
   on Sale + SaleItem (lineTotal = net after both discounts). User-fixable
   failures throw `SaleError`; the `recordSale` action returns
   `{ error }` for those, because Next.js hides thrown server-action
   messages in production (this also fixes "Not enough stock" being
   invisible in prod). Sales list shows per-line discount labels and
   "−X discount" under the total; CSV adds "Before discount" and
   "Discount" columns. Reporting already used `lineTotal`, so revenue,
   profit and charts are net of discounts with no change. Verified:
   server tests (rounding, allocation, rejections leave stock untouched,
   100% off = 0), browser flow, DB reconcile (header = Σ lines,
   discountAmount = Σ shares).
5. ~~Cancel / return.~~ done 2026-12-03. `src/lib/returns.ts`
   (`returnSaleItems`, `ReturnError`): one transaction, sale ownership +
   every line re-checked, opening balance refused, optimistic guard on
   `voidedQty`, bounded retry (conflict / SQLITE_BUSY), refund by
   cumulative entitlement, restock writes a `StockAdjustment` with
   reason `"return"` linked from the `SaleItemVoid`. Idempotent: event
   requestId = `<request>:<saleItemId>`; a replay (sequential or
   concurrent, via P2002) returns the first result. `wholeSale` cancels
   only remaining units. UI: `return-dialog.tsx` (native `<dialog>`,
   per-line qty, "Return to stock" default on, optional reason,
   two-click "Cancel entire sale"). Status derived by `saleStatus`. Sales
   list + CSV: Total (original) / Returned / Net / Status columns.
   Dashboard: trend books returns NEGATIVE on the return date (chart
   scale spans below 0 with round ticks incl. 0, tooltip shows sales −
   returns); top products, category, avg order value use current
   (post-return) figures. Demo cap `saleItemVoid` = 1000, counted inside
   the transaction. Bug found + fixed: `assertUnderDemoCap` looked up the
   demo business on the global client inside the transaction - with
   libsql's single connection that deadlocks until the 5s tx timeout;
   now every query goes through the passed client. Verified: server
   tests (10 single returns of a 2,775 line sum exactly, restock on/off,
   replay + concurrent replay, race never over-returns, tenant / foreign
   line / over-return / opening refusals), browser flow, DB reconcile
   (counters = Σ events; restocked ⇔ one adjustment of equal delta).
6. ~~Payment methods + receivables, then overdue alert.~~ done
   2026-12-03. `src/lib/payments.ts`: `getReceivables` (the ONE source
   for dashboard panel, header badge, Sales Unpaid/Overdue filter and
   CSV), `getCollectedByMethod` (paid sales' current value by method ID,
   archived included, "Unknown (legacy)" bucket), `markSalePaidForBusiness`
   (transaction, once, active owned method, refuses when nothing owed),
   method add/rename/archive/restore (active names unique ignoring case,
   ≥1 active, demo cap 20). Pure rules in `sale-math.ts`:
   `saleOutstanding`, `isOverdue` (tested incl. Manila-midnight flip).
   Sale form: Paid now (method select) / Pay later (customer required);
   server validates both, refuses a ₱0 receivable. Inline customer edit
   refuses clearing an unpaid sale's customer. Settings: Payment methods
   section + "Receivable overdue after (days)" (`ar_overdue_days`,
   default 90). Sales list Status cell shows Paid · method / Unpaid ·
   amount / Overdue · amount · age + Mark paid; `?payment=unpaid|overdue`
   survives pagination and is forwarded to CSV (new Payment, Paid at,
   Outstanding, Overdue columns). Dashboard "Cash & receivables" panel
   (business-wide, ignores product filter); header Sales link badge.
   Verified: 30 server checks, browser flow (settings, paid/receivable
   sales, customer guard, overdue badge/filter/CSV, mark paid), reconcile
   revenue = collected + receivables.
7. ~~Uncosted-sales review screen + dashboard warning.~~ done
   2026-12-03. `src/lib/cost-review.ts` (`getPendingCostLines`,
   `getReviewedCostLines`, `reviewCostLines`, `undoCostReviews`,
   `CostReviewError`): pending = no sale-time cost, no reviewed cost, not
   excluded, retained units > 0 (same rule as the dashboard count).
   Review is all-or-nothing in one transaction: every line must be owned
   AND still pending, so a bulk action never overwrites a known cost
   (incl. a confirmed 0) or an exclusion; each write is conditional on
   still pending. `unitCost` is never written. Undo puts a line back to
   pending. Page `/sales/cost-review`: per-line cost entry with a "Use
   today's ₱X" fill-in (still needs Save), Zero, Exclude; bulk bar for
   selected lines (use today's cost / zero / exclude); "Recently
   reviewed" list with Undo. Added 2026-12-04 after the client undid a
   mistaken bulk Exclude line by line: the notice after any review
   action has an Undo for exactly that set, and "Undo all (N)" (with a
   confirm) undoes every reviewed line; a list undo is all-or-nothing. Dashboard banner "N sale lines (₱X) have no
   cost and are left out of profit — Review" (says "in this view" when
   product-filtered). Inventory "Missing cost" filter (`?cost=missing`).
   Verified: 25 server checks (tenant, mixed foreign ids reject all,
   no overwrite, undo, snapshot untouched, profit += revenue − cost ×
   qty, excluding the opening balance leaves profit unchanged), browser
   flow. Note: during the first browser run Turbopack spawned ~1,000
   orphaned workers (`.next/dev/build/*.js`), exhausting memory and
   crashing VS Code; browser tests now run under a watchdog that kills
   project node processes past 50 (cause unconfirmed; didn't recur after
   clearing `.next/dev`).
8. ~~Near-duplicate detection.~~ done 2026-12-03.
   `src/lib/product-names.ts` (pure, unit-tested): `normalizeName`,
   `compareNames` → `strong` | `soft` | null, `findSimilarProducts`.
   Strong = same word set, or same letters ignoring spaces ("Goodgirl").
   Soft = one word set inside the other, or a near spelling. The planned
   whole-string ratio ≥ 0.85 alone flagged "ECLAT for men" / "ECLAT for
   women", so a spelling match also needs every differing word to pair
   with a near word (ratio ≥ 0.8, a neighbour swap = 1 edit) and number
   words to agree ("50ml" ≠ "100ml"); "Oil" / "Soil" never match.
   `createProduct` / `updateProduct` now return `ProductFormResult`
   (`{ok}` | `{error}` | `{warning: {name, matches}}`) instead of
   throwing; the check runs before any write, scoped to the business
   (active + retired, self excluded), and is skipped only when the form
   resubmits `confirmedName` equal to the same name. A rename is checked
   only if the normalized name changed. Client forms
   `add-product-form.tsx` / `edit-product-form.tsx` + shared
   `duplicate-warning.tsx` ("Add/Save anyway", "Change the name",
   "Reactivate instead?" for a retired match on create). Also fixed:
   `updateProduct` used to null `notes` on every inline edit (the form
   never sends notes); now it writes notes only when sent. Verified:
   12 matcher tests, browser flow (strong / soft / retired-reactivate /
   distinct / cross-tenant / edit category-only / rename-confirm) + DB
   check.
9. Demo seed showcasing every feature; Turso rollout per the steps above.
   **Demo seed done 2026-12-03** (`prisma/seed-demo.ts`): ~4 months of
   "Demo Boutique" (USD, America/New_York) replayed as an event script
   through the real `recordSaleForBusiness` / `returnSaleItems` /
   `markSalePaidForBusiness` / `setPaymentMethodActive`, then backdated
   (never into the future). Shows: line + sale discounts (% and amount),
   partial / whole / not-restocked returns, Cash/Card/Venmo/Bank transfer
   + archived Check, a receivable paid later, 2 overdue + 1 open
   receivable, 2 uncosted lines (Eucalyptus Mint 100 ml), out-of-stock +
   low stock, an expiring diffuser, a price change, retired "Lavender
   Fields", 2 categories / 2 attributes. ~2 s locally, repeatable;
   the cron route sets `maxDuration = 60` for Turso latency. Verified:
   revenue = collected + receivables, header = Σ lines, no negative
   stock, all pages render with no console errors. `next build` passes.
   **Turso tooling done**: `npm run db:migrate:turso`
   (`scripts/turso-migrate.ts`) applies `prisma/migrations` to a libsql
   URL (Prisma CLI can't), each migration + its `_turso_migrations` row
   in one libSQL `migrate()` transaction (FKs off; PRAGMA lines
   dropped), then `PRAGMA foreign_key_check`. Refuses a DB with app
   tables but no record unless `--baseline=<last migration it has>`;
   `--dry-run` writes nothing. Rehearsed: fresh file → schema identical
   to `prisma migrate deploy` (23 objects), seeds run, re-run is a
   no-op; pre-batch-2 copy + `--baseline=20260723000258_add_variant_expiry`
   → only batch 2 applied, backfill correct (all legacy sales paid at
   soldAt, opening flag on the ₱3,570 sale, 4 methods per business).

   **Rollout runbook (needs the owner's Turso + Vercel accounts):**
   - *First deploy (no production DB yet):* create the Turso DB + an
     auth token → locally, with `TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN`
     set in the shell: `npm run db:migrate:turso`, then
     `npx tsx prisma/seed.ts` (Excel import + admin login) and
     `npx tsx prisma/seed-demo.ts` → in Vercel (Production) set
     `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `CRON_SECRET` → merge the
     branch to `main` (Vercel deploys it) → log in, change the admin
     password in Settings, check Fragrenz revenue ₱3,570 / stock value
     ₱38,865, try the demo, call `/api/cron/reset-demo` once with
     `Authorization: Bearer $CRON_SECRET`.
   - *Existing production DB with real data:* the maintenance-window
     steps above: pause writes, back up (`turso db create <new>
     --from-db <prod>` or a `.dump`), `--dry-run`, then migrate with
     `--baseline=<last migration already there>`, verify counts and
     revenue, deploy, reopen.
