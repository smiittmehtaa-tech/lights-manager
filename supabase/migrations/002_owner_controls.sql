-- =====================================================================
--  002 — Owner controls everything important
--  Run once in Supabase → SQL Editor (after schema.sql).
--  * Only the OWNER can edit users' profiles (name, role, shop, on/off).
--  * Only the OWNER can change shops/locations.
--  * Business name set to FL Lights.
-- =====================================================================

drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update
  using (public.is_owner()) with check (public.is_owner());

drop policy if exists locations_write on public.locations;
create policy locations_write on public.locations for all
  using (public.is_owner()) with check (public.is_owner());

update public.app_settings
set business_name = 'FL Lights'
where id = 1 and business_name = 'My Lights Business';

select 'Owner controls installed' as result;
