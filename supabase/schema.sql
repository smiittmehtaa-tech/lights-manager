-- =====================================================================
--  LIGHTS MANAGER  —  Supabase database setup  (Phase 1, Phase-2-ready)
-- ---------------------------------------------------------------------
--  HOW TO RUN: Supabase dashboard → SQL Editor → New query →
--  paste this WHOLE file → Run.  Run it ONCE on a new, empty project.
--
--  Security model (the repository is public, so ALL security is here):
--    * Every table has Row Level Security (RLS) switched on.
--    * Roles live in public.profiles:  owner  >  admin  >  staff.
--    * Staff can NOT read vendors, import batches, lots or sales tables
--      at all. They only use the "safe" functions at the bottom of this
--      file (search_lots_for_sale, record_sales, list_sales_safe, ...),
--      which never return RMB price, landing cost, wholesale price,
--      profit or vendor names.
--    * The cost of every sale is copied onto the sale row BY THE
--      DATABASE (trigger), so changing a lot price later never changes
--      old profit, and staff never see the cost.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. SMALL HELPERS
-- ---------------------------------------------------------------------

-- Today's date in India (Asia/Kolkata), whatever the server timezone.
create or replace function public.ist_today() returns date
language sql stable set search_path = '' as $$
  select (now() at time zone 'Asia/Kolkata')::date
$$;

-- Model numbers are matched ignoring case, spaces, - _ . / \
-- so "td-101", "TD-101 " and "TD 101" are the same product.
create or replace function public.normalize_model(p text) returns text
language sql immutable set search_path = '' as $$
  select upper(regexp_replace(coalesce(p, ''), '[\s\-_./\\]+', '', 'g'))
$$;

-- Keeps updated_at current on every edit.
create or replace function public.set_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;


-- ---------------------------------------------------------------------
-- 2. SETTINGS (one row) AND LOCATIONS
-- ---------------------------------------------------------------------

create table public.app_settings (
  id                    int primary key default 1 check (id = 1),
  business_name         text not null default 'My Lights Business',
  -- GST is OFF by default. The owner can switch it on later.
  gst_enabled           boolean not null default false,
  gst_rate              numeric(5,2) not null default 18
                        check (gst_rate >= 0 and gst_rate <= 100),
  -- Which cost reports use first; every report can switch basis.
  default_profit_basis  text not null default 'wholesale'
                        check (default_profit_basis in ('landing', 'wholesale')),
  updated_at            timestamptz not null default now()
);
insert into public.app_settings (id) values (1);

-- Godown, shops, other-state points. Used for "which shop sold it" now,
-- and for stock per location in Phase 2.
create table public.locations (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  kind        text not null default 'shop'
              check (kind in ('godown', 'shop', 'state', 'other')),
  city        text,
  state       text,
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index locations_name_uq on public.locations (lower(name));
insert into public.locations (name, kind, city, state)
values ('Bhiwandi Godown', 'godown', 'Bhiwandi', 'Maharashtra');


-- ---------------------------------------------------------------------
-- 3. USERS AND ROLES
-- ---------------------------------------------------------------------

create table public.profiles (
  id                   uuid primary key references auth.users (id) on delete cascade,
  full_name            text not null default '',
  login                text,               -- email or username, for display
  role                 text not null default 'staff'
                       check (role in ('owner', 'admin', 'staff')),
  default_location_id  uuid references public.locations (id) on delete set null,
  -- New accounts start INACTIVE. Only the app's "create user" function
  -- (or the owner) activates them, so a stray sign-up can do nothing.
  active               boolean not null default false,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
-- Exactly one owner account can exist.
create unique index profiles_one_owner on public.profiles ((true)) where role = 'owner';

-- Role of the logged-in user (null if not logged in or inactive).
create or replace function public.my_role() returns text
language sql stable security definer set search_path = '' as $$
  select role from public.profiles where id = auth.uid() and active
$$;
create or replace function public.is_active_user() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.my_role() is not null
$$;
create or replace function public.is_admin() returns boolean   -- owner OR admin
language sql stable security definer set search_path = '' as $$
  select coalesce(public.my_role() in ('owner', 'admin'), false)
$$;
create or replace function public.is_owner() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.my_role() = 'owner', false)
$$;

-- Every new login account gets a profile automatically (inactive staff).
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, full_name, login, role, active)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'full_name', ''),
          new.email, 'staff', false)
  on conflict (id) do nothing;
  return new;
end $$;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Protects roles. (When auth.uid() is null the change comes from the
-- Supabase SQL editor or the server-side user function: allowed.)
create or replace function public.guard_profile_update() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    return new;
  end if;
  if old.role = 'owner' and (new.role <> 'owner' or not new.active) then
    raise exception 'The owner account cannot be demoted or deactivated from the app.';
  end if;
  if new.role = 'owner' and old.role <> 'owner' then
    raise exception 'There can be only one owner.';
  end if;
  if new.role <> old.role and not public.is_owner() then
    raise exception 'Only the owner can change roles.';
  end if;
  if new.id = auth.uid() and not new.active then
    raise exception 'You cannot deactivate your own account.';
  end if;
  return new;
