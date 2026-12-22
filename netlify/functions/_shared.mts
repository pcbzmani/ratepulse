import nodemailer from "nodemailer";

export const TROY_OZ_GRAMS = 31.1034768;

export const GOLD_PURITIES = {
  k24: 0.999,
  k22: 0.9167,
  k21: 0.875,
  k18: 0.75,
} as const;

export type GoldPurityKey = keyof typeof GOLD_PURITIES;

/**
 * Currencies officially pegged to USD (used when ECB/Frankfurter does not publish them).
 */
export const FIXED_USD_PEGS: Record<string, number> = {
  USD: 1,
  QAR: 3.64,
  AED: 3.6725,
  SAR: 3.75,
  BHD: 0.376,
  OMR: 0.3845,
};

/**
 * Currencies supported by Frankfurter (ECB reference rates).
 */
export const FRANKFURTER_CURRENCIES = new Set([
  "AUD", "BGN", "BRL", "CAD", "CHF", "CNY", "CZK", "DKK", "EUR", "GBP",
  "HKD", "HUF", "IDR", "ILS", "INR", "ISK", "JPY", "KRW", "MXN", "MYR",
  "NOK", "NZD", "PHP", "PLN", "RON", "SEK", "SGD", "THB", "TRY", "USD", "ZAR",
]);

const STATIC_ALLOWED_ORIGINS = [
  "https://ratepulse-fx.netlify.app",
  "http://localhost:5173",
  "http://localhost:8888",
];

function normalizeOrigin(raw: string | undefined): string | null {
  if (!raw) return null;
  return raw.trim().replace(/\/+$/, "");
}

export function getAllowedOrigins(): Set<string> {
  const origins = new Set<string>(STATIC_ALLOWED_ORIGINS);
  const envUrl = normalizeOrigin(process.env.URL);
  const deployPrime = normalizeOrigin(process.env.DEPLOY_PRIME_URL);
  if (envUrl) origins.add(envUrl);
  if (deployPrime) origins.add(deployPrime);
  return origins;
}

export function buildCorsHeaders(req: Request): Record<string, string> {
  const origin = normalizeOrigin(req.headers.get("origin") ?? undefined);
  const allowed = getAllowedOrigins();
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    Vary: "Origin",
  };

  if (origin && allowed.has(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }

  return headers;
}

export function jsonResponse(
  req: Request,
  payload: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...buildCorsHeaders(req),
      ...extraHeaders,
    },
  });
}

export function optionsResponse(req: Request): Response {
  return new Response(null, {
    status: 204,
    headers: buildCorsHeaders(req),
  });
}

export async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 8000,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

export interface YahooChartPoint {
  date: string;
  close: number;
}

export interface YahooQuoteResult {
  price: number;
  changePct: number | null;
  points: YahooChartPoint[];
}

