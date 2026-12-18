-- Blue Streak HRMS, Phase 1: branches, people, roles, shifts, eSSL punches, audit log.
-- Run on a Supabase project (Postgres 15+). Every table has row level security on.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type public.app_role as enum ('owner', 'hr_admin', 'branch_manager', 'accounts', 'employee');
create type public.branch_kind as enum ('fitness_club', 'sports_complex');
create type public.salary_type as enum ('simple', 'structured');
create type public.employment_type as enum ('full_time', 'part_time', 'instructor');
create type public.employee_status as enum ('active', 'on_notice', 'exited');
create type public.shift_kind as enum ('straight', 'split');
create type public.punch_source as enum ('agent', 'upload_raw', 'upload_four_punch', 'manual');
create type public.approval_status as enum ('pending', 'approved', 'rejected');

-- ---------------------------------------------------------------------------
-- Branches and lookups
-- ---------------------------------------------------------------------------
create table public.branches (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  brand text not null,
  kind public.branch_kind not null default 'fitness_club',
  state text not null,
  address text,
  phone text,
  email text,
  legal_entity text,
  gstin text,
  cin text,
  opens_at time,
  closes_at time,
  default_salary_type public.salary_type not null default 'simple',
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.departments (
  id uuid primary key default gen_random_uuid(),
  name text not null unique
);

create table public.designations (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  department_id uuid references public.departments(id)
);

create table public.shift_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  branch_id uuid references public.branches(id),      -- null = usable at every branch
  kind public.shift_kind not null default 'straight',
  seg1_start time not null,
  seg1_end time not null,
  seg2_start time,
  seg2_end time,
  late_grace_min smallint not null default 15,
  early_grace_min smallint not null default 10,
  full_day_min smallint not null default 360,            -- minutes inside shift for a full day
  half_day_min smallint not null default 180,            -- below this the day is absent
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint seg1_order check (seg1_end > seg1_start),
  constraint split_has_seg2 check (
    (kind = 'straight' and seg2_start is null and seg2_end is null)
    or (kind = 'split' and seg2_start is not null and seg2_end is not null
        and seg2_start >= seg1_end and seg2_end > seg2_start)
  )
);

create table public.holidays (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id) on delete cascade,
  holiday_date date not null,
  name text not null,
  is_paid boolean not null default true,
  unique (branch_id, holiday_date)
);

