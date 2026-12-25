# Lights Manager — project guide

Business web app for **FL Lights**, a **chandelier & lights import business in India**
(vendors in China → godown in Bhiwandi → other states and 2–3 Mumbai shops,
~3000 items). Main goal: **see exact profit, date-wise.**

The owner is not a programmer: explain things simply, step by step, and
tell them exactly what to click when they must do something themselves.

**Status:** Built: setup, login/roles/users, dark FL Lights design, Home,
Check price, Count stock, Excel import (any column layout), Shipments + Fill
prices, Products + lots + photos, Stock per place + Move goods, Settings
(per-place pricing, who-can-see-what). Migration 004 run and admin-users redeployed (08-12-2026).
Sales entry, Profit (₹ and %, Excel + print/PDF) and easy stock editing built 24-12-2026 (migration 006). Delete/archive, type-ahead
search, cart Sell page, shop logins with a profit basis and multi-file upload
(rules 38–48) built 25-12-2026 (migration 007). Next: Backup (Excel + photos ZIP).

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

### Users and roles (UPDATED by migration 004 — overrides 17–20 below where they differ)
- **Owners** (can be several): see and change everything. One of them is the
  **Main owner** (`profiles.is_main_owner`, the person who set up the app):
  only the Main owner can make or remove Owners; nobody can demote/switch
  off the Main owner. In SQL `is_admin()` now means "is an owner".
- **Admin** and **Staff** can only SEE, according to the switches in
  Settings → "Who can see what" (`role_permissions`, checked by `perm()`):
  defaults — Admin: wholesale, stock, quote/final prices, move goods.
  Staff: stock, quote/final prices. Neither sees landing, RMB, vendor or profit
  unless switched on. Staff enter sales (when built).

17. (old) Three levels: **Owner** > **Admin** > **Staff**. No public sign-up.
18. **Owner = the main access; can do anything, all from inside the app**
    (never needs to open Supabase for daily work). Owner-only: create
    logins (admin or staff), edit anyone's name / username / role / shop,
    set or reset anyone's password, switch logins on/off, delete logins,
    settings (business name, GST, default profit basis), shops/locations,
    delete an import batch, full backup export.
19. **Admin:** vendors, Excel import, products and lots, edit lot costs,
    all sales (edit/delete any), all reports and profit. Admin can NOT
    manage users, settings or locations.
20. **Staff:** enter sales only. Can edit/delete **their own** entries **on
    the same day only**. Must **never** see RMB price, landing cost,
    wholesale price, profit or vendor names. This is enforced in the
    database (Row Level Security + safe functions), not only by hiding
    things in the screen.

20a. **Passwords can never be shown** (they are stored scrambled by
    Supabase — no secure system can show them). Instead the owner sets a
    new password at any time; the app shows it once with Copy / Share on
    WhatsApp buttons. Owner said "see anyone's password" — this is the
    safe equivalent; do not store passwords in readable form anywhere.
20b. Staff can log in with a simple **username** (e.g. `ramesh`) instead of
    an email. Internally it becomes `ramesh@fl-lights.local` (never emailed).
20c. A switched-off login cannot log in (banned in Supabase Auth) and gets
    no data (RLS). Switching off is preferred over deleting.

### Brand and design
- Brand: **FL Lights**. Logo: `public/brand/logo.png` (round badge).
  Colours: FL red `#ED1C24` (`brand-500`), grey `#A7A8AA` (`silver`),
  black `#141416` (`ink`). Font: Inter.
- Look: **dark mode**, premium and very simple (the uncle is elderly): big
  text (17px base), big buttons, red for main actions. Dark sidebar on PC,
  top bar + bottom tab bar on phones, `bg-zinc-900` cards on `#0b0b0d`. Reuse `src/components/ui.tsx`
  (Button, Card, Field, Input, Select, Modal, Badge, Toggle, Segmented,
  PageHeader, EmptyState, Alert) and `useToast()` — keep every new screen
  in this same style.
- The owner wants a very good-looking UI: check new screens in a browser
  (phone and PC) before committing.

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