export async function fetchYahooChart(
  symbol: string,
  range: "5d" | "1mo" | "3mo" = "5d",
  timeoutMs = 5000,
): Promise<YahooQuoteResult | null> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=1d`;
  try {
    const res = await fetchWithTimeout(
      url,
      {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
          Accept: "application/json",
        },
      },
      timeoutMs,
    );
    if (!res.ok) return null;

    const data = (await res.json()) as {
      chart?: {
        result?: Array<{
          meta?: {
            regularMarketPrice?: number;
            previousClose?: number;
            chartPreviousClose?: number;
          };
          timestamp?: number[];
          indicators?: {
            quote?: Array<{
              close?: Array<number | null>;
            }>;
          };
        }>;
      };
    };

    const result = data.chart?.result?.[0];
    if (!result) return null;

    const timestamps = result.timestamp ?? [];
    const closes = result.indicators?.quote?.[0]?.close ?? [];
    const pointsMap = new Map<string, number>();

    for (let i = 0; i < timestamps.length; i += 1) {
      const ts = timestamps[i];
      const val = closes[i];
      if (typeof ts === "number" && typeof val === "number" && Number.isFinite(val) && val > 0) {
        const isoDate = new Date(ts * 1000).toISOString().slice(0, 10);
        pointsMap.set(isoDate, val);
      }
    }

    const points: YahooChartPoint[] = Array.from(pointsMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, close]) => ({ date, close }));

    const regularPrice = result.meta?.regularMarketPrice;
    const latestClose = points.length > 0 ? points[points.length - 1].close : undefined;
    const price =
      typeof regularPrice === "number" && Number.isFinite(regularPrice) && regularPrice > 0
        ? regularPrice
        : latestClose;

    if (!price || !Number.isFinite(price)) return null;

    let prevClose: number | null = null;
    if (points.length >= 2) {
      prevClose = points[points.length - 2].close;
    } else if (typeof result.meta?.previousClose === "number" && result.meta.previousClose > 0) {
      prevClose = result.meta.previousClose;
    } else if (typeof result.meta?.chartPreviousClose === "number" && result.meta.chartPreviousClose > 0) {
      prevClose = result.meta.chartPreviousClose;
    }

    const changePct =
      prevClose && prevClose > 0
        ? Number((((price - prevClose) / prevClose) * 100).toFixed(3))
        : null;

    return { price, changePct, points };
  } catch {
    return null;
  }
}

export interface FxFetchResult {
  fxSource: string;
  rates: Record<string, number>;
  changes24h: Record<string, number>;
}

const YAHOO_FX_CHANGE_SYMBOLS: Array<{ key: string; symbol: string }> = [
  { key: "INR", symbol: "INR=X" },
  { key: "EUR", symbol: "EUR=X" },
  { key: "GBP", symbol: "GBP=X" },
  { key: "AED", symbol: "AED=X" },
  { key: "SAR", symbol: "SAR=X" },
  { key: "SGD", symbol: "SGD=X" },
  { key: "JPY", symbol: "JPY=X" },
  { key: "QAR", symbol: "QAR=X" },
];

export async function fetchLiveFx(): Promise<FxFetchResult> {
  let rates: Record<string, number> | null = null;
  let fxSource = "open.er-api.com";

  try {
    const res = await fetchWithTimeout("https://open.er-api.com/v6/latest/USD", {}, 7000);
    if (res.ok) {
      const data = (await res.json()) as {
        result?: string;
        rates?: Record<string, number>;
      };
      if (data.result === "success" && data.rates && Object.keys(data.rates).length > 50) {
        rates = { ...data.rates, USD: 1 };
      }
    }
  } catch {
    // Fall through to Frankfurter fallback
  }

  if (!rates) {
    fxSource = "frankfurter.dev";
    const res = await fetchWithTimeout("https://api.frankfurter.dev/v1/latest?base=USD", {}, 7000);
    if (!res.ok) {
      throw new Error(`FX providers failed (Frankfurter HTTP ${res.status})`);
    }
    const data = (await res.json()) as { rates?: Record<string, number> };
    if (!data.rates) {
      throw new Error("FX fallback returned empty rates");
    }
    rates = {
      ...FIXED_USD_PEGS,
      ...data.rates,
      USD: 1,
    };
  }

  // Enrich key pairs with 24h percentage changes from Yahoo Finance (non-fatal if blocked/slow)
  const changes24h: Record<string, number> = {};
  const settled = await Promise.allSettled(
    YAHOO_FX_CHANGE_SYMBOLS.map(async ({ key, symbol }) => {
      const quote = await fetchYahooChart(symbol, "5d", 3500);
      if (quote && quote.changePct !== null) {
        return { key, changePct: quote.changePct };
      }
      return null;
    }),
  );

  for (const item of settled) {
    if (item.status === "fulfilled" && item.value) {
      changes24h[item.value.key] = item.value.changePct;
    }
  }

  if (typeof changes24h.INR === "number") {
    const qarDelta = changes24h.QAR ?? 0;
    const ratio = (1 + changes24h.INR / 100) / (1 + qarDelta / 100) - 1;
    changes24h.QAR_INR = Number((ratio * 100).toFixed(3));
  }

  return { fxSource, rates, changes24h };
}

export interface MetalsData {
  metalSource: string;
  goldUsdOz: number;
  silverUsdOz: number;
  goldChangePct: number | null;
  silverChangePct: number | null;
  goldPerGramUsd: {
    k24: number;
    k22: number;
    k21: number;
    k18: number;
  };
  silverPerGramUsd: number;
}

async function fetchGoldApiPrice(symbol: "XAU" | "XAG"): Promise<number | null> {
  try {
    const res = await fetchWithTimeout(`https://api.gold-api.com/price/${symbol}`, {}, 6000);
    if (!res.ok) return null;
    const data = (await res.json()) as { price?: number };
    return typeof data.price === "number" && Number.isFinite(data.price) && data.price > 0
      ? data.price
      : null;
  } catch {
    return null;
  }
}