-- ---------------------------------------------------------------------------
-- People
-- ---------------------------------------------------------------------------
create table public.employees (
  id uuid primary key default gen_random_uuid(),
  employee_code text not null unique,
  full_name text not null,
  photo_path text,
  date_of_birth date,
  gender text check (gender in ('male', 'female', 'other')),
  mobile text,
  personal_email text,
  emergency_contact_name text,
  emergency_contact_phone text,
  branch_id uuid not null references public.branches(id),
  department_id uuid references public.departments(id),
  designation_id uuid references public.designations(id),
  reporting_manager_id uuid references public.employees(id),
  employment_type public.employment_type not null default 'full_time',
  date_of_joining date not null,
  probation_months smallint not null default 3,
  probation_end_date date generated always as ((date_of_joining + make_interval(months => probation_months::int))::date) stored,
  notice_period_days smallint not null default 30,
  exit_date date,
  status public.employee_status not null default 'active',
  shift_template_id uuid references public.shift_templates(id),
  weekly_off smallint not null default 0 check (weekly_off between 0 and 6), -- 0 = Sunday
  salary_type public.salary_type not null default 'simple',
  user_id uuid unique references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index employees_branch_idx on public.employees(branch_id);

-- Details only Owner, HR, Accounts and the employee themself may see.
create table public.employee_private (
  employee_id uuid primary key references public.employees(id) on delete cascade,
  address text,
  pan text,
  aadhaar_last4 text check (aadhaar_last4 ~ '^[0-9]{4}$'),
  bank_account_no text,
  bank_ifsc text,
  bank_account_name text,
  updated_at timestamptz not null default now()
);

-- Salary versions. A new version only applies once the Owner approves it.
create table public.salary_versions (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  effective_from date not null,
  salary_type public.salary_type not null,
  monthly_total numeric(12, 2),        -- Simple: total monthly take-home
  basic numeric(12, 2),                -- Structured: the rest derives from Basic
  bonus numeric(12, 2),
  reason text,
  status public.approval_status not null default 'pending',
  requested_by uuid references auth.users(id),
  decided_by uuid references auth.users(id),
  decided_at timestamptz,
  decision_note text,
  created_at timestamptz not null default now(),
  constraint amount_present check (
    (salary_type = 'simple' and monthly_total is not null)
    or (salary_type = 'structured' and basic is not null)
  )
);
create index salary_versions_emp_idx on public.salary_versions(employee_id, effective_from);

-- Who can log in, and with what role. Branch roles are limited to branch_ids
-- (empty array = all branches for HR and Accounts; Branch Managers need at least one).
create table public.app_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role public.app_role not null default 'employee',
  branch_ids uuid[] not null default '{}',
  display_name text,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- eSSL attendance
-- ---------------------------------------------------------------------------

-- An employee's enrolment number on the eSSL devices of a branch.
create table public.employee_essl_ids (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  branch_id uuid not null references public.branches(id),
  enrolment_no text not null,
  created_at timestamptz not null default now(),
  unique (branch_id, enrolment_no)
);
create index employee_essl_ids_emp_idx on public.employee_essl_ids(employee_id);

-- One Sync Agent per eTimeTrack Lite PC. Only a SHA-256 hash of its token is stored.
create table public.sync_agents (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  name text not null,
  token_hash text not null unique,
  is_active boolean not null default true,
  last_seen_at timestamptz,
  last_punch_at timestamptz,
  last_error text,
  created_at timestamptz not null default now()
);

-- Optional: eSSL device ids seen by an agent that belong to a different branch
-- (one eTimeTrack Lite PC can hold devices from several branches).
create table public.devices (
  id uuid primary key default gen_random_uuid(),
  agent_id uuid references public.sync_agents(id) on delete cascade,
  device_ref text not null,
  branch_id uuid not null references public.branches(id),
  name text,
  unique (agent_id, device_ref)
);

create table public.import_batches (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  source public.punch_source not null,
  file_name text,
  period_from date,
  period_to date,
  rows_read integer not null default 0,
  punches_inserted integer not null default 0,
  punches_duplicate integer not null default 0,
  created_by uuid references auth.users(id),
  agent_id uuid references public.sync_agents(id),
  created_at timestamptz not null default now()
);

-- Names eSSL knows for each enrolment number (from four-punch files and the Sync Agent).
-- Helps HR link unknown punches to the right person.
create table public.essl_directory (
  branch_id uuid not null references public.branches(id),
  enrolment_no text not null,
  name text,
  department text,
  updated_at timestamptz not null default now(),
  primary key (branch_id, enrolment_no)
);

-- Raw punches exactly as received. Never edited; attendance is computed from them.
create table public.raw_punches (
  id bigint generated always as identity primary key,
  branch_id uuid not null references public.branches(id),
  enrolment_no text not null,
  punched_at timestamptz not null,
  device_ref text,
  source public.punch_source not null,
  import_batch_id uuid references public.import_batches(id),
  created_at timestamptz not null default now(),
  unique (branch_id, enrolment_no, punched_at)
);
create index raw_punches_time_idx on public.raw_punches(branch_id, punched_at);

-- ---------------------------------------------------------------------------
-- Audit log
-- ---------------------------------------------------------------------------
create table public.audit_log (
  id bigint generated always as identity primary key,
  table_name text not null,
  record_id text not null,
  action text not null,
  old_data jsonb,
  new_data jsonb,
  actor uuid,
  at timestamptz not null default now()
);
create index audit_log_record_idx on public.audit_log(table_name, record_id);

create or replace function public.audit_trigger() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  rec_id text;
begin
  if tg_op = 'DELETE' then
    rec_id := coalesce(to_jsonb(old)->>'id', to_jsonb(old)->>'employee_id', to_jsonb(old)->>'user_id');
    insert into public.audit_log(table_name, record_id, action, old_data, actor)
      values (tg_table_name, rec_id, tg_op, to_jsonb(old), auth.uid());
    return old;
  end if;
  rec_id := coalesce(to_jsonb(new)->>'id', to_jsonb(new)->>'employee_id', to_jsonb(new)->>'user_id');
  if tg_op = 'UPDATE' and to_jsonb(old) = to_jsonb(new) then
    return new;
  end if;
  insert into public.audit_log(table_name, record_id, action, old_data, new_data, actor)
    values (tg_table_name, rec_id, tg_op,
            case when tg_op = 'UPDATE' then to_jsonb(old) end, to_jsonb(new), auth.uid());
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['branches', 'shift_templates', 'holidays', 'employees', 'employee_private',
                           'salary_versions', 'app_users', 'employee_essl_ids', 'sync_agents', 'devices']
  loop
    execute format('create trigger audit_%1$s after insert or update or delete on public.%1$s
                    for each row execute function public.audit_trigger()', t);
  end loop;
end $$;

create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;
create trigger employees_touch before update on public.employees
  for each row execute function public.touch_updated_at();
create trigger employee_private_touch before update on public.employee_private
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Access helpers (used by row level security)
-- ---------------------------------------------------------------------------
create or replace function public.my_role() returns public.app_role
language sql stable security definer set search_path = public as $$
  select role from public.app_users where user_id = auth.uid()
$$;

create or replace function public.my_employee_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.employees where user_id = auth.uid()
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() in ('owner', 'hr_admin'), false)
$$;

-- Can the signed-in user see staff of this branch?
create or replace function public.can_access_branch(b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select case
      when u.role = 'owner' then true
      when u.role in ('hr_admin', 'accounts') then cardinality(u.branch_ids) = 0 or b = any(u.branch_ids)
      when u.role = 'branch_manager' then b = any(u.branch_ids)
      else false
    end
    from public.app_users u where u.user_id = auth.uid()
  ), false)
