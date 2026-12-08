# Lights Manager — project guide

Business web app for a **chandelier & lights import business in India**
(vendors in China → godown in Bhiwandi → other states and 2–3 Mumbai shops,
~3000 items). Main goal: **see exact profit, date-wise.**

The owner is not a programmer: explain things simply, step by step, and
tell them exactly what to click when they must do something themselves.

**Status:** Plan approved. Feature 0 (project setup) done. Next: Feature 1 (login and roles).

---

## 1. Business rules (source of truth — add every new rule here)

### Vendors and prices
1. Many vendors in China. Each vendor sends their own Excel sheet with its
   own format and columns. Prices are in **RMB**.
2. **Landing cost** = RMB price converted to INR + freight, duty, clearing.
   **Wholesale price** (also called the purchase price) is a second cost
   figure the owner sets per lot.
3. **Profit can be worked out on EITHER basis**: landing cost or wholesale
   price. Every report has a switch for this. The database stores both
   costs on every sale.
4. **Same model, different prices:** the same model number can come from
   different vendors, and from the same vendor in different imports, at
   different prices. **Old prices are never overwritten.** Every Excel
   upload creates a new import batch and new lots.
5. Model numbers are matched ignoring case, spaces and `- _ . / \`
   ("td-101", "TD-101 ", "TD 101" are the same product). The same model
   number from two vendors is the **same product** with separate lots.
6. A lot is shown as **"MODEL (Vendor, Mon YYYY)"**, e.g.
   "TD-101 (Vendor A, Dec 2026)". **Staff see "TD-101 (Lot 2, Dec 2026)"**:
   staff never see vendor names.

### Sets and pieces
7. Some items come as sets (e.g. a 24-piece set). A set can be sold whole or
   broken and sold as single pieces. The Excel may give a set price.
8. Each lot has `pcs_per_set` (default 1) and `price_basis` ('piece'/'set').
   **Cost is always stored per piece:** `cost_per_piece = set_price / pcs_per_set`.
9. When selling, choose unit **Set** or **Piece**. The selling price typed is
   per set or per piece. Pieces sold = quantity × pcs_per_set (for sets).
   Cost = pieces sold × cost per piece.

### Sales
10. The cost is **copied onto the sale row by the database** when the sale is
    saved. Editing a lot price later **never changes old profit**.
11. If a lot has no cost yet, the sale is still saved but marked
    **"cost missing"** (shown in red in reports). After the price is
    filled in, the admin presses **"Fill missing costs"**, which updates
    only the sales whose cost was empty.
12. Default lot when selling = **oldest lot that still has pieces left**
    (by "imported − sold so far"). Staff can pick another lot.
13. Each sale records **date** (default today), **shop/location** and an
    optional **bill number**. Customer and payment mode: later.
14. **Returns** are entered as a return: they count as minus quantity,
    minus money and minus cost on the return date.
15. **GST is OFF by default.** The owner can switch it on in Settings (with a
    rate, e.g. 18%). When on, a sale can be marked "price includes GST", and
    profit is worked out on the amount without GST.
16. Sale dates cannot be in the future.

### Users and roles
17. Three levels: **Owner** (exactly one account: the business owner) >
    **Admin** > **Staff**. No public sign-up.
18. **Owner:** everything, plus: create/remove admins, change roles,
    settings (GST, default profit basis), delete an import batch,
    full backup export.
19. **Admin:** vendors, Excel import, products and lots, edit lot costs,
    all sales (edit/delete any), all reports and profit, create staff
    accounts.
20. **Staff:** enter sales only. Can edit/delete **their own** entries **on
    the same day only**. Must **never** see RMB price, landing cost,
    wholesale price, profit or vendor names. This is enforced in the
    database (Row Level Security + safe functions), not only by hiding
    things in the screen.

### Formats
21. Money as ₹ with Indian grouping (₹1,00,000.00). Dates as DD-MM-YYYY.
    Timezone Asia/Kolkata. English only for now (labels kept in one place
    so Hindi/Gujarati can be added later).

### Photos
22. Photos are uploaded per product from phone/PC into Supabase Storage
    (private bucket `product-photos`). If a vendor Excel has a column with a
    photo **web link**, it is imported as `photo_url`. Pictures pasted
    inside Excel cells are not imported in Phase 1.

---

## 2. Tech stack and hosting

- **React + Vite + TypeScript + Tailwind CSS.** Static site, no own server.
- **Supabase**: Postgres database + Auth + Storage (+ one Edge Function for
  creating user accounts, see Feature 1).
- **SheetJS (`xlsx`)** reads and writes Excel in the browser.
- **GitHub repo:** `smiittmehtaa-tech/lights-manager` (PUBLIC).
- **Hosting:** GitHub Pages at
  `https://smiittmehtaa-tech.github.io/lights-manager/`
  - GitHub Actions workflow builds and deploys on every push to `main`.
  - Vite `base: '/lights-manager/'`.
  - `HashRouter` (URLs like `/#/sales`) so refreshing never gives a 404.
