-- HR Admins' own matters go straight to the Super Admin (the Owner role).
--
-- Decided by Vishal (1 Jan 2027):
--  * An HR Admin's leave, attendance fixes, shift-change and official-duty requests skip the branch
--    manager and HR. Only the Super Admin can approve, reject, adjust or undo them.
--  * HR can't change an HR Admin's salary (or pay additions and class rates), or mark one as leaving.
--    Other profile details stay editable, as Vishal chose on 31 Dec.
-- Needs 20261230000002_duty_requests.sql and 20261231000001_no_self_decisions.sql first.

-- Does this employee's login have the HR Admin role?
create or replace function public.is_hr_employee(e uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.employees emp join public.app_users u on u.user_id = emp.user_id
                 where emp.id = e and u.role = 'hr_admin')
$$;

-- The same as a list, so staff screens know whose requests only the Super Admin may act on.
create or replace function public.hr_employee_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select emp.id from public.employees emp join public.app_users u on u.user_id = emp.user_id
  where u.role = 'hr_admin' and coalesce(public.my_role() <> 'employee', false)
$$;
revoke execute on function public.is_hr_employee(uuid), public.hr_employee_ids() from public;
grant execute on function public.is_hr_employee(uuid), public.hr_employee_ids() to authenticated, service_role;

-- No branch manager step for an HR Admin's request (but_not is the person asking).
create or replace function public.branch_has_manager(b uuid, but_not uuid default null) returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null
    and not exists (select 1 from public.app_users h where h.user_id = but_not and h.role = 'hr_admin')
    and exists (
      select 1 from public.app_users u
      left join public.employees e on e.user_id = u.user_id
      where u.role = 'branch_manager' and b = any(u.branch_ids)
        and u.user_id is distinct from but_not
        and coalesce(e.status::text, 'active') <> 'exited'
    )
$$;

-- On an HR Admin's request, everyone but the Super Admin can only ask (for themselves) and cancel while it waits.
create or replace function public.guard_hr_requests() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.my_role() = 'owner' or not public.is_hr_employee(new.employee_id) then
    return new;
  end if;
  if tg_op = 'INSERT' and new.status::text = 'pending' then return new; end if;
  if tg_op = 'UPDATE' then
    if to_jsonb(new) = to_jsonb(old) then return new; end if;
    if new.status::text = 'cancelled' and old.status::text in ('pending', 'recommended', 'referred') then return new; end if;
  end if;
  raise exception 'Only the Super Admin can decide or change an HR Admin''s leave and attendance';
end $$;

do $$
declare t text;
begin
  foreach t in array array['leave_requests', 'attendance_corrections', 'duty_requests'] loop
    execute format('drop trigger if exists %1$s_hr_only_owner on public.%1$s', t);
    execute format('create trigger %1$s_hr_only_owner before insert or update on public.%1$s
                    for each row execute function public.guard_hr_requests()', t);
  end loop;
end $$;

-- HR can't change what an HR Admin is paid.
create or replace function public.guard_hr_pay() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and public.my_role() = 'hr_admin'
     and ((tg_op <> 'DELETE' and public.is_hr_employee(new.employee_id))
       or (tg_op <> 'INSERT' and public.is_hr_employee(old.employee_id))) then
    raise exception 'Only the Super Admin can change an HR Admin''s pay';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

do $$
declare t text;
begin
  foreach t in array array['salary_versions', 'payroll_adjustments', 'instructor_classes'] loop
    execute format('drop trigger if exists %1$s_hr_only_owner on public.%1$s', t);
    execute format('create trigger %1$s_hr_only_owner before insert or update or delete on public.%1$s
                    for each row execute function public.guard_hr_pay()', t);
  end loop;
end $$;

-- HR can't mark an HR Admin as leaving, or get round these rules by moving the login to another profile.
create or replace function public.guard_hr_exit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and public.my_role() = 'hr_admin' and public.is_hr_employee(old.id)
     and (new.exit_date is distinct from old.exit_date or new.status is distinct from old.status
          or new.user_id is distinct from old.user_id) then
    raise exception 'Only the Super Admin can mark an HR Admin as leaving';
  end if;
  return new;
end $$;
drop trigger if exists employees_hr_only_owner on public.employees;
create trigger employees_hr_only_owner before update on public.employees
  for each row execute function public.guard_hr_exit();

notify pgrst, 'reload schema';