### Stock, places and pricing (migration 004)
23. Places: Mahavir (main shop), Ampere (brother's shop), Zest (shop),
    Bhiwandi (godown), Mumbai godown. Every place can hold stock and sell.
24. Stock = sum of `stock_movements` (pieces) per lot per place. Imports of
    received goods / opening stock add stock; "on the way" imports add stock
    only when marked arrived (`receive_batch`). Goods move between any two
    places (`record_transfer`). Owner can correct a count (`set_stock`).
25. Each place has a profit base (landing or wholesale) and quote/final %
    (default quote = base + 60%, final = base + 40%), set by an Owner. A sale
    copies its place's profit base (`sales.profit_basis`).
26. Uncle's pricing: Landing/piece = RMB per piece × landed rate (₹ per RMB
    for that shipment); Wholesale = Landing × (1 + %/100). Rate and % are set
    per shipment, % can be changed per item. Fill prices screen keeps the
    Excel row order (`source_row`), Enter moves down.
27. Excel import: any layout. App detects the heading row, lists every
    column, guesses the field, owner corrects with dropdowns; mapping saved
    per vendor (`vendor_import_mappings`) or in the browser for stock lists.
    Duplicate models in one file can be added together. Rows with bad
    numbers are skipped and listed.

### Owner decisions 08-12-2026 (override older rules above where they differ)
28. **No vendor names.** The owner does not want them: the app never asks
    for a vendor (import sends `p_vendor_id: null`) and the Vendors menu is
    gone (`/vendors` route still exists, hidden). Lots are labelled
    "MODEL (Stock count, Mon YYYY)" or "MODEL (Shipment, Mon YYYY)"
    (`lot_source`, migration 005); shipments are named by file name. Column
    choices are remembered in the browser by the file's column names
    (localStorage `fl-import-maps`), not per vendor. Rules 1, 6 and 27 about
    vendors are replaced by this.
29. **No set / pieces questions.** Files mix chandeliers, sets and other
    things; every row is simply 1 item × quantity, prices per item
    (`pcs_per_set` = 1, `price_basis` = 'piece' always). Never ask "pieces
    per set" or "price per set/piece" anywhere. Rules 7–9 are replaced by
    this (columns stay in the database, unused).
30. **Current shop stock is counted in the app** (no Excel exists for it):
    "Count stock" page (`/count`): choose place (default Mahavir) and date,
    type model + how many (prices optional, filled from the last lot of a
    known model), list kept on the device (localStorage `fl-count-draft`)
    until saved, same model typed twice adds up. Save = `import_file` with
    kind 'opening', status 'received' at that place. If the model already has
    stock there, a warning says the count ADDS; to replace use "Correct count".
31. **Wholesale % is random per item** (uncle decides each one, e.g. 20% or
    40%; no rule by price or type). It is written by pen on the printed
    vendor Excel, then typed into the app by the owner every week or so, with
    no outside help. So the Fill prices screen (`BatchPage`) is the main daily
    tool: same row order as the printed sheet, Enter moves down the SAME
    column, landing comes from the landed rate or an Excel Landing column.
    Keep it fast for typing only the wholesale column. Do not plan features
    that need Claude or a paid AI service to run.

### Owner decisions 24-12-2026
32. **Profit is always shown in ₹ AND %** together (`<Profit>` component).
    **% = profit ÷ cost** (bought 100, sold 140 = 40%), the same way the
    uncle adds his %. Sales whose cost is missing are left out of both.
33. **Profit page** (`/reports`): "Profit made" (real sales: Today / Yesterday
    / 7 days / month / dates, by shop, by item/day/shop/sale; base = shop's
    setting, landing or wholesale; Excel and Print/PDF) and "Profit on each
    item" (owners only: newest landing → wholesale and → final price, plus
    what the stock cost). Home shows today's and this month's profit.
34. **Sell page** (`/sales`): shop + date, search, quantity, price (final price
    prefilled), add to bill, save. Default lot = oldest with stock IN THAT
    SHOP. Selling more than the stock warns but is allowed. Live profit only
    for people with the profit switch.
35. **Quantity must be very big and first** in Check price and Stock.
36. **Edit stock = one window**: every place with − number +
    (`EditStockModal` → `set_product_stock`). Never ask the user for a lot;
    the database takes from the oldest lot and adds to the newest.
