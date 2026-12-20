-- Phase 2c: offer letters on branch letterheads.
-- HR fills in the offer; the app renders it on the branch's letterhead (Word download or print).
-- Status: draft -> sent -> accepted / declined / withdrawn; an accepted offer becomes an employee.

create table public.offers (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  candidate_name text not null,
  salutation text not null default 'Mr.',
  candidate_address text,
  candidate_mobile text,
  candidate_email text,
  designation text not null,
  department_id uuid references public.departments(id),
  monthly_salary numeric(12, 2) not null check (monthly_salary > 0),
  joining_date date not null,
  shift_text text not null,
  training_days smallint not null default 7 check (training_days between 0 and 60),
  probation_months smallint not null default 3 check (probation_months between 0 and 12),
  notice_months smallint not null default 1 check (notice_months between 0 and 6),
  uniform_cost numeric(10, 2) not null default 1000,
  accept_hours smallint not null default 48 check (accept_hours between 1 and 720),
  duties text not null default '',
  hr_email text,
  signatory text not null default 'Authorized Signatory',
  letter_date date not null default (now() at time zone 'Asia/Kolkata')::date,
  status text not null default 'draft' check (status in ('draft', 'sent', 'accepted', 'declined', 'withdrawn')),
  employee_id uuid references public.employees(id) on delete set null,
  created_by uuid references auth.users(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index offers_branch_idx on public.offers(branch_id, created_at desc);

create trigger audit_offers after insert or update or delete on public.offers
  for each row execute function public.audit_trigger();
create trigger offers_touch before update on public.offers
  for each row execute function public.touch_updated_at();

alter table public.offers enable row level security;

-- Offers carry salary, so Owner, HR and Accounts of the branch can read; Owner and HR write.
create policy read_pay on public.offers for select to authenticated using (public.can_see_pay(branch_id));
create policy admin_write on public.offers for all to authenticated
  using (public.can_manage_branch(branch_id)) with check (public.can_manage_branch(branch_id));

grant select, insert, update, delete on public.offers to authenticated;
grant all on public.offers to service_role;
