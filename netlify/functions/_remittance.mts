import { fetchLiveFx, fetchWithTimeout } from "./_shared.mts";

export interface RemittanceProviderQuote {
  id: string;
  name: string;
  url: string;
  rateType: string;
  /** Normalized remittance transfer rates: 1 QAR = X <CURRENCY> */
  rates: Record<string, number>;
  fetchedAt: string;
  ok: boolean;
  error?: string;
}

export interface DailyRemittancePayload {
  ok: true;
  base: "QAR";
  /** Calendar date in Asia/Qatar (UTC+3), YYYY-MM-DD */
  capturedDate: string;
  capturedAt: string;
  source: "supabase-daily" | "live-crawl";
  providers: RemittanceProviderQuote[];
}

const CRAWL_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
};

const CURRENCY_CODE_RE = /^[A-Z]{3}$/;

const ALZAMAN_NAME_MAP: Record<string, string> = {
  "INDIAN RUPEE": "INR",
  "SRILANKAN RUPEE": "LKR",
  "SRI LANKAN RUPEE": "LKR",
  "PHILIPPINE PESO": "PHP",
  "PAKISTAN RUPEE": "PKR",
  "PAKISTANI RUPEE": "PKR",
  "INDONESIAN RUPIAH": "IDR",
  "BANGLADESH TAKA": "BDT",
  "BANGLADESHI TAKA": "BDT",
  "NEPAL RUPEE": "NPR",
  "NEPALESE RUPEE": "NPR",
  "EGYPTIAN POUND": "EGP",
  EURO: "EUR",
  "GREAT BRITISH POUND": "GBP",
  "BRITISH POUND": "GBP",
  "CANADIAN DOLLOR": "CAD",
  "CANADIAN DOLLAR": "CAD",
  "SWISS FRANC": "CHF",
  "UNITED STATES DOLLOR": "USD",
  "UNITED STATES DOLLAR": "USD",
  "US DOLLAR": "USD",
  "AUSTRALIAN DOLLAR": "AUD",
  "SAUDI RIYAL": "SAR",
  "UAE DIRHAM": "AED",
};

const CITY_CODE_ALIAS: Record<string, string> = {
  PAK: "PKR",
};

/**
 * Returns today's calendar date in Doha time (Asia/Qatar, UTC+3) as YYYY-MM-DD.
 */
export function getQatarDateString(date = new Date()): string {
  const dohaMs = date.getTime() + 3 * 60 * 60 * 1000;
  return new Date(dohaMs).toISOString().slice(0, 10);
}

function roundRate(val: number): number {
  if (val >= 1000) return Number(val.toFixed(2));
  if (val >= 10) return Number(val.toFixed(4));
  if (val >= 1) return Number(val.toFixed(5));
  return Number(val.toFixed(6));
}

/**
 * Normalizes raw crawled exchange-house rates to `1 QAR = X <CURRENCY>`.
 *
 * Some Qatar exchange houses quote weak currencies as `<CUR> per 1 QAR`
 * (e.g., `25.43 INR`) while quoting strong currencies (USD, EUR, GBP, BHD,
 * KWD, OMR, JOD) in the same table as `QAR per 1 <CUR>` (e.g., `4.13` for EUR).
 * Comparing against live mid-market USD rates safely detects and inverts
 * opposite-side quotes while rejecting corrupted/zero values.
 */
export function normalizeQarRates(
  rawRates: Record<string, number>,
  midUsdRates: Record<string, number> | null,
): Record<string, number> {
  const qarPerUsd = midUsdRates?.QAR && midUsdRates.QAR > 0 ? midUsdRates.QAR : 3.64;
  const out: Record<string, number> = {};

  for (const [rawCode, rawVal] of Object.entries(rawRates)) {
    const code = rawCode.trim().toUpperCase();
    if (!CURRENCY_CODE_RE.test(code) || code === "QAR") continue;
    if (!Number.isFinite(rawVal) || rawVal <= 0) continue;

    const targetPerUsd = midUsdRates?.[code];
    if (typeof targetPerUsd === "number" && Number.isFinite(targetPerUsd) && targetPerUsd > 0) {
      const midQarToCur = targetPerUsd / qarPerUsd;

      let candidate = rawVal;
      // Only consider inversion when mid-market is clearly away from 1.0
      // and the raw quote sits on the opposite side of 1.0 (e.g., QAR per 1 EUR).
      if (
        (midQarToCur < 0.85 && rawVal > 1.18) ||
        (midQarToCur > 1.18 && rawVal < 0.85)
      ) {
        const inverted = 1 / rawVal;
        const directErr = Math.abs(rawVal - midQarToCur) / midQarToCur;
        const invErr = Math.abs(inverted - midQarToCur) / midQarToCur;
        if (invErr < directErr && invErr <= 0.25) {
          candidate = inverted;
        }
      }

      const relErr = Math.abs(candidate - midQarToCur) / midQarToCur;
      // Guard against broken placeholder numbers or stale/corrupted HTML scrapes
      if (relErr > 0.25) continue;

      out[code] = roundRate(candidate);
    } else {
      out[code] = roundRate(rawVal);
    }
  }

  return out;
}

