import { getCurrencyMeta } from "../data/currencies";
import type { GoldPurity, MetalUnit, RatesPayload } from "../types/rates";

export const TROY_OZ_GRAMS = 31.1034768;

export const UNIT_MULTIPLIERS: Record<MetalUnit, { label: string; shortLabel: string; grams: number }> = {
  "1g": { label: "1 Gram", shortLabel: "1g", grams: 1 },
  "8g": { label: "8g (1 Pavan)", shortLabel: "8g Pavan", grams: 8 },
  "10g": { label: "10 Grams", shortLabel: "10g", grams: 10 },
  "100g": { label: "100 Grams", shortLabel: "100g", grams: 100 },
  "1oz": { label: "1 Troy Oz", shortLabel: "1 oz", grams: TROY_OZ_GRAMS },
};

export const PURITY_INFO: Record<GoldPurity, { label: string; fineness: string; subtitle: string; factor: number }> = {
  k24: { label: "24K Gold", fineness: "99.9%", subtitle: "Pure Bullion / Coins", factor: 0.999 },
  k22: { label: "22K Gold", fineness: "91.6%", subtitle: "Standard Jewellery (IN/GCC)", factor: 0.9167 },
  k21: { label: "21K Gold", fineness: "87.5%", subtitle: "Gulf / Arabic Jewellery", factor: 0.875 },
  k18: { label: "18K Gold", fineness: "75.0%", subtitle: "Diamond & Studded", factor: 0.75 },
};

export function getCrossRate(
  rates: Record<string, number>,
  from: string,
  to: string,
): number {
  if (from === to) return 1;
  const fromUsd = from === "USD" ? 1 : rates[from];
  const toUsd = to === "USD" ? 1 : rates[to];
  if (!fromUsd || !toUsd || fromUsd <= 0 || toUsd <= 0) return 0;
  return toUsd / fromUsd;
}

export function getPairChange24h(
  data: RatesPayload | null,
  from: string,
  to: string,
): number | null {
  if (!data || from === to) return null;
  const directKey = `${from}_${to}`;
  if (typeof data.changes24h[directKey] === "number") {
    return data.changes24h[directKey];
  }
  if (from === "USD" && typeof data.changes24h[to] === "number") {
    return data.changes24h[to];
  }
  if (to === "USD" && typeof data.changes24h[from] === "number") {
    return Number((-data.changes24h[from]).toFixed(3));
  }
  // Approximate cross 24h change when both currencies have USD 24h deltas
  const fromDelta = from === "USD" ? 0 : data.changes24h[from];
  const toDelta = to === "USD" ? 0 : data.changes24h[to];
  if (typeof fromDelta === "number" && typeof toDelta === "number") {
    const ratio = (1 + toDelta / 100) / (1 + fromDelta / 100) - 1;
    return Number((ratio * 100).toFixed(3));
  }
  return null;
}

export function formatNumber(value: number, maxDecimals = 2, minDecimals = 2): string {
  if (!Number.isFinite(value)) return "—";
  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: minDecimals,
    maximumFractionDigits: maxDecimals,
  }).format(value);
}

export function formatMoney(value: number, currencyCode: string, decimals?: number): string {
  if (!Number.isFinite(value)) return "—";
  const meta = getCurrencyMeta(currencyCode);
  const autoDecimals =
    decimals !== undefined
      ? decimals
      : value >= 1000
        ? 2
        : value >= 1
          ? 2
          : 4;

  const formatted = formatNumber(value, autoDecimals, Math.min(2, autoDecimals));
  const useSpace = meta.symbol.length > 1 && !meta.symbol.endsWith("$");
  return useSpace ? `${meta.symbol} ${formatted}` : `${meta.symbol}${formatted}`;
}

export function formatRate(rate: number): string {
  if (!Number.isFinite(rate) || rate <= 0) return "—";
  if (rate >= 1000) return formatNumber(rate, 2, 2);
  if (rate >= 10) return formatNumber(rate, 4, 2);
  if (rate >= 1) return formatNumber(rate, 4, 4);
  if (rate >= 0.01) return formatNumber(rate, 5, 4);
  return formatNumber(rate, 6, 4);
}

export function formatRelativeTime(isoTimestamp: string, nowMs: number): string {
  const ts = Date.parse(isoTimestamp);
  if (!Number.isFinite(ts)) return "just now";
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 10) return "just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d ago`;
}

export function formatShortDate(isoDate: string): string {
  const parts = isoDate.split("-");
  if (parts.length !== 3) return isoDate;
  const dt = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2])));
  return dt.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

export function getGoldPriceInCurrency(
  data: RatesPayload,
  purity: GoldPurity,
  currencyCode: string,
  unit: MetalUnit = "1g",
): number {
  const usdToCur = currencyCode === "USD" ? 1 : data.rates[currencyCode] ?? 0;
  const perGramUsd = data.metals.goldPerGramUsd[purity];
  return perGramUsd * usdToCur * UNIT_MULTIPLIERS[unit].grams;
}

export function getSilverPriceInCurrency(
  data: RatesPayload,
  currencyCode: string,
  unit: MetalUnit = "1g",
): number {
  const usdToCur = currencyCode === "USD" ? 1 : data.rates[currencyCode] ?? 0;
  return data.metals.silverPerGramUsd * usdToCur * UNIT_MULTIPLIERS[unit].grams;
}

export function getOrCreateDeviceId(): string {
  const KEY = "rp_device_id_v1";
  try {
    const existing = localStorage.getItem(KEY);
    if (existing && /^[a-zA-Z0-9_-]{8,64}$/.test(existing)) {
      return existing;
    }
    const generated =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? `rp_${crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`
        : `rp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
    localStorage.setItem(KEY, generated);
    return generated;
  } catch {
    return "rp_local_fallback_device";
  }
}
