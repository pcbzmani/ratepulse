import type {
  DailyRemittancePayload,
  GoldPurity,
  HistoryDays,
  HistoryPoint,
  HistoryResponse,
  RateAlert,
  RatesPayload,
} from "../types/rates";
import { PURITY_INFO, TROY_OZ_GRAMS } from "./format";

const RATES_CACHE_KEY = "rp_last_rates_v1";
const ALERTS_CACHE_KEY = "rp_alerts_v1";
const REMITTANCE_CACHE_KEY = "rp_remittance_daily_v1";

const FIXED_USD_PEGS: Record<string, number> = {
  USD: 1,
  QAR: 3.64,
  AED: 3.6725,
  SAR: 3.75,
  BHD: 0.376,
  OMR: 0.3845,
};

const FRANKFURTER_SUPPORTED = new Set([
  "AUD", "BGN", "BRL", "CAD", "CHF", "CNY", "CZK", "DKK", "EUR", "GBP",
  "HKD", "HUF", "IDR", "ILS", "INR", "ISK", "JPY", "KRW", "MXN", "MYR",
  "NOK", "NZD", "PHP", "PLN", "RON", "SEK", "SGD", "THB", "TRY", "USD", "ZAR",
]);

export function readCachedRates(): RatesPayload | null {
  try {
    const raw = localStorage.getItem(RATES_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as RatesPayload;
    if (parsed && parsed.ok && parsed.rates && parsed.metals) {
      return { ...parsed, fromCache: true };
    }
    return null;
  } catch {
    return null;
  }
}

function saveCachedRates(payload: RatesPayload): void {
  try {
    const { fromCache: _ignored, ...clean } = payload;
    localStorage.setItem(RATES_CACHE_KEY, JSON.stringify(clean));
  } catch {
    // Ignore storage quota errors
  }
}

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 8000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Direct browser fallback used when running plain `npm run dev` without `netlify dev`.
 */
async function fetchRatesDirectFallback(): Promise<RatesPayload> {
  const [fxRes, xauRes, xagRes] = await Promise.all([
    fetchWithTimeout("https://open.er-api.com/v6/latest/USD", {}, 7000),
    fetchWithTimeout("https://api.gold-api.com/price/XAU", {}, 6000),
    fetchWithTimeout("https://api.gold-api.com/price/XAG", {}, 6000),
  ]);

  let rates: Record<string, number> | null = null;
  let fxSource = "open.er-api.com";

  if (fxRes.ok) {
    const fxJson = (await fxRes.json()) as { result?: string; rates?: Record<string, number> };
    if (fxJson.result === "success" && fxJson.rates) {
      rates = { ...fxJson.rates, USD: 1 };
    }
  }

  if (!rates) {
    fxSource = "frankfurter.dev";
    const fb = await fetchWithTimeout("https://api.frankfurter.dev/v1/latest?base=USD", {}, 7000);
    if (!fb.ok) throw new Error("Unable to load live FX rates");
    const fbJson = (await fb.json()) as { rates?: Record<string, number> };
    rates = { ...FIXED_USD_PEGS, ...(fbJson.rates ?? {}), USD: 1 };
  }

  let goldUsdOz = 0;
  let silverUsdOz = 0;
  if (xauRes.ok) {
    const j = (await xauRes.json()) as { price?: number };
    if (typeof j.price === "number" && j.price > 0) goldUsdOz = j.price;
  }
  if (xagRes.ok) {
    const j = (await xagRes.json()) as { price?: number };
    if (typeof j.price === "number" && j.price > 0) silverUsdOz = j.price;
  }

  if (!goldUsdOz || !silverUsdOz) {
    throw new Error("Unable to load live Gold/Silver spot prices");
  }

  const goldPureGram = goldUsdOz / TROY_OZ_GRAMS;
  const payload: RatesPayload = {
    ok: true,
    updatedAt: new Date().toISOString(),
    fxSource,
    metalSource: "gold-api.com",
    base: "USD",
    rates,
    changes24h: {},
    metals: {
      goldUsdOz: Number(goldUsdOz.toFixed(2)),
      silverUsdOz: Number(silverUsdOz.toFixed(3)),
      goldChangePct: null,
      silverChangePct: null,
      goldPerGramUsd: {
        k24: Number((goldPureGram * PURITY_INFO.k24.factor).toFixed(4)),
        k22: Number((goldPureGram * PURITY_INFO.k22.factor).toFixed(4)),
        k21: Number((goldPureGram * PURITY_INFO.k21.factor).toFixed(4)),
        k18: Number((goldPureGram * PURITY_INFO.k18.factor).toFixed(4)),
      },
      silverPerGramUsd: Number(((silverUsdOz / TROY_OZ_GRAMS) * 0.999).toFixed(4)),
    },
    supabaseConnected: false,
  };

  return payload;
}

export async function fetchLiveRates(): Promise<RatesPayload> {
  // 1. Primary: Netlify Function (/api/rates) with Durable CDN Cache
  try {
    const res = await fetchWithTimeout("/api/rates", { headers: { Accept: "application/json" } }, 9000);
    const contentType = res.headers.get("content-type") ?? "";
    if (res.ok && contentType.includes("application/json")) {
      const json = (await res.json()) as RatesPayload;
      if (json && json.ok && json.rates && json.metals) {
        saveCachedRates(json);
        return json;
      }
    }
  } catch {
    // Fall through to direct browser fallback (local Vite dev or transient error)
  }

  // 2. Fallback: Direct browser fetch to free upstream APIs
  try {
    const direct = await fetchRatesDirectFallback();
    saveCachedRates(direct);
    return direct;
  } catch (err) {
    const cached = readCachedRates();
    if (cached) {
      return cached;
    }
    throw err instanceof Error ? err : new Error("Failed to fetch live rates");
  }
}

function formatDateOffset(daysAgo: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - daysAgo);
  return d.toISOString().slice(0, 10);
}

