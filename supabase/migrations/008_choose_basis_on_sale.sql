-- =====================================================================
--  008: choose landing or wholesale at the end of a sale (owners, and
--  admins while the owner's switch is on; never shop logins).
--  Adds one column and new versions of functions; no data changes. Safe to re-run.
-- =====================================================================
alter table public.role_permissions add column if not exists can_choose_basis boolean not null default false;
do $$ begin   -- on for admins the first time; the owner's later choice is kept
  if not exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'record_sales' and 'p_basis' = any(proargnames)) then
    update public.role_permissions set can_choose_basis = true where role = 'admin';
  end if;
end $$;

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
    if p_what = 'choose_basis' then return false; end if;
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
    when 'choose_basis'    then rp.can_choose_basis
    else false end;
end $$;

create or replace function public.my_perms() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_object_agg(k, public.perm(k))
  from unnest(array['landing','wholesale','rmb','vendor','profit','own_profit','selling_prices','stock','transfer','sell','edit_today','choose_basis']) k
$$;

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

  -- Profit basis: the one chosen on the sale (record_sales / update_sale_safe check who may),
  -- else from the login (owners: from the shop/godown) at the time of the sale.
  if current_setting('app.sale_basis', true) in ('landing', 'wholesale') then
    new.profit_basis := current_setting('app.sale_basis', true);
  elsif tg_op = 'INSERT' or new.location_id is distinct from old.location_id or new.profit_basis is null then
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

drop function if exists public.lots_for_sale(uuid, uuid);
create or replace function public.lots_for_sale(p_product_id uuid, p_location_id uuid)
returns table (lot_id uuid, product_id uuid, model_no text, product_name text, photo_path text, photo_url text,
               lot_label text, remaining_pieces int, here_pieces int, is_default boolean,
               quote_price numeric, final_price numeric, cost numeric,
               basis text, landing_cost numeric, wholesale_cost numeric)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_loc   uuid    := case when public.is_shop_login() then public.my_shop() else p_location_id end;
  v_basis text    := public.seller_basis(auth.uid(), v_loc);
  s_ven   boolean := public.perm('vendor');
  s_stk   boolean := public.perm('stock');
  s_sell  boolean := public.perm('selling_prices');
  s_pick  boolean := public.perm('choose_basis');
  s_land  boolean := public.perm('own_profit') and public.perm('landing');
  s_cost  boolean := public.perm('own_profit') and (v_basis = 'wholesale' or public.perm('landing'));
begin
  if not public.perm('sell') then raise exception 'You are not allowed to add sales.'; end if;
  return query
  with lots as (
    select l.id, b.batch_date, l.created_at, b.kind, b.status, l.archived_at, l.landing_cost_per_piece as land, l.wholesale_price_per_piece as whl,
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
         case when s_cost then ok.base end,
         -- only for people who may choose the basis on the sale
         case when s_pick then v_basis end,
         case when s_pick and s_land then ok.land end,
         case when s_pick and public.perm('own_profit') then ok.whl end
  from ok join public.products p on p.id = p_product_id and p.active
  left join public.locations loc on loc.id = v_loc
  order by ok.lno;
end $$;

drop function if exists public.record_sales(date, uuid, text, jsonb, text, text, text, text, text);
create or replace function public.record_sales(
  p_sale_date date, p_location_id uuid, p_bill_no text, p_items jsonb,
  p_customer_name text default null, p_customer_city text default null,
  p_customer_phone text default null, p_payment_mode text default null, p_note text default null,
  p_basis text default null   -- landing / wholesale chosen on the sale; null = automatic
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

  if p_basis is not null then
    if not public.perm('choose_basis') then raise exception 'You are not allowed to choose landing or wholesale.'; end if;
    if p_basis not in ('landing', 'wholesale') then raise exception 'Choose landing or wholesale.'; end if;
  end if;
  perform set_config('app.sale_basis', coalesce(p_basis, ''), true);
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
  perform set_config('app.sale_basis', '', true);
  return v_count;
end $$;

drop function if exists public.update_sale_safe(uuid, date, uuid, text, uuid, text, integer, numeric, boolean, boolean, text, jsonb);
create or replace function public.update_sale_safe(
  p_sale_id uuid, p_sale_date date, p_location_id uuid, p_bill_no text, p_lot_id uuid, p_sale_unit text,
  p_quantity integer, p_unit_price numeric, p_is_return boolean, p_gst_included boolean, p_notes text,
  p_customer jsonb default null,  -- {name, phone, payment}; null = leave as it is
  p_basis text default null       -- landing / wholesale; null = leave as it is
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.can_edit_sale(p_sale_id) then raise exception 'You are not allowed to change this sale.'; end if;
  if p_sale_date > public.ist_today() then raise exception 'Sale date cannot be in the future.'; end if;
  if public.is_shop_login() and p_location_id is distinct from public.my_shop() then
    raise exception 'You can only sell in your own shop.';
  end if;
  if p_basis is not null then
    if not public.perm('choose_basis') then raise exception 'You are not allowed to choose landing or wholesale.'; end if;
    if p_basis not in ('landing', 'wholesale') then raise exception 'Choose landing or wholesale.'; end if;
  end if;
  perform set_config('app.sale_basis', coalesce(p_basis, ''), true);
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
  perform set_config('app.sale_basis', '', true);
end $$;

drop function if exists public.list_sales_safe(date);
create or replace function public.list_sales_safe(p_date date)
returns table (id uuid, sale_date date, location_id uuid, location_name text, bill_no text, bill_id uuid,
               lot_id uuid, product_id uuid, model_no text, product_name text, sale_unit text, quantity int,
               pieces int, unit_price numeric, amount numeric, is_return boolean, gst_included boolean, notes text,
               customer_name text, customer_phone text, payment_mode text, entered_by text, created_at timestamptz,
               can_edit boolean, cost numeric, profit numeric, profit_basis text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_owner boolean := public.is_admin();
  s_prof  boolean := public.perm('own_profit');
  s_land  boolean := public.perm('landing');
  s_pick  boolean := public.perm('choose_basis');
  s_edit  boolean := public.perm('edit_today');
begin
  if not public.is_active_user() then raise exception 'Not allowed.'; end if;
  return query
  select s.id, s.sale_date, s.location_id, loc.name, s.bill_no, s.bill_id, s.lot_id, s.product_id, p.model_no, p.name,
         s.sale_unit, s.quantity, s.pieces, s.unit_price, s.amount, s.is_return, s.gst_included, s.notes,
         s.customer_name, s.customer_phone, s.payment_mode, pr.full_name, s.created_at,
         v_owner or (s_edit and (s.created_at at time zone 'Asia/Kolkata')::date = public.ist_today()),
         x.sgn * s.pieces * x.c, x.sgn * (s.net_amount - s.pieces * x.c),
         case when s_pick then s.profit_basis end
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

do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace
           and p.proname in ('lots_for_sale','record_sales','update_sale_safe','list_sales_safe') loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $$;
notify pgrst, 'reload schema';
