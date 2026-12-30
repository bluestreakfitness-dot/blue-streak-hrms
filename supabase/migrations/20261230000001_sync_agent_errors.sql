-- Keeps every error a Sync Agent reports, instead of only the latest one (which a good run clears),
-- and the newest punch the agent can see in eTimeTrack, so a delay can be traced to eTimeTrack or the agent.
create table if not exists public.sync_agent_errors (
  id bigint generated always as identity primary key,
  agent_id uuid not null references public.sync_agents(id) on delete cascade,
  at timestamptz not null default now(),
  message text not null
);
create index if not exists sync_agent_errors_agent_at on public.sync_agent_errors (agent_id, at desc);

alter table public.sync_agent_errors enable row level security;
drop policy if exists admin_read on public.sync_agent_errors;
create policy admin_read on public.sync_agent_errors for select to authenticated
  using (exists (select 1 from public.sync_agents a where a.id = agent_id and public.can_manage_branch(a.branch_id)));
grant select on public.sync_agent_errors to authenticated;
grant all on public.sync_agent_errors to service_role;

alter table public.sync_agents add column if not exists source_latest_at timestamptz;
