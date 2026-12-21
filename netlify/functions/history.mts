import type { Config, Context } from "@netlify/functions";
import {
  FIXED_USD_PEGS,
  FRANKFURTER_CURRENCIES,
  GOLD_PURITIES,
  TROY_OZ_GRAMS,
  fetchLiveFx,
  fetchWithTimeout,
  fetchYahooChart,
  isSupabaseConfigured,
  jsonResponse,
  optionsResponse,
  supabaseRest,
  type GoldPurityKey,
} from "./_shared.mts";

interface HistoryPoint {
  date: string;
  value: number;
}

interface SnapshotRow {
  captured_at: string;
  gold_usd_oz: number;
  silver_usd_oz: number;
  rates: Record<string, number>;
}

const CURRENCY_RE = /^[A-Z]{3}$/;
const ALLOWED_DAYS = new Set([7, 30, 90]);
const ALLOWED_PURITIES = new Set<GoldPurityKey>(["k24", "k22", "k21", "k18"]);

function formatDateOffset(daysAgo: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - daysAgo);
  return d.toISOString().slice(0, 10);
}

function trimToDays(points: HistoryPoint[], days: number): HistoryPoint[] {
  const cutoff = formatDateOffset(days + 2);
  const filtered = points.filter((p) => p.date >= cutoff);
  return filtered.length >= 2 ? filtered : points.slice(-Math.min(points.length, days));
}

async function fetchSupabaseHistory(
  type: "fx" | "gold",
  base: string,
  target: string,
  purity: GoldPurityKey,
  days: number,
): Promise<HistoryPoint[] | null> {
  if (!isSupabaseConfigured()) return null;

  try {
    const sinceIso = new Date(Date.now() - days * 86_400_000).toISOString();
    const query = `rate_snapshots?select=captured_at,gold_usd_oz,rates&captured_at=gte.${encodeURIComponent(sinceIso)}&order=captured_at.asc&limit=400`;
    const rows = await supabaseRest<SnapshotRow[]>(query);

    if (!Array.isArray(rows) || rows.length < 3) return null;

    // Group by calendar date (latest snapshot per day)
    const daily = new Map<string, number>();
    for (const row of rows) {
      const date = row.captured_at.slice(0, 10);
      const r = row.rates ?? {};

      if (type === "fx") {
        const baseUsd = base === "USD" ? 1 : r[base];
        const targetUsd = target === "USD" ? 1 : r[target];
        if (typeof baseUsd === "number" && baseUsd > 0 && typeof targetUsd === "number" && targetUsd > 0) {
          daily.set(date, Number((targetUsd / baseUsd).toFixed(6)));
        }
      } else {
        const targetUsd = target === "USD" ? 1 : r[target];
        const goldOz = Number(row.gold_usd_oz);
        if (Number.isFinite(goldOz) && goldOz > 0 && typeof targetUsd === "number" && targetUsd > 0) {
          const perGram = (goldOz / TROY_OZ_GRAMS) * GOLD_PURITIES[purity] * targetUsd;
          daily.set(date, Number(perGram.toFixed(2)));
        }
      }
    }

    if (daily.size < 3) return null;

    return Array.from(daily.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, value]) => ({ date, value }));
  } catch {
    return null;
  }
}

async function fetchFrankfurterUsdSeries(
  symbols: string[],
  days: number,
): Promise<Record<string, Record<string, number>> | null> {
  const uniqueSymbols = Array.from(new Set(symbols.filter((c) => c !== "USD" && FRANKFURTER_CURRENCIES.has(c))));
  if (uniqueSymbols.length === 0) return {};

  // Buffer by +5 days so 7D windows still include enough weekday ECB fixings
  const startDate = formatDateOffset(days + 5);
  const endDate = formatDateOffset(0);
  const url = `https://api.frankfurter.dev/v1/${startDate}..${endDate}?base=USD&symbols=${encodeURIComponent(uniqueSymbols.join(","))}`;

  try {
    const res = await fetchWithTimeout(url, {}, 7000);
    if (!res.ok) return null;
    const data = (await res.json()) as {
      rates?: Record<string, Record<string, number>>;
    };
    return data.rates ?? null;
  } catch {
    return null;
  }
}

