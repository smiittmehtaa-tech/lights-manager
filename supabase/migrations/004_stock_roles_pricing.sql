-- =====================================================================
--  004 — Owners, visibility switches, shops & godowns pricing, stock,
--        goods on the way, transfers, automatic landing/wholesale prices
--  Run once in Supabase → SQL Editor (after 001–003).
-- ---------------------------------------------------------------------
--  Roles from now on:
--   * OWNER  — can be several (main owner + uncle + brother). They manage
--              everything and see everything. Exactly one MAIN owner,
--              who can never be removed or changed from the app.
--   * ADMIN / STAFF — see only what the owner switches on in Settings
--              (role_permissions). They never read cost tables directly;
--              they use the "safe" functions below, which hide what they
--              are not allowed to see.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. MANY OWNERS, ONE MAIN OWNER
-- ---------------------------------------------------------------------
drop index if exists public.profiles_one_owner;
alter table public.profiles add column if not exists is_main_owner boolean not null default false;
create unique index if not exists profiles_one_main_owner on public.profiles ((true)) where is_main_owner;

update public.profiles set is_main_owner = true
where id = (select id from public.profiles where role = 'owner' and active order by created_at limit 1)
  and not exists (select 1 from public.profiles where is_main_owner);

-- "Can manage the business" = any active OWNER.
-- (is_admin() is used by many security rules; from now on it means owner.)
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.my_role() = 'owner', false)
$$;

create or replace function public.is_main_owner() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and active and is_main_owner)
$$;

create or replace function public.guard_profile_update() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    return new;            -- SQL editor or the server-side user function
  end if;
  if new.is_main_owner is distinct from old.is_main_owner then
    raise exception 'The main owner cannot be changed from the app.';
  end if;
  if old.is_main_owner and (new.role <> 'owner' or not new.active) then
    raise exception 'The main owner cannot be demoted or switched off.';
  end if;
  if new.role <> old.role and (new.role = 'owner' or old.role = 'owner') and not public.is_main_owner() then
    raise exception 'Only the main owner can add or remove owners.';
  end if;
  if new.role <> old.role and not public.is_owner() then
    raise exception 'Only an owner can change roles.';
  end if;
  if new.id = auth.uid() and not new.active then
    raise exception 'You cannot switch off your own account.';
  end if;
  return new;
end $$;


-- ---------------------------------------------------------------------
-- 2. WHAT ADMIN AND STAFF MAY SEE (switches in Settings)
-- ---------------------------------------------------------------------
create table if not exists public.role_permissions (
  role                text primary key check (role in ('admin', 'staff')),
  see_landing         boolean not null default false,
  see_wholesale       boolean not null default false,
  see_rmb             boolean not null default false,
  see_vendor          boolean not null default false,
  see_profit          boolean not null default false,
  see_selling_prices  boolean not null default true,   -- quote & final price
  see_stock           boolean not null default true,
  can_transfer        boolean not null default false,  -- move goods between places
  updated_at          timestamptz not null default now()
);
insert into public.role_permissions (role, see_wholesale, see_stock, see_selling_prices, can_transfer)
values ('admin', true, true, true, true), ('staff', false, true, true, false)
on conflict (role) do nothing;

