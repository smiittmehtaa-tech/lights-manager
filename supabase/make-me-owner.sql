-- Run ONCE, after schema.sql, in Supabase → SQL Editor.
-- 1. First create your login: Authentication → Users → Add user
--    (type your email + a strong password, tick "Auto Confirm User").
-- 2. Replace the email below with that same email, then click Run.

update public.profiles
set role = 'owner', active = true, full_name = 'Owner'
where id = (select id from auth.users where email = 'PUT-YOUR-EMAIL-HERE');

-- You should see "1 row affected". If you see 0, the email is wrong.
select full_name, login, role, active from public.profiles;