- **PWA** (vite-plugin-pwa): installable on phones and the shop PC.
- Supabase free plan **pauses after 7 days of no use**. Daily use keeps it
  awake. That's one reason the backup button matters.

### Security rules (the repo is public, so these are hard rules)
- ALL security is enforced in Supabase (RLS, safe functions). The frontend
  hiding something is never the protection.
- The frontend uses ONLY `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`,
  from `.env` locally and from GitHub Actions secrets for deployment.
- **Never** use or commit the `service_role` key. It exists only inside
  Supabase (the Edge Function reads it from Supabase's own secrets).
- `.env`, `*.xlsx`, `*.xls`, `*.csv` and any business data are in
  `.gitignore`. Never commit passwords, keys or business data.
- Every new table must get `enable row level security` + policies in the
  same change. Staff-facing data goes through `security definer` functions
  that return safe columns only.

---

## 3. Database

The full SQL is in **`supabase/schema.sql`** (run once in the Supabase SQL
Editor), then **`supabase/make-me-owner.sql`**. It was tested on Postgres 16
with a Supabase stand-in: staff and logged-out users were checked to be
blocked. Later changes go in new numbered files
(`supabase/migrations/002_....sql`) and are listed here.

### Tables (Phase 1)
| Table | What it holds | Who can read |
|---|---|---|
| `app_settings` | one row: business name, GST on/off + rate, default profit basis | everyone logged in (owner edits) |
| `locations` | Bhiwandi godown, shops, other states | everyone logged in (admin edits) |
| `profiles` | one per login: name, role (owner/admin/staff), default shop, active | self; admin sees all |
| `vendors` | vendor details | owner/admin |
| `vendor_import_mappings` | saved Excel column mapping per vendor | owner/admin |
| `products` | the item: model no, name, description, category, photo | everyone logged in (no prices here) |
| `import_batches` | one per Excel upload: vendor, date, file, sheet, notes | owner/admin |
| `purchase_lots` | one per product per batch: RMB price, price basis, pcs/set, qty imported (pieces), **landing cost/piece, wholesale price/piece** | owner/admin |
| `sales` | one per item sold: date, shop, bill no, lot, unit, qty, pieces, price, return flag, GST, **cost snapshot (landing + wholesale per piece)** | owner/admin (staff only via safe functions) |

### Views (owner/admin; RLS applies, so staff get 0 rows)
- `lots_v`: lots with label, lot number, sold so far, remaining.
- `sales_report_v`: sale lines with signed amounts (returns negative), cost
  totals and profit on both bases.

### Functions
- **Staff-safe:** `search_lots_for_sale(query)`, `record_sales(date, location, bill_no, items)`,
  `list_sales_safe(date)`, `update_sale_safe(...)`, `delete_sale_safe(id)`, `can_edit_sale(id)`.
- **Owner/admin:** `import_vendor_file(...)` (whole Excel in one all-or-nothing
  step), `existing_models(models[])`, `refresh_missing_sale_costs()`,
  `report_totals(from, to)`, `report_grouped(from, to, 'day'|'product'|'vendor'|'location'|'category')`.
- **Helpers:** `my_role()`, `is_active_user()`, `is_admin()` (owner or admin),
  `is_owner()`, `ist_today()`, `normalize_model(text)`.

### Protections built in
- New login accounts start **inactive staff**: a stray sign-up can do nothing.
- Only one owner. The owner can't be demoted or deactivated from the app. Only the owner changes roles.
- The cost snapshot on a sale can't be typed or changed by anyone from the app.
- An import batch can only be deleted by the owner, and only if none of its lots have sales.

---

## 4. Phase 2 design (NOT built yet; fits without rebuilding)

- **Locations:** the table already exists and sales already have `location_id`.
- **Stock:** `stock_movements(id, lot_id, location_id, qty_pieces ±, kind
  ['receipt','transfer_out','transfer_in','sale','return','adjustment'],
  ref_id, moved_on, created_by)`. Stock per lot per location =
  sum of movements, always in pieces. A trigger on `sales` will add the sale
  movement automatically. Imports add a `receipt` at Bhiwandi.
- **Transfers:** `stock_transfers(id, from_location, to_location, date, notes)`
  + `stock_transfer_items(transfer_id, lot_id, qty_pieces)`, which write
  movements.
- **Sales per shop:** already captured (`sales.location_id`); shop staff
  default to their `profiles.default_location_id`.
- **Expenses:** `expense_categories` + `expenses(date, location_id, category_id,
  amount, notes)`.
- **Shipment landing cost:** `shipments(id, date, exchange_rate, freight,
  customs_duty, clearing, other, split_method ['value','qty','manual'])`,
  plus `import_batches.shipment_id` (added with `alter table`). A function
  splits the costs across the shipment's lots and writes
  `purchase_lots.landing_cost_per_piece`.
- **Net profit** = sales − cost of goods sold (from `sales_report_v`) −
  expenses, per date and per location.
- Later options: customer name/phone and payment mode on sales (a
  `sale_bills` header table), Hindi/Gujarati labels.

---

## 5. Phase 1 build order (one feature at a time)

After each feature: explain how to test it, then commit once it works.

0. **Project setup**: Vite + React + TS + Tailwind, HashRouter, PWA,
   Indian formatting helpers, GitHub Actions → Pages, `.gitignore`,
   `.env.example`.
1. **Login and roles**: login screen (email or simple username for staff),
   menu by role, Users screen. Owner creates admin/staff, admin creates
   staff, reset password, deactivate. Accounts are created by a Supabase
   Edge Function `admin-users`, which checks the caller's role and uses the
   service key stored only inside Supabase. Settings screen (owner) and
   Locations screen.
2. **Vendors**: add/edit/deactivate.
3. **Excel import**: pick vendor → upload → choose sheet → auto-detect header
   row → preview → column mapping (model no, name, description, category, RMB
   price, quantity, pcs/set, photo link; price per piece/set; quantity in
   pieces/sets) → saved per vendor and reused → summary (new products,
   existing products, new lots, error rows with reasons, duplicates) →
   save in one step.
4. **Products and lots**: search by model/name, filter by vendor and batch,
   photo upload, bulk-edit table for landing cost and wholesale price
   (enter per piece or per set, stored per piece).
5. **Daily sales entry**: mobile-first. Date, shop, bill no → search model →
   lots shown with default → Set/Piece → qty → price → add line → save bill.
   Today's entries list with edit/delete as allowed.
6. **Reports**: date or range; items sold list; totals; profit by day,
   product, vendor, shop; landing/wholesale switch; cost-missing warning +
   "Fill missing costs"; export to Excel; today's profit on the dashboard.
7. **Backup**: export all tables to one Excel file (owner).

### Code conventions
- `src/lib/supabase.ts` (client), `src/lib/format.ts` (₹, dates, IST),
  `src/lib/auth.tsx` (session + role), `src/pages/*`, `src/components/*`.
- Reading more than 1000 rows from Supabase: page through with `.range()`.
- Never compute cost or profit in the browser for saving. The database does it.
- All screens must work on a phone (min width 360px) and a desktop.

---

## 6. What the owner does (one-time setup)

1. ✅ Created GitHub account `smiittmehtaa-tech` and repo `lights-manager`.
2. ✅ Created Supabase account.
3. Supabase: create a project (region **Mumbai / ap-south-1**), save the
   database password somewhere safe.
4. Supabase → SQL Editor: run `supabase/schema.sql`.
5. Supabase → Authentication → Sign In / Providers: turn **OFF "Allow new
   users to sign up"**.
6. Supabase → Authentication → Users → Add user (your email + password,
   auto-confirm) → SQL Editor: run `supabase/make-me-owner.sql` with your email.
7. GitHub repo → Settings → Secrets and variables → Actions: add
   `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (from Supabase → Project
   Settings → API).
8. GitHub repo → Settings → Pages → Source: **GitHub Actions**.
9. (Feature 1) Create the `admin-users` Edge Function in Supabase.
   Claude will give exact steps.