async function fetchHtml(url: string, timeoutMs = 8000): Promise<string> {
  const res = await fetchWithTimeout(url, { headers: CRAWL_HEADERS }, timeoutMs);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return res.text();
}

async function crawlGulfExchange(
  midUsdRates: Record<string, number> | null,
): Promise<RemittanceProviderQuote> {
  const url = "https://gulfexchange.com.qa/rates/";
  const fetchedAt = new Date().toISOString();
  try {
    const html = await fetchHtml(url);
    const raw: Record<string, number> = {};
    const re =
      /data-gx-cur="([A-Z]{3})"[\s\S]*?<td[^>]*class="gulfx-rate"[^>]*>\s*([0-9.,]+)\s*<\/td>/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(html)) !== null) {
      const code = m[1].toUpperCase();
      const val = Number(m[2].replace(/,/g, ""));
      if (!raw[code] && Number.isFinite(val) && val > 0) {
        raw[code] = val;
      }
    }
    const rates = normalizeQarRates(raw, midUsdRates);
    if (Object.keys(rates).length === 0) {
      throw new Error("No rates matched in Gulf Exchange HTML");
    }
    return {
      id: "gulf-exchange",
      name: "Gulf Exchange",
      url,
      rateType: "Transfer Rate",
      rates,
      fetchedAt,
      ok: true,
    };
  } catch (err) {
    return {
      id: "gulf-exchange",
      name: "Gulf Exchange",
      url,
      rateType: "Transfer Rate",
      rates: {},
      fetchedAt,
      ok: false,
      error: err instanceof Error ? err.message : "Crawl failed",
    };
  }
}

async function crawlAlZamanExchange(
  midUsdRates: Record<string, number> | null,
): Promise<RemittanceProviderQuote> {
  const url = "https://alzamanexchange.com.qa/live-currency-rates/";
  const fetchedAt = new Date().toISOString();
  try {
    const html = await fetchHtml(url);
    const raw: Record<string, number> = {};
    const tableMatch = html.match(
      /<table[^>]*alzaman-live-rates[^>]*>([\s\S]*?)<\/table>/i,
    );
    const scope = tableMatch ? tableMatch[1] : html;
    const re =
      /<tr[^>]*>\s*<td[^>]*>([^<]+)<\/td>\s*<td[^>]*>([^<]+)<\/td>\s*<td[^>]*>([^<]+)<\/td>\s*<td[^>]*>([^<]+)<\/td>\s*<\/tr>/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(scope)) !== null) {
      const label = m[1].replace(/\s+/g, " ").trim().toUpperCase();
      const code = ALZAMAN_NAME_MAP[label];
      const ttSell = Number(m[4].replace(/,/g, "").trim());
      if (code && !raw[code] && Number.isFinite(ttSell) && ttSell > 0) {
        raw[code] = ttSell;
      }
    }
    const rates = normalizeQarRates(raw, midUsdRates);
    if (Object.keys(rates).length === 0) {
      throw new Error("No rates matched in Al Zaman Exchange HTML");
    }
    return {
      id: "al-zaman-exchange",
      name: "Al Zaman Exchange",
      url,
      rateType: "TT Sell Transfer",
      rates,
      fetchedAt,
      ok: true,
    };
  } catch (err) {
    return {
      id: "al-zaman-exchange",
      name: "Al Zaman Exchange",
      url,
      rateType: "TT Sell Transfer",
      rates: {},
      fetchedAt,
      ok: false,
      error: err instanceof Error ? err.message : "Crawl failed",
    };
  }
}

