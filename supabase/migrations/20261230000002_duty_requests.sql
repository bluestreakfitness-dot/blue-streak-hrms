-- Shift changed by the branch manager, and official duty outside the branch.
--
-- Decided by Vishal (30 Dec 2026):
--  * The employee asks; HR receives it and refers it to the branch manager; the manager decides.
--    (Leave and missing punches still go the other way: manager recommends, HR approves.)
--  * The manager approves or rejects and marks the day (Present, Half day, Late, Left early, Absent)
--    with remarks. The day's attendance follows at once, and the remarks show on that date.
--  * After a rejection the employee can ask again, and the manager can change their decision.
--
-- A branch with no manager login (or whose only manager is the person asking) is decided by HR.
-- The Owner can always decide. Nothing changes once payroll for that salary cycle is locked.

create table if not exists public.duty_requests (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  work_date date not null,
  kind text not null check (kind in ('shift_change', 'official_duty')),
  from_time time,                        -- the changed shift's timings, or the hours spent on duty
  to_time time,
  reason text not null,
  status text not null default 'pending' check (status in ('pending', 'referred', 'approved', 'rejected', 'cancelled')),
  requested_by uuid references auth.users(id),
  referred_by uuid references auth.users(id),
  referred_at timestamptz,
  refer_note text,
  mark text check (mark in ('P', 'HD', 'PL', 'LE', 'A')),  -- null on a rejection = as per punches
  mark_minutes smallint check (mark_minutes between 1 and 720),
  remarks text,
  decided_by uuid references auth.users(id),
  decided_role public.app_role,
  decided_at timestamptz,
  decision_edits smallint not null default 0,
  created_at timestamptz not null default now(),
  check (to_time is null or (from_time is not null and to_time > from_time)),
  check (kind <> 'shift_change' or to_time is not null),
  check (status <> 'approved' or mark is not null),
  check ((mark is not null and mark in ('PL', 'LE')) = (mark_minutes is not null))
);
create index if not exists duty_requests_emp_idx on public.duty_requests(employee_id, work_date);
-- One live request per person per day; a rejected or cancelled one can be asked again.
create unique index if not exists duty_requests_one_live on public.duty_requests(employee_id, work_date)
  where status in ('pending', 'referred', 'approved');

create or replace function public.guard_duty_requests() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  b uuid := public.employee_branch(new.employee_id);
  r public.app_role := public.my_role();
  admin boolean := public.can_manage_branch(b);
  mine boolean := new.employee_id is not distinct from public.my_employee_id();
  has_manager boolean;
  cyc date := case when extract(day from new.work_date) >= 23
                   then (date_trunc('month', new.work_date) + interval '1 month')::date else new.work_date end;
  workflow text[] := array['status', 'referred_by', 'referred_at', 'refer_note', 'mark', 'mark_minutes', 'remarks',
                           'decided_by', 'decided_role', 'decided_at', 'decision_edits'];
