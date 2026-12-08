-- 005: the owner does not use vendor names. Lots are labelled by where they
-- came from: "Stock count" (counted/opening stock) or "Shipment".
create or replace function public.lot_source(p_vendor_name text, p_kind text) returns text
language sql immutable set search_path = '' as $$
  select case when p_kind = 'opening' then 'Stock count' else 'Shipment' end
$$;
