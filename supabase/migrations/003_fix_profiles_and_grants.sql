-- =====================================================================
--  003 — Fix: owner shown as "switched off"
--  Run once in Supabase → SQL Editor. Safe to run more than once.
--  1. Gives logged-in users (and the server function) permission to use
--     the tables. Newer Supabase projects do not do this automatically.
--     Row Level Security still decides WHAT each person can see.
--  2. Makes sure every login has a profile row (logins created before
--     schema.sql was run had none).
--  3. Makes the first login ever created the active Owner.
-- =====================================================================

grant usage on schema public to authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;
grant execute on all functions in schema public to authenticated, service_role;
-- trigger-only functions stay private
revoke execute on function public.handle_new_user()       from authenticated;
revoke execute on function public.guard_profile_update()  from authenticated;
revoke execute on function public.sales_fill_snapshot()   from authenticated;
revoke execute on function public.lots_set_vendor()       from authenticated;
-- logged-out visitors still get nothing
revoke all on all tables in schema public from anon;

-- every login gets a profile
insert into public.profiles (id, full_name, login, role, active)
select u.id, coalesce(u.raw_user_meta_data ->> 'full_name', ''), u.email, 'staff', false
from auth.users u
on conflict (id) do nothing;

-- first login = Owner (only if there is no owner yet)
update public.profiles
set role = 'owner', active = true,
    full_name = case when full_name = '' then 'Owner' else full_name end
where id = (select id from auth.users order by created_at limit 1)
  and not exists (select 1 from public.profiles where role = 'owner');

-- result: you should see your email with role = owner and active = true
select u.email, p.full_name, p.role, p.active
from auth.users u left join public.profiles p on p.id = u.id
order by u.created_at;
