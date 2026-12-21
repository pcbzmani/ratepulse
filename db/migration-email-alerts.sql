-- ============================================================================
-- RatePulse — Incremental Migration: Email Alert Notifications
-- Run this once in Supabase SQL Editor if you already ran supabase-schema.sql
-- ============================================================================

alter table public.rate_alerts
  add column if not exists notify_email text,
  add column if not exists last_notified_at timestamptz;
