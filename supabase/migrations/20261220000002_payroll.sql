-- Phase 2b: payroll per branch and salary cycle, additions/deductions, and salary slips.
--
-- Workflow (from the plan): the cycle closes on the 22nd; HR or Accounts reviews the draft and
-- adds line items; they send it to the Owner; the Owner approves and locks it, which saves every
-- employee's slip as it stands; slips then show to employees; Accounts marks it paid on the 1st.
-- Only the Owner can unlock a locked payroll, with a reason (kept in the audit log).

create type public.payroll_status as enum ('draft', 'submitted', 'locked', 'paid');

create table public.payroll_runs (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  cycle_year smallint not null,
  cycle_month smallint not null check (cycle_month between 1 and 12),
  status public.payroll_status not null default 'draft',
  note text,
  submitted_by uuid references auth.users(id),
  submitted_at timestamptz,
  locked_by uuid references auth.users(id),
  locked_at timestamptz,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  unique (branch_id, cycle_year, cycle_month)
);

-- One saved slip per employee in a locked run. `slip` holds the whole calculation as shown.
create table public.payroll_lines (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.payroll_runs(id) on delete cascade,
  employee_id uuid not null references public.employees(id),
  net numeric(12, 2) not null,
  slip jsonb not null,
  created_at timestamptz not null default now(),
  unique (run_id, employee_id)
);
create index payroll_lines_emp_idx on public.payroll_lines(employee_id);

-- Additions and deductions for a cycle: advance or loan recovery, fines, incentives, arrears...
create table public.payroll_adjustments (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  cycle_year smallint not null,
  cycle_month smallint not null check (cycle_month between 1 and 12),
  kind text not null check (kind in ('addition', 'deduction')),
  label text not null,
  amount numeric(12, 2) not null check (amount > 0),
  note text,
  created_by uuid references auth.users(id) default auth.uid(),
  created_at timestamptz not null default now()
);
create index payroll_adjustments_emp_idx on public.payroll_adjustments(employee_id, cycle_year, cycle_month);

do $$
declare t text;
begin
  foreach t in array array['payroll_runs', 'payroll_lines', 'payroll_adjustments'] loop
    execute format('create trigger audit_%1$s after insert or update or delete on public.%1$s
                    for each row execute function public.audit_trigger()', t);
  end loop;
end $$;

-- Is this branch's payroll for the cycle locked (or paid)?
create or replace function public.payroll_locked(b uuid, y smallint, m smallint) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.payroll_runs r
                 where r.branch_id = b and r.cycle_year = y and r.cycle_month = m and r.status in ('locked', 'paid'))
$$;

-- Status steps: draft -> submitted (HR/Accounts/Owner), submitted -> draft (send back),
-- draft/submitted -> locked (Owner only), locked -> paid (HR/Accounts/Owner), locked/paid -> draft (Owner only, with a note).
create or replace function public.guard_payroll_runs() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'INSERT' then
    if new.status <> 'draft' then raise exception 'A payroll starts as a draft'; end if;
    return new;
  end if;
  if new.branch_id <> old.branch_id or new.cycle_year <> old.cycle_year or new.cycle_month <> old.cycle_month then
    raise exception 'Can''t move a payroll to another branch or cycle';
  end if;
  if new.status = old.status then return new; end if;
  if old.status = 'draft' and new.status = 'submitted' then
    new.submitted_by := auth.uid(); new.submitted_at := now();
  elsif old.status = 'submitted' and new.status = 'draft' then
    null;
  elsif old.status in ('draft', 'submitted') and new.status = 'locked' then
    if public.my_role() <> 'owner' then raise exception 'Only the Owner can approve and lock payroll'; end if;
    new.locked_by := auth.uid(); new.locked_at := now();
  elsif old.status = 'locked' and new.status = 'paid' then
    new.paid_at := now();
  elsif old.status in ('locked', 'paid') and new.status = 'draft' then
    if public.my_role() <> 'owner' then raise exception 'Only the Owner can unlock payroll'; end if;
    if coalesce(trim(new.note), '') = '' or new.note is not distinct from old.note then
      raise exception 'Say why the payroll is being unlocked';
    end if;
    delete from public.payroll_lines where run_id = old.id;
    new.locked_by := null; new.locked_at := null; new.paid_at := null;
  else
    raise exception 'Can''t change payroll from % to %', old.status, new.status;
  end if;
  return new;
