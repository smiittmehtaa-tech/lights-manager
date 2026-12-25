-- =====================================================================
--  007: shop logins (basis + switches per person), delete / archive,
--  type-ahead search, cart sales (phone, payment), reports per user.
--  Adds columns and functions only; no data is removed. Safe to re-run.
-- =====================================================================

-- ---------- new columns ----------
alter table public.profiles
  add column if not exists profit_basis   text check (profit_basis in ('landing', 'wholesale')),  -- null = the shop's setting
  add column if not exists can_sell       boolean not null default true,
  add column if not exists see_own_profit boolean not null default false,
  add column if not exists can_edit_today boolean not null default true;

alter table public.sales
  add column if not exists bill_id        uuid,
  add column if not exists customer_phone text,
  add column if not exists payment_mode   text check (payment_mode in ('cash', 'upi', 'credit'));
create index if not exists sales_bill_idx on public.sales (bill_id);

alter table public.products
  add column if not exists archived_at    timestamptz,
  add column if not exists archive_reason text;
alter table public.purchase_lots
  add column if not exists archived_at        timestamptz,
  add column if not exists archive_reason     text,
  add column if not exists archived_with_item boolean not null default false;
-- "In use" switch is replaced by the archive
update public.products set archived_at = now(), archive_reason = 'Switched off earlier' where not active and archived_at is null;
update public.purchase_lots l set archived_at = now(), archived_with_item = true
from public.products p where p.id = l.product_id and p.archived_at is not null and l.archived_at is null;

-- a login that has sales can't be deleted (old sales must keep the seller): switch it off instead
alter table public.sales drop constraint if exists sales_created_by_fkey;
alter table public.sales add constraint sales_created_by_fkey
  foreign key (created_by) references public.profiles(id) on delete restrict;

-- ---------- fast "contains" search ----------
create schema if not exists extensions;
create extension if not exists pg_trgm with schema extensions;
create index if not exists products_model_trgm on public.products using gin (model_key extensions.gin_trgm_ops);
create index if not exists products_name_trgm  on public.products using gin (public.normalize_model(name) extensions.gin_trgm_ops);

-- ---------- who may do what ----------
create or replace function public.is_shop_login() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.my_role() = 'staff', false)
$$;
create or replace function public.my_shop() returns uuid
language sql stable security definer set search_path = '' as $$
  select default_location_id from public.profiles where id = auth.uid() and active
$$;
-- basis of a sale: the person's own; owners (and people without one): the place's setting
create or replace function public.seller_basis(p_user uuid, p_location_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select profit_basis from public.profiles where id = p_user and role <> 'owner'),
    (select profit_basis from public.locations where id = p_location_id),
    'landing')
$$;