async function fetchFxHistory(
  base: string,
  target: string,
  days: number,
): Promise<{ source: string; points: HistoryPoint[] }> {
  if (base === target) {
    const today = formatDateOffset(0);
    const start = formatDateOffset(days);
    return {
      source: "identity",
      points: [
        { date: start, value: 1 },
        { date: today, value: 1 },
      ],
    };
  }

  // 1. Try Supabase snapshots first if configured and populated
  const supaPoints = await fetchSupabaseHistory("fx", base, target, "k24", days);
  if (supaPoints && supaPoints.length >= 3) {
    return { source: "supabase", points: supaPoints };
  }

  // 2. Try Frankfurter (using official USD fixed pegs for QAR/AED/SAR/BHD/OMR when needed)
  const baseSupported = FRANKFURTER_CURRENCIES.has(base) || base in FIXED_USD_PEGS;
  const targetSupported = FRANKFURTER_CURRENCIES.has(target) || target in FIXED_USD_PEGS;

  if (baseSupported && targetSupported) {
    const neededSymbols = [base, target].filter((c) => FRANKFURTER_CURRENCIES.has(c) && c !== "USD");

    if (neededSymbols.length > 0) {
      const series = await fetchFrankfurterUsdSeries(neededSymbols, days);
      if (series) {
        const points: HistoryPoint[] = [];
        for (const [date, dayRates] of Object.entries(series)) {
          const basePerUsd = base === "USD" ? 1 : dayRates[base] ?? FIXED_USD_PEGS[base];
          const targetPerUsd = target === "USD" ? 1 : dayRates[target] ?? FIXED_USD_PEGS[target];

          if (basePerUsd && targetPerUsd && basePerUsd > 0 && targetPerUsd > 0) {
            points.push({
              date,
              value: Number((targetPerUsd / basePerUsd).toFixed(6)),
            });
          }
        }
        points.sort((a, b) => a.date.localeCompare(b.date));
        if (points.length >= 2) {
          return {
            source: base in FIXED_USD_PEGS || target in FIXED_USD_PEGS ? "frankfurter.dev+peg" : "frankfurter.dev",
            points: trimToDays(points, days),
          };
        }
      }
    }
  }

  // 3. Fallback to Yahoo Finance direct FX chart or USD cross ({BASE}=X / {TARGET}=X)
  const yahooRange = days <= 30 ? "1mo" : "3mo";
  const direct = await fetchYahooChart(`${base}${target}=X`, yahooRange, 6000);
  if (direct && direct.points.length >= 2) {
    return {
      source: "yahoo-finance",
      points: trimToDays(
        direct.points.map((p) => ({ date: p.date, value: Number(p.close.toFixed(6)) })),
        days,
      ),
    };
  }

  const [baseYh, targetYh] = await Promise.all([
    base === "USD" || base in FIXED_USD_PEGS
      ? Promise.resolve(null)
      : fetchYahooChart(`${base}=X`, yahooRange, 6000),
    target === "USD" || target in FIXED_USD_PEGS
      ? Promise.resolve(null)
      : fetchYahooChart(`${target}=X`, yahooRange, 6000),
  ]);

  if ((baseYh && baseYh.points.length >= 2) || (targetYh && targetYh.points.length >= 2)) {
    const baseMap = new Map((baseYh?.points ?? []).map((p) => [p.date, p.close]));
    const targetMap = new Map((targetYh?.points ?? []).map((p) => [p.date, p.close]));
    const allDates = Array.from(new Set([...baseMap.keys(), ...targetMap.keys()])).sort();
    const crossPoints: HistoryPoint[] = [];

    for (const date of allDates) {
      const bVal = base === "USD" ? 1 : FIXED_USD_PEGS[base] ?? baseMap.get(date);
      const tVal = target === "USD" ? 1 : FIXED_USD_PEGS[target] ?? targetMap.get(date);
      if (bVal && tVal && bVal > 0 && tVal > 0) {
        crossPoints.push({ date, value: Number((tVal / bVal).toFixed(6)) });
      }
    }

    if (crossPoints.length >= 2) {
      return {
        source: "yahoo-finance",
        points: trimToDays(crossPoints, days),
      };
    }
  }

  // 4. Final fallback: pegged flat ratio if both are fixed USD pegs
  if (base in FIXED_USD_PEGS && target in FIXED_USD_PEGS) {
    const ratio = Number((FIXED_USD_PEGS[target] / FIXED_USD_PEGS[base]).toFixed(6));
    const points: HistoryPoint[] = [];
    const step = days <= 7 ? 1 : days <= 30 ? 3 : 7;
    for (let i = days; i >= 0; i -= step) {
      points.push({ date: formatDateOffset(i), value: ratio });
    }
    return { source: "usd-peg", points };
  }

  throw new Error(`No historical FX data available for ${base}/${target}`);
}