end $$;
create trigger profiles_guard before update on public.profiles
  for each row execute function public.guard_profile_update();
create trigger profiles_updated before update on public.profiles
  for each row execute function public.set_updated_at();


-- ---------------------------------------------------------------------
-- 4. VENDORS AND THEIR SAVED EXCEL COLUMN MAPPINGS
-- ---------------------------------------------------------------------

create table public.vendors (
  id              uuid primary key default gen_random_uuid(),
  name            text not null check (btrim(name) <> ''),
  contact_person  text,
  phone           text,
  email           text,
  wechat          text,
  address         text,
  notes           text,
  active          boolean not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create unique index vendors_name_uq on public.vendors (lower(btrim(name)));
create trigger vendors_updated before update on public.vendors
  for each row execute function public.set_updated_at();

-- One saved mapping per vendor, reused automatically on the next upload.
-- column_map example:
--   {"model_no":"Item No.","name":"Product","rmb_price":"Unit Price(RMB)",
--    "quantity":"QTY","pcs_per_set":"PCS/SET","photo_url":"Picture"}
create table public.vendor_import_mappings (
  vendor_id            uuid primary key references public.vendors (id) on delete cascade,
  sheet_name           text,
  header_row           int check (header_row >= 1),
  column_map           jsonb not null default '{}'::jsonb,
  price_basis          text not null default 'piece' check (price_basis in ('piece', 'set')),
  qty_basis            text not null default 'piece' check (qty_basis in ('piece', 'set')),
  default_pcs_per_set  int not null default 1 check (default_pcs_per_set > 0),
  updated_at           timestamptz not null default now()
);
create trigger vendor_import_mappings_updated before update on public.vendor_import_mappings
  for each row execute function public.set_updated_at();


-- ---------------------------------------------------------------------
-- 5. PRODUCTS  (the item itself — one row per model number)
-- ---------------------------------------------------------------------

create table public.products (
  id           uuid primary key default gen_random_uuid(),
  model_no     text not null check (btrim(model_no) <> ''),
  model_key    text generated always as
               (upper(regexp_replace(model_no, '[\s\-_./\\]+', '', 'g'))) stored,
  name         text,
  description  text,
  category     text,
  photo_path   text,     -- photo uploaded to Supabase Storage (bucket product-photos)
  photo_url    text,     -- or a web link taken from the vendor Excel
  active       boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create unique index products_model_key_uq on public.products (model_key);
create index products_name_idx on public.products (lower(name));
create trigger products_updated before update on public.products
  for each row execute function public.set_updated_at();


-- ---------------------------------------------------------------------
-- 6. IMPORT BATCHES  (one per Excel upload)  AND  PURCHASE LOTS
--    Old lots are NEVER overwritten: every upload makes new lots.
-- ---------------------------------------------------------------------

create table public.import_batches (
  id             uuid primary key default gen_random_uuid(),
  vendor_id      uuid not null references public.vendors (id) on delete restrict,
  batch_date     date not null default public.ist_today(),
  file_name      text,
  sheet_name     text,
  notes          text,
  rows_imported  int not null default 0,
  -- Phase 2: shipment_id uuid references shipments(id)  (added later)
  created_by     uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at     timestamptz not null default now()
);
create index import_batches_vendor_idx on public.import_batches (vendor_id, batch_date);

create table public.purchase_lots (
  id                         uuid primary key default gen_random_uuid(),
  product_id                 uuid not null references public.products (id) on delete restrict,
  batch_id                   uuid not null references public.import_batches (id) on delete cascade,
  vendor_id                  uuid not null references public.vendors (id) on delete restrict, -- copied from batch
  vendor_model_no            text,         -- model number exactly as in the vendor Excel
  pcs_per_set                int  not null default 1 check (pcs_per_set > 0),
  price_basis                text not null default 'piece' check (price_basis in ('piece', 'set')),
  rmb_price                  numeric(14,4) check (rmb_price >= 0),   -- as given in the Excel
  rmb_cost_per_piece         numeric(14,4) generated always as
                             (case when price_basis = 'set' then rmb_price / pcs_per_set
                                   else rmb_price end) stored,
  qty_imported_pieces        int  not null default 0 check (qty_imported_pieces >= 0), -- 0 = not recorded
  -- INR, always PER PIECE (the app converts if you type a set price)
  landing_cost_per_piece     numeric(14,4) check (landing_cost_per_piece >= 0),
  wholesale_price_per_piece  numeric(14,4) check (wholesale_price_per_piece >= 0),
  source_row                 int,          -- row number in the Excel file
  extra                      jsonb,        -- all other columns of that Excel row, kept for reference
  notes                      text,
  created_at                 timestamptz not null default now(),
  updated_at                 timestamptz not null default now(),
  unique (product_id, batch_id)
);
create index purchase_lots_batch_idx on public.purchase_lots (batch_id);
create index purchase_lots_vendor_idx on public.purchase_lots (vendor_id);

-- vendor_id on a lot always equals its batch's vendor.
create or replace function public.lots_set_vendor() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  select b.vendor_id into new.vendor_id from public.import_batches b where b.id = new.batch_id;
  return new;
end $$;
create trigger purchase_lots_vendor before insert or update of batch_id on public.purchase_lots
  for each row execute function public.lots_set_vendor();
create trigger purchase_lots_updated before update on public.purchase_lots
  for each row execute function public.set_updated_at();


-- ---------------------------------------------------------------------
-- 7. SALES  (one row per item sold; a bill can have many rows)
-- ---------------------------------------------------------------------

create table public.sales (
  id                        uuid primary key default gen_random_uuid(),
  sale_date                 date not null default public.ist_today(),
  location_id               uuid references public.locations (id) on delete restrict,
  bill_no                   text,
  lot_id                    uuid not null references public.purchase_lots (id) on delete restrict,
  product_id                uuid not null references public.products (id) on delete restrict, -- from lot
  sale_unit                 text not null default 'piece' check (sale_unit in ('piece', 'set')),
  quantity                  int  not null check (quantity > 0),
  pcs_per_set               int  not null default 1 check (pcs_per_set > 0),  -- copied from lot
  pieces                    int  generated always as
                            (case when sale_unit = 'set' then quantity * pcs_per_set
                                  else quantity end) stored,
  unit_price                numeric(14,2) not null check (unit_price >= 0), -- per set or per piece
  is_return                 boolean not null default false,  -- customer return: counts as minus
  gst_included              boolean not null default false,
  gst_rate                  numeric(5,2) not null default 0 check (gst_rate >= 0 and gst_rate <= 100),
  amount                    numeric(14,2) generated always as (quantity * unit_price) stored,
  net_amount                numeric(14,4) generated always as
                            (case when gst_included then quantity * unit_price * 100 / (100 + gst_rate)
                                  else quantity * unit_price end) stored,  -- amount without GST
  -- COST SNAPSHOT, copied from the lot by the database when the sale is saved.
  landing_cost_per_piece    numeric(14,4),
  wholesale_cost_per_piece  numeric(14,4),
  notes                     text,
  created_by                uuid references public.profiles (id) on delete set null,
  created_at                timestamptz not null default now(),
  updated_by                uuid references public.profiles (id) on delete set null,
  updated_at                timestamptz not null default now()
);
create index sales_date_idx on public.sales (sale_date);
create index sales_lot_idx on public.sales (lot_id);
create index sales_product_idx on public.sales (product_id);
create index sales_created_by_idx on public.sales (created_by, sale_date);

-- Fills product, pcs_per_set and the cost snapshot from the lot.
-- Nobody (not even admin, from the app) can type a cost onto a sale.
create or replace function public.sales_fill_snapshot() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  l public.purchase_lots%rowtype;
  s public.app_settings%rowtype;
begin
  if tg_op = 'INSERT' or new.lot_id is distinct from old.lot_id then
    select * into l from public.purchase_lots where id = new.lot_id;
    if not found then
      raise exception 'Lot not found.';
    end if;
    new.product_id               := l.product_id;
    new.pcs_per_set              := l.pcs_per_set;
    new.landing_cost_per_piece   := l.landing_cost_per_piece;
    new.wholesale_cost_per_piece := l.wholesale_price_per_piece;
  elsif coalesce(current_setting('app.refreshing_costs', true), '') <> 'on' then
    new.product_id               := old.product_id;
    new.pcs_per_set              := old.pcs_per_set;
    new.landing_cost_per_piece   := old.landing_cost_per_piece;
    new.wholesale_cost_per_piece := old.wholesale_cost_per_piece;
  end if;

  if new.gst_included then
    if new.gst_rate = 0 then
      select * into s from public.app_settings where id = 1;
      new.gst_rate := s.gst_rate;
    end if;
  else
    new.gst_rate := 0;
  end if;

  if tg_op = 'INSERT' then
    new.created_by := coalesce(auth.uid(), new.created_by);
    new.created_at := now();
  else
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    new.updated_by := auth.uid();
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger sales_snapshot before insert or update on public.sales
  for each row execute function public.sales_fill_snapshot();


-- ---------------------------------------------------------------------
-- 8. ROW LEVEL SECURITY
-- ---------------------------------------------------------------------

alter table public.app_settings            enable row level security;
alter table public.locations               enable row level security;
alter table public.profiles                enable row level security;
alter table public.vendors                 enable row level security;
alter table public.vendor_import_mappings  enable row level security;
alter table public.products                enable row level security;
alter table public.import_batches          enable row level security;
alter table public.purchase_lots           enable row level security;
alter table public.sales                   enable row level security;

-- Settings: everyone logged in can read; only the owner changes them.
create policy settings_read   on public.app_settings for select using (public.is_active_user());
create policy settings_update on public.app_settings for update
  using (public.is_owner()) with check (public.is_owner());

-- Locations: everyone logged in can read; owner/admin manage.
create policy locations_read  on public.locations for select using (public.is_active_user());
create policy locations_write on public.locations for all
  using (public.is_admin()) with check (public.is_admin());

-- Profiles: you see yourself; owner/admin see everybody.
-- Owner edits anyone; admin edits staff only (and cannot change roles).
-- Accounts are CREATED only by the server-side "admin-users" function.
create policy profiles_read on public.profiles for select
  using (id = auth.uid() or public.is_admin());
create policy profiles_update on public.profiles for update
  using (public.is_owner() or (public.is_admin() and role = 'staff'))
  with check (public.is_owner() or (public.is_admin() and role = 'staff'));

-- Products: everyone logged in can read (model, name, photo — no prices).
create policy products_read  on public.products for select using (public.is_active_user());
create policy products_write on public.products for all
  using (public.is_admin()) with check (public.is_admin());

-- Owner/admin ONLY. Staff get nothing from these tables.
create policy vendors_admin  on public.vendors for all
  using (public.is_admin()) with check (public.is_admin());
create policy mappings_admin on public.vendor_import_mappings for all
  using (public.is_admin()) with check (public.is_admin());
create policy lots_admin     on public.purchase_lots for all
  using (public.is_admin()) with check (public.is_admin());
create policy sales_admin    on public.sales for all
  using (public.is_admin()) with check (public.is_admin());

create policy batches_read   on public.import_batches for select using (public.is_admin());
create policy batches_insert on public.import_batches for insert with check (public.is_admin());
create policy batches_update on public.import_batches for update
  using (public.is_admin()) with check (public.is_admin());
create policy batches_delete on public.import_batches for delete using (public.is_owner()); -- owner only


-- ---------------------------------------------------------------------
-- 9. VIEWS FOR OWNER/ADMIN  (security_invoker = RLS still applies,
--    so staff reading these views get zero rows)
-- ---------------------------------------------------------------------

-- Every lot with its label, e.g. "TD-101 (Vendor A, Dec 2026)",
-- and how many pieces have been sold so far.
create view public.lots_v with (security_invoker = true) as
select
  l.*,
  p.model_no,
  p.name                                    as product_name,
  p.category,
  v.name                                    as vendor_name,
  b.batch_date,
  b.file_name,
  row_number() over (partition by l.product_id order by b.batch_date, l.created_at) as lot_no,
  p.model_no || ' (' || v.name || ', ' || to_char(b.batch_date, 'Mon YYYY') || ')'  as lot_label,
  coalesce(s.sold_pieces, 0)                as sold_pieces,
  case when l.qty_imported_pieces > 0
       then l.qty_imported_pieces - coalesce(s.sold_pieces, 0) end                  as remaining_pieces
from public.purchase_lots l
join public.products p        on p.id = l.product_id
join public.import_batches b  on b.id = l.batch_id
join public.vendors v         on v.id = l.vendor_id
left join (
  select lot_id, sum(case when is_return then -pieces else pieces end) as sold_pieces
  from public.sales group by lot_id
) s on s.lot_id = l.id;

-- Every sale line with money already signed (returns are negative) and
-- profit on BOTH bases. Profit is null when that cost is missing.
create view public.sales_report_v with (security_invoker = true) as
select
  x.*,
  x.signed_net_amount - x.landing_cost_total    as landing_profit,
  x.signed_net_amount - x.wholesale_cost_total  as wholesale_profit
from (
  select
    s.*,
    p.model_no,
    p.name                                       as product_name,
    p.category,
    l.vendor_id,
    v.name                                       as vendor_name,
    b.batch_date,
    p.model_no || ' (' || v.name || ', ' || to_char(b.batch_date, 'Mon YYYY') || ')' as lot_label,
    loc.name                                     as location_name,
    pr.full_name                                 as entered_by,
    case when s.is_return then -1 else 1 end     as sign,
    case when s.is_return then -s.quantity else s.quantity end   as signed_quantity,
    case when s.is_return then -s.pieces   else s.pieces   end   as signed_pieces,
    case when s.is_return then -s.amount   else s.amount   end   as signed_amount,
    case when s.is_return then -s.net_amount else s.net_amount end as signed_net_amount,
    (case when s.is_return then -s.pieces else s.pieces end) * s.landing_cost_per_piece   as landing_cost_total,
    (case when s.is_return then -s.pieces else s.pieces end) * s.wholesale_cost_per_piece as wholesale_cost_total,
    s.landing_cost_per_piece   is null           as landing_cost_missing,
    s.wholesale_cost_per_piece is null           as wholesale_cost_missing
  from public.sales s
  join public.products p        on p.id = s.product_id
  join public.purchase_lots l   on l.id = s.lot_id
  join public.import_batches b  on b.id = l.batch_id
  join public.vendors v         on v.id = l.vendor_id
  left join public.locations loc on loc.id = s.location_id
  left join public.profiles pr   on pr.id = s.created_by
) x;


-- ---------------------------------------------------------------------
-- 10. "SAFE" FUNCTIONS USED BY STAFF (and by owner/admin too)
--     These run with extra rights but return ONLY safe columns.
-- ---------------------------------------------------------------------

-- Search by model number or name. Returns every lot of the matching
-- products. Staff see "TD-101 (Lot 2, Dec 2026)" — no vendor name.
-- is_default marks the oldest lot that still has pieces left.
create or replace function public.search_lots_for_sale(p_query text)
returns table (
  lot_id            uuid,
  product_id        uuid,
  model_no          text,
  product_name      text,
  photo_path        text,
  photo_url         text,
  lot_no            int,
  lot_label         text,
  batch_month       text,
  pcs_per_set       int,
  remaining_pieces  int,
  is_default        boolean
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_admin boolean := public.is_admin();
  v_key   text    := public.normalize_model(p_query);
  v_q     text    := btrim(coalesce(p_query, ''));
begin
  if not public.is_active_user() then
    raise exception 'Not allowed.';
  end if;
  if length(v_q) < 1 then
    return;
  end if;

  return query
  with prods as (
    select p.* from public.products p
    where p.active
      and ((v_key <> '' and p.model_key like v_key || '%')
           or p.name ilike '%' || v_q || '%')
    order by (p.model_key = v_key) desc, p.model_no
    limit 30
  ),
  lots as (
    select
      l.id, l.product_id, p.model_no, p.name, p.photo_path, p.photo_url,
      v.name as vendor_name, b.batch_date, l.created_at, l.pcs_per_set,
      case when l.qty_imported_pieces > 0 then
        l.qty_imported_pieces - coalesce((
          select sum(case when s.is_return then -s.pieces else s.pieces end)
          from public.sales s where s.lot_id = l.id), 0)::int
      end as remaining,
      row_number() over (partition by l.product_id order by b.batch_date, l.created_at)::int as lot_no
    from prods p
    join public.purchase_lots l  on l.product_id = p.id
    join public.import_batches b on b.id = l.batch_id
    join public.vendors v        on v.id = l.vendor_id
  ),
  defaults as (
    -- oldest lot with stock left (or stock not recorded); else the newest lot
    select distinct on (product_id) id as default_id
    from lots
    order by product_id,
             (remaining is not null and remaining <= 0),
             case when remaining is null or remaining > 0 then batch_date end asc,
             batch_date desc, created_at
  )
  select
    lots.id, lots.product_id, lots.model_no, lots.name, lots.photo_path, lots.photo_url,
    lots.lot_no,
    lots.model_no || ' (' ||
      case when v_admin then lots.vendor_name else 'Lot ' || lots.lot_no end ||
      ', ' || to_char(lots.batch_date, 'Mon YYYY') || ')',
    to_char(lots.batch_date, 'Mon YYYY'),
    lots.pcs_per_set,
    lots.remaining,
    lots.id in (select default_id from defaults)
  from lots
  order by lots.model_no, lots.lot_no;
end $$;

-- Save one bill / many items at once.
-- p_items = [{"lot_id":"...","sale_unit":"set","quantity":1,
--             "unit_price":15000,"is_return":false,"gst_included":false,
--             "notes":""}, ...]
create or replace function public.record_sales(
  p_sale_date   date,
  p_location_id uuid,
  p_bill_no     text,
  p_items       jsonb
) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_count int;
begin
  if not public.is_active_user() then
    raise exception 'Not allowed.';
  end if;
  if p_sale_date is null then
    raise exception 'Please choose a date.';
  end if;
  if p_sale_date > public.ist_today() then
    raise exception 'Sale date cannot be in the future.';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'No items to save.';
  end if;

  insert into public.sales
    (sale_date, location_id, bill_no, lot_id, sale_unit, quantity,
     unit_price, is_return, gst_included, notes)
  select p_sale_date, p_location_id, nullif(btrim(p_bill_no), ''),
         i.lot_id, coalesce(i.sale_unit, 'piece'), i.quantity,
         i.unit_price, coalesce(i.is_return, false), coalesce(i.gst_included, false),
         nullif(btrim(i.notes), '')
  from jsonb_to_recordset(p_items) as i(
    lot_id uuid, sale_unit text, quantity int, unit_price numeric,
    is_return boolean, gst_included boolean, notes text);

  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- Sales of one date, safe columns only.
-- Staff: only their own entries. Owner/admin: everybody's.
create or replace function public.list_sales_safe(p_date date)
returns table (
  id            uuid,
  sale_date     date,
  location_id   uuid,
  location_name text,
  bill_no       text,
  lot_id        uuid,
  product_id    uuid,
  model_no      text,
  product_name  text,
  lot_label     text,
  sale_unit     text,
  quantity      int,
  pcs_per_set   int,
  pieces        int,
  unit_price    numeric,
  amount        numeric,
  is_return     boolean,
  gst_included  boolean,
  notes         text,
  entered_by    text,
  created_at    timestamptz,
  can_edit      boolean
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_admin boolean := public.is_admin();
  v_me    uuid    := auth.uid();
begin
  if not public.is_active_user() then
    raise exception 'Not allowed.';
  end if;

  return query
  select
    s.id, s.sale_date, s.location_id, loc.name, s.bill_no, s.lot_id, s.product_id,
    p.model_no, p.name,
    p.model_no || ' (' ||
      case when v_admin then v.name
           else 'Lot ' || (select count(*) from public.purchase_lots l2
                           join public.import_batches b2 on b2.id = l2.batch_id
                           where l2.product_id = l.product_id
                             and (b2.batch_date, l2.created_at) <= (b.batch_date, l.created_at))
      end || ', ' || to_char(b.batch_date, 'Mon YYYY') || ')',
    s.sale_unit, s.quantity, s.pcs_per_set, s.pieces, s.unit_price, s.amount,
    s.is_return, s.gst_included, s.notes, pr.full_name, s.created_at,
    (v_admin or (s.created_by = v_me
                 and (s.created_at at time zone 'Asia/Kolkata')::date = public.ist_today()))
  from public.sales s
  join public.products p        on p.id = s.product_id
  join public.purchase_lots l   on l.id = s.lot_id
  join public.import_batches b  on b.id = l.batch_id
  join public.vendors v         on v.id = l.vendor_id
  left join public.locations loc on loc.id = s.location_id
  left join public.profiles pr   on pr.id = s.created_by
  where s.sale_date = p_date
    and (v_admin or s.created_by = v_me)
  order by s.created_at;
end $$;

-- May the current user change this sale?
-- Owner/admin: always. Staff: only their own entry, on the day they made it.
create or replace function public.can_edit_sale(p_sale_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_admin()
      or exists (select 1 from public.sales s
                 where s.id = p_sale_id
                   and s.created_by = auth.uid()
                   and public.is_active_user()
                   and (s.created_at at time zone 'Asia/Kolkata')::date = public.ist_today())
$$;

create or replace function public.update_sale_safe(
  p_sale_id      uuid,
  p_sale_date    date,
  p_location_id  uuid,
  p_bill_no      text,
  p_lot_id       uuid,
  p_sale_unit    text,
  p_quantity     int,
  p_unit_price   numeric,
  p_is_return    boolean,
  p_gst_included boolean,
  p_notes        text
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.can_edit_sale(p_sale_id) then
    raise exception 'You are not allowed to change this sale.';
  end if;
  if p_sale_date > public.ist_today() then
    raise exception 'Sale date cannot be in the future.';
  end if;
  update public.sales set
    sale_date    = p_sale_date,
    location_id  = p_location_id,
    bill_no      = nullif(btrim(p_bill_no), ''),
    lot_id       = p_lot_id,
    sale_unit    = p_sale_unit,
    quantity     = p_quantity,
    unit_price   = p_unit_price,
    is_return    = coalesce(p_is_return, false),
    gst_included = coalesce(p_gst_included, false),
    gst_rate     = case when coalesce(p_gst_included, false) = gst_included then gst_rate else 0 end,
    notes        = nullif(btrim(p_notes), '')
  where id = p_sale_id;
end $$;

create or replace function public.delete_sale_safe(p_sale_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.can_edit_sale(p_sale_id) then
    raise exception 'You are not allowed to delete this sale.';
  end if;
  delete from public.sales where id = p_sale_id;
end $$;


-- ---------------------------------------------------------------------
-- 11. OWNER/ADMIN FUNCTIONS
-- ---------------------------------------------------------------------

-- Which of these model numbers already exist? (used by the import preview)
create or replace function public.existing_models(p_models text[])
returns table (input_model text, product_id uuid, model_no text, product_name text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not public.is_admin() then
    raise exception 'Not allowed.';
  end if;
  return query
  select m, p.id, p.model_no, p.name
  from unnest(p_models) as m
  join public.products p on p.model_key = public.normalize_model(m);
end $$;

-- Save one whole Excel upload in ONE step: either everything is saved
-- or nothing is (no half-imports). Creates the batch, any new products
-- and one NEW lot per row. Existing products only get empty fields
-- filled in; existing lots are never touched.
-- p_rows = [{"model_no":"TD-101","name":"...","description":"...",
--            "category":"...","photo_url":"...","rmb_price":120.5,
--            "qty_pieces":24,"pcs_per_set":1,"price_basis":"piece",
--            "source_row":5,"extra":{...}}, ...]
create or replace function public.import_vendor_file(
  p_vendor_id   uuid,
  p_batch_date  date,
  p_file_name   text,
  p_sheet_name  text,
  p_notes       text,
  p_rows        jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_batch_id     uuid;
  v_new_products int;
  v_lots         int;
  v_dupes        text;
begin
  if not public.is_admin() then
    raise exception 'Not allowed.';
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'No rows to import.';
  end if;

  create temporary table tmp_rows on commit drop as
  select r.*, public.normalize_model(r.model_no) as model_key
  from jsonb_to_recordset(p_rows) as r(
    model_no text, name text, description text, category text, photo_url text,
    rmb_price numeric, qty_pieces int, pcs_per_set int, price_basis text,
    source_row int, extra jsonb);

  if exists (select 1 from tmp_rows where model_key = '') then
    raise exception 'Some rows have no model number.';
  end if;
  select string_agg(model_no, ', ') into v_dupes from (
    select min(model_no) as model_no from tmp_rows group by model_key having count(*) > 1 limit 20
  ) d;
  if v_dupes is not null then
    raise exception 'These model numbers appear more than once in the file: %', v_dupes;
  end if;

  insert into public.import_batches (vendor_id, batch_date, file_name, sheet_name, notes, rows_imported)
  values (p_vendor_id, coalesce(p_batch_date, public.ist_today()), p_file_name, p_sheet_name,
          nullif(btrim(p_notes), ''), jsonb_array_length(p_rows))
  returning id into v_batch_id;

  with ins as (
    insert into public.products (model_no, name, description, category, photo_url)
    select btrim(model_no), nullif(btrim(name), ''), nullif(btrim(description), ''),
           nullif(btrim(category), ''), nullif(btrim(photo_url), '')
    from tmp_rows
    on conflict (model_key) do update set
      name        = coalesce(public.products.name,        excluded.name),
      description = coalesce(public.products.description, excluded.description),
      category    = coalesce(public.products.category,    excluded.category),
      photo_url   = coalesce(public.products.photo_url,   excluded.photo_url)
    returning (xmax = 0) as inserted
  )
  select count(*) filter (where inserted) into v_new_products from ins;

  insert into public.purchase_lots
    (product_id, batch_id, vendor_id, vendor_model_no, pcs_per_set, price_basis,
     rmb_price, qty_imported_pieces, source_row, extra)
  select p.id, v_batch_id, p_vendor_id, t.model_no, coalesce(t.pcs_per_set, 1),
         coalesce(t.price_basis, 'piece'), t.rmb_price, coalesce(t.qty_pieces, 0),
         t.source_row, t.extra
  from tmp_rows t
  join public.products p on p.model_key = t.model_key;
  get diagnostics v_lots = row_count;

  return jsonb_build_object(
    'batch_id', v_batch_id,
    'new_products', v_new_products,
    'existing_products', v_lots - v_new_products,
    'lots_created', v_lots);
end $$;

-- After filling in missing lot prices: copy them onto sales that were
-- saved while the price was still empty. Costs already saved on a sale
-- are NEVER changed.
create or replace function public.refresh_missing_sale_costs() returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_count int;
begin
  if not public.is_admin() then
    raise exception 'Not allowed.';
  end if;
  perform set_config('app.refreshing_costs', 'on', true);
  update public.sales s set
    landing_cost_per_piece   = coalesce(s.landing_cost_per_piece,   l.landing_cost_per_piece),
    wholesale_cost_per_piece = coalesce(s.wholesale_cost_per_piece, l.wholesale_price_per_piece)
  from public.purchase_lots l
  where l.id = s.lot_id
    and ((s.landing_cost_per_piece   is null and l.landing_cost_per_piece    is not null)
      or (s.wholesale_cost_per_piece is null and l.wholesale_price_per_piece is not null));
  get diagnostics v_count = row_count;
  perform set_config('app.refreshing_costs', 'off', true);
  return v_count;
end $$;

-- Report totals for a date range (both profit bases).
create or replace function public.report_totals(p_from date, p_to date)
returns table (
  lines                   bigint,
  pieces                  bigint,
  amount                  numeric,
  net_amount              numeric,
  landing_cost            numeric,
  wholesale_cost          numeric,
  landing_profit          numeric,
  wholesale_profit        numeric,
  landing_missing_lines   bigint,
  wholesale_missing_lines bigint
)
language plpgsql stable security invoker set search_path = '' as $$
#variable_conflict use_column
begin
  if not public.is_admin() then
    raise exception 'Not allowed.';
  end if;
  return query
  select count(*), coalesce(sum(r.signed_pieces), 0)::bigint,
         coalesce(sum(r.signed_amount), 0), coalesce(sum(r.signed_net_amount), 0),
         coalesce(sum(r.landing_cost_total), 0), coalesce(sum(r.wholesale_cost_total), 0),
         coalesce(sum(r.landing_profit), 0), coalesce(sum(r.wholesale_profit), 0),
         count(*) filter (where r.landing_cost_missing),
         count(*) filter (where r.wholesale_cost_missing)
  from public.sales_report_v r
  where r.sale_date between p_from and p_to;
end $$;

-- Report grouped by 'day', 'product', 'vendor', 'location' or 'category'.
create or replace function public.report_grouped(p_from date, p_to date, p_group text)
returns table (
  group_key               text,
  group_label             text,
  lines                   bigint,
  pieces                  bigint,
  amount                  numeric,
  net_amount              numeric,
  landing_cost            numeric,
  wholesale_cost          numeric,
  landing_profit          numeric,
  wholesale_profit        numeric,
  landing_missing_lines   bigint,
  wholesale_missing_lines bigint
)
language plpgsql stable security invoker set search_path = '' as $$
#variable_conflict use_column
begin
  if not public.is_admin() then
    raise exception 'Not allowed.';
  end if;
  if p_group not in ('day', 'product', 'vendor', 'location', 'category') then
    raise exception 'Unknown report grouping: %', p_group;
  end if;
  return query
  select g.k, min(g.label), count(*), coalesce(sum(g.signed_pieces), 0)::bigint,
         coalesce(sum(g.signed_amount), 0), coalesce(sum(g.signed_net_amount), 0),
         coalesce(sum(g.landing_cost_total), 0), coalesce(sum(g.wholesale_cost_total), 0),
         coalesce(sum(g.landing_profit), 0), coalesce(sum(g.wholesale_profit), 0),
         count(*) filter (where g.landing_cost_missing),
         count(*) filter (where g.wholesale_cost_missing)
  from (
    select r.*,
      case p_group
        when 'day'      then to_char(r.sale_date, 'YYYY-MM-DD')
        when 'product'  then r.product_id::text
        when 'vendor'   then r.vendor_id::text
        when 'location' then coalesce(r.location_id::text, '-')
        when 'category' then coalesce(r.category, '-')
      end as k,
      case p_group
        when 'day'      then to_char(r.sale_date, 'DD-MM-YYYY')
        when 'product'  then r.model_no || coalesce(' — ' || r.product_name, '')
        when 'vendor'   then r.vendor_name
        when 'location' then coalesce(r.location_name, '(no shop)')
        when 'category' then coalesce(r.category, '(no category)')
      end as label
    from public.sales_report_v r
    where r.sale_date between p_from and p_to
  ) g
  group by g.k
  order by min(g.k);
end $$;


-- ---------------------------------------------------------------------
-- 12. PERMISSIONS
--     Logged-out visitors (anon) get NOTHING. Logged-in users still go
--     through the RLS rules and function checks above.
-- ---------------------------------------------------------------------

-- Newer Supabase projects don't grant these automatically.
grant usage on schema public to authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;
revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon, public;
grant  execute on all functions in schema public to authenticated, service_role;
-- trigger-only functions: nobody calls these directly
revoke execute on function public.handle_new_user()       from authenticated;
revoke execute on function public.guard_profile_update()  from authenticated;
revoke execute on function public.sales_fill_snapshot()   from authenticated;
revoke execute on function public.lots_set_vendor()       from authenticated;


-- ---------------------------------------------------------------------
-- 13. PHOTO STORAGE (private bucket; logged-in users can view,
--     owner/admin can upload or delete)
-- ---------------------------------------------------------------------

insert into storage.buckets (id, name, public)
values ('product-photos', 'product-photos', false)
on conflict (id) do nothing;

create policy "photos read"   on storage.objects for select to authenticated
  using (bucket_id = 'product-photos' and public.is_active_user());
create policy "photos insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'product-photos' and public.is_admin());
create policy "photos update" on storage.objects for update to authenticated
  using (bucket_id = 'product-photos' and public.is_admin());
create policy "photos delete" on storage.objects for delete to authenticated
  using (bucket_id = 'product-photos' and public.is_admin());

-- =====================================================================
-- DONE.  Next: create your own login (Authentication → Users → Add user)
-- and run supabase/make-me-owner.sql with your email.
-- =====================================================================