export function computeMetalPerGram(goldUsdOz: number, silverUsdOz: number) {
  const goldPureGram = goldUsdOz / TROY_OZ_GRAMS;
  return {
    goldPerGramUsd: {
      k24: Number((goldPureGram * GOLD_PURITIES.k24).toFixed(4)),
      k22: Number((goldPureGram * GOLD_PURITIES.k22).toFixed(4)),
      k21: Number((goldPureGram * GOLD_PURITIES.k21).toFixed(4)),
      k18: Number((goldPureGram * GOLD_PURITIES.k18).toFixed(4)),
    },
    silverPerGramUsd: Number(((silverUsdOz / TROY_OZ_GRAMS) * 0.999).toFixed(4)),
  };
}

export async function fetchLiveMetals(): Promise<MetalsData> {
  const [xauApi, xagApi, xauYahoo, xagYahoo] = await Promise.all([
    fetchGoldApiPrice("XAU"),
    fetchGoldApiPrice("XAG"),
    fetchYahooChart("GC=F", "5d", 5000),
    fetchYahooChart("SI=F", "5d", 5000),
  ]);

  const goldUsdOz = xauApi ?? xauYahoo?.price ?? null;
  const silverUsdOz = xagApi ?? xagYahoo?.price ?? null;

  if (!goldUsdOz || !silverUsdOz) {
    throw new Error("Unable to fetch live Gold/Silver spot prices from upstream providers");
  }

  const metalSource = xauApi && xagApi ? "gold-api.com" : "yahoo-finance";
  const perGram = computeMetalPerGram(goldUsdOz, silverUsdOz);

  return {
    metalSource,
    goldUsdOz: Number(goldUsdOz.toFixed(2)),
    silverUsdOz: Number(silverUsdOz.toFixed(3)),
    goldChangePct: xauYahoo?.changePct ?? null,
    silverChangePct: xagYahoo?.changePct ?? null,
    ...perGram,
  };
}

export interface UnifiedRatesResponse {
  ok: true;
  updatedAt: string;
  fxSource: string;
  metalSource: string;
  base: "USD";
  rates: Record<string, number>;
  changes24h: Record<string, number>;
  metals: {
    goldUsdOz: number;
    silverUsdOz: number;
    goldChangePct: number | null;
    silverChangePct: number | null;
    goldPerGramUsd: {
      k24: number;
      k22: number;
      k21: number;
      k18: number;
    };
    silverPerGramUsd: number;
  };
  supabaseConnected: boolean;
}

export async function fetchUnifiedMarketData(): Promise<UnifiedRatesResponse> {
  const [fx, metals] = await Promise.all([fetchLiveFx(), fetchLiveMetals()]);

  return {
    ok: true,
    updatedAt: new Date().toISOString(),
    fxSource: fx.fxSource,
    metalSource: metals.metalSource,
    base: "USD",
    rates: fx.rates,
    changes24h: fx.changes24h,
    metals: {
      goldUsdOz: metals.goldUsdOz,
      silverUsdOz: metals.silverUsdOz,
      goldChangePct: metals.goldChangePct,
      silverChangePct: metals.silverChangePct,
      goldPerGramUsd: metals.goldPerGramUsd,
      silverPerGramUsd: metals.silverPerGramUsd,
    },
    supabaseConnected: isSupabaseConfigured(),
  };
}

// ---------------------------------------------------------------------------
// Lightweight Supabase Postgres REST Helper (zero extra npm dependencies)
// ---------------------------------------------------------------------------

export function isSupabaseConfigured(): boolean {
  return Boolean(
    process.env.SUPABASE_URL?.trim() && process.env.SUPABASE_SERVICE_ROLE_KEY?.trim(),
  );
}

export interface PublicSupabaseAuthConfig {
  enabled: boolean;
  url?: string;
  anonKey?: string;
}