async function fetchGoldHistory(
  target: string,
  purity: GoldPurityKey,
  days: number,
): Promise<{ source: string; points: HistoryPoint[] }> {
  // 1. Try Supabase snapshots first if configured and populated
  const supaPoints = await fetchSupabaseHistory("gold", "XAU", target, purity, days);
  if (supaPoints && supaPoints.length >= 3) {
    return { source: "supabase", points: supaPoints };
  }

  // 2. Fetch real historical Gold futures (GC=F) from Yahoo Finance
  const yahooRange = days <= 30 ? "1mo" : "3mo";
  const goldChart = await fetchYahooChart("GC=F", yahooRange, 7000);
  if (!goldChart || goldChart.points.length < 2) {
    throw new Error("Unable to fetch historical Gold price series");
  }

  // 3. Determine FX conversion series USD -> target
  let fxSeries: Record<string, Record<string, number>> | null = null;
  let fallbackUsdToTarget = target === "USD" ? 1 : FIXED_USD_PEGS[target] ?? 0;

  if (target !== "USD" && FRANKFURTER_CURRENCIES.has(target)) {
    fxSeries = await fetchFrankfurterUsdSeries([target], days + 5);
  }

  if (!fallbackUsdToTarget) {
    try {
      const liveFx = await fetchLiveFx();
      fallbackUsdToTarget = liveFx.rates[target] ?? 1;
    } catch {
      fallbackUsdToTarget = 1;
    }
  }

  // Build sorted list of available FX dates so we can match nearest prior business day
  const fxDates = fxSeries ? Object.keys(fxSeries).sort() : [];
  let lastKnownFx = fallbackUsdToTarget;

  const findFxForDate = (date: string): number => {
    if (target === "USD") return 1;
    if (target in FIXED_USD_PEGS) return FIXED_USD_PEGS[target];
    if (fxSeries && fxDates.length > 0) {
      if (fxSeries[date]?.[target]) {
        lastKnownFx = fxSeries[date][target];
        return lastKnownFx;
      }
      // Nearest prior date
      for (let i = fxDates.length - 1; i >= 0; i -= 1) {
        if (fxDates[i] <= date && fxSeries[fxDates[i]]?.[target]) {
          lastKnownFx = fxSeries[fxDates[i]][target];
          return lastKnownFx;
        }
      }
      // Nearest earliest date
      const firstVal = fxSeries[fxDates[0]]?.[target];
      if (firstVal) return firstVal;
    }
    return lastKnownFx || fallbackUsdToTarget || 1;
  };

  const purityFactor = GOLD_PURITIES[purity];
  const points: HistoryPoint[] = goldChart.points.map((pt) => {
    const usdToTarget = findFxForDate(pt.date);
    const perGram = (pt.close / TROY_OZ_GRAMS) * purityFactor * usdToTarget;
    return {
      date: pt.date,
      value: Number(perGram.toFixed(2)),
    };
  });

  return {
    source: "yahoo-finance",
    points: trimToDays(points, days),
  };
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

  const url = new URL(req.url);
  const typeParam = (url.searchParams.get("type") ?? "fx").toLowerCase();
  const baseParam = (url.searchParams.get("base") ?? "QAR").toUpperCase();
  const targetParam = (url.searchParams.get("target") ?? "INR").toUpperCase();
  const daysParam = Number(url.searchParams.get("days") ?? "30");
  const purityParam = (url.searchParams.get("purity") ?? "k24").toLowerCase() as GoldPurityKey;

  if (typeParam !== "fx" && typeParam !== "gold") {
    return jsonResponse(req, { ok: false, error: "Invalid type (must be 'fx' or 'gold')" }, 400, {
      "Cache-Control": "no-store",
    });
  }

  if (!ALLOWED_DAYS.has(daysParam)) {
    return jsonResponse(req, { ok: false, error: "Invalid days (must be 7, 30, or 90)" }, 400, {
      "Cache-Control": "no-store",
    });
  }

  if (!CURRENCY_RE.test(targetParam) || (typeParam === "fx" && !CURRENCY_RE.test(baseParam))) {
    return jsonResponse(req, { ok: false, error: "Invalid ISO 4217 currency code" }, 400, {
      "Cache-Control": "no-store",
    });
  }

  if (!ALLOWED_PURITIES.has(purityParam)) {
    return jsonResponse(req, { ok: false, error: "Invalid purity (k24, k22, k21, or k18)" }, 400, {
      "Cache-Control": "no-store",
    });
  }

  try {
    const result =
      typeParam === "fx"
        ? await fetchFxHistory(baseParam, targetParam, daysParam)
        : await fetchGoldHistory(targetParam, purityParam, daysParam);

    return jsonResponse(
      req,
      {
        ok: true,
        type: typeParam,
        base: typeParam === "gold" ? "XAU" : baseParam,
        target: targetParam,
        purity: typeParam === "gold" ? purityParam : undefined,
        days: daysParam,
        source: result.source,
        points: result.points,
      },
      200,
      {
        "Cache-Control": "public, max-age=300, must-revalidate",
        "Netlify-CDN-Cache-Control": "public, durable, s-maxage=1800, stale-while-revalidate=3600",
      },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load historical rates";
    return jsonResponse(
      req,
      { ok: false, error: message },
      502,
      { "Cache-Control": "no-store" },
    );
  }
}

export const config: Config = {
  path: "/api/history",
};
