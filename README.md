# RatePulse — Live Currency Converter, Gold & Silver Rates & Global FX Board

**Live App:** [https://ratepulse-fx.netlify.app/](https://ratepulse-fx.netlify.app/)

RatePulse is a fast, mobile-first financial utility built with **React 18, TypeScript, Tailwind CSS v4, Netlify Functions v2 (Durable CDN Cache), and optional Free Supabase Postgres**. It defaults immediately to **QAR ↔ INR** and **24K / 22K / 21K / 18K Gold in INR & QAR**, while supporting **150+ global currencies**, remittance spread simulation, jewellery bill estimation, interactive 7D/30D/90D trend charts, and live target rate alerts.

---

## Features

- **Multi-Currency Converter (`QAR ↔ INR` & 150+ Currencies)**
  - Instant mid-market conversion with quick amount chips (`100` to `10,000`), 1-tap swap, searchable currency picker with country flags, and 1-tap copy.
  - **Multi-Currency Watchlist** persisted in `localStorage` (`INR`, `QAR`, `USD`, `AED`, `SAR`, `EUR`, `GBP`, `SGD` + custom pins).
  - **Daily Qatar Exchange House Remittance Rates (1×/day)** crawled once daily (07:00 AM Doha / 04:00 UTC) from Global Exchange, Gulf Exchange, City Exchange, Al Zaman Exchange, and Eastern Exchange with best-rate ranking, spread vs mid-market, and 1-tap handoff to the Spread Simulator.
  - **Remittance & Bank Spread Simulator** to calculate real landed payout after exchange-house margin (`0%–3%`) and flat transfer fees.
  - **Interactive 7D / 30D / 90D FX Trend Chart** with hover/tap daily inspection and High/Low/Average summary.
- **Live Gold & Silver Bullion Board**
  - Real-time international spot converted to **24K (99.9%)**, **22K (91.6%)**, **21K (87.5% Gulf)**, **18K (75%)**, and **Silver (999)**.
  - Instant toggles across **INR, QAR, AED, USD & 150+ currencies** and weights (**1g, 8g Pavan, 10g, 100g, 1 troy oz**), with side-by-side INR & QAR comparisons.
  - **Jewellery Bill Calculator** (weight, purity, making charges %, and India 3% GST / Qatar 0% / UAE 5% VAT presets).
  - **Interactive 7D / 30D / 90D Gold Trend Chart** (`24K` & `22K`).
- **Global FX Board & Target Rate Alerts**
  - Compare any base currency against **Major & Gulf (25)** or **All 150+ Currencies** with 1-tap conversion handoff.
  - Create **Target Rate Alerts** for FX pairs or Gold/gram thresholds (`above` / `below`) with live **`Triggered!`** badges, automatic `localStorage` persistence, and optional Supabase cloud sync.
- **Offline-Resilient & Accessible Design**
  - Clean, 100% static UI in **Light & Dark themes** (`rp_theme` FOUC-free bootstrap), generous touch targets, and fixed mobile bottom navigation.

---

## Architecture

```text
Browser (React 18 + Vite 6 + Tailwind CSS v4)
   │
   ├── GET /api/rates      ──▶ Netlify Function (Durable CDN Cache: 60s + 300s SWR)
   │                              ├── open.er-api.com (primary FX, 160+ currencies)
   │                              ├── frankfurter.dev (fallback FX + ECB historical series)
   │                              ├── api.gold-api.com (primary XAU/XAG spot)
   │                              └── Yahoo Finance v8 (24h deltas + GC=F / SI=F fallback)
   │
   ├── GET /api/remittance ──▶ Netlify Function (Once-Daily Supabase + Durable 24h CDN Cache)
   │                              └── Qatar exchange houses (Global, Gulf, City, Al Zaman, Eastern)
   │
   ├── GET /api/history    ──▶ Netlify Function (Durable CDN Cache: 30m + 1h SWR)
   │                              └── Supabase rate_snapshots → Frankfurter (+ USD peg) / Yahoo GC=F
   │
   ├── /api/alerts         ──▶ Netlify Function (GET / POST / DELETE)
   │                              └── Supabase rate_alerts (graceful localStorage fallback if unset)
   │
   └── snapshot-cron       ──▶ Scheduled Netlify Function (once daily at 04:00 UTC: "0 4 * * *")
                                  ├── Persists daily FX + Gold/Silver snapshot to Supabase Postgres
                                  ├── Crawls & stores daily Qatar exchange house remittance rates
                                  └── Evaluates un-notified rate_alerts once daily & emails each user once
```

---

## Free Upstream Data Providers (Zero Paid API Keys)

| Feed | Primary Provider | Fallback / Enrichment |
| :--- | :--- | :--- |
| **Live FX (160+ currencies)** | `open.er-api.com/v6/latest/USD` | `api.frankfurter.dev/v1/latest?base=USD` + official USD pegs (`QAR`, `AED`, `SAR`, `BHD`, `OMR`) |
| **Daily Qatar Remittance Rates** | Public HTML rate boards: `globalexchange.com.qa`, `gulfexchange.com.qa`, `cityexchange.qa`, `alzamanexchange.com.qa`, `easternexchange.com.qa` | Stored once daily in Supabase `remittance_snapshots` + Netlify 24h Durable CDN Cache |
| **Live Gold & Silver Spot** | `api.gold-api.com/price/XAU` & `XAG` | Yahoo Finance v8 (`GC=F`, `SI=F`) + 24h change % |
| **Historical FX & Gold** | Supabase `rate_snapshots` (when configured) | `api.frankfurter.dev` (with QAR `3.64` USD peg math) & Yahoo Finance v8 |

---

## Optional 3-Step Free Supabase Postgres Setup

RatePulse works out of the box on Netlify with **zero database setup** (using Netlify Durable CDN Cache + `localStorage`). To enable automated daily historical & remittance snapshots and cloud-synced target alerts:

1. **Create a free Supabase project** at [supabase.com](https://supabase.com/) and open the **SQL Editor**.
2. **Run [`db/supabase-schema.sql`](./db/supabase-schema.sql)** to create `rate_snapshots`, `remittance_snapshots`, `rate_alerts`, `user_watchlists`, indexes, and RLS policies.
3. **Add two environment variables** in **Netlify Dashboard → Site Configuration → Environment Variables** (see `.env.example`):
   - `SUPABASE_URL` — your Supabase project URL (`https://<ref>.supabase.co`)
   - `SUPABASE_SERVICE_ROLE_KEY` — your Supabase `service_role` key (server-side only; never exposed to the browser)

Redeploy your Netlify site and `/api/rates`, `/api/remittance`, `/api/history`, `/api/alerts`, and `snapshot-cron` will automatically connect to Postgres.

### Optional: Daily One-Time Email Alerts

Once Supabase is connected, enable automatic **once-daily** email notifications (checked at 04:00 UTC / 07:00 AM Doha / 09:30 AM IST; each alert fires once and never repeats) by adding **either** your free Gmail App Password **or** a Resend API key in **Netlify → Environment Variables**:

- **Option A — Gmail SMTP (Free):** `SMTP_USER` (your Gmail), `SMTP_PASS` (16-char Gmail App Password), and optionally `ALERT_TO_EMAIL` (supports comma-separated multiple fallback emails like `me@gmail.com, family@gmail.com`).
- **Option B — Resend API (Free 3,000/mo):** `RESEND_API_KEY` and optional `ALERT_TO_EMAIL` (plus optional `ALERT_FROM_EMAIL`).
- Each user creating an alert can enter **their own email (or multiple comma-separated emails)** directly in the alert form so alerts go straight to whoever created them.

If your database was set up earlier, run [`db/migration-email-alerts.sql`](./db/migration-email-alerts.sql), [`db/migration-user-auth.sql`](./db/migration-user-auth.sql), and [`db/migration-remittance-rates.sql`](./db/migration-remittance-rates.sql) in the Supabase SQL Editor.

### Optional: Individual User Login (Supabase Auth)

To restrict alerts strictly per signed-in user (preventing anyone from viewing, editing, or spamming another email address, and syncing alerts across phone + laptop):

1. Run [`db/migration-user-auth.sql`](./db/migration-user-auth.sql) once in Supabase SQL Editor.
2. Add your public `SUPABASE_ANON_KEY` (`sb_publishable_*`) in **Netlify → Environment Variables** and redeploy.
3. In **Supabase → Authentication → URL Configuration**, set Site URL to `https://ratepulse-fx.netlify.app` and add `https://ratepulse-fx.netlify.app/**` to Redirect URLs. (Email OTP / Magic Link works immediately; enable Google provider optionally for 1-tap Google Sign-In.)

---

## Local Development

```bash
# 1. Install dependencies
npm install

# 2. Run frontend with Vite (includes automatic browser fallback when Netlify Functions aren't running)
npm run dev

# Or run full stack locally with Netlify CLI (serves /api/* functions + frontend together)
npx netlify dev

# 3. Typecheck frontend + Netlify Functions & build production bundle
npm run typecheck
npm run typecheck:functions
npm run build
```

---

## Author

Built by **[Manikandan Muthiah](https://manikandanmuthiah.com/)** · [Portfolio](https://manikandanmuthiah.netlify.app/)
