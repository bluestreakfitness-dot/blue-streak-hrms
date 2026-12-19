-- Group class instructors (decided by Vishal, 2026-12-19).
--  * Salaried instructors: a shift whose blocks are class sessions. Hours are ignored;
--    every session attended = full day, some = half day, none = absent.
--  * Per-class instructors: a list of classes (branch, time, weekdays, rate). Pay = classes taken x rate.

alter table public.shift_templates
  add column if not exists session_based boolean not null default false;

create table if not exists public.instructor_classes (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  branch_id uuid not null references public.branches(id),
  name text not null,
  start_time time not null,
  end_time time not null,
  rate numeric(10, 2) not null check (rate >= 0),
  days smallint[] not null default '{0,1,2,3,4,5,6}',   -- weekdays it runs on, 0 = Sunday
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  check (end_time > start_time),
  check (days <@ array[0,1,2,3,4,5,6]::smallint[] and cardinality(days) > 0)
);
create index if not exists instructor_classes_emp_idx on public.instructor_classes(employee_id);

create trigger audit_instructor_classes after insert or update or delete on public.instructor_classes
  for each row execute function public.audit_trigger();

alter table public.instructor_classes enable row level security;

-- Rates are pay: visible to those who see pay at the branch, and to the instructor.
create policy read_pay on public.instructor_classes for select to authenticated
  using (public.can_see_pay(public.employee_branch(employee_id)) or employee_id = public.my_employee_id());
create policy admin_write on public.instructor_classes for all to authenticated
  using (public.can_manage_branch(public.employee_branch(employee_id)))
  with check (public.can_manage_branch(public.employee_branch(employee_id)));

grant select, insert, update, delete on public.instructor_classes to authenticated;
grant all on public.instructor_classes to service_role;

-- Class times without rates, for anyone who can see the branch's attendance (e.g. branch managers
-- who don't see pay). Runs as the owner, so it filters by access itself.
create or replace view public.instructor_class_schedule as
  select id, employee_id, branch_id, name, start_time, end_time, days
  from public.instructor_classes
  where is_active
    and (public.can_access_branch(public.employee_branch(employee_id)) or employee_id = public.my_employee_id());
grant select on public.instructor_class_schedule to authenticated;
