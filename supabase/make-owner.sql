-- Run once in the Supabase SQL editor after creating your own login under
-- Authentication > Users > Add user (tick "Auto confirm user").
-- Replace the email with the one you used.
insert into public.app_users (user_id, role, display_name)
select id, 'owner', 'Vishal' from auth.users where email = 'YOUR-EMAIL@example.com'
on conflict (user_id) do update set role = 'owner', branch_ids = '{}';