export function getPublicSupabaseAuthConfig(): PublicSupabaseAuthConfig {
  const url = process.env.SUPABASE_URL?.trim().replace(/\/+$/, "") ?? "";
  const anonKey = (
    process.env.SUPABASE_ANON_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    ""
  ).trim();

  if (!url || !anonKey) {
    return { enabled: false };
  }
  return { enabled: true, url, anonKey };
}

export interface AuthenticatedSupabaseUser {
  id: string;
  email: string;
  name?: string;
}

export async function verifySupabaseAuthUser(
  req: Request,
): Promise<AuthenticatedSupabaseUser | null> {
  const authHeader = req.headers.get("authorization") ?? "";
  if (!authHeader.toLowerCase().startsWith("bearer ")) {
    return null;
  }
  const token = authHeader.slice(7).trim();
  if (!token || token.length < 20) {
    return null;
  }

  const baseUrl = process.env.SUPABASE_URL?.trim().replace(/\/+$/, "");
  const apiKey =
    (
      process.env.SUPABASE_ANON_KEY ||
      process.env.SUPABASE_PUBLISHABLE_KEY ||
      process.env.VITE_SUPABASE_ANON_KEY ||
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
      ""
    ).trim();

  if (!baseUrl || !apiKey) {
    return null;
  }

  try {
    const res = await fetchWithTimeout(
      `${baseUrl}/auth/v1/user`,
      {
        headers: {
          apikey: apiKey,
          Authorization: `Bearer ${token}`,
        },
      },
      6000,
    );
    if (!res.ok) return null;

    const user = (await res.json()) as {
      id?: string;
      email?: string;
      user_metadata?: { full_name?: string; name?: string };
    };
    const id = user.id?.trim();
    const email = user.email?.trim().toLowerCase();
    if (!id || !email || !isValidEmail(email)) {
      return null;
    }

    return {
      id,
      email,
      name: user.user_metadata?.full_name || user.user_metadata?.name || undefined,
    };
  } catch {
    return null;
  }
}

export function isOwnerEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  const ownerSet = new Set<string>([
    ...parseEmailList(process.env.SMTP_USER, 1).emails,
    ...parseEmailList(process.env.ALERT_TO_EMAIL, MAX_ALERT_RECIPIENTS).emails,
  ]);
  return ownerSet.has(normalized);
}

export async function supabaseRest<T>(
  restPath: string,
  init: RequestInit = {},
): Promise<T> {
  const baseUrl = process.env.SUPABASE_URL?.trim().replace(/\/+$/, "");
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!baseUrl || !serviceKey) {
    throw new Error("Supabase is not configured");
  }

  const url = `${baseUrl}/rest/v1/${restPath.replace(/^\/+/, "")}`;
  // New opaque Supabase keys (sb_secret_* / sb_publishable_*) authenticate via `apikey` only
  // (sending `Authorization: Bearer sb_secret_*` fails PostgREST JWT validation).
  // Legacy JWT keys (eyJ*) require both `apikey` and `Authorization: Bearer`.
  const isOpaqueKey = serviceKey.startsWith("sb_");
  const authHeaders: Record<string, string> = isOpaqueKey
    ? { apikey: serviceKey }
    : { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` };

  const res = await fetchWithTimeout(
    url,
    {
      ...init,
      headers: {
        ...authHeaders,
        "Content-Type": "application/json",
        ...(init.headers ?? {}),
      },
    },
    6000,
  );

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Supabase REST error ${res.status}: ${text.slice(0, 200)}`);
  }

  if (res.status === 204) {
    return undefined as T;
  }

  const text = await res.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}

// ---------------------------------------------------------------------------
// Alert Evaluation & Email Delivery (Gmail SMTP App Password or Resend API)
// ---------------------------------------------------------------------------

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const MAX_ALERT_RECIPIENTS = 5;

export function isValidEmail(raw: string | null | undefined): boolean {
  if (!raw) return false;
  return EMAIL_RE.test(raw.trim());
}