$$;

-- Can the signed-in user change staff records of this branch?
create or replace function public.can_manage_branch(b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() and public.can_access_branch(b)
$$;

-- Can the signed-in user see money (salary, bank) for this branch?
create or replace function public.can_see_pay(b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() in ('owner', 'hr_admin', 'accounts'), false) and public.can_access_branch(b)
$$;

create or replace function public.employee_branch(e uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select branch_id from public.employees where id = e
$$;

-- Only the Owner may approve or reject a salary version; nobody may edit a decided one.
create or replace function public.guard_salary_versions() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then
    return new; -- service role / migrations
  end if;
  if tg_op = 'INSERT' then
    if new.status <> 'pending' and public.my_role() <> 'owner' then
      raise exception 'Only the Owner can add an approved salary';
    end if;
    if new.status <> 'pending' then
      new.decided_by := auth.uid();
      new.decided_at := now();
    end if;
    new.requested_by := auth.uid();
    return new;
  end if;
  if old.status <> 'pending' then
    raise exception 'This salary version is already %', old.status;
  end if;
  if new.status <> old.status then
    if public.my_role() <> 'owner' then
      raise exception 'Only the Owner can approve or reject salary changes';
    end if;
    new.decided_by := auth.uid();
    new.decided_at := now();
  end if;
  return new;
end $$;
create trigger salary_versions_guard before insert or update on public.salary_versions
  for each row execute function public.guard_salary_versions();

-- Stops HR from changing their own role or branch scope through the API.
create or replace function public.guard_app_users() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then
    return coalesce(new, old);
  end if;
  if public.my_role() <> 'owner' then
    if (tg_op = 'DELETE' and old.role <> 'employee')
       or (tg_op <> 'DELETE' and new.role <> 'employee')
       or (tg_op = 'UPDATE' and old.role <> 'employee') then
      raise exception 'Only the Owner can grant or change staff roles';
    end if;
  end if;
  return coalesce(new, old);
end $$;
create trigger app_users_guard before insert or update or delete on public.app_users
  for each row execute function public.guard_app_users();

-- ---------------------------------------------------------------------------
-- Views
-- ---------------------------------------------------------------------------

-- Punches whose enrolment number is not linked to any employee at that branch.
create or replace view public.unknown_punches with (security_invoker = true) as
select p.branch_id,
       p.enrolment_no,
       max(d.name) as essl_name,
       max(d.department) as essl_department,
       count(*)::int as punch_count,
       min(p.punched_at) as first_punch,
       max(p.punched_at) as last_punch
from public.raw_punches p
left join public.essl_directory d on d.branch_id = p.branch_id and d.enrolment_no = p.enrolment_no
where not exists (
  select 1 from public.employee_essl_ids m
  where m.branch_id = p.branch_id and m.enrolment_no = p.enrolment_no
)
group by p.branch_id, p.enrolment_no;

-- Punches with the employee they belong to.
create or replace view public.employee_punches with (security_invoker = true) as
select m.employee_id, p.id, p.branch_id, p.enrolment_no, p.punched_at, p.device_ref, p.source
from public.raw_punches p
join public.employee_essl_ids m on m.branch_id = p.branch_id and m.enrolment_no = p.enrolment_no;

-- Last punch per branch, for the device health card.
create or replace view public.branch_punch_health with (security_invoker = true) as
select b.id as branch_id, b.name, max(p.punched_at) as last_punch_at
from public.branches b
left join public.raw_punches p on p.branch_id = b.id
group by b.id, b.name;

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------
alter table public.branches enable row level security;
alter table public.departments enable row level security;
alter table public.designations enable row level security;
alter table public.shift_templates enable row level security;
alter table public.holidays enable row level security;
alter table public.employees enable row level security;
alter table public.employee_private enable row level security;
alter table public.salary_versions enable row level security;
alter table public.app_users enable row level security;
alter table public.employee_essl_ids enable row level security;
alter table public.sync_agents enable row level security;
alter table public.devices enable row level security;
alter table public.import_batches enable row level security;
alter table public.raw_punches enable row level security;
alter table public.audit_log enable row level security;
alter table public.essl_directory enable row level security;

-- Reference data: every signed-in user can read; Owner and HR maintain it.
create policy read_all on public.branches for select to authenticated using (true);
create policy owner_write on public.branches for all to authenticated
  using (public.my_role() = 'owner') with check (public.my_role() = 'owner');

create policy read_all on public.departments for select to authenticated using (true);
create policy admin_write on public.departments for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy read_all on public.designations for select to authenticated using (true);
create policy admin_write on public.designations for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy read_all on public.shift_templates for select to authenticated using (true);
create policy admin_write on public.shift_templates for all to authenticated
  using (public.is_admin() and (branch_id is null or public.can_access_branch(branch_id)))
  with check (public.is_admin() and (branch_id is null or public.can_access_branch(branch_id)));

create policy read_all on public.holidays for select to authenticated using (true);
create policy admin_write on public.holidays for all to authenticated
  using (public.can_manage_branch(branch_id)) with check (public.can_manage_branch(branch_id));

-- Employees: branch staff roles see their branches; everyone sees themself.
create policy read_scoped on public.employees for select to authenticated
  using (public.can_access_branch(branch_id) or user_id = auth.uid());
create policy admin_insert on public.employees for insert to authenticated
  with check (public.can_manage_branch(branch_id));
create policy admin_update on public.employees for update to authenticated
  using (public.can_manage_branch(branch_id)) with check (public.can_manage_branch(branch_id));

create policy read_pay on public.employee_private for select to authenticated
  using (public.can_see_pay(public.employee_branch(employee_id)) or employee_id = public.my_employee_id());
create policy admin_write on public.employee_private for all to authenticated
  using (public.can_manage_branch(public.employee_branch(employee_id)))
  with check (public.can_manage_branch(public.employee_branch(employee_id)));

create policy read_pay on public.salary_versions for select to authenticated
  using (public.can_see_pay(public.employee_branch(employee_id))
         or (employee_id = public.my_employee_id() and status = 'approved'));
create policy admin_insert on public.salary_versions for insert to authenticated
  with check (public.can_manage_branch(public.employee_branch(employee_id)));
create policy admin_update on public.salary_versions for update to authenticated
  using (public.can_manage_branch(public.employee_branch(employee_id)))
  with check (public.can_manage_branch(public.employee_branch(employee_id)));

create policy read_self_or_admin on public.app_users for select to authenticated
  using (user_id = auth.uid() or public.is_admin());
create policy admin_write on public.app_users for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy read_scoped on public.employee_essl_ids for select to authenticated
  using (public.can_access_branch(branch_id) or employee_id = public.my_employee_id());
create policy admin_write on public.employee_essl_ids for all to authenticated
  using (public.can_manage_branch(branch_id)) with check (public.can_manage_branch(branch_id));

create policy admin_all on public.sync_agents for all to authenticated
  using (public.can_manage_branch(branch_id)) with check (public.can_manage_branch(branch_id));
create policy admin_all on public.devices for all to authenticated
  using (public.can_manage_branch(branch_id)) with check (public.can_manage_branch(branch_id));

create policy read_scoped on public.import_batches for select to authenticated
  using (public.can_access_branch(branch_id));
create policy admin_insert on public.import_batches for insert to authenticated
  with check (public.can_manage_branch(branch_id));
create policy admin_update on public.import_batches for update to authenticated
  using (public.can_manage_branch(branch_id)) with check (public.can_manage_branch(branch_id));

create policy read_scoped on public.raw_punches for select to authenticated
  using (
    public.can_access_branch(branch_id)
    or exists (select 1 from public.employee_essl_ids m
               where m.branch_id = raw_punches.branch_id
                 and m.enrolment_no = raw_punches.enrolment_no
                 and m.employee_id = public.my_employee_id())
  );
create policy admin_insert on public.raw_punches for insert to authenticated
  with check (public.can_manage_branch(branch_id));

create policy read_scoped on public.essl_directory for select to authenticated
  using (public.can_access_branch(branch_id));
create policy admin_write on public.essl_directory for all to authenticated
  using (public.can_manage_branch(branch_id)) with check (public.can_manage_branch(branch_id));

create policy admin_read on public.audit_log for select to authenticated using (public.is_admin());

-- Inserts punches, skipping duplicates, and returns how many were new.
-- Runs with the caller's rights, so row level security still applies.
create or replace function public.insert_punches(p_batch uuid, p_rows jsonb)
returns integer language plpgsql security invoker set search_path = public as $$
declare
  n integer;
begin
  with ins as (
    insert into public.raw_punches(branch_id, enrolment_no, punched_at, device_ref, source, import_batch_id)
    select (r->>'branch_id')::uuid, r->>'enrolment_no', (r->>'punched_at')::timestamptz,
           nullif(r->>'device_ref', ''), (r->>'source')::public.punch_source, p_batch
    from jsonb_array_elements(p_rows) r
    on conflict (branch_id, enrolment_no, punched_at) do nothing
    returning 1
  )
  select count(*) into n from ins;
  return n;
end $$;