async function fetchFxHistoryDirectFallback(
  base: string,
  target: string,
  days: HistoryDays,
): Promise<HistoryResponse> {
  if (base === target) {
    return {
      ok: true,
      type: "fx",
      base,
      target,
      days,
      source: "identity",
      points: [
        { date: formatDateOffset(days), value: 1 },
        { date: formatDateOffset(0), value: 1 },
      ],
    };
  }

  const baseOk = FRANKFURTER_SUPPORTED.has(base) || base in FIXED_USD_PEGS;
  const targetOk = FRANKFURTER_SUPPORTED.has(target) || target in FIXED_USD_PEGS;
  if (!baseOk || !targetOk) {
    throw new Error(`Historical series for ${base}/${target} requires Netlify Functions API`);
  }

  const needed = [base, target].filter((c) => c !== "USD" && FRANKFURTER_SUPPORTED.has(c));
  if (needed.length === 0) {
    const ratio = Number(((FIXED_USD_PEGS[target] ?? 1) / (FIXED_USD_PEGS[base] ?? 1)).toFixed(6));
    return {
      ok: true,
      type: "fx",
      base,
      target,
      days,
      source: "usd-peg",
      points: [
        { date: formatDateOffset(days), value: ratio },
        { date: formatDateOffset(Math.floor(days / 2)), value: ratio },
        { date: formatDateOffset(0), value: ratio },
      ],
    };
  }

  const start = formatDateOffset(days + 5);
  const end = formatDateOffset(0);
  const url = `https://api.frankfurter.dev/v1/${start}..${end}?base=USD&symbols=${encodeURIComponent(needed.join(","))}`;
  const res = await fetchWithTimeout(url, {}, 7000);
  if (!res.ok) throw new Error("Failed to load FX history");
  const json = (await res.json()) as { rates?: Record<string, Record<string, number>> };
  const points: HistoryPoint[] = [];

  for (const [date, dayRates] of Object.entries(json.rates ?? {})) {
    const baseUsd = base === "USD" ? 1 : dayRates[base] ?? FIXED_USD_PEGS[base];
    const targetUsd = target === "USD" ? 1 : dayRates[target] ?? FIXED_USD_PEGS[target];
    if (baseUsd && targetUsd) {
      points.push({ date, value: Number((targetUsd / baseUsd).toFixed(6)) });
    }
  }
  points.sort((a, b) => a.date.localeCompare(b.date));
  const cutoff = formatDateOffset(days + 2);
  const trimmed = points.filter((p) => p.date >= cutoff);

  return {
    ok: true,
    type: "fx",
    base,
    target,
    days,
    source: "frankfurter.dev",
    points: trimmed.length >= 2 ? trimmed : points,
  };
}