async function crawlGlobalExchange(
  midUsdRates: Record<string, number> | null,
): Promise<RemittanceProviderQuote> {
  const url = "https://www.globalexchange.com.qa/";
  const fetchedAt = new Date().toISOString();
  try {
    const html = await fetchHtml(url);
    const raw: Record<string, number> = {};
    const re =
      /<span>\s*([A-Z]{3})\s*<\/span>\s*<span>\s*\/\s*<\/span>\s*<span>\s*QAR\s*<\/span>[\s\S]*?<h2[^>]*>\s*([0-9.,]+)\s*<\/h2>/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(html)) !== null) {
      const code = m[1].toUpperCase();
      const val = Number(m[2].replace(/,/g, ""));
      if (!raw[code] && Number.isFinite(val) && val > 0) {
        raw[code] = val;
      }
    }
    const rates = normalizeQarRates(raw, midUsdRates);
    if (Object.keys(rates).length === 0) {
      throw new Error("No rates matched in Global Exchange HTML");
    }
    return {
      id: "global-exchange",
      name: "Global Exchange",
      url,
      rateType: "Transfer Rate",
      rates,
      fetchedAt,
      ok: true,
    };
  } catch (err) {
    return {
      id: "global-exchange",
      name: "Global Exchange",
      url,
      rateType: "Transfer Rate",
      rates: {},
      fetchedAt,
      ok: false,
      error: err instanceof Error ? err.message : "Crawl failed",
    };
  }
}

async function crawlCityExchange(
  midUsdRates: Record<string, number> | null,
): Promise<RemittanceProviderQuote> {
  const url = "https://cityexchange.qa/";
  const fetchedAt = new Date().toISOString();
  try {
    const html = await fetchHtml(url);
    const raw: Record<string, number> = {};
    const re = /data-original-rate="([0-9.,]+)"[^>]*>[^<]*<\/span>\s*([A-Z]{3})/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(html)) !== null) {
      const rawCode = m[2].toUpperCase();
      const code = CITY_CODE_ALIAS[rawCode] ?? rawCode;
      const val = Number(m[1].replace(/,/g, ""));
      if (!raw[code] && Number.isFinite(val) && val > 0) {
        raw[code] = val;
      }
    }
    const rates = normalizeQarRates(raw, midUsdRates);
    if (Object.keys(rates).length === 0) {
      throw new Error("No rates matched in City Exchange HTML");
    }
    return {
      id: "city-exchange",
      name: "City Exchange",
      url,
      rateType: "Online Transfer",
      rates,
      fetchedAt,
      ok: true,
    };
  } catch (err) {
    return {
      id: "city-exchange",
      name: "City Exchange",
      url,
      rateType: "Online Transfer",
      rates: {},
      fetchedAt,
      ok: false,
      error: err instanceof Error ? err.message : "Crawl failed",
    };
  }
}

async function crawlEasternExchange(
  midUsdRates: Record<string, number> | null,
): Promise<RemittanceProviderQuote> {
  const url = "https://easternexchange.com.qa/";
  const fetchedAt = new Date().toISOString();
  try {
    const html = await fetchHtml(url);
    const raw: Record<string, number> = {};
    const re = /<h5>\s*([0-9.,]+)\s*<sub>\s*([A-Z]{3})\s*<\/sub>\s*<\/h5>/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(html)) !== null) {
      const code = m[2].toUpperCase();
      const val = Number(m[1].replace(/,/g, ""));
      if (!raw[code] && Number.isFinite(val) && val > 0) {
        raw[code] = val;
      }
    }
    const rates = normalizeQarRates(raw, midUsdRates);
    if (Object.keys(rates).length === 0) {
      throw new Error("No rates matched in Eastern Exchange HTML");
    }
    return {
      id: "eastern-exchange",
      name: "Eastern Exchange",
      url,
      rateType: "Today's Rate",
      rates,
      fetchedAt,
      ok: true,
    };
  } catch (err) {
    return {
      id: "eastern-exchange",
      name: "Eastern Exchange",
      url,
      rateType: "Today's Rate",
      rates: {},
      fetchedAt,
      ok: false,
      error: err instanceof Error ? err.message : "Crawl failed",
    };
  }
}

/**
 * Crawls all supported public Qatar remittance/exchange house rate pages in parallel.
 * Pass existing `midUsdRates` when available (e.g., from `snapshot-cron`) to avoid
 * an extra mid-market FX lookup.
 */
export async function crawlQatarRemittanceRates(
  midUsdRatesInput?: Record<string, number> | null,
): Promise<DailyRemittancePayload> {
  let midUsdRates: Record<string, number> | null = midUsdRatesInput ?? null;
  if (!midUsdRates) {
    try {
      const fx = await fetchLiveFx();
      midUsdRates = fx.rates;
    } catch {
      midUsdRates = null;
    }
  }

  const providers = await Promise.all([
    crawlGlobalExchange(midUsdRates),
    crawlGulfExchange(midUsdRates),
    crawlCityExchange(midUsdRates),
    crawlAlZamanExchange(midUsdRates),
    crawlEasternExchange(midUsdRates),
  ]);

  const now = new Date();
  return {
    ok: true,
    base: "QAR",
    capturedDate: getQatarDateString(now),
    capturedAt: now.toISOString(),
    source: "live-crawl",
    providers,
  };
}
