-- Phase 2a: leave requests (SL/CL), attendance corrections and HR overrides.
--
-- Decided by Vishal (Dec 2026):
--  * 12 SL + 12 CL per calendar year, at most 2 SL and 2 CL per calendar month, unused leave lapses.
--  * Leave during probation is unpaid. Joiners get the full 12 + 12 once probation ends.
--  * Requests go to the branch manager first (recommend), then HR or the Owner gives final approval.
--    HR and the Owner can also approve straight away, and can record leave or a correction directly.
--
-- Order of precedence for a day: HR correction, then approved leave, then holiday, then weekly off,
-- then the punch-based result. Leave rules (caps, balance, notice) are checked by the app.

create type public.request_status as enum ('pending', 'recommended', 'approved', 'rejected', 'cancelled');

create table public.leave_requests (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  leave_type text not null check (leave_type in ('SL', 'CL')),
  from_date date not null,
  to_date date not null,
  reason text,
  status public.request_status not null default 'pending',
  hr_note text,                          -- why HR allowed it past a rule (cap, notice)
  requested_by uuid references auth.users(id),
  recommended_by uuid references auth.users(id),
  recommended_at timestamptz,
  decided_by uuid references auth.users(id),
  decided_at timestamptz,
  decision_note text,
  created_at timestamptz not null default now(),
  check (to_date >= from_date),
  check (to_date - from_date < 60)
);
create index leave_requests_emp_idx on public.leave_requests(employee_id, from_date);

-- One request to change one day's attendance.
--  kind 'punch':  add a missing punch at punch_time (e.g. "forgot to punch out at 21:00").
--                 On approval a manual punch is added to raw_punches; the rules engine does the rest.
--  kind 'status': set the day to P, HD or A outright (strikes cleared). On a weekly off or holiday,
--                 P or HD confirms the person worked it, for an extra full or half day's pay.
create table public.attendance_corrections (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  work_date date not null,
  kind text not null check (kind in ('punch', 'status')),
  punch_time time,
  set_status text check (set_status in ('P', 'HD', 'A')),
  reason text not null,
  status public.request_status not null default 'pending',
  raw_punch_id bigint references public.raw_punches(id) on delete set null,
  requested_by uuid references auth.users(id),
  recommended_by uuid references auth.users(id),
  recommended_at timestamptz,
  decided_by uuid references auth.users(id),
  decided_at timestamptz,
  decision_note text,
  created_at timestamptz not null default now(),
  check ((kind = 'punch' and punch_time is not null and set_status is null)
      or (kind = 'status' and set_status is not null and punch_time is null))
);
create index attendance_corrections_emp_idx on public.attendance_corrections(employee_id, work_date);