export async function fetchRateHistory(params: {
  type: "fx" | "gold";
  base: string;
  target: string;
  days: HistoryDays;
  purity?: GoldPurity;
}): Promise<HistoryResponse> {
  const qs = new URLSearchParams({
    type: params.type,
    base: params.base,
    target: params.target,
    days: String(params.days),
  });
  if (params.purity) qs.set("purity", params.purity);

  try {
    const res = await fetchWithTimeout(`/api/history?${qs.toString()}`, { headers: { Accept: "application/json" } }, 9000);
    const contentType = res.headers.get("content-type") ?? "";
    if (res.ok && contentType.includes("application/json")) {
      const json = (await res.json()) as HistoryResponse;
      if (json && json.ok && Array.isArray(json.points)) {
        return json;
      }
    }
  } catch {
    // Fall through to browser fallback
  }

  if (params.type === "fx") {
    return fetchFxHistoryDirectFallback(params.base, params.target, params.days);
  }

  throw new Error("Gold historical chart requires Netlify Functions (/api/history)");
}

// ---------------------------------------------------------------------------
// Target Alerts Storage (localStorage + automatic /api/alerts Supabase sync)
// ---------------------------------------------------------------------------

export function readLocalAlerts(): RateAlert[] {
  try {
    const raw = localStorage.getItem(ALERTS_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as RateAlert[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLocalAlerts(alerts: RateAlert[]): void {
  try {
    localStorage.setItem(ALERTS_CACHE_KEY, JSON.stringify(alerts));
  } catch {
    // Ignore
  }
}

import type { PublicAuthConfig } from "./supabaseAuth";

export interface AlertsLoadResult {
  alerts: RateAlert[];
  mode: "supabase" | "local" | "auth_required";
  emailConfigured: boolean;
  defaultEmailSet: boolean;
  authConfig: PublicAuthConfig;
  authRequired: boolean;
  canAddExtraEmails: boolean;
}

function buildAuthHeaders(accessToken?: string): Record<string, string> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }
  return headers;
}

export async function loadAlerts(
  deviceId: string,
  accessToken?: string,
): Promise<AlertsLoadResult> {
  const local = readLocalAlerts();
  try {
    const res = await fetchWithTimeout(
      `/api/alerts?deviceId=${encodeURIComponent(deviceId)}`,
      { headers: buildAuthHeaders(accessToken) },
      6000,
    );
    const ct = res.headers.get("content-type") ?? "";
    if (res.ok && ct.includes("application/json")) {
      const json = (await res.json()) as {
        ok?: boolean;
        mode?: "supabase" | "local" | "auth_required";
        authRequired?: boolean;
        alerts?: RateAlert[];
        emailConfigured?: boolean;
        defaultEmailSet?: boolean;
        authConfig?: PublicAuthConfig;
        canAddExtraEmails?: boolean;
      };
      const authConfig: PublicAuthConfig = json.authConfig ?? { enabled: false };
      if (json.ok && json.mode === "auth_required") {
        return {
          alerts: [],
          mode: "auth_required",
          emailConfigured: Boolean(json.emailConfigured),
          defaultEmailSet: Boolean(json.defaultEmailSet),
          authConfig,
          authRequired: true,
          canAddExtraEmails: false,
        };
      }
      if (json.ok && json.mode === "supabase" && Array.isArray(json.alerts)) {
        saveLocalAlerts(json.alerts);
        return {
          alerts: json.alerts,
          mode: "supabase",
          emailConfigured: Boolean(json.emailConfigured),
          defaultEmailSet: Boolean(json.defaultEmailSet),
          authConfig,
          authRequired: false,
          canAddExtraEmails: Boolean(json.canAddExtraEmails),
        };
      }
    }
  } catch {
    // Graceful local fallback
  }
  return {
    alerts: local,
    mode: "local",
    emailConfigured: false,
    defaultEmailSet: false,
    authConfig: { enabled: false },
    authRequired: false,
    canAddExtraEmails: false,
  };
}

export async function createAlert(
  input: Omit<RateAlert, "id" | "createdAt" | "lastNotifiedAt">,
  accessToken?: string,
): Promise<{
  alert: RateAlert;
  mode: "supabase" | "local";
  emailConfigured: boolean;
  defaultEmailSet: boolean;
  canAddExtraEmails: boolean;
}> {
  try {
    const res = await fetchWithTimeout(
      "/api/alerts",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", ...buildAuthHeaders(accessToken) },
        body: JSON.stringify(input),
      },
      6000,
    );
    const ct = res.headers.get("content-type") ?? "";
    if (ct.includes("application/json")) {
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        mode?: "supabase" | "local";
        alert?: RateAlert;
        emailConfigured?: boolean;
        defaultEmailSet?: boolean;
        canAddExtraEmails?: boolean;
      };
      if (!res.ok && res.status >= 400 && res.status < 500 && json.error) {
        throw new Error(json.error);
      }
      if (res.ok && json.ok && json.alert) {
        return {
          alert: json.alert,
          mode: json.mode === "supabase" ? "supabase" : "local",
          emailConfigured: Boolean(json.emailConfigured),
          defaultEmailSet: Boolean(json.defaultEmailSet),
          canAddExtraEmails: Boolean(json.canAddExtraEmails),
        };
      }
    }
  } catch (err) {
    if (err instanceof Error && !err.message.includes("fetch") && err.name !== "AbortError") {
      throw err;
    }
    // Local fallback when running offline / plain Vite dev
  }

  return {
    mode: "local",
    emailConfigured: false,
    defaultEmailSet: false,
    canAddExtraEmails: false,
    alert: {
      ...input,
      id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      createdAt: new Date().toISOString(),
    },
  };
}

