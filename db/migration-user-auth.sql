-- ============================================================================
-- RatePulse — Incremental Migration: Individual User Accounts (Supabase Auth)
-- Run this once in Supabase SQL Editor to enable per-user alert isolation.
-- ============================================================================

alter table public.rate_alerts
  add column if not exists user_id uuid references auth.users(id) on delete cascade;

create index if not exists idx_rate_alerts_user_id
  on public.rate_alerts (user_id, created_at desc);

drop policy if exists "Users manage own rate_alerts" on public.rate_alerts;
create policy "Users manage own rate_alerts"
  on public.rate_alerts
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
