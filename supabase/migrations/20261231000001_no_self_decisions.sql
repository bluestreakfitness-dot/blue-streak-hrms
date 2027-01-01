-- Nobody but the Owner can move their own request along.
--
-- Decided by Vishal (31 Dec 2026): HR's own leave, attendance fixes, shift-change and official-duty
-- requests must go through the branch manager and the Owner like anyone else's, even outside the app's
-- screens. Before this, the database still let HR save their own leave or fix as already approved,
-- reject their own request, or refer their own duty request.
--
-- For your own request you may only create it as pending and cancel it. The Owner is exempt.

create or replace function public.block_self_decisions() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.my_role() = 'owner'
     or new.employee_id is distinct from public.my_employee_id() then
    return new;
  end if;
  if tg_op = 'INSERT' and new.status::text <> 'pending' then
    raise exception 'Your own request has to be approved by someone else. Send it as a request.';
  end if;
  if tg_op = 'UPDATE' and new.status::text <> old.status::text and new.status::text <> 'cancelled' then
    raise exception 'Someone else has to decide your own request. You can only cancel it.';
  end if;
  return new;
end $$;

drop trigger if exists leave_requests_no_self on public.leave_requests;
create trigger leave_requests_no_self before insert or update on public.leave_requests
  for each row execute function public.block_self_decisions();
drop trigger if exists attendance_corrections_no_self on public.attendance_corrections;
create trigger attendance_corrections_no_self before insert or update on public.attendance_corrections
  for each row execute function public.block_self_decisions();
drop trigger if exists duty_requests_no_self on public.duty_requests;
create trigger duty_requests_no_self before insert or update on public.duty_requests
  for each row execute function public.block_self_decisions();