37. **Keep navigation simple.** Phone bar: Home, Price, Sell, Stock, More. Menu
    groups: Every day / New goods / Setup. Plain words ("Sell", "Upload
    Excel", "Uploads & prices", "All items"), no jargon.

### Owner decisions 25-12-2026 (approved and built, migration 007; override older rules)
In this section "admin" = **Owner**; "shop login" = role `staff`.
All suggestions in the plan were approved by the owner.

38. **Delete / archive (owners only).** Delete on items, on each lot (purchase)
    and on several ticked items at once, always with "Are you sure? This
    cannot be undone". No sales → deleted fully. Has sales → **archived**: hidden
    from every search and list, old sales and profit stay exactly the same,
    and the app says why. "Archived items" screen: restore, or delete for ever.
    An archived item can be deleted for ever only when it has no
    sales, otherwise old profit would be lost. Archive replaces the
    old "In use" switch; uploading an archived model again restores it.
39. **A whole upload can be deleted** only if none of its lots have sales.
    Items that exist only because of that upload go with it.
40. **Type-ahead search** in every model box (sell, check price, items, stock,
    count): from 1 character, ~250 ms debounce, max 20, matches ANYWHERE in
    model or name ("55" → 5529, 1552, A-550), ignoring case, spaces, dashes.
    Order: exact, starts with, contains. Shows model, name, source + month,
    photo. Tap, or arrow keys + Enter. Database search with `pg_trgm` indexes.
    Source is "Shipment / Stock count", not a vendor (rule 28).
41. **Sell = cart.** Picking an item adds it at once with quantity 1 and the
    default price; quantity and price are changed in the list, one tap removes.
    Total at the bottom, one "Save sale", then the screen clears. Optional:
    customer name, phone, payment (cash / UPI / credit), note. Today's sales
    on the same screen with edit/delete as allowed. No Set/Piece
    choice, as decided in rule 29.
42. **Each login has:** name, shop, active, **profit basis** (landing or
    wholesale), and switches: can add sales, can see own profit, can edit/delete
    own sales of today. Owners set these on the Users screen.
43. **Every sale keeps** the user, shop, basis, landing cost AND wholesale price
    of that moment; later price changes never alter it. Basis comes
    from the login; an Owner's own sale uses the shop's setting (rule 25).
44. **Shop logins never see** landing price, RMB, other shops' sales or owner
    reports, whatever the switches say. Basis wholesale → may see the wholesale
    price; basis landing → no cost at all. Enforced by RLS + safe functions.
    "Can see own profit" works only on wholesale basis: on landing
    basis, selling price − profit = landing, so showing profit reveals landing.
    For the same reason a shop login gets only its own shop's selling prices
    and never the markup percentages.
45. **Owner reports:** filter by shop, user and date. Show profit on each user's
    basis, the **real profit** (selling − landing) of every sale, and the
    **wholesale margin** (wholesale − landing) on wholesale-basis sales.

46. **Delete straight from Stock** (owners only; bin icon or "Select" for
    several). Two choices: "Remove from stock only" (count becomes 0 in the
    chosen place, or everywhere; item and prices stay — `clear_stock`) or
    "Delete the item completely" (rule 38 — `delete_products`).
47. **Several Excel files and sheets in one upload.** Every ticked sheet is
    saved as its own upload (`import_file` per sheet) with its own columns,
    landed rate and %. Sheets with known headings skip the column step. A
    sheet already saved is never sent twice; a file uploaded before shows a warning.
48. A login that has sales cannot be deleted, only switched off.
49. **Landing / wholesale choice at the end of a sale** ("Count profit on") for
    the whole bill, also when changing a sale. Starts on the usual basis (rule
    43) every time. Owners always; admins only while the switch "Choose landing
    or wholesale on a sale" in Settings is on; shop logins never. It changes
    only which profit is counted, never the selling price. One bill holds many
    items ("Add another item"). (Migration 008, `perm('choose_basis')`.)

## 1b. Business details and new requirements (now built unless noted)

### Locations (given by owner)
| Name | Type | Notes |
|---|---|---|
| Mahavir | Shop | Main shop (uncle's). Build this FIRST. |
| Ampere | Shop | Brother's shop |
| Zest | Shop | Other shop |
| Bhiwandi | Godown | Imports arrive here |
| Mumbai godown | Godown | |

### New requirements from the owner (to be written into the plan)
- Priority: first the old/main shop (Mahavir) — current stock, goods that
  arrived recently, and goods still on the way ("Incoming"). Other shops after.
- Stock per godown and per shop is needed NOW (moved forward from Phase 2).
- More than one Owner: the person who set it up is the **Main owner** (cannot be
  removed); they can make uncle and brother Owners (see everything, all shops).
- Roles and visibility: Owners see everything. Admin sees wholesale price and
  stock/locations, NOT profit or landing. Staff see stock and where goods are,
  NOT profit or cost prices. On/off switches in Settings for what each role sees.
- Per shop: profit base = landing OR wholesale (e.g. main shop on landing,
  brother's shop on wholesale because it buys at wholesale).
- Per shop retail prices: Quote price = base + 60%, Final price = base + 40%
  (percentages editable per shop with a slider).
- Dark mode, very simple for an elderly user: big buttons — Check price
  (landing first, then wholesale), Enter sale, Today's profit.
- Daily sales with date selection; profit calculated automatically.
- Backup: export everything to Excel incl. product images (ZIP). Reports export
  to Excel AND PDF.
- Excel import menu entry wanted visible.
- Answers (owner): profit base (landing/wholesale) and quote/final % are set
  by an Owner in Settings for EVERY location (shops and godowns) — nothing
  hard-coded. Goods can move between ANY two locations (godown↔shop,
  shop↔shop, godown↔godown). Godowns can also SELL (e.g. outstation orders
  to Surat, Pune), so sales are recorded per location incl. godowns; a sale
  can note the customer's city.
- Today's real process: vendor Excel is printed and the uncle writes landing
  and wholesale prices by pen next to each model. Uncle's rule:
  **Landing (₹/piece) = RMB price × "landed rate"** (₹ per 1 RMB for that
  shipment, already including freight/duty/clearing), then
  **Wholesale = Landing + a % he chooses**. App: at import, enter the landed
  rate and a default wholesale % for the batch → app calculates both prices
  for every row; any row's % or price can be changed. Plus a "Fill prices"
  screen in the same order as the printed sheet (Enter → next box) for
  manual corrections; empty prices are flagged "price missing".
- Excel import: app lists ALL columns of any vendor file; owner chooses per
  column where it goes (dropdown, incl. "Don't import"); app pre-guesses;
  mapping remembered per vendor. Import types: current stock at a location /
  goods arrived / goods on the way (Incoming). Big "Import from Excel" button
  on the dashboard. Every product editable individually any time.
- Open questions: can staff see quote/final price? switches per role or per
  person? selling below final price → warn or block? which shops use landing vs
  wholesale (Zest?) and godown → shop transfers.

## 2. Tech stack and hosting

- **React + Vite + TypeScript + Tailwind CSS.** Static site, no own server.
- **Supabase**: Postgres database + Auth + Storage + one Edge Function,
  `supabase/functions/admin-users/index.ts` (owner-only user management:
  list, create, update, set_password, delete). Deployed from the Supabase
  dashboard editor with "Verify JWT" OFF — the function checks the caller's
  token and owner role itself.
- **SheetJS** reads and writes Excel in the browser, installed as
  `@e965/xlsx` (an npm mirror of the official SheetJS 0.20.x; the old npm
  `xlsx` 0.18 has security issues and the SheetJS CDN is blocked here).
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
blocked. Later changes go in new numbered files and are listed here:

| File | What it does | Run? |
|---|---|---|
| `supabase/schema.sql` | everything for Phase 1 | ✅ run |
| `supabase/make-me-owner.sql` | makes the owner's login the Owner | owner to run |
| `supabase/migrations/002_owner_controls.sql` | only the owner edits profiles and locations; business name FL Lights | owner to run |
| `supabase/migrations/003_fix_profiles_and_grants.sql` | grants table rights to `authenticated`/`service_role` (new Supabase projects don't do it automatically), creates missing profiles, makes first login the Owner | ✅ run |
| `supabase/migrations/005_no_vendor_labels.sql` | lot labels say "Stock count" / "Shipment" instead of vendor names | ✅ run (24-12-2026) |
| `supabase/migrations/006_sales_profit_easy_stock.sql` | `set_product_stock`, `search_lots_for_sale(query, shop)` with stock here/prices/cost, `report_lines`, `report_totals` and `report_grouped` with a profit base | ✅ run (24-12-2026) |
| `supabase/migrations/008_choose_basis_on_sale.sql` | `can_choose_basis` switch, `p_basis` on `record_sales` / `update_sale_safe` | ✅ run (25-12-2026) |
| `supabase/migrations/007_shops_search_archive.sql` | profit basis + switches per login, `my_perms()`, `places()`, archive columns and delete/restore functions, `suggest_items` (pg_trgm), `lots_for_sale`, sales with customer phone/payment/note, `my_totals`, reports by user with real profit and wholesale margin | ✅ run (25-12-2026) |
| `supabase/migrations/004_stock_roles_pricing.sql` | many owners + main owner, `role_permissions` + `perm()`, the 5 places with profit base and quote/final %, shipments (incoming/received, landed rate, wholesale %), stock movements, transfers, `import_file`, `receive_batch`, `record_transfer`, `set_stock`, `stock_list`, `stock_summary`, `price_check`, updated sales/report functions | ✅ run |

Lesson: new Supabase projects do NOT auto-grant table rights. Every migration that creates a table must also `grant select, insert, update, delete ... to authenticated` (RLS still protects rows).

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
- **Since 007:** frontend reads places only through `places()` (table `locations`
  is owner-only) and rights through `my_perms()`. Shared UI: `ItemSearch`
  (every model box), `DeleteItemsModal` + `SelectBar`, `ArchivePage`.
- **Staff-safe:** `suggest_items`, `lots_for_sale`, `price_check`, `my_totals`, `record_sales(date, location, bill_no, items)`,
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
   menu by role, Users screen (owner only): create admin/staff, edit, set
   password, switch on/off, delete. Accounts are managed by the Supabase
   Edge Function `admin-users`, which checks the caller is the owner and
   uses the service key stored only inside Supabase. Settings screen
   (owner) with shops/locations. My account (change own password). ✅ Built.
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
- Pages: Dashboard (Home), Price, Stock, Import, Shipments, Batch
  (`/shipments/:id`, fill prices), Products, Product (`/products/:id`),
  Vendors, Users, Settings, Account. `src/lib/data.ts` (types, loaders,
  photo URLs), `src/lib/excel.ts` (reading files, column guessing).
- `src/lib/supabase.ts` (client), `src/lib/format.ts` (₹, dates, IST),
  `src/lib/auth.tsx` (session, profile, settings, role), `src/lib/nav.ts`
  (menu per role; `soon: true` for features not built yet),
  `src/lib/adminUsers.ts` (calls the Edge Function), `src/lib/logins.ts`
  (username ↔ email, password generator), `src/pages/*`, `src/components/*`.
- UI check without a real database: build with
  `VITE_SUPABASE_URL=https://mock.supabase.co` and intercept requests in
  Playwright (see how Feature 1 was checked).
- Reading more than 1000 rows from Supabase: page through with `.range()`.
- Never compute cost or profit in the browser for saving. The database does it.
- All screens must work on a phone (min width 360px) and a desktop.

---

## 6. What the owner does (one-time setup)

1. ✅ Created GitHub account `smiittmehtaa-tech` and repo `lights-manager`.
2. ✅ Created Supabase account.
3. ✅ Supabase project `lights-manager` created
   (URL `https://ffldbvcrkmzwcjczbqax.supabase.co`).
4. ✅ Supabase → SQL Editor: ran `supabase/schema.sql`.
5. Supabase → Authentication → Sign In / Providers: turn **OFF "Allow new
   users to sign up"**.
6. Supabase → Authentication → Users → Add user (your email + password,
   auto-confirm) → SQL Editor: run `supabase/make-me-owner.sql` with your email.
7. ✅ GitHub Actions secrets `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` added.
8. ✅ GitHub Pages source = GitHub Actions. Site shows "Connected".
9. ✅ SQL Editor: ran migrations 002 and 003.
11. ✅ Ran migration 004 (in 5 small parts from the phone) and re-deployed
    `admin-users` (Verify JWT OFF). Note: an earlier copy was saved under the
    random name `bright-function` — not used, can be deleted.
    Tip: the owner often works from a phone; long SQL pasted on a phone gets
    cut off. Give SQL in parts of ~6 KB, each safe to re-run.
10. Edge Functions → Deploy a new function → Via Editor → name
    `admin-users` → paste `supabase/functions/admin-users/index.ts` →
    Deploy → in the function's settings turn **Verify JWT OFF** → Save.

Note: since 24-12-2026 the owner has connected Supabase to Claude, so
Claude runs migrations and deploys Edge Functions itself through the
Supabase connector (project ref `ffldbvcrkmzwcjczbqax`); the owner no longer
pastes SQL. This is the LIVE database: test on local Postgres first, still
save every change as a numbered migration file, and ask the owner before
anything that deletes or overwrites data. Claude's cloud machine cannot open
the website directly (blocked by its network), and cannot set GitHub secrets. It CAN re-run
GitHub Actions with `gh run rerun`.