export function parseEmailList(
  raw: string | null | undefined,
  maxEmails = MAX_ALERT_RECIPIENTS,
): { emails: string[]; invalid: string[]; tooMany: boolean } {
  if (!raw || !raw.trim()) {
    return { emails: [], invalid: [], tooMany: false };
  }
  const parts = raw
    .split(/[,;\s]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  const unique = Array.from(new Set(parts));
  const emails: string[] = [];
  const invalid: string[] = [];

  for (const item of unique) {
    if (isValidEmail(item)) {
      emails.push(item);
    } else {
      invalid.push(item);
    }
  }

  return {
    emails: emails.slice(0, maxEmails),
    invalid,
    tooMany: emails.length > maxEmails,
  };
}

export function getEmailProvider(): "resend" | "smtp" | null {
  if (process.env.RESEND_API_KEY?.trim()) {
    return "resend";
  }
  if (process.env.SMTP_USER?.trim() && process.env.SMTP_PASS?.trim()) {
    return "smtp";
  }
  return null;
}

export function isEmailConfigured(): boolean {
  return getEmailProvider() !== null;
}

export function getDefaultAlertRecipients(): string[] {
  const fromEnv = parseEmailList(process.env.ALERT_TO_EMAIL, MAX_ALERT_RECIPIENTS).emails;
  if (fromEnv.length > 0) return fromEnv;
  const fallback = parseEmailList(process.env.SMTP_USER, 1).emails;
  return fallback;
}

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export interface AlertRowLike {
  kind: "fx" | "gold";
  base_currency: string;
  target_currency: string;
  purity: string | null;
  direction: "above" | "below";
  target_value: number | string;
}

export function evaluateMarketAlert(
  alert: AlertRowLike,
  data: UnifiedRatesResponse,
): { currentValue: number; targetValue: number; triggered: boolean } {
  const targetValue = Number(alert.target_value);
  let currentValue = 0;

  if (alert.kind === "gold") {
    const purityKey: GoldPurityKey =
      alert.purity && alert.purity in data.metals.goldPerGramUsd
        ? (alert.purity as GoldPurityKey)
        : "k22";
    const targetUsdRate = data.rates[alert.target_currency];
    if (typeof targetUsdRate === "number" && targetUsdRate > 0) {
      currentValue = data.metals.goldPerGramUsd[purityKey] * targetUsdRate;
    }
  } else {
    const baseUsdRate = data.rates[alert.base_currency];
    const targetUsdRate = data.rates[alert.target_currency];
    if (
      typeof baseUsdRate === "number" &&
      typeof targetUsdRate === "number" &&
      baseUsdRate > 0 &&
      targetUsdRate > 0
    ) {
      currentValue = targetUsdRate / baseUsdRate;
    }
  }

  const triggered =
    Number.isFinite(currentValue) &&
    currentValue > 0 &&
    Number.isFinite(targetValue) &&
    targetValue > 0 &&
    (alert.direction === "above"
      ? currentValue >= targetValue
      : currentValue <= targetValue);

  return { currentValue, targetValue, triggered };
}

export async function sendAlertEmail(params: {
  to: string | string[];
  subject: string;
  html: string;
  text: string;
}): Promise<{ provider: "resend" | "smtp" }> {
  const provider = getEmailProvider();
  if (!provider) {
    throw new Error("Email provider is not configured (set SMTP_USER/SMTP_PASS or RESEND_API_KEY)");
  }

  const recipients = (Array.isArray(params.to) ? params.to : parseEmailList(params.to).emails)
    .map((e) => e.trim().toLowerCase())
    .filter((e) => isValidEmail(e));

  if (recipients.length === 0) {
    throw new Error("No valid recipient email addresses provided");
  }

  if (provider === "resend") {
    const apiKey = process.env.RESEND_API_KEY!.trim();
    const from =
      process.env.ALERT_FROM_EMAIL?.trim() ||
      "RatePulse Alerts <onboarding@resend.dev>";

    const res = await fetchWithTimeout(
      "https://api.resend.com/emails",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from,
          to: recipients,
          subject: params.subject,
          html: params.html,
          text: params.text,
        }),
      },
      10000,
    );

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`Resend API error ${res.status}: ${errText.slice(0, 200)}`);
    }

    return { provider: "resend" };
  }

  // SMTP transport (defaults to Gmail STARTTLS on smtp.gmail.com:587)
  const host = process.env.SMTP_HOST?.trim() || "smtp.gmail.com";
  const port = Number(process.env.SMTP_PORT || 587);
  const secure = port === 465;
  const user = process.env.SMTP_USER!.trim();
  const pass = process.env.SMTP_PASS!.trim();
  const from =
    process.env.ALERT_FROM_EMAIL?.trim() || `RatePulse Alerts <${user}>`;

  const transporter = nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 10000,
  });

  await transporter.sendMail({
    from,
    to: recipients.join(", "),
    subject: params.subject,
    text: params.text,
    html: params.html,
  });

  return { provider: "smtp" };
}