end $$;
create trigger payroll_runs_guard before insert or update on public.payroll_runs
  for each row execute function public.guard_payroll_runs();

-- Slips are written only while the Owner locks a run.
create or replace function public.guard_payroll_lines() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return coalesce(new, old); end if;
  if public.my_role() <> 'owner' then raise exception 'Only the Owner can save slips (by locking payroll)'; end if;
  if tg_op <> 'DELETE' and exists (select 1 from public.payroll_runs where id = new.run_id and status in ('locked', 'paid')) then
    raise exception 'This payroll is already locked';
  end if;
  return coalesce(new, old);
end $$;
create trigger payroll_lines_guard before insert or update or delete on public.payroll_lines
  for each row execute function public.guard_payroll_lines();

-- No changing a locked cycle's additions and deductions.
create or replace function public.guard_payroll_adjustments() returns trigger
language plpgsql security definer set search_path = public as $$
declare r record := coalesce(new, old);
begin
  if public.payroll_locked(public.employee_branch(r.employee_id), r.cycle_year, r.cycle_month) then
    raise exception 'Payroll for that cycle is locked. Add it to the next cycle instead.';
  end if;
  if tg_op = 'UPDATE' and public.payroll_locked(public.employee_branch(old.employee_id), old.cycle_year, old.cycle_month) then
    raise exception 'Payroll for that cycle is locked.';
  end if;
  return r;
end $$;
create trigger payroll_adjustments_guard before insert or update or delete on public.payroll_adjustments
  for each row execute function public.guard_payroll_adjustments();

alter table public.payroll_runs enable row level security;
alter table public.payroll_lines enable row level security;
alter table public.payroll_adjustments enable row level security;

-- Payroll is pay: Owner, HR and Accounts of the branch. Employees see their own slips once locked.
-- Has this run's slips been released (locked or paid)? Runs as the owner, so policies don't loop.
create or replace function public.payroll_run_released(r uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.payroll_runs where id = r and status in ('locked', 'paid'))
$$;

create policy read_pay on public.payroll_runs for select to authenticated using (public.can_see_pay(branch_id));
create policy pay_insert on public.payroll_runs for insert to authenticated with check (public.can_see_pay(branch_id));
create policy pay_update on public.payroll_runs for update to authenticated
  using (public.can_see_pay(branch_id)) with check (public.can_see_pay(branch_id));

create policy read_pay on public.payroll_lines for select to authenticated
  using (public.can_see_pay(public.employee_branch(employee_id))
         or (employee_id = public.my_employee_id() and public.payroll_run_released(run_id)));
create policy owner_write on public.payroll_lines for all to authenticated
  using (public.my_role() = 'owner') with check (public.my_role() = 'owner');

create policy read_pay on public.payroll_adjustments for select to authenticated
  using (public.can_see_pay(public.employee_branch(employee_id)));
create policy pay_write on public.payroll_adjustments for all to authenticated
  using (public.can_see_pay(public.employee_branch(employee_id)))
  with check (public.can_see_pay(public.employee_branch(employee_id)));

-- Owner approves: saves every slip and locks the run in one go. p_lines = [{employee_id, net, slip}].
create or replace function public.lock_payroll(p_run uuid, p_lines jsonb) returns void
language plpgsql security invoker set search_path = public as $$
begin
  delete from public.payroll_lines where run_id = p_run;
  insert into public.payroll_lines(run_id, employee_id, net, slip)
    select p_run, (l->>'employee_id')::uuid, (l->>'net')::numeric, l->'slip' from jsonb_array_elements(p_lines) l;
  update public.payroll_runs set status = 'locked' where id = p_run;
  if not found then raise exception 'Payroll not found'; end if;
end $$;

grant select, insert, update on public.payroll_runs to authenticated;
grant select, insert, delete on public.payroll_lines to authenticated;
grant select, insert, update, delete on public.payroll_adjustments to authenticated;
grant all on public.payroll_runs, public.payroll_lines, public.payroll_adjustments to service_role;