-- Is the logged-in person allowed to see / do this? Owners: always.
create or replace function public.perm(p_what text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  r  text := public.my_role();
  rp public.role_permissions%rowtype;
begin
  if r is null then return false; end if;
  if r = 'owner' then return true; end if;
  select * into rp from public.role_permissions where role = r;
  if not found then return false; end if;
  return case p_what
    when 'landing'         then rp.see_landing
    when 'wholesale'       then rp.see_wholesale
    when 'rmb'             then rp.see_rmb
    when 'vendor'          then rp.see_vendor
    when 'profit'          then rp.see_profit
    when 'selling_prices'  then rp.see_selling_prices
    when 'stock'           then rp.see_stock
    when 'transfer'        then rp.can_transfer
    else false end;
end $$;

alter table public.role_permissions enable row level security;
drop policy if exists perms_read on public.role_permissions;
drop policy if exists perms_write on public.role_permissions;
create policy perms_read  on public.role_permissions for select using (public.is_active_user());
create policy perms_write on public.role_permissions for update
  using (public.is_owner()) with check (public.is_owner());


-- ---------------------------------------------------------------------
-- 3. SHOPS & GODOWNS: each has its own price settings
-- ---------------------------------------------------------------------
alter table public.locations
  add column if not exists profit_basis     text not null default 'landing'
                                            check (profit_basis in ('landing', 'wholesale')),
  add column if not exists quote_markup_pct numeric(7,2) not null default 60 check (quote_markup_pct >= 0),
  add column if not exists final_markup_pct numeric(7,2) not null default 40 check (final_markup_pct >= 0),
  add column if not exists sort_order       int not null default 0;

-- Rename the starter godown and add the owner's shops and godowns.
update public.locations set name = 'Bhiwandi'
where lower(name) = 'bhiwandi godown'
  and not exists (select 1 from public.locations where lower(name) = 'bhiwandi');
insert into public.locations (name, kind, city, state, sort_order)
select v.name, v.kind, v.city, 'Maharashtra', v.sort_order
from (values ('Mahavir', 'shop', 'Mumbai', 1), ('Ampere', 'shop', 'Mumbai', 2),
             ('Zest', 'shop', 'Mumbai', 3), ('Bhiwandi', 'godown', 'Bhiwandi', 4),
             ('Mumbai godown', 'godown', 'Mumbai', 5)) as v(name, kind, city, sort_order)
where not exists (select 1 from public.locations l where lower(l.name) = lower(v.name));
update public.locations set sort_order = 4 where lower(name) = 'bhiwandi' and sort_order = 0;


-- ---------------------------------------------------------------------
-- 4. IMPORTS: opening stock, goods arrived, goods on the way;
--    landed rate and wholesale % per shipment
-- ---------------------------------------------------------------------
alter table public.import_batches alter column vendor_id drop not null;
alter table public.purchase_lots  alter column vendor_id drop not null;

alter table public.import_batches
  add column if not exists kind          text not null default 'purchase'
                                         check (kind in ('purchase', 'opening')),
  add column if not exists status        text not null default 'received'
                                         check (status in ('incoming', 'received')),
  add column if not exists location_id   uuid references public.locations (id) on delete restrict,
  add column if not exists expected_date date,
  add column if not exists received_date date,
  add column if not exists landed_rate   numeric(12,4) check (landed_rate > 0),   -- ₹ per 1 RMB, landed
  add column if not exists wholesale_pct numeric(7,2)  check (wholesale_pct >= 0); -- default for the shipment

alter table public.purchase_lots
  add column if not exists wholesale_pct numeric(7,2) check (wholesale_pct >= 0);   -- this item's %

-- Name shown for a lot's source.
create or replace function public.lot_source(p_vendor_name text, p_kind text) returns text
language sql immutable set search_path = '' as $$
  select coalesce(p_vendor_name, case when p_kind = 'opening' then 'Opening stock' else 'No vendor' end)
$$;


-- ---------------------------------------------------------------------
-- 5. STOCK — every change is a movement, always in PIECES.
--    Stock of a lot in a place = sum of its movements there.
-- ---------------------------------------------------------------------
create table if not exists public.stock_movements (
  id           uuid primary key default gen_random_uuid(),
  lot_id       uuid not null references public.purchase_lots (id) on delete cascade,
  location_id  uuid not null references public.locations (id) on delete restrict,
  qty_pieces   int  not null check (qty_pieces <> 0),
  kind         text not null check (kind in ('opening', 'receipt', 'transfer_in', 'transfer_out',
                                            'sale', 'sale_return', 'adjustment')),
  ref_id       uuid,          -- the batch / transfer / sale that caused it
  moved_on     date not null default public.ist_today(),
  notes        text,
  created_by   uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at   timestamptz not null default now()
);
create index if not exists stock_movements_lot_loc_idx on public.stock_movements (lot_id, location_id);
create index if not exists stock_movements_ref_idx on public.stock_movements (ref_id);
alter table public.stock_movements enable row level security;
drop policy if exists movements_owner on public.stock_movements;
create policy movements_owner on public.stock_movements for all
  using (public.is_admin()) with check (public.is_admin());

-- Transfers between any two places.
create table if not exists public.stock_transfers (
  id                uuid primary key default gen_random_uuid(),
  from_location_id  uuid not null references public.locations (id) on delete restrict,
  to_location_id    uuid not null references public.locations (id) on delete restrict,
  transfer_date     date not null default public.ist_today(),
  notes             text,
  created_by        uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at        timestamptz not null default now(),
  check (from_location_id <> to_location_id)
);
create table if not exists public.stock_transfer_items (
  id           uuid primary key default gen_random_uuid(),
  transfer_id  uuid not null references public.stock_transfers (id) on delete cascade,
  lot_id       uuid not null references public.purchase_lots (id) on delete restrict,
  qty_pieces   int  not null check (qty_pieces > 0)
);
create index if not exists stock_transfer_items_transfer_idx on public.stock_transfer_items (transfer_id);
alter table public.stock_transfers      enable row level security;
alter table public.stock_transfer_items enable row level security;
drop policy if exists transfers_owner on public.stock_transfers;
drop policy if exists transfer_items_owner on public.stock_transfer_items;
create policy transfers_owner      on public.stock_transfers      for all using (public.is_admin()) with check (public.is_admin());
create policy transfer_items_owner on public.stock_transfer_items for all using (public.is_admin()) with check (public.is_admin());


-- ---------------------------------------------------------------------
-- 6. SALES: profit basis copied from the shop; customer; stock follows
-- ---------------------------------------------------------------------
alter table public.sales
  add column if not exists profit_basis   text check (profit_basis in ('landing', 'wholesale')),
  add column if not exists customer_name  text,
  add column if not exists customer_city  text;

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

  -- Profit basis comes from the shop/godown at the time of the sale.
  if tg_op = 'INSERT' or new.location_id is distinct from old.location_id or new.profit_basis is null then
    new.profit_basis := coalesce((select profit_basis from public.locations where id = new.location_id), 'landing');
  else
    new.profit_basis := old.profit_basis;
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

-- Every sale takes pieces out of that shop's stock (a return puts them back).
create or replace function public.sales_stock_sync() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then
    delete from public.stock_movements where ref_id = old.id and kind in ('sale', 'sale_return');
  end if;
  if tg_op in ('INSERT', 'UPDATE') and new.location_id is not null then
    insert into public.stock_movements (lot_id, location_id, qty_pieces, kind, ref_id, moved_on, created_by)
    values (new.lot_id, new.location_id,
            case when new.is_return then new.pieces else -new.pieces end,
            case when new.is_return then 'sale_return' else 'sale' end,
            new.id, new.sale_date, new.created_by);
  end if;
  return null;
end $$;
drop trigger if exists sales_stock on public.sales;
create trigger sales_stock after insert or update or delete on public.sales
  for each row execute function public.sales_stock_sync();


-- ---------------------------------------------------------------------
-- 7. VIEWS FOR OWNERS (rebuilt: vendor is now optional)
-- ---------------------------------------------------------------------
drop view if exists public.lots_v;
drop view if exists public.sales_report_v;
drop view if exists public.stock_v;

create view public.lots_v with (security_invoker = true) as
select
  l.*,
  p.model_no,
  p.name                                    as product_name,
  p.category,
  v.name                                    as vendor_name,
  b.kind                                    as batch_kind,
  b.status                                  as batch_status,
  b.batch_date,
  b.file_name,
  b.landed_rate,
  row_number() over (partition by l.product_id order by b.batch_date, l.created_at) as lot_no,
  p.model_no || ' (' || public.lot_source(v.name, b.kind) || ', ' || to_char(b.batch_date, 'Mon YYYY') || ')' as lot_label,
  coalesce(s.sold_pieces, 0)                as sold_pieces,
  coalesce(st.stock_pieces, 0)              as stock_pieces,
  case when b.status = 'incoming' then l.qty_imported_pieces else 0 end         as incoming_pieces
from public.purchase_lots l
join public.products p        on p.id = l.product_id
join public.import_batches b  on b.id = l.batch_id
left join public.vendors v    on v.id = l.vendor_id
left join (
  select lot_id, sum(case when is_return then -pieces else pieces end) as sold_pieces
  from public.sales group by lot_id
) s on s.lot_id = l.id
left join (
  select lot_id, sum(qty_pieces) as stock_pieces from public.stock_movements group by lot_id
) st on st.lot_id = l.id;

-- Stock of every lot in every place (only places that ever had it).
create view public.stock_v with (security_invoker = true) as
select m.lot_id, l.product_id, m.location_id, loc.name as location_name, loc.kind as location_kind,
       sum(m.qty_pieces)::int as qty_pieces
from public.stock_movements m
join public.purchase_lots l on l.id = m.lot_id
join public.locations loc   on loc.id = m.location_id
group by m.lot_id, l.product_id, m.location_id, loc.name, loc.kind;

create view public.sales_report_v with (security_invoker = true) as
select
  x.*,
  x.signed_net_amount - x.landing_cost_total    as landing_profit,
  x.signed_net_amount - x.wholesale_cost_total  as wholesale_profit,
  x.signed_net_amount - case when x.profit_basis = 'wholesale' then x.wholesale_cost_total
                             else x.landing_cost_total end as profit,
  case when x.profit_basis = 'wholesale' then x.wholesale_cost_missing
       else x.landing_cost_missing end           as cost_missing
from (
  select
    s.*,
    p.model_no,
    p.name                                       as product_name,
    p.category,
    l.vendor_id,
    public.lot_source(v.name, b.kind)            as vendor_name,
    b.batch_date,
    p.model_no || ' (' || public.lot_source(v.name, b.kind) || ', ' || to_char(b.batch_date, 'Mon YYYY') || ')' as lot_label,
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
  left join public.vendors v    on v.id = l.vendor_id
  left join public.locations loc on loc.id = s.location_id
  left join public.profiles pr   on pr.id = s.created_by
) x;


-- ---------------------------------------------------------------------
-- 8. CHECK PRICE / PRODUCT SEARCH — for everyone, hides what the
--    person may not see (switches in Settings).
-- ---------------------------------------------------------------------
create or replace function public.price_check(p_query text)
returns table (
  lot_id           uuid,
  product_id       uuid,
  model_no         text,
  product_name     text,
  category         text,
  photo_path       text,
  photo_url        text,
  lot_no           int,
  lot_label        text,
  batch_date       date,
  batch_status     text,
  pcs_per_set      int,
  rmb_per_piece    numeric,
  landing          numeric,
  wholesale        numeric,
  stock_total      int,
  incoming         int,
  stock            jsonb,   -- [{location_id, name, kind, qty}]
  prices           jsonb    -- [{location_id, name, quote, final}]
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_key  text := public.normalize_model(p_query);
  v_q    text := btrim(coalesce(p_query, ''));
  s_land boolean := public.perm('landing');
  s_whl  boolean := public.perm('wholesale');
  s_rmb  boolean := public.perm('rmb');
  s_ven  boolean := public.perm('vendor');
  s_stk  boolean := public.perm('stock');
  s_sell boolean := public.perm('selling_prices');
begin
  if not public.is_active_user() then
    raise exception 'Not allowed.';
  end if;
  if v_q = '' then
    return;
  end if;

  return query
  with prods as (
    select p.* from public.products p
    where p.active
      and ((v_key <> '' and p.model_key like '%' || v_key || '%')
           or p.name ilike '%' || v_q || '%')
    order by (p.model_key = v_key) desc, (p.model_key like v_key || '%') desc, p.model_no
    limit 25
  ),
  lots as (
    select l.*, p.model_no, p.name as pname, p.category as pcat, p.photo_path as ppath, p.photo_url as purl,
           v.name as vname, b.kind as bkind, b.status as bstatus, b.batch_date as bdate,
           row_number() over (partition by l.product_id order by b.batch_date, l.created_at)::int as lno
    from prods p
    join public.purchase_lots l  on l.product_id = p.id
    join public.import_batches b on b.id = l.batch_id
    left join public.vendors v   on v.id = l.vendor_id
  )
  select
    lots.id, lots.product_id, lots.model_no, lots.pname, lots.pcat, lots.ppath, lots.purl,
    lots.lno,
    lots.model_no || ' (' ||
      case when s_ven then public.lot_source(lots.vname, lots.bkind) else 'Lot ' || lots.lno end ||
      ', ' || to_char(lots.bdate, 'Mon YYYY') || ')',
    lots.bdate, lots.bstatus, lots.pcs_per_set,
    case when s_rmb  then lots.rmb_cost_per_piece end,
    case when s_land then lots.landing_cost_per_piece end,
    case when s_whl  then lots.wholesale_price_per_piece end,
    case when s_stk  then (select coalesce(sum(m.qty_pieces), 0)::int from public.stock_movements m where m.lot_id = lots.id) end,
    case when s_stk  then (case when lots.bstatus = 'incoming' then lots.qty_imported_pieces else 0 end) end,
    case when s_stk then (
      select coalesce(jsonb_agg(jsonb_build_object('location_id', x.location_id, 'name', x.name,
                                                   'kind', x.kind, 'qty', x.qty) order by x.sort_order, x.name), '[]'::jsonb)
      from (select m.location_id, loc.name, loc.kind, loc.sort_order, sum(m.qty_pieces)::int as qty
            from public.stock_movements m join public.locations loc on loc.id = m.location_id
            where m.lot_id = lots.id group by m.location_id, loc.name, loc.kind, loc.sort_order
            having sum(m.qty_pieces) <> 0) x)
    end,
    case when s_sell then (
      select coalesce(jsonb_agg(jsonb_build_object(
               'location_id', loc.id, 'name', loc.name,
               'quote', round(b2.base * (1 + loc.quote_markup_pct / 100)),
               'final', round(b2.base * (1 + loc.final_markup_pct / 100)))
             order by loc.sort_order, loc.name), '[]'::jsonb)
      from public.locations loc
      cross join lateral (select case when loc.profit_basis = 'wholesale' then lots.wholesale_price_per_piece
                                      else lots.landing_cost_per_piece end as base) b2
      where loc.active and b2.base is not null)
    end
  from lots
  order by lots.model_no, lots.lno;
end $$;

-- Search for the sales screen (vendor name only if allowed).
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
  s_ven   boolean := public.perm('vendor');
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
      public.lot_source(v.name, b.kind) as vendor_name, b.batch_date, l.created_at, l.pcs_per_set,
      (select coalesce(sum(m.qty_pieces), 0)::int from public.stock_movements m where m.lot_id = l.id) as remaining,
      b.status as bstatus,
      row_number() over (partition by l.product_id order by b.batch_date, l.created_at)::int as lot_no
    from prods p
    join public.purchase_lots l  on l.product_id = p.id
    join public.import_batches b on b.id = l.batch_id
    left join public.vendors v   on v.id = l.vendor_id
  ),
  defaults as (
    select distinct on (product_id) id as default_id
    from lots
    order by product_id, (remaining <= 0), case when remaining > 0 then batch_date end asc,
             batch_date desc, created_at
  )
  select
    lots.id, lots.product_id, lots.model_no, lots.name, lots.photo_path, lots.photo_url,
    lots.lot_no,
    lots.model_no || ' (' ||
      case when s_ven then lots.vendor_name else 'Lot ' || lots.lot_no end ||
      ', ' || to_char(lots.batch_date, 'Mon YYYY') || ')',
    to_char(lots.batch_date, 'Mon YYYY'),
    lots.pcs_per_set,
    lots.remaining,
    lots.id in (select default_id from defaults)
  from lots
  where lots.bstatus = 'received'
  order by lots.model_no, lots.lot_no;
end $$;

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
  s_ven   boolean := public.perm('vendor');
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
      case when s_ven then public.lot_source(v.name, b.kind)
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
  left join public.vendors v    on v.id = l.vendor_id
  left join public.locations loc on loc.id = s.location_id
  left join public.profiles pr   on pr.id = s.created_by
  where s.sale_date = p_date
    and (v_admin or s.created_by = v_me)
  order by s.created_at;
end $$;

-- Save a bill (now with shop required and optional customer details).
drop function if exists public.record_sales(date, uuid, text, jsonb);
create or replace function public.record_sales(
  p_sale_date     date,
  p_location_id   uuid,
  p_bill_no       text,
  p_items         jsonb,
  p_customer_name text default null,
  p_customer_city text default null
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
  if p_location_id is null then
    raise exception 'Please choose the shop or godown.';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'No items to save.';
  end if;

  insert into public.sales
    (sale_date, location_id, bill_no, lot_id, sale_unit, quantity,
     unit_price, is_return, gst_included, notes, customer_name, customer_city)
  select p_sale_date, p_location_id, nullif(btrim(p_bill_no), ''),
         i.lot_id, coalesce(i.sale_unit, 'piece'), i.quantity,
         i.unit_price, coalesce(i.is_return, false), coalesce(i.gst_included, false),
         nullif(btrim(i.notes), ''), nullif(btrim(p_customer_name), ''), nullif(btrim(p_customer_city), '')
  from jsonb_to_recordset(p_items) as i(
    lot_id uuid, sale_unit text, quantity int, unit_price numeric,
    is_return boolean, gst_included boolean, notes text);

  get diagnostics v_count = row_count;
  return v_count;
end $$;


-- ---------------------------------------------------------------------
-- 9. IMPORT — one step, all-or-nothing
--    p_kind:   'opening'  = stock already in a shop/godown
--              'purchase' = goods from a vendor
--    p_status: 'received' = goods are here (stock added now)
--              'incoming' = goods on the way (stock added when received)
--    rows: [{"model_no","name","description","category","photo_url",
--            "rmb_price","qty_pieces","pcs_per_set","price_basis",
--            "landing_per_piece","wholesale_per_piece","wholesale_pct",
--            "source_row","extra"}]
-- ---------------------------------------------------------------------
drop function if exists public.import_vendor_file(uuid, date, text, text, text, jsonb);
create or replace function public.import_file(
  p_kind          text,
  p_status        text,
  p_vendor_id     uuid,
  p_location_id   uuid,
  p_batch_date    date,
  p_expected_date date,
  p_landed_rate   numeric,
  p_wholesale_pct numeric,
  p_file_name     text,
  p_sheet_name    text,
  p_notes         text,
  p_rows          jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_batch_id     uuid;
  v_new_products int;
  v_lots         int;
  v_dupes        text;
begin
  if not public.is_admin() then
    raise exception 'Only an owner can import.';
  end if;
  if p_kind not in ('opening', 'purchase') or p_status not in ('incoming', 'received') then
    raise exception 'Unknown import type.';
  end if;
  if p_kind = 'opening' and p_status <> 'received' then
    raise exception 'Opening stock is always already received.';
  end if;
  if p_status = 'received' and p_location_id is null then
    raise exception 'Please choose where the goods are (shop or godown).';
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'No rows to import.';
  end if;

  create temporary table tmp_rows on commit drop as
  select r.*, public.normalize_model(r.model_no) as model_key
  from jsonb_to_recordset(p_rows) as r(
    model_no text, name text, description text, category text, photo_url text,
    rmb_price numeric, qty_pieces int, pcs_per_set int, price_basis text,
    landing_per_piece numeric, wholesale_per_piece numeric, wholesale_pct numeric,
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

  insert into public.import_batches
    (vendor_id, kind, status, location_id, batch_date, expected_date, received_date,
     landed_rate, wholesale_pct, file_name, sheet_name, notes, rows_imported)
  values (p_vendor_id, p_kind, p_status, p_location_id, coalesce(p_batch_date, public.ist_today()),
          p_expected_date, case when p_status = 'received' then coalesce(p_batch_date, public.ist_today()) end,
          p_landed_rate, p_wholesale_pct, p_file_name, p_sheet_name,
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
     rmb_price, qty_imported_pieces, landing_cost_per_piece, wholesale_price_per_piece,
     wholesale_pct, source_row, extra)
  select p.id, v_batch_id, p_vendor_id, t.model_no, greatest(coalesce(t.pcs_per_set, 1), 1),
         coalesce(t.price_basis, 'piece'), t.rmb_price, greatest(coalesce(t.qty_pieces, 0), 0),
         t.landing_per_piece, t.wholesale_per_piece, t.wholesale_pct, t.source_row, t.extra
  from tmp_rows t
  join public.products p on p.model_key = t.model_key;
  get diagnostics v_lots = row_count;

  if p_status = 'received' then
    insert into public.stock_movements (lot_id, location_id, qty_pieces, kind, ref_id, moved_on)
    select l.id, p_location_id, l.qty_imported_pieces,
           case when p_kind = 'opening' then 'opening' else 'receipt' end,
           v_batch_id, coalesce(p_batch_date, public.ist_today())
    from public.purchase_lots l
    where l.batch_id = v_batch_id and l.qty_imported_pieces > 0;
  end if;

  return jsonb_build_object(
    'batch_id', v_batch_id,
    'new_products', v_new_products,
    'existing_products', v_lots - v_new_products,
    'lots_created', v_lots);
end $$;

-- Goods on the way have arrived → add them to stock at that place.
create or replace function public.receive_batch(p_batch_id uuid, p_location_id uuid, p_date date)
returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_count int;
begin
  if not public.is_admin() then
    raise exception 'Only an owner can do this.';
  end if;
  if p_location_id is null then
    raise exception 'Please choose where the goods arrived.';
  end if;
  update public.import_batches
  set status = 'received', location_id = p_location_id,
      received_date = coalesce(p_date, public.ist_today())
  where id = p_batch_id and status = 'incoming';
  if not found then
    raise exception 'This shipment is not waiting to be received.';
  end if;
  insert into public.stock_movements (lot_id, location_id, qty_pieces, kind, ref_id, moved_on)
  select l.id, p_location_id, l.qty_imported_pieces, 'receipt', p_batch_id, coalesce(p_date, public.ist_today())
  from public.purchase_lots l
  where l.batch_id = p_batch_id and l.qty_imported_pieces > 0;
  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- Move goods between any two places.
-- p_items = [{"lot_id":"...","qty_pieces":10}, ...]
create or replace function public.record_transfer(
  p_from   uuid,
  p_to     uuid,
  p_date   date,
  p_notes  text,
  p_items  jsonb
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if not public.perm('transfer') then
    raise exception 'You are not allowed to move goods.';
  end if;
  if p_from is null or p_to is null or p_from = p_to then
    raise exception 'Choose two different places.';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'No items to move.';
  end if;
  insert into public.stock_transfers (from_location_id, to_location_id, transfer_date, notes, created_by)
  values (p_from, p_to, coalesce(p_date, public.ist_today()), nullif(btrim(p_notes), ''), auth.uid())
  returning id into v_id;
  insert into public.stock_transfer_items (transfer_id, lot_id, qty_pieces)
  select v_id, i.lot_id, i.qty_pieces
  from jsonb_to_recordset(p_items) as i(lot_id uuid, qty_pieces int);
  insert into public.stock_movements (lot_id, location_id, qty_pieces, kind, ref_id, moved_on, created_by)
  select t.lot_id, x.loc, x.sign * t.qty_pieces, x.kind, v_id, coalesce(p_date, public.ist_today()), auth.uid()
  from public.stock_transfer_items t
  cross join (values (p_from, -1, 'transfer_out'), (p_to, 1, 'transfer_in')) as x(loc, sign, kind)
  where t.transfer_id = v_id;
  return v_id;
end $$;

-- Owner: undo a transfer.
create or replace function public.delete_transfer(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Only an owner can do this.';
  end if;
  delete from public.stock_movements where ref_id = p_id and kind in ('transfer_in', 'transfer_out');
  delete from public.stock_transfers where id = p_id;
end $$;

-- Owner: correct the stock of one lot in one place to an exact count.
create or replace function public.set_stock(p_lot_id uuid, p_location_id uuid, p_qty int, p_notes text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_now int;
begin
  if not public.is_admin() then
    raise exception 'Only an owner can do this.';
  end if;
  select coalesce(sum(qty_pieces), 0) into v_now
  from public.stock_movements where lot_id = p_lot_id and location_id = p_location_id;
  if p_qty <> v_now then
    insert into public.stock_movements (lot_id, location_id, qty_pieces, kind, notes)
    values (p_lot_id, p_location_id, p_qty - v_now, 'adjustment', nullif(btrim(p_notes), ''));
  end if;
end $$;


-- Stock list for everyone allowed to see stock (no prices).
-- p_location_id null = all places. Only non-zero stock is listed.
create or replace function public.stock_list(p_location_id uuid default null, p_query text default null)
returns table (
  lot_id        uuid,
  product_id    uuid,
  model_no      text,
  product_name  text,
  category      text,
  photo_path    text,
  photo_url     text,
  lot_label     text,
  location_id   uuid,
  location_name text,
  qty_pieces    int,
  pcs_per_set   int
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  s_ven boolean := public.perm('vendor');
  v_key text    := public.normalize_model(p_query);
  v_q   text    := btrim(coalesce(p_query, ''));
begin
  if not public.perm('stock') then
    raise exception 'Not allowed.';
  end if;
  return query
  with lots as (
    select l.id, l.product_id, l.pcs_per_set, v.name as vname, b.kind as bkind, b.batch_date as bdate,
           row_number() over (partition by l.product_id order by b.batch_date, l.created_at)::int as lno
    from public.purchase_lots l
    join public.import_batches b on b.id = l.batch_id
    left join public.vendors v   on v.id = l.vendor_id
  )
  select m.lot_id, p.id, p.model_no, p.name, p.category, p.photo_path, p.photo_url,
         p.model_no || ' (' ||
           case when s_ven then public.lot_source(lots.vname, lots.bkind) else 'Lot ' || lots.lno end ||
           ', ' || to_char(lots.bdate, 'Mon YYYY') || ')',
         loc.id, loc.name, sum(m.qty_pieces)::int, lots.pcs_per_set
  from public.stock_movements m
  join lots                   on lots.id = m.lot_id
  join public.products p      on p.id = lots.product_id
  join public.locations loc   on loc.id = m.location_id
  where (p_location_id is null or m.location_id = p_location_id)
    and (v_q = '' or (v_key <> '' and p.model_key like '%' || v_key || '%') or p.name ilike '%' || v_q || '%')
  group by m.lot_id, p.id, p.model_no, p.name, p.category, p.photo_path, p.photo_url,
           lots.vname, lots.bkind, lots.lno, lots.bdate, lots.pcs_per_set, loc.id, loc.name, loc.sort_order
  having sum(m.qty_pieces) <> 0
  order by p.model_no, lots.lno, loc.sort_order;
end $$;

-- Totals per place for the home screen.
create or replace function public.stock_summary()
returns table (location_id uuid, location_name text, kind text, products bigint, pieces bigint)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not public.perm('stock') then
    raise exception 'Not allowed.';
  end if;
  return query
  select loc.id, loc.name, loc.kind,
         count(distinct x.product_id) filter (where x.qty > 0),
         coalesce(sum(x.qty) filter (where x.qty > 0), 0)::bigint
  from public.locations loc
  left join (
    select m.location_id, l.product_id, m.lot_id, sum(m.qty_pieces) as qty
    from public.stock_movements m join public.purchase_lots l on l.id = m.lot_id
    group by m.location_id, l.product_id, m.lot_id
  ) x on x.location_id = loc.id
  where loc.active
  group by loc.id, loc.name, loc.kind, loc.sort_order
  order by loc.sort_order, loc.name;
end $$;

-- ---------------------------------------------------------------------
-- 10. REPORTS (owners, or people allowed to see profit)
-- ---------------------------------------------------------------------
drop function if exists public.report_totals(date, date);
drop function if exists public.report_grouped(date, date, text);

create or replace function public.report_totals(p_from date, p_to date, p_location_id uuid default null)
returns table (
  lines          bigint,
  pieces         bigint,
  amount         numeric,
  net_amount     numeric,
  cost           numeric,
  profit         numeric,
  missing_lines  bigint
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not public.perm('profit') then
    raise exception 'Not allowed.';
  end if;
  return query
  select count(*), coalesce(sum(r.signed_pieces), 0)::bigint,
         coalesce(sum(r.signed_amount), 0), coalesce(sum(r.signed_net_amount), 0),
         coalesce(sum(case when r.profit_basis = 'wholesale' then r.wholesale_cost_total else r.landing_cost_total end), 0),
         coalesce(sum(r.profit), 0),
         count(*) filter (where r.cost_missing)
  from public.sales_report_v r
  where r.sale_date between p_from and p_to
    and (p_location_id is null or r.location_id = p_location_id);
end $$;

create or replace function public.report_grouped(p_from date, p_to date, p_group text, p_location_id uuid default null)
returns table (
  group_key      text,
  group_label    text,
  lines          bigint,
  pieces         bigint,
  amount         numeric,
  net_amount     numeric,
  cost           numeric,
  profit         numeric,
  missing_lines  bigint
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not public.perm('profit') then
    raise exception 'Not allowed.';
  end if;
  if p_group not in ('day', 'product', 'vendor', 'location', 'category') then
    raise exception 'Unknown report grouping: %', p_group;
  end if;
  return query
  select g.k, min(g.label), count(*), coalesce(sum(g.signed_pieces), 0)::bigint,
         coalesce(sum(g.signed_amount), 0), coalesce(sum(g.signed_net_amount), 0),
         coalesce(sum(case when g.profit_basis = 'wholesale' then g.wholesale_cost_total else g.landing_cost_total end), 0),
         coalesce(sum(g.profit), 0),
         count(*) filter (where g.cost_missing)
  from (
    select r.*,
      case p_group
        when 'day'      then to_char(r.sale_date, 'YYYY-MM-DD')
        when 'product'  then r.product_id::text
        when 'vendor'   then coalesce(r.vendor_id::text, r.vendor_name)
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
      and (p_location_id is null or r.location_id = p_location_id)
  ) g
  group by g.k
  order by min(g.k);
end $$;


-- ---------------------------------------------------------------------
-- 11. PERMISSIONS (newer Supabase projects need these spelled out)
-- ---------------------------------------------------------------------
grant select, insert, update, delete on all tables in schema public to authenticated;
grant all on all tables in schema public to service_role;
grant execute on all functions in schema public to authenticated, service_role;
revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon, public;
grant execute on all functions in schema public to authenticated, service_role;
revoke execute on function public.handle_new_user()       from authenticated;
revoke execute on function public.guard_profile_update()  from authenticated;
revoke execute on function public.sales_fill_snapshot()   from authenticated;
revoke execute on function public.sales_stock_sync()      from authenticated;
revoke execute on function public.lots_set_vendor()       from authenticated;

select 'Stock, owners and pricing installed' as result;