begin
  if auth.uid() is null then
    return new; -- service role / migrations
  end if;
  if public.payroll_locked(b, extract(year from cyc)::smallint, extract(month from cyc)::smallint) then
    raise exception 'Payroll for that salary cycle is locked, so this day can''t change. The Owner has to unlock it first.';
  end if;

  if tg_op = 'INSERT' then
    if not mine then raise exception 'You can only make requests for yourself'; end if;
    if new.status <> 'pending' then raise exception 'New requests start as pending'; end if;
    new.requested_by := auth.uid();
    new.referred_by := null; new.referred_at := null; new.refer_note := null;
    new.mark := null; new.mark_minutes := null; new.remarks := null;
    new.decided_by := null; new.decided_role := null; new.decided_at := null; new.decision_edits := 0;
    new.created_at := now();
    return new;
  end if;

  if (to_jsonb(new) - workflow) is distinct from (to_jsonb(old) - workflow) then
    raise exception 'A request can''t be edited once made. Cancel it and make a new one.';
  end if;
  has_manager := public.branch_has_manager(b, (select user_id from public.employees where id = new.employee_id));

  -- Referring and cancelling touch nothing else; deciding touches only the decision.
  if new.status in ('referred', 'cancelled') then
    new.mark := old.mark; new.mark_minutes := old.mark_minutes; new.remarks := old.remarks;
    new.decided_by := old.decided_by; new.decided_role := old.decided_role; new.decided_at := old.decided_at;
    new.decision_edits := old.decision_edits;
    if new.status = 'cancelled' then
      new.referred_by := old.referred_by; new.referred_at := old.referred_at; new.refer_note := old.refer_note;
      if old.status not in ('pending', 'referred') then raise exception 'This request is already %', old.status; end if;
      if old.requested_by is distinct from auth.uid() then raise exception 'Only the person who asked can cancel this'; end if;
      return new;
    end if;
    if old.status <> 'pending' then raise exception 'This request is already %', old.status; end if;
    if not admin then raise exception 'Only HR or the Owner can refer this to the branch manager'; end if;
    if not has_manager then raise exception 'This branch has no manager login to refer it to, so decide it here'; end if;
    new.referred_by := auth.uid();
    new.referred_at := now();
    new.refer_note := nullif(trim(coalesce(new.refer_note, '')), '');
    return new;
  end if;

  if new.status not in ('approved', 'rejected') then raise exception 'Can''t change a % request to %', old.status, new.status; end if;
  if old.status = 'cancelled' then raise exception 'This request was cancelled'; end if;
  if r = 'owner' then
    null;
  elsif mine then
    raise exception 'You can''t decide your own request';
  elsif r = 'branch_manager' and public.can_access_branch(b) then
    if old.status = 'pending' then raise exception 'HR hasn''t referred this to you yet'; end if;
  elsif admin then
    if has_manager then raise exception 'The branch manager decides this. Refer it to them.'; end if;
  else
    raise exception 'Only the branch manager can decide this';
  end if;
  if old.decided_role = 'owner' and r <> 'owner' then raise exception 'The Owner decided this, so only the Owner can change it'; end if;
  if old.decided_at is not null and exists (
    select 1 from public.duty_requests d where d.employee_id = old.employee_id and d.work_date = old.work_date
      and d.id <> old.id and d.created_at > old.created_at and d.status <> 'cancelled') then
    raise exception 'There is a newer request for this day. Decide that one instead.';
  end if;

  new.referred_by := old.referred_by; new.referred_at := old.referred_at; new.refer_note := old.refer_note;
  new.remarks := nullif(trim(coalesce(new.remarks, '')), '');
  if new.status = 'approved' and new.mark is null then raise exception 'Pick what to mark the day'; end if;
  if new.status = 'approved' and new.mark = 'A' then raise exception 'To mark the day Absent, reject the request'; end if;
  if new.status = 'rejected' and new.remarks is null then raise exception 'Write remarks saying why it is rejected'; end if;
  new.decided_by := auth.uid();
  new.decided_role := r;
  new.decided_at := now();
  new.decision_edits := old.decision_edits + case when old.decided_at is null then 0 else 1 end;
  return new;
end $$;

drop trigger if exists duty_requests_guard on public.duty_requests;
create trigger duty_requests_guard before insert or update on public.duty_requests
  for each row execute function public.guard_duty_requests();
drop trigger if exists audit_duty_requests on public.duty_requests;
create trigger audit_duty_requests after insert or update or delete on public.duty_requests
  for each row execute function public.audit_trigger();

alter table public.duty_requests enable row level security;
drop policy if exists read_scoped on public.duty_requests;
create policy read_scoped on public.duty_requests for select to authenticated
  using (public.can_access_branch(public.employee_branch(employee_id)) or employee_id = public.my_employee_id());
drop policy if exists self_insert on public.duty_requests;
create policy self_insert on public.duty_requests for insert to authenticated
  with check (employee_id = public.my_employee_id());
drop policy if exists workflow_update on public.duty_requests;
create policy workflow_update on public.duty_requests for update to authenticated
  using (employee_id = public.my_employee_id() or public.can_recommend_branch(public.employee_branch(employee_id)))
  with check (employee_id = public.my_employee_id() or public.can_recommend_branch(public.employee_branch(employee_id)));
revoke delete on public.duty_requests from authenticated;
grant select, insert, update on public.duty_requests to authenticated;
grant all on public.duty_requests to service_role;
notify pgrst, 'reload schema';
