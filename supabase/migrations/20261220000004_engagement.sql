-- Phase 2d: notice board, birthdays and work anniversaries, and the weekly puzzle ("Streak Challenge").

-- ---------------------------------------------------------------------------
-- Notice board
-- ---------------------------------------------------------------------------
create table public.notices (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) > 0),
  body text not null default '',
  branch_ids uuid[] not null default '{}',     -- empty = every branch
  pinned boolean not null default false,
  must_ack boolean not null default false,     -- staff tap "I have read this"; HR sees who has
  publish_at timestamptz not null default now(),
  expires_on date,
  created_by uuid references auth.users(id) default auth.uid(),
  created_at timestamptz not null default now()
);
create index notices_publish_idx on public.notices(publish_at desc);

create table public.notice_reads (
  notice_id uuid not null references public.notices(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  read_at timestamptz not null default now(),
  acknowledged_at timestamptz,
  primary key (notice_id, user_id)
);

create trigger audit_notices after insert or update or delete on public.notices
  for each row execute function public.audit_trigger();

-- Is this notice meant for the signed-in user? (Live, and for one of their branches.)
create or replace function public.notice_for_me(n public.notices) returns boolean
language sql stable security definer set search_path = public as $$
  select n.publish_at <= now()
     and (n.expires_on is null or n.expires_on >= (now() at time zone 'Asia/Kolkata')::date)
     and (cardinality(n.branch_ids) = 0
          or exists (select 1 from public.employees e where e.user_id = auth.uid() and e.branch_id = any(n.branch_ids))
          or exists (select 1 from unnest(n.branch_ids) b where public.can_access_branch(b)))
$$;

alter table public.notices enable row level security;
alter table public.notice_reads enable row level security;

create policy read_mine on public.notices for select to authenticated using (public.is_admin() or public.notice_for_me(notices));
create policy admin_write on public.notices for all to authenticated using (public.is_admin()) with check (public.is_admin());

create policy own_or_admin on public.notice_reads for select to authenticated using (user_id = auth.uid() or public.is_admin());
create policy own_insert on public.notice_reads for insert to authenticated with check (user_id = auth.uid());
create policy own_update on public.notice_reads for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

grant select, insert, update, delete on public.notices to authenticated;
grant select, insert, update on public.notice_reads to authenticated;
grant all on public.notices, public.notice_reads to service_role;

-- Who has (and hasn't) read a notice: for HR's read-receipt list.
create or replace function public.notice_receipts(p_notice uuid)
returns table (employee_id uuid, full_name text, employee_code text, branch text, read_at timestamptz, acknowledged_at timestamptz)
language sql stable security definer set search_path = public as $$
  select e.id, e.full_name, e.employee_code, b.name, r.read_at, r.acknowledged_at
  from public.notices n
  join public.employees e on e.status <> 'exited' and e.user_id is not null
       and (cardinality(n.branch_ids) = 0 or e.branch_id = any(n.branch_ids))
  join public.branches b on b.id = e.branch_id
  left join public.notice_reads r on r.notice_id = n.id and r.user_id = e.user_id
  where n.id = p_notice and public.is_admin() and public.can_access_branch(e.branch_id)
  order by r.read_at nulls first, e.full_name
$$;

-- ---------------------------------------------------------------------------
-- Birthdays and work anniversaries, across all branches (day and month only, never the year of birth)
-- ---------------------------------------------------------------------------
alter table public.employees add column if not exists hide_birthday boolean not null default false;

create or replace function public.celebrations(p_from date, p_to date)
returns table (employee_id uuid, full_name text, designation text, branch text, kind text, day date, years int)
language sql stable security definer set search_path = public as $$
  with days as (select d::date as day from generate_series(p_from, p_to, interval '1 day') d)
  select e.id, e.full_name, dg.name, b.name, 'birthday', days.day, null::int
  from public.employees e
  join days on extract(month from e.date_of_birth) = extract(month from days.day)
           and extract(day from e.date_of_birth) = extract(day from days.day)
  join public.branches b on b.id = e.branch_id
  left join public.designations dg on dg.id = e.designation_id
  where auth.uid() is not null and e.status <> 'exited' and not e.hide_birthday
  union all
  select e.id, e.full_name, dg.name, b.name, 'anniversary', days.day,
         (extract(year from days.day) - extract(year from e.date_of_joining))::int
  from public.employees e
  join days on extract(month from e.date_of_joining) = extract(month from days.day)
           and extract(day from e.date_of_joining) = extract(day from days.day)
           and days.day > e.date_of_joining
  join public.branches b on b.id = e.branch_id
  left join public.designations dg on dg.id = e.designation_id
  where auth.uid() is not null and e.status <> 'exited'
  order by 6, 2
$$;

create table public.wishes (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,   -- who is celebrating
  occasion text not null check (occasion in ('birthday', 'anniversary')),
  year smallint not null,
  from_user uuid not null references auth.users(id) on delete cascade default auth.uid(),
  from_name text not null,
  message text check (length(message) <= 200),
  created_at timestamptz not null default now(),
  unique (employee_id, occasion, year, from_user)
);

alter table public.wishes enable row level security;
create policy read_all on public.wishes for select to authenticated using (true);
create policy own_insert on public.wishes for insert to authenticated with check (from_user = auth.uid());
create policy own_delete on public.wishes for delete to authenticated using (from_user = auth.uid());
grant select, insert, delete on public.wishes to authenticated;
grant all on public.wishes to service_role;

-- ---------------------------------------------------------------------------
-- Weekly puzzle. The question is hidden until the drop time and the answers until it closes, by
-- row level security, so nothing reaches a phone early. Answers are checked and time-stamped on
-- the server to the millisecond. 3 tries each, 30 s wait after a wrong one. The Owner, HR and the
-- puzzle's author can see answers, so they can't play.
-- ---------------------------------------------------------------------------
create table public.puzzles (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  question text not null,
  kind text not null default 'riddle',
  hint text,
  opens_at timestamptz not null,
  closes_at timestamptz not null,
  created_by uuid references auth.users(id) default auth.uid(),
  created_at timestamptz not null default now(),
  check (closes_at > opens_at)
);
create index puzzles_opens_idx on public.puzzles(opens_at desc);

create table public.puzzle_answers (
  puzzle_id uuid primary key references public.puzzles(id) on delete cascade,
  answers text[] not null check (cardinality(answers) > 0),   -- every accepted answer
  explanation text
);

create table public.puzzle_attempts (
  id bigint generated always as identity primary key,
  puzzle_id uuid not null references public.puzzles(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  answer text not null,
  correct boolean not null,
  received_at timestamptz not null default clock_timestamp()
);
create index puzzle_attempts_idx on public.puzzle_attempts(puzzle_id, user_id);

create trigger audit_puzzles after insert or update or delete on public.puzzles
  for each row execute function public.audit_trigger();

alter table public.puzzles enable row level security;
alter table public.puzzle_answers enable row level security;
alter table public.puzzle_attempts enable row level security;

create policy read_open on public.puzzles for select to authenticated using (public.is_admin() or opens_at <= now());
create policy admin_write on public.puzzles for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy read_closed on public.puzzle_answers for select to authenticated
  using (public.is_admin() or exists (select 1 from public.puzzles p where p.id = puzzle_id and p.closes_at <= now()));
create policy admin_write on public.puzzle_answers for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy read_own on public.puzzle_attempts for select to authenticated using (user_id = auth.uid() or public.is_admin());
-- No insert policy: attempts only go in through submit_puzzle_answer().

grant select, insert, update, delete on public.puzzles, public.puzzle_answers to authenticated;
grant select on public.puzzle_attempts to authenticated;
grant all on public.puzzles, public.puzzle_answers, public.puzzle_attempts to service_role;

-- Lower case, no spaces or punctuation: "Mount Everest!" = "mounteverest".
create or replace function public.puzzle_norm(s text) returns text
language sql immutable as $$ select regexp_replace(lower(coalesce(s, '')), '[^a-z0-9]', '', 'g') $$;

create or replace function public.submit_puzzle_answer(p_puzzle uuid, p_answer text)
returns table (correct boolean, tries_left int, wait_seconds int, rank int, time_ms bigint, message text)
language plpgsql security definer set search_path = public as $$
declare
  now_ts timestamptz := clock_timestamp();
  pz public.puzzles;
  tries int;
  last_wrong timestamptz;
  ok boolean;
  my_rank int;
  new_id bigint;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select * into pz from public.puzzles where id = p_puzzle;
  if not found then raise exception 'Puzzle not found'; end if;
  if now_ts < pz.opens_at then return query select false, 3, 0, null::int, null::bigint, 'Not open yet'; return; end if;
  if now_ts >= pz.closes_at then return query select false, 0, 0, null::int, null::bigint, 'This puzzle has closed'; return; end if;
  if pz.created_by = auth.uid() or public.is_admin() then
    return query select false, 0, 0, null::int, null::bigint, 'HR and puzzle authors can see the answers, so they can''t play'; return;
  end if;
  if exists (select 1 from public.puzzle_attempts a where a.puzzle_id = p_puzzle and a.user_id = auth.uid() and a.correct) then
    return query select true, 0, 0, null::int, null::bigint, 'You already solved it'; return;
  end if;
  select count(*), max(a.received_at) filter (where not a.correct) into tries, last_wrong
    from public.puzzle_attempts a where a.puzzle_id = p_puzzle and a.user_id = auth.uid();
  if tries >= 3 then return query select false, 0, 0, null::int, null::bigint, 'No tries left'; return; end if;
  if last_wrong is not null and now_ts < last_wrong + interval '30 seconds' then
    return query select false, 3 - tries, ceil(extract(epoch from (last_wrong + interval '30 seconds' - now_ts)))::int, null::int, null::bigint, 'Wait a moment before trying again';
    return;
  end if;
  select exists (select 1 from public.puzzle_answers pa, unnest(pa.answers) x
                 where pa.puzzle_id = p_puzzle and public.puzzle_norm(x) = public.puzzle_norm(p_answer)) into ok;
  insert into public.puzzle_attempts(puzzle_id, user_id, answer, correct, received_at)
    values (p_puzzle, auth.uid(), left(p_answer, 200), ok, now_ts)
    returning id into new_id;
  if ok then
    select count(*) into my_rank from public.puzzle_attempts a
      where a.puzzle_id = p_puzzle and a.correct and (a.received_at, a.id) <= (now_ts, new_id);
    return query select true, 0, 0, my_rank, floor(extract(epoch from (now_ts - pz.opens_at)) * 1000)::bigint, 'Correct!';
  else
    return query select false, 2 - tries, case when tries < 2 then 30 else 0 end, null::int, null::bigint, 'Not quite';
  end if;
end $$;

-- The first 10 correct answers, with the time from the drop to the answer arriving, in milliseconds.
create or replace function public.puzzle_leaderboard(p_puzzle uuid)
returns table (rank int, full_name text, branch text, time_ms bigint)
language sql stable security definer set search_path = public as $$
  select (row_number() over (order by a.received_at, a.id))::int, coalesce(e.full_name, u.display_name, 'Someone'), b.name,
         floor(extract(epoch from (a.received_at - p.opens_at)) * 1000)::bigint
  from public.puzzle_attempts a
  join public.puzzles p on p.id = a.puzzle_id
  left join public.employees e on e.user_id = a.user_id
  left join public.branches b on b.id = e.branch_id
  left join public.app_users u on u.user_id = a.user_id
  where a.puzzle_id = p_puzzle and a.correct and auth.uid() is not null and p.opens_at <= now()
  order by a.received_at, a.id
  limit 10
$$;

-- When the next puzzle drops (for the countdown), without showing anything about it.
create or replace function public.next_puzzle_drop() returns timestamptz
language sql stable security definer set search_path = public as $$
  select min(opens_at) from public.puzzles where opens_at > now() and auth.uid() is not null
$$;

grant execute on function public.next_puzzle_drop(), public.submit_puzzle_answer(uuid, text), public.puzzle_leaderboard(uuid),
  public.celebrations(date, date), public.notice_receipts(uuid) to authenticated;
