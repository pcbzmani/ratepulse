-- ============================================================================
-- RatePulse — Daily Qatar Remittance Rates Migration
-- Run this SQL once in your Supabase SQL Editor if your database was set up earlier.
-- ============================================================================

create table if not exists public.remittance_snapshots (
  id bigint generated always as identity primary key,
  captured_date date not null unique,
  captured_at timestamptz not null default now(),
  base_currency text not null default 'QAR',
  providers jsonb not null
);

create index if not exists idx_remittance_snapshots_captured_date
  on public.remittance_snapshots (captured_date desc);

alter table public.remittance_snapshots enable row level security;

drop policy if exists "Public read remittance_snapshots" on public.remittance_snapshots;
create policy "Public read remittance_snapshots"
  on public.remittance_snapshots
  for select
  to anon, authenticated
  using (true);

drop policy if exists "Service role manage remittance_snapshots" on public.remittance_snapshots;
create policy "Service role manage remittance_snapshots"
  on public.remittance_snapshots
  for all
  to service_role
  using (true)
  with check (true);