export async function removeAlert(
  id: string,
  deviceId: string,
  accessToken?: string,
): Promise<void> {
  if (id.startsWith("local-")) return;
  try {
    await fetchWithTimeout(
      `/api/alerts?id=${encodeURIComponent(id)}&deviceId=${encodeURIComponent(deviceId)}`,
      { method: "DELETE", headers: buildAuthHeaders(accessToken) },
      6000,
    );
  } catch {
    // Local delete already handled by caller
  }
}

export async function checkAndSendAlertEmails(
  deviceId: string,
  accessToken?: string,
): Promise<{
  ok: boolean;
  emailsSent: number;
  alertsTriggered: number;
  error?: string;
  alerts?: RateAlert[];
}> {
  const res = await fetchWithTimeout(
    "/api/alerts",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", ...buildAuthHeaders(accessToken) },
      body: JSON.stringify({ action: "check", deviceId }),
    },
    15000,
  );
  const ct = res.headers.get("content-type") ?? "";
  if (!ct.includes("application/json")) {
    throw new Error(`Unexpected response (${res.status})`);
  }
  const json = (await res.json()) as {
    ok?: boolean;
    emailsSent?: number;
    alertsTriggered?: number;
    error?: string;
    alerts?: RateAlert[];
  };
  if (Array.isArray(json.alerts)) {
    saveLocalAlerts(json.alerts);
  }
  return {
    ok: Boolean(json.ok),
    emailsSent: json.emailsSent ?? 0,
    alertsTriggered: json.alertsTriggered ?? 0,
    error: json.error,
    alerts: json.alerts,
  };
}

// ---------------------------------------------------------------------------
// Daily Qatar Remittance / Exchange House Rates (once-daily cached)
// ---------------------------------------------------------------------------

function getTodayQatarDate(): string {
  const dohaMs = Date.now() + 3 * 60 * 60 * 1000;
  return new Date(dohaMs).toISOString().slice(0, 10);
}

export function readCachedRemittance(): DailyRemittancePayload | null {
  try {
    const raw = localStorage.getItem(REMITTANCE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DailyRemittancePayload;
    if (parsed && parsed.ok && Array.isArray(parsed.providers)) {
      return { ...parsed, fromCache: true };
    }
    return null;
  } catch {
    return null;
  }
}

function saveCachedRemittance(payload: DailyRemittancePayload): void {
  try {
    const { fromCache: _ignored, ...clean } = payload;
    localStorage.setItem(REMITTANCE_CACHE_KEY, JSON.stringify(clean));
  } catch {
    // Ignore storage quota errors
  }
}

export async function fetchDailyRemittanceRates(): Promise<DailyRemittancePayload | null> {
  const cached = readCachedRemittance();
  const todayDoha = getTodayQatarDate();

  // Already fetched today's daily snapshot on this device — avoid unnecessary calls
  if (
    cached &&
    cached.capturedDate === todayDoha &&
    cached.providers.some((p) => p.ok)
  ) {
    return cached;
  }

  try {
    const res = await fetchWithTimeout(
      "/api/remittance",
      { headers: { Accept: "application/json" } },
      12000,
    );
    const ct = res.headers.get("content-type") ?? "";
    if (res.ok && ct.includes("application/json")) {
      const json = (await res.json()) as DailyRemittancePayload;
      if (json && json.ok && Array.isArray(json.providers) && json.providers.some((p) => p.ok)) {
        saveCachedRemittance(json);
        return json;
      }
    }
  } catch {
    // Graceful fallback to last cached daily snapshot if available
  }

  return cached;
}
