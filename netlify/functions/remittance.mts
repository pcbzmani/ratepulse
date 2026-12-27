import type { Config, Context } from "@netlify/functions";
import {
  crawlQatarRemittanceRates,
  getQatarDateString,
  type DailyRemittancePayload,
  type RemittanceProviderQuote,
} from "./_remittance.mts";
import {
  isSupabaseConfigured,
  jsonResponse,
  optionsResponse,
  supabaseRest,
} from "./_shared.mts";

interface RemittanceSnapshotRow {
  captured_date: string;
  captured_at: string;
  base_currency: string;
  providers: RemittanceProviderQuote[];
}

const DAILY_MAX_AGE_MS = 26 * 60 * 60 * 1000;

async function readLatestSupabaseSnapshot(): Promise<RemittanceSnapshotRow | null> {
  if (!isSupabaseConfigured()) return null;
  try {
    const rows = await supabaseRest<RemittanceSnapshotRow[]>(
      "remittance_snapshots?select=captured_date,captured_at,base_currency,providers&order=captured_date.desc&limit=1",
    );
    if (Array.isArray(rows) && rows.length > 0 && Array.isArray(rows[0].providers)) {
      return rows[0];
    }
    return null;
  } catch {
    // Table may not be migrated yet — gracefully fall back to live daily CDN crawl
    return null;
  }
}

async function saveDailySupabaseSnapshot(payload: DailyRemittancePayload): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const succeeded = payload.providers.filter((p) => p.ok).length;
  if (succeeded === 0) return;

  try {
    await supabaseRest("remittance_snapshots?on_conflict=captured_date", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({
        captured_date: payload.capturedDate,
        captured_at: payload.capturedAt,
        base_currency: payload.base,
        providers: payload.providers,
      }),
    });
  } catch {
    // Non-fatal if migration hasn't been applied yet
  }
}

export default async function handler(req: Request, _context: Context): Promise<Response> {
  if (req.method === "OPTIONS") {
    return optionsResponse(req);
  }

  if (req.method !== "GET") {
    return jsonResponse(
      req,
      { ok: false, error: "Method not allowed" },
      405,
      { "Cache-Control": "no-store" },
    );
  }

  const todayDoha = getQatarDateString();
  const latest = await readLatestSupabaseSnapshot();

  // Serve today's (or still-fresh daily) Supabase snapshot without re-crawling
  if (latest) {
    const capturedMs = Date.parse(latest.captured_at);
    const isToday = latest.captured_date === todayDoha;
    const isFreshDaily =
      Number.isFinite(capturedMs) && Date.now() - capturedMs <= DAILY_MAX_AGE_MS;
    const hasProviders = latest.providers.some((p) => p.ok);

    if ((isToday || isFreshDaily) && hasProviders) {
      const payload: DailyRemittancePayload = {
        ok: true,
        base: "QAR",
        capturedDate: latest.captured_date,
        capturedAt: latest.captured_at,
        source: "supabase-daily",
        providers: latest.providers,
      };
      return jsonResponse(req, payload, 200, {
        "Cache-Control": "public, max-age=1800, must-revalidate",
        "Netlify-CDN-Cache-Control": "public, durable, s-maxage=3600, stale-while-revalidate=86400",
      });
    }
  }

  // Otherwise crawl once, persist for today (if Supabase is configured), and cache 24h on CDN
  try {
    const crawled = await crawlQatarRemittanceRates();
    const okCount = crawled.providers.filter((p) => p.ok).length;

    if (okCount === 0) {
      // Fall back to older Supabase snapshot if every upstream site failed
      if (latest && latest.providers.some((p) => p.ok)) {
        const stalePayload: DailyRemittancePayload = {
          ok: true,
          base: "QAR",
          capturedDate: latest.captured_date,
          capturedAt: latest.captured_at,
          source: "supabase-daily",
          providers: latest.providers,
        };
        return jsonResponse(req, stalePayload, 200, {
          "Cache-Control": "public, max-age=600, must-revalidate",
          "Netlify-CDN-Cache-Control": "public, durable, s-maxage=1800, stale-while-revalidate=86400",
        });
      }

      return jsonResponse(
        req,
        { ok: false, error: "Unable to fetch daily Qatar exchange house rates" },
        502,
        { "Cache-Control": "no-store" },
      );
    }

    await saveDailySupabaseSnapshot(crawled);

    // Durable 24h CDN cache guarantees once-daily crawling even without Supabase
    const cdnControl = isSupabaseConfigured()
      ? "public, durable, s-maxage=3600, stale-while-revalidate=86400"
      : "public, durable, s-maxage=86400, stale-while-revalidate=86400";

    return jsonResponse(req, crawled, 200, {
      "Cache-Control": "public, max-age=1800, must-revalidate",
      "Netlify-CDN-Cache-Control": cdnControl,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to fetch daily remittance rates";
    return jsonResponse(
      req,
      { ok: false, error: message },
      502,
      { "Cache-Control": "no-store" },
    );
  }
}

export const config: Config = {
  path: "/api/remittance",
};