do $$
declare t text;
begin
  foreach t in array array['leave_requests', 'attendance_corrections'] loop
    execute format('create trigger audit_%1$s after insert or update or delete on public.%1$s
                    for each row execute function public.audit_trigger()', t);
  end loop;
end $$;

-- Branch managers recommend; Owner and HR decide.
create or replace function public.can_recommend_branch(b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() in ('owner', 'hr_admin', 'branch_manager'), false) and public.can_access_branch(b)
$$;

-- Workflow guard shared by both request tables. Only status and decision fields can change after
-- a request is made, and only along these steps:
--   pending -> recommended (branch manager, not on their own request), pending/recommended -> approved
--   (Owner/HR), pending/recommended -> rejected (manager or Owner/HR), pending/recommended -> cancelled
--   (the requester), approved -> cancelled (Owner/HR, to undo).
create or replace function public.guard_requests() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  b uuid := public.employee_branch(new.employee_id);
  admin boolean := public.can_manage_branch(b);
  mine boolean := new.employee_id is not distinct from public.my_employee_id();
begin
  if auth.uid() is null then
    return new; -- service role / migrations
  end if;

  if tg_op = 'INSERT' then
    new.requested_by := auth.uid();
    new.recommended_by := null; new.recommended_at := null;
    new.decided_by := null; new.decided_at := null;
    if new.status = 'approved' and admin then
      new.decided_by := auth.uid();
      new.decided_at := now();
    elsif new.status <> 'pending' then
      raise exception 'New requests start as pending';
    elsif not (mine or admin) then
      raise exception 'You can only make requests for yourself';
    end if;
    return new;
  end if;

  -- UPDATE: everything but the workflow fields stays as it was.
  if (to_jsonb(new) - array['status', 'decision_note', 'recommended_by', 'recommended_at', 'decided_by', 'decided_at', 'raw_punch_id'])
     is distinct from (to_jsonb(old) - array['status', 'decision_note', 'recommended_by', 'recommended_at', 'decided_by', 'decided_at', 'raw_punch_id']) then
    raise exception 'A request can''t be edited once made. Cancel it and make a new one.';
  end if;
  if new.status = old.status then
    new.recommended_by := old.recommended_by; new.recommended_at := old.recommended_at;
    new.decided_by := old.decided_by; new.decided_at := old.decided_at;
    return new;
  end if;

  if old.status in ('pending', 'recommended') and new.status = 'cancelled' and old.requested_by = auth.uid() then
    null; -- the requester withdraws it
  elsif old.status = 'pending' and new.status = 'recommended' then
    if not public.can_recommend_branch(b) then raise exception 'Only the branch manager or HR can recommend this'; end if;
    if mine then raise exception 'You can''t recommend your own request'; end if;
    new.recommended_by := auth.uid();
    new.recommended_at := now();
    return new;
  elsif old.status in ('pending', 'recommended') and new.status = 'rejected' then
    if not public.can_recommend_branch(b) then raise exception 'Only the branch manager or HR can reject this'; end if;
    if mine and not admin then raise exception 'You can''t decide your own request'; end if;
  elsif old.status in ('pending', 'recommended') and new.status = 'approved' then
    if not admin then raise exception 'Only HR or the Owner can give final approval'; end if;
    if mine and public.my_role() <> 'owner' then raise exception 'Someone else has to approve your own request'; end if;
  elsif old.status = 'approved' and new.status = 'cancelled' then
    if not admin then raise exception 'Only HR or the Owner can undo an approved request'; end if;
  else
    raise exception 'Can''t change a % request to %', old.status, new.status;
  end if;
  new.decided_by := auth.uid();
  new.decided_at := now();
  return new;
end $$;

create trigger leave_requests_guard before insert or update on public.leave_requests
  for each row execute function public.guard_requests();
create trigger attendance_corrections_guard before insert or update on public.attendance_corrections
  for each row execute function public.guard_requests();

-- An approved 'punch' correction adds a manual punch under the employee's eSSL ID (their own
-- branch's ID first); undoing the approval removes it again. Raw eSSL punches are never touched.
create or replace function public.apply_punch_correction() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  m record;
  pid bigint;
begin
  if new.kind <> 'punch' then return new; end if;
  if new.status = 'approved' and (tg_op = 'INSERT' or old.status <> 'approved') then
    select e.branch_id, e.enrolment_no into m
      from public.employee_essl_ids e join public.employees emp on emp.id = e.employee_id
      where e.employee_id = new.employee_id
      order by (e.branch_id = emp.branch_id) desc, e.created_at
      limit 1;
    if not found then
      raise exception 'Link this person''s eSSL ID first, so the punch can be added';
    end if;
    insert into public.raw_punches(branch_id, enrolment_no, punched_at, source)
      values (m.branch_id, m.enrolment_no, (new.work_date + new.punch_time) at time zone 'Asia/Kolkata', 'manual')
      on conflict (branch_id, enrolment_no, punched_at) do nothing
      returning id into pid;
    update public.attendance_corrections set raw_punch_id = pid where id = new.id;
  elsif tg_op = 'UPDATE' and old.status = 'approved' and new.status = 'cancelled' and old.raw_punch_id is not null then
    delete from public.raw_punches where id = old.raw_punch_id and source = 'manual';
  end if;
  return new;
end $$;
create trigger attendance_corrections_apply after insert or update of status on public.attendance_corrections
  for each row execute function public.apply_punch_correction();

alter table public.leave_requests enable row level security;
alter table public.attendance_corrections enable row level security;

do $$
declare t text;
begin
  foreach t in array array['leave_requests', 'attendance_corrections'] loop
    execute format($f$
      create policy read_scoped on public.%1$s for select to authenticated
        using (public.can_access_branch(public.employee_branch(employee_id)) or employee_id = public.my_employee_id());
      create policy self_or_admin_insert on public.%1$s for insert to authenticated
        with check (employee_id = public.my_employee_id() or public.can_manage_branch(public.employee_branch(employee_id)));
      create policy workflow_update on public.%1$s for update to authenticated
        using (employee_id = public.my_employee_id() or public.can_recommend_branch(public.employee_branch(employee_id)))
        with check (employee_id = public.my_employee_id() or public.can_recommend_branch(public.employee_branch(employee_id)));
      grant select, insert, update on public.%1$s to authenticated;
      grant all on public.%1$s to service_role;
    $f$, t);
  end loop;
end $$;