-- Shop logins (staff): cost switches in Settings do not apply to them. They
-- never get landing, RMB, vendor or reports; wholesale only on wholesale basis.
create or replace function public.perm(p_what text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  me public.profiles%rowtype;
  rp public.role_permissions%rowtype;
begin
  select * into me from public.profiles where id = auth.uid() and active;
  if not found then return false; end if;
  if me.role = 'owner' then return true; end if;
  if p_what = 'sell'       then return me.can_sell; end if;
  if p_what = 'edit_today' then return me.can_edit_today; end if;
  if me.role = 'staff' then
    if p_what in ('landing', 'rmb', 'vendor', 'profit') then return false; end if;
    if p_what = 'wholesale' then
      return public.seller_basis(me.id, me.default_location_id) = 'wholesale';
    end if;
    if p_what = 'own_profit' then   -- on landing basis profit would reveal landing
      return me.see_own_profit and public.seller_basis(me.id, me.default_location_id) = 'wholesale';
    end if;
  end if;
  select * into rp from public.role_permissions where role = me.role;
  if not found then return false; end if;
  return case p_what
    when 'landing'         then rp.see_landing
    when 'wholesale'       then rp.see_wholesale
    when 'rmb'             then rp.see_rmb
    when 'vendor'          then rp.see_vendor
    when 'profit'          then rp.see_profit
    when 'own_profit'      then rp.see_profit
    when 'selling_prices'  then rp.see_selling_prices
    when 'stock'           then rp.see_stock
    when 'transfer'        then rp.can_transfer
    else false end;
end $$;

create or replace function public.my_perms() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_object_agg(k, public.perm(k))
  from unnest(array['landing','wholesale','rmb','vendor','profit','own_profit','selling_prices','stock','transfer','sell','edit_today']) k
$$;

-- The markup % would let a login work landing out of a selling price, so
-- only owners read the places table; everyone else gets this safe list.
drop policy if exists locations_read on public.locations;
create policy locations_read on public.locations for select using (public.is_owner());
create or replace function public.places()
returns table (id uuid, name text, kind text, city text, state text, active boolean,
               profit_basis text, quote_markup_pct numeric, final_markup_pct numeric, sort_order int)
language sql stable security definer set search_path = '' as $$
  select l.id, l.name, l.kind, l.city, l.state, l.active,
         case when public.is_owner() then l.profit_basis end,
         case when public.is_owner() then l.quote_markup_pct end,
         case when public.is_owner() then l.final_markup_pct end,
         l.sort_order
  from public.locations l
  where public.is_active_user()
  order by l.sort_order, l.name
$$;

-- ---------- views: archived lots don't count as stock ----------
create or replace view public.stock_v with (security_invoker = true) as
select m.lot_id, l.product_id, m.location_id, loc.name as location_name, loc.kind as location_kind,
       sum(m.qty_pieces)::integer as qty_pieces
from public.stock_movements m
join public.purchase_lots l on l.id = m.lot_id
join public.locations loc   on loc.id = m.location_id
where l.archived_at is null
group by m.lot_id, l.product_id, m.location_id, loc.name, loc.kind;

create or replace function public.archived_list()
returns table (kind text, id uuid, product_id uuid, label text, name text, photo_path text, photo_url text,
               archived_at timestamptz, reason text, sold_lines bigint, stock bigint)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not public.is_admin() then raise exception 'Only an owner can do this.'; end if;
  return query
  select 'item', p.id, p.id, p.model_no, p.name, p.photo_path, p.photo_url, p.archived_at, p.archive_reason,
         (select count(*) from public.sales s where s.product_id = p.id),
         (select coalesce(sum(m.qty_pieces), 0) from public.stock_movements m
            join public.purchase_lots l on l.id = m.lot_id where l.product_id = p.id)::bigint
  from public.products p where p.archived_at is not null
  union all
  select 'lot', l.id, p.id,
         p.model_no || ' (' || public.lot_source(null, b.kind) || ', ' || to_char(b.batch_date, 'Mon YYYY') || ')',
         p.name, p.photo_path, p.photo_url, l.archived_at, l.archive_reason,
         (select count(*) from public.sales s where s.lot_id = l.id),
         (select coalesce(sum(m.qty_pieces), 0) from public.stock_movements m where m.lot_id = l.id)::bigint
  from public.purchase_lots l
  join public.products p       on p.id = l.product_id
  join public.import_batches b on b.id = l.batch_id
  where l.archived_at is not null and not l.archived_with_item and p.archived_at is null
  order by 8 desc;
end $$;

-- ---------- delete / archive / restore (owners only) ----------
-- internal: really remove lots (caller has checked that they have no sales)
create or replace function public.drop_lots(p_ids uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
declare v_batches uuid[];
begin
  if not public.is_admin() then raise exception 'Only an owner can do this.'; end if;
  select array_agg(distinct batch_id) into v_batches from public.purchase_lots where id = any(p_ids);
  delete from public.stock_transfers t
  where exists (select 1 from public.stock_transfer_items i where i.transfer_id = t.id and i.lot_id = any(p_ids))
    and not exists (select 1 from public.stock_transfer_items i where i.transfer_id = t.id and not (i.lot_id = any(p_ids)));
  delete from public.stock_transfer_items where lot_id = any(p_ids);
  delete from public.purchase_lots where id = any(p_ids);     -- its stock goes with it
  delete from public.import_batches b                          -- an upload with nothing left
  where b.id = any(v_batches) and not exists (select 1 from public.purchase_lots l where l.batch_id = b.id);
end $$;

create or replace function public.delete_products(p_ids uuid[])
returns table (product_id uuid, model_no text, result text, photo_path text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare r record;
begin
  if not public.is_admin() then raise exception 'Only an owner can delete items.'; end if;
  for r in select p.* from public.products p where p.id = any(p_ids) order by p.model_key for update loop
    product_id := r.id; model_no := r.model_no; photo_path := r.photo_path;
    if exists (select 1 from public.sales s where s.product_id = r.id) then
      update public.products set active = false, archived_at = coalesce(archived_at, now()),
             archive_reason = 'It has sales, so old reports need it' where id = r.id;
      update public.purchase_lots l set archived_at = now(), archived_with_item = true
        where l.product_id = r.id and l.archived_at is null;
      result := 'archived'; photo_path := null;
    else
      perform public.drop_lots(array(select l.id from public.purchase_lots l where l.product_id = r.id));
      delete from public.products where id = r.id;
      result := 'deleted';
    end if;
    return next;
  end loop;
end $$;

create or replace function public.delete_lots(p_ids uuid[])
returns table (lot_id uuid, result text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare r record;
begin
  if not public.is_admin() then raise exception 'Only an owner can delete.'; end if;
  for r in select l.* from public.purchase_lots l where l.id = any(p_ids) for update loop
    lot_id := r.id;
    if exists (select 1 from public.sales s where s.lot_id = r.id) then
      update public.purchase_lots set archived_at = coalesce(archived_at, now()), archived_with_item = false,
             archive_reason = 'It has sales, so old reports need it' where id = r.id;
      result := 'archived';
    else
      perform public.drop_lots(array[r.id]);
      result := 'deleted';
    end if;
    return next;
  end loop;
end $$;

create or replace function public.restore_products(p_ids uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Only an owner can do this.'; end if;
  update public.products set active = true, archived_at = null, archive_reason = null where id = any(p_ids);
  update public.purchase_lots set archived_at = null, archived_with_item = false, archive_reason = null
  where product_id = any(p_ids) and archived_with_item;
end $$;

create or replace function public.restore_lots(p_ids uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Only an owner can do this.'; end if;
  if exists (select 1 from public.purchase_lots l join public.products p on p.id = l.product_id
             where l.id = any(p_ids) and p.archived_at is not null) then
    raise exception 'Restore the item first.';
  end if;
  update public.purchase_lots set archived_at = null, archived_with_item = false, archive_reason = null where id = any(p_ids);
end $$;

-- a wrong upload: everything it brought in, only while nothing of it is sold
create or replace function public.delete_batch(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_created timestamptz;
  v_sold    text;
  v_lots    uuid[];
  v_prod    uuid[];
  v_photos  jsonb;
  v_n       int;
begin
  if not public.is_admin() then raise exception 'Only an owner can delete an upload.'; end if;
  select created_at into v_created from public.import_batches where id = p_id for update;
  if not found then raise exception 'Upload not found.'; end if;
  select string_agg(model_no, ', ') into v_sold from (
    select distinct p.model_no from public.sales s
    join public.purchase_lots l on l.id = s.lot_id join public.products p on p.id = l.product_id
    where l.batch_id = p_id limit 10) x;
  if v_sold is not null then
    raise exception 'This upload cannot be deleted because some of it is already sold: %', v_sold;
  end if;
  select coalesce(array_agg(id), '{}'), coalesce(array_agg(product_id), '{}') into v_lots, v_prod
  from public.purchase_lots where batch_id = p_id;
  perform public.drop_lots(v_lots);
  delete from public.import_batches where id = p_id;
  -- items first created by this very upload (same transaction time) and used nowhere else
  with gone as (
    delete from public.products p
    where p.id = any(v_prod) and p.created_at = v_created
      and not exists (select 1 from public.purchase_lots l where l.product_id = p.id)
      and not exists (select 1 from public.sales s where s.product_id = p.id)
    returning p.photo_path)
  select count(*), coalesce(jsonb_agg(photo_path) filter (where photo_path is not null), '[]') into v_n, v_photos from gone;
  return jsonb_build_object('items_deleted', v_n, 'photos', v_photos);
end $$;

-- take items out of stock (count becomes 0) but keep the items, prices and history
create or replace function public.clear_stock(p_product_ids uuid[], p_location_id uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Only an owner can do this.'; end if;
  insert into public.stock_movements (lot_id, location_id, qty_pieces, kind, notes)
  select m.lot_id, m.location_id, -sum(m.qty_pieces)::int, 'adjustment', 'Removed from stock'
  from public.stock_movements m join public.purchase_lots l on l.id = m.lot_id
  where l.product_id = any(p_product_ids) and l.archived_at is null
    and (p_location_id is null or m.location_id = p_location_id)
  group by m.lot_id, m.location_id having sum(m.qty_pieces) <> 0;
end $$;

-- ---------- existing functions, now ignoring archived items and lots ----------
CREATE OR REPLACE FUNCTION public.import_file(p_kind text, p_status text, p_vendor_id uuid, p_location_id uuid, p_batch_date date, p_expected_date date, p_landed_rate numeric, p_wholesale_pct numeric, p_file_name text, p_sheet_name text, p_notes text, p_rows jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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

  -- an archived model that arrives again comes back by itself
  perform public.restore_products(array(
    select p.id from public.products p join tmp_rows t on t.model_key = p.model_key where p.archived_at is not null));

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
end $function$;

CREATE OR REPLACE FUNCTION public.set_product_stock(p_product_id uuid, p_location_id uuid, p_qty integer, p_notes text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_model text;
  v_diff  int;
  v_take  int;
  v_lot   uuid;
  r       record;
begin
  if not public.is_admin() then
    raise exception 'Only an owner can do this.';
  end if;
  if p_qty is null or p_qty < 0 then
    raise exception 'Quantity must be 0 or more.';
  end if;
  if not exists (select 1 from public.locations where id = p_location_id) then
    raise exception 'Please choose the place.';
  end if;
  select model_no into v_model from public.products where id = p_product_id for update;
  if not found then
    raise exception 'Item not found.';
  end if;

  select p_qty - coalesce(sum(m.qty_pieces), 0)::int into v_diff
  from public.stock_movements m join public.purchase_lots l on l.id = m.lot_id
  where l.product_id = p_product_id and l.archived_at is null and m.location_id = p_location_id;
  if v_diff = 0 then return; end if;

  for r in
    select l.id, sum(m.qty_pieces)::int as qty
    from public.stock_movements m
    join public.purchase_lots l  on l.id = m.lot_id
    join public.import_batches b on b.id = l.batch_id
    where l.product_id = p_product_id and l.archived_at is null and m.location_id = p_location_id
    group by l.id, b.batch_date, l.created_at
    having sum(m.qty_pieces) <> 0
    order by b.batch_date, l.created_at
  loop
    exit when v_diff = 0;
    if v_diff < 0 and r.qty > 0 then
      v_take := -least(r.qty, -v_diff);
    elsif v_diff > 0 and r.qty < 0 then     -- first repair lots that went below zero
      v_take := least(-r.qty, v_diff);
    else
      continue;
    end if;
    insert into public.stock_movements (lot_id, location_id, qty_pieces, kind, notes)
    values (r.id, p_location_id, v_take, 'adjustment', coalesce(nullif(btrim(p_notes), ''), 'Edited'));
    v_diff := v_diff - v_take;
  end loop;

  if v_diff > 0 then
    select l.id into v_lot
    from public.purchase_lots l
    join public.import_batches b on b.id = l.batch_id
    where l.product_id = p_product_id and l.archived_at is null and b.status = 'received'
    order by exists (select 1 from public.stock_movements m
                     where m.lot_id = l.id and m.location_id = p_location_id) desc,
             b.batch_date desc, l.created_at desc
    limit 1;
    if v_lot is not null then
      insert into public.stock_movements (lot_id, location_id, qty_pieces, kind, notes)
      values (v_lot, p_location_id, v_diff, 'adjustment', coalesce(nullif(btrim(p_notes), ''), 'Edited'));
    else  -- item was never bought/counted yet: start its first lot
      perform public.import_file('opening', 'received', null, p_location_id, public.ist_today(), null,
        null, null, null, null, 'Added by hand: ' || v_model,
        jsonb_build_array(jsonb_build_object('model_no', v_model, 'qty_pieces', v_diff,
                                             'pcs_per_set', 1, 'price_basis', 'piece')));
    end if;
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.stock_list(p_location_id uuid DEFAULT NULL::uuid, p_query text DEFAULT NULL::text)
 RETURNS TABLE(lot_id uuid, product_id uuid, model_no text, product_name text, category text, photo_path text, photo_url text, lot_label text, location_id uuid, location_name text, qty_pieces integer, pcs_per_set integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare
  s_ven boolean := public.perm('vendor');
  v_key text    := replace(public.normalize_model(p_query), '%', '\%');
  v_q   text    := btrim(coalesce(p_query, ''));
begin
  if not public.perm('stock') then
    raise exception 'Not allowed.';
  end if;
  return query
  with lots as (
    select l.id, l.product_id, l.archived_at, l.pcs_per_set, v.name as vname, b.kind as bkind, b.batch_date as bdate,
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
    and (v_q = '' or (v_key <> '' and p.model_key like '%' || v_key || '%') or (v_key <> '' and public.normalize_model(p.name) like '%' || v_key || '%'))
    and lots.archived_at is null
  group by m.lot_id, p.id, p.model_no, p.name, p.category, p.photo_path, p.photo_url,
           lots.vname, lots.bkind, lots.lno, lots.bdate, lots.pcs_per_set, loc.id, loc.name, loc.sort_order
  having sum(m.qty_pieces) <> 0
  order by p.model_no, lots.lno, loc.sort_order;
end $function$;

CREATE OR REPLACE FUNCTION public.stock_summary()
 RETURNS TABLE(location_id uuid, location_name text, kind text, products bigint, pieces bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    where l.archived_at is null
    group by m.location_id, l.product_id, m.lot_id
  ) x on x.location_id = loc.id
  where loc.active
  group by loc.id, loc.name, loc.kind, loc.sort_order
  order by loc.sort_order, loc.name;
end $function$;

CREATE OR REPLACE FUNCTION public.price_check(p_query text)
 RETURNS TABLE(lot_id uuid, product_id uuid, model_no text, product_name text, category text, photo_path text, photo_url text, lot_no integer, lot_label text, batch_date date, batch_status text, pcs_per_set integer, rmb_per_piece numeric, landing numeric, wholesale numeric, stock_total integer, incoming integer, stock jsonb, prices jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare
  v_key  text := replace(public.normalize_model(p_query), '%', '\%');
  v_q    text := btrim(coalesce(p_query, ''));
  s_land boolean := public.perm('landing');
  s_whl  boolean := public.perm('wholesale');
  s_rmb  boolean := public.perm('rmb');
  s_ven  boolean := public.perm('vendor');
  s_stk  boolean := public.perm('stock');
  s_sell boolean := public.perm('selling_prices');
  s_shop boolean := public.is_shop_login();
  v_shop uuid    := public.my_shop();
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
           or (v_key <> '' and public.normalize_model(p.name) like '%' || v_key || '%'))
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
      cross join lateral (select case when public.seller_basis(auth.uid(), loc.id) = 'wholesale' then lots.wholesale_price_per_piece
                                      else lots.landing_cost_per_piece end as base) b2
      where loc.active and b2.base is not null and (not s_shop or loc.id = v_shop))
    end
  from lots
  where lots.archived_at is null
  order by lots.model_no, lots.lno;
end $function$;

CREATE OR REPLACE FUNCTION public.sales_fill_snapshot()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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

  -- Profit basis comes from the login (owners: from the shop/godown) at the time of the sale.
  if tg_op = 'INSERT' or new.location_id is distinct from old.location_id or new.profit_basis is null then
    new.profit_basis := public.seller_basis(coalesce(case when tg_op = 'UPDATE' then old.created_by end, auth.uid(), new.created_by), new.location_id);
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
end $function$;

create or replace view public.lots_v with (security_invoker = true) as
SELECT l.id,
    l.product_id,
    l.batch_id,
    l.vendor_id,
    l.vendor_model_no,
    l.pcs_per_set,
    l.price_basis,
    l.rmb_price,
    l.rmb_cost_per_piece,
    l.qty_imported_pieces,
    l.landing_cost_per_piece,
    l.wholesale_price_per_piece,
    l.source_row,
    l.extra,
    l.notes,
    l.created_at,
    l.updated_at,
    l.wholesale_pct,
    p.model_no,
    p.name AS product_name,
    p.category,
    v.name AS vendor_name,
    b.kind AS batch_kind,
    b.status AS batch_status,
    b.batch_date,
    b.file_name,
    b.landed_rate,
    row_number() OVER (PARTITION BY l.product_id ORDER BY b.batch_date, l.created_at) AS lot_no,
    ((((p.model_no || ' ('::text) || lot_source(v.name, b.kind)) || ', '::text) || to_char(b.batch_date::timestamp with time zone, 'Mon YYYY'::text)) || ')'::text AS lot_label,
    COALESCE(s.sold_pieces, 0::bigint) AS sold_pieces,
    COALESCE(st.stock_pieces, 0::bigint) AS stock_pieces,
        CASE
            WHEN b.status = 'incoming'::text THEN l.qty_imported_pieces
            ELSE 0
        END AS incoming_pieces,
    l.archived_at
   FROM purchase_lots l
     JOIN products p ON p.id = l.product_id
     JOIN import_batches b ON b.id = l.batch_id
     LEFT JOIN vendors v ON v.id = l.vendor_id
     LEFT JOIN ( SELECT sales.lot_id,
            sum(
                CASE
                    WHEN sales.is_return THEN - sales.pieces
                    ELSE sales.pieces
                END) AS sold_pieces
           FROM sales
          GROUP BY sales.lot_id) s ON s.lot_id = l.id
     LEFT JOIN ( SELECT stock_movements.lot_id,
            sum(stock_movements.qty_pieces) AS stock_pieces
           FROM stock_movements
          GROUP BY stock_movements.lot_id) st ON st.lot_id = l.id;

-- ---------- type-ahead ----------
create or replace function public.suggest_items(p_query text, p_location_id uuid default null, p_limit int default 20)
returns table (product_id uuid, model_no text, product_name text, photo_path text, photo_url text,
               source text, stock int, here int)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_key text    := replace(public.normalize_model(p_query), '%', '\%');
  s_stk boolean := public.perm('stock');
  s_ven boolean := public.perm('vendor');
begin
  if not public.is_active_user() then raise exception 'Not allowed.'; end if;
  if v_key = '' then return; end if;
  return query
  with hits as materialized (
    select p.id, p.model_no, p.model_key, p.name, p.photo_path, p.photo_url,
           case when p.model_key like v_key then 0
                when p.model_key like v_key || '%' then 1
                when p.model_key like '%' || v_key || '%' then 2
                when public.normalize_model(p.name) like v_key || '%' then 3
                else 4 end as rank
    from public.products p
    where p.active and (p.model_key like '%' || v_key || '%'
                        or public.normalize_model(p.name) like '%' || v_key || '%')
    order by rank, length(p.model_key), p.model_key
    limit least(greatest(p_limit, 1), 50)
  )
  select h.id, h.model_no, h.name, h.photo_path, h.photo_url,
         (select (case when s_ven then public.lot_source(null, b.kind) || ', ' else '' end) || to_char(b.batch_date, 'Mon YYYY')
          from public.purchase_lots l join public.import_batches b on b.id = l.batch_id
          where l.product_id = h.id and l.archived_at is null
          order by b.batch_date desc, l.created_at desc limit 1),
         case when s_stk then st.total end,
         case when s_stk then st.here end
  from hits h
  cross join lateral (
    select coalesce(sum(m.qty_pieces), 0)::int as total,
           coalesce(sum(m.qty_pieces) filter (where m.location_id = p_location_id), 0)::int as here
    from public.stock_movements m join public.purchase_lots l on l.id = m.lot_id
    where l.product_id = h.id and l.archived_at is null) st
  order by h.rank, length(h.model_key), h.model_key;
end $$;

-- ---------- selling ----------
drop function if exists public.search_lots_for_sale(text, uuid);
create or replace function public.lots_for_sale(p_product_id uuid, p_location_id uuid)
returns table (lot_id uuid, product_id uuid, model_no text, product_name text, photo_path text, photo_url text,
               lot_label text, remaining_pieces int, here_pieces int, is_default boolean,
               quote_price numeric, final_price numeric, cost numeric)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_loc   uuid    := case when public.is_shop_login() then public.my_shop() else p_location_id end;
  v_basis text    := public.seller_basis(auth.uid(), v_loc);
  s_ven   boolean := public.perm('vendor');
  s_stk   boolean := public.perm('stock');
  s_sell  boolean := public.perm('selling_prices');
  s_cost  boolean := public.perm('own_profit') and (v_basis = 'wholesale' or public.perm('landing'));
begin
  if not public.perm('sell') then raise exception 'You are not allowed to add sales.'; end if;
  return query
  with lots as (
    select l.id, b.batch_date, l.created_at, b.kind, b.status, l.archived_at,
           case when v_basis = 'wholesale' then l.wholesale_price_per_piece else l.landing_cost_per_piece end as base,
           (select coalesce(sum(m.qty_pieces), 0)::int from public.stock_movements m where m.lot_id = l.id) as remaining,
           (select coalesce(sum(m.qty_pieces), 0)::int from public.stock_movements m where m.lot_id = l.id and m.location_id = v_loc) as here,
           row_number() over (order by b.batch_date, l.created_at) as lno
    from public.purchase_lots l join public.import_batches b on b.id = l.batch_id
    where l.product_id = p_product_id
  ), ok as (
    -- oldest with stock here, else oldest with stock anywhere, else newest
    select *, row_number() over (order by (here <= 0), (remaining <= 0),
             case when remaining > 0 then batch_date end asc, batch_date desc, created_at) as pref
    from lots where status = 'received' and archived_at is null
  )
  select ok.id, p.id, p.model_no, p.name, p.photo_path, p.photo_url,
         p.model_no || ' (' || case when s_ven then public.lot_source(null, ok.kind) else 'Lot ' || ok.lno end
           || ', ' || to_char(ok.batch_date, 'Mon YYYY') || ')',
         case when s_stk then ok.remaining end, case when s_stk then ok.here end, ok.pref = 1,
         case when s_sell then round(ok.base * (1 + loc.quote_markup_pct / 100)) end,
         case when s_sell then round(ok.base * (1 + loc.final_markup_pct / 100)) end,
         case when s_cost then ok.base end
  from ok join public.products p on p.id = p_product_id and p.active
  left join public.locations loc on loc.id = v_loc
  order by ok.lno;
end $$;

drop function if exists public.record_sales(date, uuid, text, jsonb, text, text);
create or replace function public.record_sales(
  p_sale_date date, p_location_id uuid, p_bill_no text, p_items jsonb,
  p_customer_name text default null, p_customer_city text default null,
  p_customer_phone text default null, p_payment_mode text default null, p_note text default null
) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_count int;
  v_bill  uuid := gen_random_uuid();
begin
  if not public.perm('sell') then raise exception 'You are not allowed to add sales.'; end if;
  if p_sale_date is null then raise exception 'Please choose a date.'; end if;
  if p_sale_date > public.ist_today() then raise exception 'Sale date cannot be in the future.'; end if;
  if public.is_shop_login() then
    if public.my_shop() is null then raise exception 'Your login has no shop yet. Please ask the owner to set it.'; end if;
    if p_location_id is distinct from public.my_shop() then raise exception 'You can only sell in your own shop.'; end if;
  end if;
  if p_location_id is null then raise exception 'Please choose the shop or godown.'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'No items to save.'; end if;
  if exists (select 1 from jsonb_to_recordset(p_items) as i(lot_id uuid)
             join public.purchase_lots l on l.id = i.lot_id where l.archived_at is not null) then
    raise exception 'One of these items was archived. Remove it from the list and try again.';
  end if;

  insert into public.sales
    (sale_date, location_id, bill_no, lot_id, sale_unit, quantity, unit_price, is_return, gst_included, notes,
     customer_name, customer_city, customer_phone, payment_mode, bill_id)
  select p_sale_date, p_location_id, nullif(btrim(p_bill_no), ''), i.lot_id, coalesce(i.sale_unit, 'piece'), i.quantity,
         i.unit_price, coalesce(i.is_return, false), coalesce(i.gst_included, false),
         coalesce(nullif(btrim(i.notes), ''), nullif(btrim(p_note), '')),
         nullif(btrim(p_customer_name), ''), nullif(btrim(p_customer_city), ''), nullif(btrim(p_customer_phone), ''),
         nullif(btrim(p_payment_mode), ''), v_bill
  from jsonb_to_recordset(p_items) as i(
    lot_id uuid, sale_unit text, quantity int, unit_price numeric, is_return boolean, gst_included boolean, notes text);
  get diagnostics v_count = row_count;
  return v_count;
end $$;

create or replace function public.can_edit_sale(p_sale_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_admin()
      or (public.perm('edit_today') and exists (
            select 1 from public.sales s
            where s.id = p_sale_id and s.created_by = auth.uid()
              and (s.created_at at time zone 'Asia/Kolkata')::date = public.ist_today()))
$$;

drop function if exists public.update_sale_safe(uuid, date, uuid, text, uuid, text, integer, numeric, boolean, boolean, text);
create or replace function public.update_sale_safe(
  p_sale_id uuid, p_sale_date date, p_location_id uuid, p_bill_no text, p_lot_id uuid, p_sale_unit text,
  p_quantity integer, p_unit_price numeric, p_is_return boolean, p_gst_included boolean, p_notes text,
  p_customer jsonb default null   -- {name, phone, payment}; null = leave as it is
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.can_edit_sale(p_sale_id) then raise exception 'You are not allowed to change this sale.'; end if;
  if p_sale_date > public.ist_today() then raise exception 'Sale date cannot be in the future.'; end if;
  if public.is_shop_login() and p_location_id is distinct from public.my_shop() then
    raise exception 'You can only sell in your own shop.';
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
    notes        = nullif(btrim(p_notes), ''),
    customer_name  = case when p_customer is null then customer_name  else nullif(btrim(p_customer ->> 'name'), '') end,
    customer_phone = case when p_customer is null then customer_phone else nullif(btrim(p_customer ->> 'phone'), '') end,
    payment_mode   = case when p_customer is null then payment_mode   else nullif(btrim(p_customer ->> 'payment'), '') end
  where id = p_sale_id;
end $$;

drop function if exists public.list_sales_safe(date);
create or replace function public.list_sales_safe(p_date date)
returns table (id uuid, sale_date date, location_id uuid, location_name text, bill_no text, bill_id uuid,
               lot_id uuid, product_id uuid, model_no text, product_name text, sale_unit text, quantity int,
               pieces int, unit_price numeric, amount numeric, is_return boolean, gst_included boolean, notes text,
               customer_name text, customer_phone text, payment_mode text, entered_by text, created_at timestamptz,
               can_edit boolean, cost numeric, profit numeric)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_owner boolean := public.is_admin();
  s_prof  boolean := public.perm('own_profit');
  s_land  boolean := public.perm('landing');
  s_edit  boolean := public.perm('edit_today');
begin
  if not public.is_active_user() then raise exception 'Not allowed.'; end if;
  return query
  select s.id, s.sale_date, s.location_id, loc.name, s.bill_no, s.bill_id, s.lot_id, s.product_id, p.model_no, p.name,
         s.sale_unit, s.quantity, s.pieces, s.unit_price, s.amount, s.is_return, s.gst_included, s.notes,
         s.customer_name, s.customer_phone, s.payment_mode, pr.full_name, s.created_at,
         v_owner or (s_edit and (s.created_at at time zone 'Asia/Kolkata')::date = public.ist_today()),
         x.sgn * s.pieces * x.c, x.sgn * (s.net_amount - s.pieces * x.c)
  from public.sales s
  join public.products p         on p.id = s.product_id
  left join public.locations loc on loc.id = s.location_id
  left join public.profiles pr   on pr.id = s.created_by
  cross join lateral (select case when s.is_return then -1 else 1 end as sgn,
    case when s_prof and s.profit_basis = 'wholesale' then s.wholesale_cost_per_piece
         when s_prof and s_land then s.landing_cost_per_piece end as c) x
  where s.sale_date = p_date and (v_owner or s.created_by = auth.uid())
  order by s.created_at;
end $$;

-- a person's own sales (home screen of a shop login); cost/profit only if allowed
create or replace function public.my_totals(p_from date, p_to date)
returns table (lines bigint, pieces bigint, amount numeric, net_amount numeric, cost numeric, profit numeric, missing_lines bigint)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare s_prof boolean := public.perm('own_profit');
begin
  if not public.is_active_user() then raise exception 'Not allowed.'; end if;
  return query
  select count(*), coalesce(sum(g * s.pieces), 0)::bigint, coalesce(sum(g * s.amount), 0), coalesce(sum(g * s.net_amount), 0),
         case when s_prof then coalesce(sum(g * s.pieces * c), 0) end,
         case when s_prof then coalesce(sum(g * (s.net_amount - s.pieces * c)), 0) end,
         case when s_prof then count(*) filter (where c is null) else 0 end
  from public.sales s
  cross join lateral (select case when s.is_return then -1 else 1 end as g,
    case when s.profit_basis = 'wholesale' then s.wholesale_cost_per_piece end as c) x
  where s.created_by = auth.uid() and s.sale_date between p_from and p_to;
end $$;

-- ---------- owner reports: per user, real profit, wholesale margin ----------
drop function if exists public.report_totals(date, date, uuid, text);
drop function if exists public.report_grouped(date, date, text, uuid, text);
drop function if exists public.report_lines(date, date, uuid, text);

create or replace function public.report_lines(
  p_from date, p_to date, p_location_id uuid default null, p_basis text default 'seller', p_user_id uuid default null
)
returns table (
  id uuid, sale_date date, location_id uuid, location_name text, product_id uuid, model_no text, product_name text,
  category text, lot_label text, bill_no text, customer_name text, customer_city text, customer_phone text, payment_mode text,
  pieces int, unit_price numeric, amount numeric, net_amount numeric,
  cost numeric, profit numeric,             -- on the chosen basis; null = cost missing
  user_id uuid, entered_by text, profit_basis text,
  real_cost numeric, real_profit numeric,   -- selling - landing
  margin numeric                            -- wholesale - landing, only on wholesale-basis sales
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare s_land boolean := public.perm('landing');
begin
  if not public.perm('profit') then raise exception 'Not allowed.'; end if;
  if p_basis not in ('seller', 'shop', 'landing', 'wholesale') then raise exception 'Unknown profit base: %', p_basis; end if;
  return query
  select x.id, x.sale_date, x.location_id, x.location_name, x.product_id, x.model_no, x.product_name, x.category,
         x.lot_label, x.bill_no, x.customer_name, x.customer_city, s.customer_phone, s.payment_mode, x.signed_pieces::int,
         x.unit_price, x.signed_amount, x.signed_net_amount, x.c, x.signed_net_amount - x.c,
         x.created_by, x.entered_by, x.profit_basis, x.land, x.signed_net_amount - x.land,
         case when x.profit_basis = 'wholesale' then x.wholesale_cost_total - x.land end
  from (
    select r.*, case when s_land then r.landing_cost_total end as land,
           case when (case when p_basis in ('seller', 'shop') then r.profit_basis else p_basis end) = 'wholesale'
                then r.wholesale_cost_total when s_land then r.landing_cost_total end as c
    from public.sales_report_v r
    where r.sale_date between p_from and p_to
      and (p_location_id is null or r.location_id = p_location_id)
      and (p_user_id is null or r.created_by = p_user_id)
  ) x join public.sales s on s.id = x.id
  order by x.sale_date desc, x.created_at desc, x.id;
end $$;

create or replace function public.report_totals(
  p_from date, p_to date, p_location_id uuid default null, p_basis text default 'seller', p_user_id uuid default null
)
returns table (lines bigint, pieces bigint, amount numeric, net_amount numeric, cost numeric, profit numeric, missing_lines bigint,
               real_cost numeric, real_profit numeric, real_missing bigint, margin numeric, margin_cost numeric, margin_lines bigint)
language sql stable security definer set search_path = '' as $$
  select count(*), coalesce(sum(r.pieces), 0)::bigint, coalesce(sum(r.amount), 0), coalesce(sum(r.net_amount), 0),
         coalesce(sum(r.cost), 0), coalesce(sum(r.profit), 0), count(*) filter (where r.cost is null),
         coalesce(sum(r.real_cost), 0), coalesce(sum(r.real_profit), 0), count(*) filter (where r.real_cost is null),
         coalesce(sum(r.margin), 0), coalesce(sum(r.real_cost) filter (where r.margin is not null), 0),
         count(*) filter (where r.profit_basis = 'wholesale')
  from public.report_lines(p_from, p_to, p_location_id, p_basis, p_user_id) r
$$;

create or replace function public.report_grouped(
  p_from date, p_to date, p_group text, p_location_id uuid default null, p_basis text default 'seller', p_user_id uuid default null
)
returns table (group_key text, group_label text, lines bigint, pieces bigint, amount numeric, net_amount numeric,
               cost numeric, profit numeric, missing_lines bigint, real_cost numeric, real_profit numeric, real_missing bigint, margin numeric)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if p_group not in ('day', 'product', 'location', 'user') then raise exception 'Unknown report grouping: %', p_group; end if;
  return query
  select g.k, min(g.label), count(*), coalesce(sum(g.pieces), 0)::bigint, coalesce(sum(g.amount), 0), coalesce(sum(g.net_amount), 0),
         coalesce(sum(g.cost), 0), coalesce(sum(g.profit), 0), count(*) filter (where g.cost is null),
         coalesce(sum(g.real_cost), 0), coalesce(sum(g.real_profit), 0), count(*) filter (where g.real_cost is null),
         coalesce(sum(g.margin), 0)
  from (
    select r.*,
      case p_group when 'day' then to_char(r.sale_date, 'YYYY-MM-DD') when 'product' then r.product_id::text
                   when 'user' then coalesce(r.user_id::text, '-') else coalesce(r.location_id::text, '-') end as k,
      case p_group when 'day' then to_char(r.sale_date, 'DD-MM-YYYY')
                   when 'product' then r.model_no || coalesce(' — ' || r.product_name, '')
                   when 'user' then coalesce(nullif(r.entered_by, ''), '(no name)')
                   else coalesce(r.location_name, '(no shop)') end as label
    from public.report_lines(p_from, p_to, p_location_id, p_basis, p_user_id) r
  ) g
  group by g.k order by g.k;
end $$;

-- ---------- who may call what ----------
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p
           where p.pronamespace = 'public'::regnamespace and p.proname in
             ('is_shop_login','my_shop','seller_basis','perm','my_perms','places','archived_list','drop_lots','delete_products','delete_lots',
              'restore_products','restore_lots','delete_batch','clear_stock','import_file','set_product_stock','stock_list','stock_summary',
              'price_check','suggest_items','lots_for_sale','record_sales','can_edit_sale','update_sale_safe','list_sales_safe',
              'my_totals','report_lines','report_totals','report_grouped')
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $$;
revoke all on function public.drop_lots(uuid[]) from authenticated;
revoke all on function public.seller_basis(uuid, uuid) from authenticated;

notify pgrst, 'reload schema';
