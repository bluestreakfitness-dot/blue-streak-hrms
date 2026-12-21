-- Requests: the branch manager recommends first, for real.
--
-- Decided by Vishal (21 Dec 2026):
--  * HR or the Owner can't give final approval to a request the branch manager hasn't recommended,
--    unless they write a reason. Such approvals are flagged (skipped_manager) and show in the history.
--  * A branch with no active branch manager login (or whose only manager is the person asking)
--    sends requests straight to HR, with no reason needed.
--  * The manager's comment is kept apart from HR's (recommend_note), so the history shows both.

alter table public.leave_requests
  add column if not exists recommend_note text,
  add column if not exists skipped_manager boolean not null default false;
alter table public.attendance_corrections
  add column if not exists recommend_note text,
  add column if not exists skipped_manager boolean not null default false;

-- Does branch b have a branch manager login who could recommend? Exited staff don't count, and nor
-- does but_not (the person asking, who can't recommend their own request).
create or replace function public.branch_has_manager(b uuid, but_not uuid default null) returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and exists (
    select 1 from public.app_users u
    left join public.employees e on e.user_id = u.user_id
    where u.role = 'branch_manager' and b = any(u.branch_ids)
      and u.user_id is distinct from but_not
      and coalesce(e.status::text, 'active') <> 'exited'
  )
$$;
grant execute on function public.branch_has_manager(uuid, uuid) to authenticated;

-- Names of the people who recommended or decided requests, for the history list.
create or replace function public.request_people(ids uuid[]) returns table (user_id uuid, name text)
language sql stable security definer set search_path = public as $$
  select u.id, coalesce(e.full_name, a.display_name, 'Someone')
  from unnest(ids) as u(id)
  left join public.employees e on e.user_id = u.id
  left join public.app_users a on a.user_id = u.id
  where coalesce(public.my_role() in ('owner', 'hr_admin', 'branch_manager'), false)
$$;
grant execute on function public.request_people(uuid[]) to authenticated;

create or replace function public.guard_requests() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  b uuid := public.employee_branch(new.employee_id);
  admin boolean := public.can_manage_branch(b);
  mine boolean := new.employee_id is not distinct from public.my_employee_id();
  workflow text[] := array['status', 'decision_note', 'recommend_note', 'recommended_by', 'recommended_at',
                           'decided_by', 'decided_at', 'raw_punch_id', 'skipped_manager'];
begin
  if auth.uid() is null then
    return new; -- service role / migrations
  end if;

  if tg_op = 'INSERT' then
    new.requested_by := auth.uid();
    new.recommended_by := null; new.recommended_at := null; new.recommend_note := null;
    new.decided_by := null; new.decided_at := null; new.skipped_manager := false;
    if new.status = 'approved' and admin then
      new.decided_by := auth.uid();  -- HR recording leave or a fix directly
      new.decided_at := now();
    elsif new.status <> 'pending' then
      raise exception 'New requests start as pending';
    elsif not (mine or admin) then
      raise exception 'You can only make requests for yourself';
    end if;
    return new;
  end if;

  -- UPDATE: everything but the workflow fields stays as it was.
  if (to_jsonb(new) - workflow) is distinct from (to_jsonb(old) - workflow) then
    raise exception 'A request can''t be edited once made. Cancel it and make a new one.';
  end if;
  -- Only the step below may set these.
  new.recommended_by := old.recommended_by; new.recommended_at := old.recommended_at;
  new.recommend_note := old.recommend_note; new.skipped_manager := old.skipped_manager;
  if new.status = old.status then
    new.decided_by := old.decided_by; new.decided_at := old.decided_at;
    new.decision_note := old.decision_note;
    return new;
  end if;

  if old.status in ('pending', 'recommended') and new.status = 'cancelled' and old.requested_by = auth.uid() then
    null; -- the requester withdraws it
  elsif old.status = 'pending' and new.status = 'recommended' then
    if not public.can_recommend_branch(b) then raise exception 'Only the branch manager or HR can recommend this'; end if;
    if mine then raise exception 'You can''t recommend your own request'; end if;
    new.recommended_by := auth.uid();
    new.recommended_at := now();
    new.recommend_note := nullif(trim(coalesce(new.decision_note, '')), '');
    new.decision_note := old.decision_note;
    return new;
  elsif old.status in ('pending', 'recommended') and new.status = 'rejected' then
    if not public.can_recommend_branch(b) then raise exception 'Only the branch manager or HR can reject this'; end if;
    if mine and not admin then raise exception 'You can''t decide your own request'; end if;
  elsif old.status in ('pending', 'recommended') and new.status = 'approved' then
    if not admin then raise exception 'Only HR or the Owner can give final approval'; end if;
    if mine and public.my_role() <> 'owner' then raise exception 'Someone else has to approve your own request'; end if;
    if old.status = 'pending' and public.branch_has_manager(b, (select user_id from public.employees where id = new.employee_id)) then
      if trim(coalesce(new.decision_note, '')) = '' then
        raise exception 'The branch manager hasn''t recommended this yet. Write a reason to approve it without them.';
      end if;
      new.skipped_manager := true;
    end if;
  elsif old.status = 'approved' and new.status = 'cancelled' then
    if not admin then raise exception 'Only HR or the Owner can undo an approved request'; end if;
  else
    raise exception 'Can''t change a % request to %', old.status, new.status;
  end if;
  new.decided_by := auth.uid();
  new.decided_at := now();
  return new;
end $$;

create index if not exists leave_requests_decided_idx on public.leave_requests(decided_at);
create index if not exists attendance_corrections_decided_idx on public.attendance_corrections(decided_at);