export interface StoredAlertRow {
  id: string;
  device_id: string;
  user_id?: string | null;
  kind: "fx" | "gold";
  base_currency: string;
  target_currency: string;
  purity: string | null;
  direction: "above" | "below";
  target_value: number | string;
  label: string | null;
  notify_email?: string | null;
  last_notified_at?: string | null;
  created_at: string;
}

const PURITY_LABELS: Record<string, string> = {
  k24: "24K Gold (99.9%)",
  k22: "22K Gold (91.6%)",
  k21: "21K Gold (87.5%)",
  k18: "18K Gold (75.0%)",
};

function formatAlertValue(kind: "fx" | "gold", value: number, targetCurrency: string): string {
  if (kind === "gold") {
    return `${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${targetCurrency}/g`;
  }
  const decimals = value >= 100 ? 2 : value >= 1 ? 4 : 6;
  return `${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: decimals })} ${targetCurrency}`;
}

export function buildAlertEmail(params: {
  alert: StoredAlertRow;
  currentValue: number;
  targetValue: number;
  updatedAt: string;
}) {
  const { alert, currentValue, targetValue, updatedAt } = params;
  const appUrl = (process.env.URL?.trim() || "https://ratepulse-fx.netlify.app").replace(/\/+$/, "");

  const title =
    alert.kind === "gold"
      ? `${PURITY_LABELS[alert.purity ?? "k22"] ?? "22K Gold"} (${alert.target_currency}/g)`
      : `${alert.base_currency} → ${alert.target_currency}`;

  const conditionText = alert.direction === "above" ? "rose above (≥)" : "dropped below (≤)";
  const conditionSymbol = alert.direction === "above" ? "≥" : "≤";
  const currentFormatted = formatAlertValue(alert.kind, currentValue, alert.target_currency);
  const targetFormatted = formatAlertValue(alert.kind, targetValue, alert.target_currency);

  const subject = `RatePulse Alert: ${title} hit ${currentFormatted}`;

  const noteLineText = alert.label ? `\nNote: ${alert.label}` : "";
  const text = [
    `Your RatePulse target alert was triggered!`,
    ``,
    `Asset / Pair: ${title}`,
    `Live Rate:    ${currentFormatted}`,
    `Your Target:  ${conditionSymbol} ${targetFormatted} (${conditionText})`,
    noteLineText,
    ``,
    `Checked at:   ${updatedAt} (UTC)`,
    `Open RatePulse: ${appUrl}`,
    ``,
    `This is a one-time notification — you won't receive repeat emails for this alert. Create a new target anytime in RatePulse → FX Rates → Target Rate Alerts.`,
  ]
    .filter((line) => line !== undefined)
    .join("\n");

  const safeTitle = escapeHtml(title);
  const safeCurrent = escapeHtml(currentFormatted);
  const safeTarget = escapeHtml(`${conditionSymbol} ${targetFormatted}`);
  const safeLabel = alert.label ? escapeHtml(alert.label) : "";
  const safeTime = escapeHtml(updatedAt);
  const safeUrl = escapeHtml(appUrl);

  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
    <div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;">
      <div style="background:#059669;color:#ffffff;padding:18px 24px;">
        <div style="font-size:12px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;opacity:0.9;">RatePulse Daily Target Alert</div>
        <div style="font-size:20px;font-weight:800;margin-top:4px;">${safeTitle}</div>
      </div>
      <div style="padding:24px;">
        <p style="margin:0 0 16px;font-size:14px;color:#334155;">
          Your alert condition was met: the live rate <strong>${escapeHtml(conditionText)}</strong> your target.
        </p>
        <table style="width:100%;border-collapse:collapse;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;">
          <tr>
            <td style="padding:12px 16px;font-size:12px;color:#64748b;border-bottom:1px solid #e2e8f0;">Live Rate</td>
            <td style="padding:12px 16px;font-size:16px;font-weight:800;color:#059669;text-align:right;border-bottom:1px solid #e2e8f0;">${safeCurrent}</td>
          </tr>
          <tr>
            <td style="padding:12px 16px;font-size:12px;color:#64748b;">Target Condition</td>
            <td style="padding:12px 16px;font-size:14px;font-weight:700;color:#0f172a;text-align:right;">${safeTarget}</td>
          </tr>
          ${
            safeLabel
              ? `<tr>
            <td style="padding:12px 16px;font-size:12px;color:#64748b;border-top:1px solid #e2e8f0;">Your Note</td>
            <td style="padding:12px 16px;font-size:13px;color:#334155;text-align:right;border-top:1px solid #e2e8f0;">${safeLabel}</td>
          </tr>`
              : ""
          }
        </table>
        <div style="margin-top:20px;text-align:center;">
          <a href="${safeUrl}" style="display:inline-block;padding:12px 22px;background:#059669;color:#ffffff;text-decoration:none;border-radius:10px;font-size:14px;font-weight:700;">Open RatePulse Live Board →</a>
        </div>
        <p style="margin:20px 0 0;font-size:11px;color:#64748b;line-height:1.5;">
          Checked at ${safeTime} UTC. One-time alert: this target is now marked completed so you will not receive duplicate emails.
        </p>
      </div>
    </div>
  </body>
</html>`;

  return { subject, html, text };
}

export async function processDueAlertEmails(params: {
  data: UnifiedRatesResponse;
  deviceId?: string;
  userId?: string;
}): Promise<{
  alertsChecked: number;
  alertsTriggered: number;
  emailsSent: number;
  emailErrors: number;
  errorMessages: string[];
}> {
  const { data, deviceId, userId } = params;
  let alertsChecked = 0;
  let alertsTriggered = 0;
  let emailsSent = 0;
  let emailErrors = 0;
  const errorMessages: string[] = [];

  const emailEnabled = isEmailConfigured();
  const defaultRecipients = getDefaultAlertRecipients();

  const query = userId
    ? `rate_alerts?user_id=eq.${encodeURIComponent(userId)}&select=*&order=created_at.desc&limit=50`
    : deviceId
      ? `rate_alerts?device_id=eq.${encodeURIComponent(deviceId)}&select=*&order=created_at.desc&limit=50`
      : "rate_alerts?select=*&order=created_at.desc&limit=500";

  const alerts = (await supabaseRest<StoredAlertRow[]>(query)) ?? [];
  alertsChecked = alerts.length;

  for (const alert of alerts) {
    // One-time notification: skip alerts that have already sent their email
    if (alert.last_notified_at) {
      continue;
    }

    const { currentValue, targetValue, triggered } = evaluateMarketAlert(alert, data);
    if (!triggered) continue;
    alertsTriggered += 1;

    if (!emailEnabled) continue;

    const alertRecipients = parseEmailList(alert.notify_email, MAX_ALERT_RECIPIENTS).emails;
    const recipients = alertRecipients.length > 0 ? alertRecipients : defaultRecipients;
    if (recipients.length === 0) continue;

    try {
      const email = buildAlertEmail({
        alert,
        currentValue,
        targetValue,
        updatedAt: data.updatedAt,
      });
      await sendAlertEmail({
        to: recipients,
        subject: email.subject,
        html: email.html,
        text: email.text,
      });
      emailsSent += 1;

      try {
        await supabaseRest(`rate_alerts?id=eq.${encodeURIComponent(alert.id)}`, {
          method: "PATCH",
          headers: { Prefer: "return=minimal" },
          body: JSON.stringify({ last_notified_at: data.updatedAt }),
        });
      } catch (patchErr) {
        console.warn(
          `[alerts] Could not update last_notified_at for alert ${alert.id}:`,
          patchErr instanceof Error ? patchErr.message : patchErr,
        );
      }
    } catch (mailErr) {
      emailErrors += 1;
      const errMsg = mailErr instanceof Error ? mailErr.message : String(mailErr);
      errorMessages.push(errMsg);
      console.error(`[alerts] Failed to email alert ${alert.id}:`, errMsg);
    }
  }

  return { alertsChecked, alertsTriggered, emailsSent, emailErrors, errorMessages };
}
