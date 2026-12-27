-- ============================================================================
-- RatePulse — Free Supabase Postgres Schema
-- Run this SQL once in your Supabase SQL Editor (https://supabase.com/dashboard)
-- ============================================================================

create extension if not exists pgcrypto;

-- 1. Periodic FX & Precious Metals Snapshots (populated by snapshot-cron.mts)
create table if not exists public.rate_snapshots (
  id bigint generated always as identity primary key,
  captured_at timestamptz not null default now(),
  fx_source text not null,
  metal_source text not null,
  gold_usd_oz numeric(12, 4) not null,
  silver_usd_oz numeric(12, 4) not null,
  rates jsonb not null
);

create index if not exists idx_rate_snapshots_captured_at
  on public.rate_snapshots (captured_at desc);

-- 2. User-Scoped Target Rate Alerts (FX pairs & Gold purity targets)
create table if not exists public.rate_alerts (
  id uuid primary key default gen_random_uuid(),
  device_id text not null,
  user_id uuid references auth.users(id) on delete cascade,
  kind text not null check (kind in ('fx', 'gold')),
  base_currency text not null,
  target_currency text not null,
  purity text check (purity is null or purity in ('k24', 'k22', 'k21', 'k18')),
  direction text not null check (direction in ('above', 'below')),
  target_value numeric(16, 6) not null check (target_value > 0),
  label text,
  notify_email text,
  last_notified_at timestamptz,
  created_at timestamptz not null default now()
);

-- Safe idempotent migrations for existing tables
alter table public.rate_alerts add column if not exists notify_email text;
alter table public.rate_alerts add column if not exists last_notified_at timestamptz;
alter table public.rate_alerts add column if not exists user_id uuid references auth.users(id) on delete cascade;

create index if not exists idx_rate_alerts_device_id
  on public.rate_alerts (device_id, created_at desc);

create index if not exists idx_rate_alerts_user_id
  on public.rate_alerts (user_id, created_at desc);

-- 3. Optional Device-Scoped Pinned Currency Watchlists
create table if not exists public.user_watchlists (
  device_id text primary key,
  currencies text[] not null default array['INR','QAR','USD','AED','SAR','EUR','GBP','SGD'],
  updated_at timestamptz not null default now()
);

-- 4. Daily Qatar Remittance / Exchange House Snapshots (populated once daily by snapshot-cron.mts)
create table if not exists public.remittance_snapshots (
  id bigint generated always as identity primary key,
  captured_date date not null unique,
  captured_at timestamptz not null default now(),
  base_currency text not null default 'QAR',
  providers jsonb not null
);

create index if not exists idx_remittance_snapshots_captured_date
  on public.remittance_snapshots (captured_date desc);

-- ============================================================================
-- Row-Level Security (RLS) Policies
-- Note: Netlify Functions use SUPABASE_SERVICE_ROLE_KEY (server-side only),
-- which bypasses RLS safely while enforcing device_id filtering in code.
-- ============================================================================

alter table public.rate_snapshots enable row level security;
alter table public.rate_alerts enable row level security;
alter table public.user_watchlists enable row level security;
alter table public.remittance_snapshots enable row level security;

-- Public read-only access to historical market snapshots
drop policy if exists "Public read rate_snapshots" on public.rate_snapshots;
create policy "Public read rate_snapshots"
  on public.rate_snapshots
  for select
  to anon, authenticated
  using (true);

-- Public read-only access to daily remittance snapshots
drop policy if exists "Public read remittance_snapshots" on public.remittance_snapshots;
create policy "Public read remittance_snapshots"
  on public.remittance_snapshots
  for select
  to anon, authenticated
  using (true);

-- Explicit service_role policies (defense-in-depth; anon cannot read/write private device data)
drop policy if exists "Service role manage rate_snapshots" on public.rate_snapshots;
create policy "Service role manage rate_snapshots"
  on public.rate_snapshots
  for all
  to service_role
  using (true)
  with check (true);

drop policy if exists "Service role manage remittance_snapshots" on public.remittance_snapshots;
create policy "Service role manage remittance_snapshots"
  on public.remittance_snapshots
  for all
  to service_role
  using (true)
  with check (true);

drop policy if exists "Service role manage rate_alerts" on public.rate_alerts;
create policy "Service role manage rate_alerts"
  on public.rate_alerts
  for all
  to service_role
  using (true)
  with check (true);

-- Authenticated users can only manage their own alerts (defense-in-depth)
drop policy if exists "Users manage own rate_alerts" on public.rate_alerts;
create policy "Users manage own rate_alerts"
  on public.rate_alerts
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Service role manage user_watchlists" on public.user_watchlists;
create policy "Service role manage user_watchlists"
  on public.user_watchlists
  for all
  to service_role
  using (true)
  with check (true);
