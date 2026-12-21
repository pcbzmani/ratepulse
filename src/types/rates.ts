export type TabId = "converter" | "gold" | "board";

export type GoldPurity = "k24" | "k22" | "k21" | "k18";

export type MetalUnit = "1g" | "8g" | "10g" | "100g" | "1oz";

export type HistoryDays = 7 | 30 | 90;

export interface MetalsSnapshot {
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

export interface RatesPayload {
  ok: true;
  updatedAt: string;
  fxSource: string;
  metalSource: string;
  base: "USD";
  rates: Record<string, number>;
  changes24h: Record<string, number>;
  metals: MetalsSnapshot;
  supabaseConnected: boolean;
  /** True when loaded from localStorage cache before/instead of live refresh */
  fromCache?: boolean;
}

export interface HistoryPoint {
  date: string;
  value: number;
}

export interface HistoryResponse {
  ok: true;
  type: "fx" | "gold";
  base: string;
  target: string;
  purity?: GoldPurity;
  days: HistoryDays;
  source: string;
  points: HistoryPoint[];
}

export interface RateAlert {
  id: string;
  deviceId: string;
  kind: "fx" | "gold";
  baseCurrency: string;
  targetCurrency: string;
  purity?: GoldPurity;
  direction: "above" | "below";
  targetValue: number;
  label?: string;
  notifyEmail?: string;
  lastNotifiedAt?: string;
  createdAt: string;
}

export interface CurrencyMeta {
  code: string;
  name: string;
  symbol: string;
  flag: string;
}
