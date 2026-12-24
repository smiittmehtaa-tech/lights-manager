-- 006: sales screen, profit in rupees and %, and simple stock editing.
-- Safe to run again. Deletes no data.

-- ---------------------------------------------------------------------
-- 1. EDIT STOCK THE EASY WAY: "this item, this place, this many".
--    The database decides which lots change:
--    fewer = taken from the oldest lots first; more = added to the newest.
-- ---------------------------------------------------------------------
create or replace function public.set_product_stock(
  p_product_id uuid, p_location_id uuid, p_qty int, p_notes text default null
) returns void
language plpgsql security definer set search_path = '' as $$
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
  where l.product_id = p_product_id and m.location_id = p_location_id;
  if v_diff = 0 then return; end if;

  for r in
    select l.id, sum(m.qty_pieces)::int as qty
    from public.stock_movements m
    join public.purchase_lots l  on l.id = m.lot_id
    join public.import_batches b on b.id = l.batch_id
    where l.product_id = p_product_id and m.location_id = p_location_id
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
    where l.product_id = p_product_id and b.status = 'received'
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
end $$;


-- ---------------------------------------------------------------------
-- 2. SEARCH WHILE SELLING: stock in the chosen shop, that shop's prices,
--    and (only for people who may see profit) the cost.
-- ---------------------------------------------------------------------
drop function if exists public.search_lots_for_sale(text);
create or replace function public.search_lots_for_sale(p_query text, p_location_id uuid default null)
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
  remaining_pieces  int,      -- everywhere
  here_pieces       int,      -- in the chosen shop (null if stock is hidden)
  is_default        boolean,
  quote_price       numeric,
  final_price       numeric,
  cost              numeric   -- by the shop's profit base; only with the profit switch
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  s_ven   boolean := public.perm('vendor');
  s_stk   boolean := public.perm('stock');
  s_sell  boolean := public.perm('selling_prices');
  s_prof  boolean := public.perm('profit');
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
      and ((v_key <> '' and p.model_key like '%' || v_key || '%')
           or p.name ilike '%' || v_q || '%')
    order by (p.model_key = v_key) desc, (p.model_key like v_key || '%') desc, p.model_no
    limit 30
  ),
  lots as (
    select
      l.id, l.product_id, p.model_no, p.name, p.photo_path, p.photo_url,
      public.lot_source(v.name, b.kind) as src, b.batch_date, l.created_at, l.pcs_per_set,
      (select coalesce(sum(m.qty_pieces), 0)::int from public.stock_movements m where m.lot_id = l.id) as remaining,
      (select coalesce(sum(m.qty_pieces), 0)::int from public.stock_movements m
        where m.lot_id = l.id and m.location_id = p_location_id) as here,
      case when loc.profit_basis = 'wholesale' then l.wholesale_price_per_piece
           else l.landing_cost_per_piece end as base,
      loc.quote_markup_pct, loc.final_markup_pct,
      b.status as bstatus,
      row_number() over (partition by l.product_id order by b.batch_date, l.created_at)::int as lot_no
    from prods p
    join public.purchase_lots l  on l.product_id = p.id
    join public.import_batches b on b.id = l.batch_id
    left join public.vendors v   on v.id = l.vendor_id
    left join public.locations loc on loc.id = p_location_id
  ),
  defaults as (   -- oldest lot with stock in this shop, else with stock anywhere, else newest
    select distinct on (product_id) id as default_id
    from lots
    where bstatus = 'received'
    order by product_id, (here <= 0), (remaining <= 0),
             case when remaining > 0 then batch_date end asc, batch_date desc, created_at
  )
  select
    lots.id, lots.product_id, lots.model_no, lots.name, lots.photo_path, lots.photo_url,
    lots.lot_no,
    lots.model_no || ' (' ||
      case when s_ven then lots.src else 'Lot ' || lots.lot_no end ||
      ', ' || to_char(lots.batch_date, 'Mon YYYY') || ')',
    to_char(lots.batch_date, 'Mon YYYY'),
    lots.pcs_per_set,
    case when s_stk then lots.remaining end,
    case when s_stk then lots.here end,
    lots.id in (select default_id from defaults),
    case when s_sell then round(lots.base * (1 + lots.quote_markup_pct / 100)) end,
    case when s_sell then round(lots.base * (1 + lots.final_markup_pct / 100)) end,
    case when s_prof then lots.base end
  from lots
  where lots.bstatus = 'received'
  order by lots.model_no, lots.lot_no;
end $$;


-- ---------------------------------------------------------------------
-- 3. PROFIT REPORTS. p_basis: 'shop' = each shop's own setting,
--    or force 'landing' / 'wholesale' for everything.
--    Lines whose cost is missing are counted in missing_lines and left out
--    of cost and profit, so  profit % = profit / cost  stays correct.
-- ---------------------------------------------------------------------
drop function if exists public.report_totals(date, date, uuid);
drop function if exists public.report_grouped(date, date, text, uuid);

create or replace function public.report_lines(
  p_from date, p_to date, p_location_id uuid default null, p_basis text default 'shop'
)
returns table (
  id            uuid,
  sale_date     date,
  location_id   uuid,
  location_name text,
  product_id    uuid,
  model_no      text,
  product_name  text,
  category      text,
  lot_label     text,
  bill_no       text,
  customer_name text,
  customer_city text,
  pieces        int,      -- minus for returns
  unit_price    numeric,
  amount        numeric,
  net_amount    numeric,
  cost          numeric,  -- null = cost missing
  profit        numeric,  -- null = cost missing
  entered_by    text
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not public.perm('profit') then
    raise exception 'Not allowed.';
  end if;
  if p_basis not in ('shop', 'landing', 'wholesale') then
    raise exception 'Unknown profit base: %', p_basis;
  end if;
  return query
  select x.id, x.sale_date, x.location_id, x.location_name, x.product_id, x.model_no, x.product_name,
         x.category, x.lot_label, x.bill_no, x.customer_name, x.customer_city, x.signed_pieces::int,
         x.unit_price, x.signed_amount, x.signed_net_amount, x.c, x.signed_net_amount - x.c, x.entered_by
  from (
    select r.*, case when (case when p_basis = 'shop' then r.profit_basis else p_basis end) = 'wholesale'
                     then r.wholesale_cost_total else r.landing_cost_total end as c
    from public.sales_report_v r
    where r.sale_date between p_from and p_to
      and (p_location_id is null or r.location_id = p_location_id)
  ) x
  order by x.sale_date desc, x.created_at desc, x.id;
end $$;

create or replace function public.report_totals(
  p_from date, p_to date, p_location_id uuid default null, p_basis text default 'shop'
)
returns table (
  lines bigint, pieces bigint, amount numeric, net_amount numeric,
  cost numeric, profit numeric, missing_lines bigint
)
language sql stable security definer set search_path = '' as $$
  select count(*), coalesce(sum(r.pieces), 0)::bigint, coalesce(sum(r.amount), 0), coalesce(sum(r.net_amount), 0),
         coalesce(sum(r.cost), 0), coalesce(sum(r.profit), 0), count(*) filter (where r.cost is null)
  from public.report_lines(p_from, p_to, p_location_id, p_basis) r
$$;

create or replace function public.report_grouped(
  p_from date, p_to date, p_group text, p_location_id uuid default null, p_basis text default 'shop'
)
returns table (
  group_key text, group_label text, lines bigint, pieces bigint, amount numeric, net_amount numeric,
  cost numeric, profit numeric, missing_lines bigint
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if p_group not in ('day', 'product', 'location') then
    raise exception 'Unknown report grouping: %', p_group;
  end if;
  return query
  select g.k, min(g.label), count(*), coalesce(sum(g.pieces), 0)::bigint, coalesce(sum(g.amount), 0),
         coalesce(sum(g.net_amount), 0), coalesce(sum(g.cost), 0), coalesce(sum(g.profit), 0),
         count(*) filter (where g.cost is null)
  from (
    select r.*,
      case p_group when 'day' then to_char(r.sale_date, 'YYYY-MM-DD')
                   when 'product' then r.product_id::text
                   else coalesce(r.location_id::text, '-') end as k,
      case p_group when 'day' then to_char(r.sale_date, 'DD-MM-YYYY')
                   when 'product' then r.model_no || coalesce(' — ' || r.product_name, '')
                   else coalesce(r.location_name, '(no shop)') end as label
    from public.report_lines(p_from, p_to, p_location_id, p_basis) r
  ) g
  group by g.k
  order by g.k;
end $$;


-- ---------------------------------------------------------------------
-- 4. PERMISSIONS: logged-in people only (each function checks the role)
-- ---------------------------------------------------------------------
revoke all on function public.set_product_stock(uuid, uuid, int, text)        from public, anon;
revoke all on function public.search_lots_for_sale(text, uuid)                from public, anon;
revoke all on function public.report_lines(date, date, uuid, text)            from public, anon;
revoke all on function public.report_totals(date, date, uuid, text)           from public, anon;
revoke all on function public.report_grouped(date, date, text, uuid, text)    from public, anon;
grant execute on function public.set_product_stock(uuid, uuid, int, text)     to authenticated, service_role;
grant execute on function public.search_lots_for_sale(text, uuid)             to authenticated, service_role;
grant execute on function public.report_lines(date, date, uuid, text)         to authenticated, service_role;
grant execute on function public.report_totals(date, date, uuid, text)        to authenticated, service_role;
grant execute on function public.report_grouped(date, date, text, uuid, text) to authenticated, service_role;
