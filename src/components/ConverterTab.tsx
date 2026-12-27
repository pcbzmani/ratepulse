import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeftRight,
  Building2,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Plus,
  TrendingDown,
  TrendingUp,
  X,
} from "lucide-react";
import { DEFAULT_WATCHLIST, getCurrencyMeta } from "../data/currencies";
import {
  formatMoney,
  formatNumber,
  formatRate,
  getCrossRate,
  getPairChange24h,
} from "../lib/format";
import type { RatesPayload } from "../types/rates";
import { CurrencySelect } from "./CurrencySelect";
import { RemittanceRatesCard } from "./RemittanceRatesCard";
import { TrendChart } from "./TrendChart";

interface ConverterTabProps {
  data: RatesPayload;
  sortedCodes: string[];
  fromCurrency: string;
  toCurrency: string;
  onChangeFrom: (code: string) => void;
  onChangeTo: (code: string) => void;
  onSwap: () => void;
}

const QUICK_AMOUNTS = [100, 500, 1000, 5000, 10000];
const MARGIN_PRESETS = [0, 0.5, 1, 1.5, 2, 3];
const WATCHLIST_KEY = "rp_watchlist_v1";

function loadWatchlist(): string[] {
  try {
    const raw = localStorage.getItem(WATCHLIST_KEY);
    if (!raw) return DEFAULT_WATCHLIST;
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.filter((c): c is string => typeof c === "string" && /^[A-Z]{3}$/.test(c));
    }
    return DEFAULT_WATCHLIST;
  } catch {
    return DEFAULT_WATCHLIST;
  }
}

export function ConverterTab({
  data,
  sortedCodes,
  fromCurrency,
  toCurrency,
  onChangeFrom,
  onChangeTo,
  onSwap,
}: ConverterTabProps) {
  const [amountInput, setAmountInput] = useState<string>("1000");
  const [copied, setCopied] = useState(false);
  const [watchlist, setWatchlist] = useState<string[]>(loadWatchlist);

  // Remittance / Bank Spread Simulator state
  const [spreadOpen, setSpreadOpen] = useState(false);
  const [spreadPct, setSpreadPct] = useState<number>(1.0);
  const [flatFee, setFlatFee] = useState<string>("15");

  useEffect(() => {
    try {
      localStorage.setItem(WATCHLIST_KEY, JSON.stringify(watchlist));
    } catch {
      // Ignore storage errors
    }
  }, [watchlist]);

  const numericAmount = useMemo(() => {
    const cleaned = amountInput.replace(/,/g, "").trim();
    const val = Number(cleaned);
    return Number.isFinite(val) && val >= 0 ? val : 0;
  }, [amountInput]);

  const rate = getCrossRate(data.rates, fromCurrency, toCurrency);
  const inverseRate = rate > 0 ? 1 / rate : 0;
  const converted = numericAmount * rate;
  const change24h = getPairChange24h(data, fromCurrency, toCurrency);

  const fromMeta = getCurrencyMeta(fromCurrency);
  const toMeta = getCurrencyMeta(toCurrency);

  const handleCopy = async () => {
    const text = `${formatNumber(numericAmount, 2, 0)} ${fromCurrency} = ${formatNumber(converted, 2, 2)} ${toCurrency} (1 ${fromCurrency} = ${formatRate(rate)} ${toCurrency} · RatePulse)`;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const addWatchlistCurrency = (code: string) => {
    if (!watchlist.includes(code)) {
      setWatchlist((prev) => [...prev, code]);
    }
  };

  const removeWatchlistCurrency = (code: string) => {
    setWatchlist((prev) => prev.filter((c) => c !== code));
  };

  // Remittance Spread Math
  const feeNumeric = useMemo(() => {
    const n = Number(flatFee);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  }, [flatFee]);

  const sendableAfterFee = Math.max(0, numericAmount - feeNumeric);
  const providerRate = rate * (1 - spreadPct / 100);
  const landedAmount = sendableAfterFee * providerRate;
  const midMarketAmount = numericAmount * rate;
  const totalCostTarget = Math.max(0, midMarketAmount - landedAmount);
  const effectiveRate = numericAmount > 0 ? landedAmount / numericAmount : 0;

  return (
    <div className="space-y-5">
      {/* Hero Converter Card */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              Currency Converter
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Live mid-market rates across {Object.keys(data.rates).length} currencies
            </p>
          </div>
          {change24h !== null && (
            <span
              className={`inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-full tabular-nums ${
                change24h >= 0
                  ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400"
                  : "bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-400"
              }`}
            >
              {change24h >= 0 ? (
                <TrendingUp className="w-3.5 h-3.5" />
              ) : (
                <TrendingDown className="w-3.5 h-3.5" />
              )}
              24h {change24h >= 0 ? "+" : ""}
              {change24h.toFixed(2)}%
            </span>
          )}
        </div>

        {/* Amount Input */}
        <div className="mb-3">
          <label
            htmlFor="rp-amount-input"
            className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5"
          >
            Amount ({fromCurrency})
          </label>
          <div className="relative">
            <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-base font-semibold text-slate-400 dark:text-slate-500 pointer-events-none">
              {fromMeta.symbol}
            </span>
            <input
              id="rp-amount-input"
              type="text"
              inputMode="decimal"
              value={amountInput}
              onChange={(e) => {
                const raw = e.target.value.replace(/[^0-9.,]/g, "");
                setAmountInput(raw);
              }}
              placeholder="1000"
              className="w-full min-h-[54px] pl-12 pr-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60 text-2xl font-bold text-slate-900 dark:text-white tabular-nums focus:outline-none focus:border-emerald-500 focus:bg-white dark:focus:bg-slate-800"
            />
          </div>

          {/* Quick Amount Chips */}
          <div className="flex flex-wrap gap-2 mt-2.5">
            {QUICK_AMOUNTS.map((amt) => {
              const active = numericAmount === amt;
              return (
                <button
                  key={amt}
                  type="button"
                  onClick={() => setAmountInput(String(amt))}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold tabular-nums transition-colors ${
                    active
                      ? "bg-emerald-600 text-white"
                      : "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
                  }`}
                >
                  {amt.toLocaleString("en-US")}
                </button>
              );
            })}
          </div>
        </div>

        {/* From / Swap / To Row */}
        <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr] gap-2.5 items-end mt-4">
          <div>
            <span className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
              From
            </span>
            <CurrencySelect
              value={fromCurrency}
              codes={sortedCodes}
              onChange={onChangeFrom}
              label="From Currency"
            />
          </div>

          <button
            type="button"
            onClick={onSwap}
            aria-label="Swap currencies"
            title="Swap currencies"
            className="mx-auto sm:mx-0 inline-flex items-center justify-center w-12 h-12 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:border-emerald-500 hover:text-emerald-600 dark:hover:text-emerald-400 text-slate-600 dark:text-slate-300 transition-colors"
          >
            <ArrowLeftRight className="w-5 h-5" />
          </button>

          <div>
            <span className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
              To
            </span>
            <CurrencySelect
              value={toCurrency}
              codes={sortedCodes}
              onChange={onChangeTo}
              label="To Currency"
            />
          </div>
        </div>

        {/* Live Converted Output Banner */}
        <div className="mt-5 rounded-2xl border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs font-medium text-emerald-800/80 dark:text-emerald-300/80 tabular-nums">
                {formatNumber(numericAmount, 2, 0)} {fromMeta.name} =
              </div>
              <div className="text-3xl sm:text-4xl font-extrabold text-slate-900 dark:text-white tracking-tight tabular-nums mt-1 break-words">
                {formatMoney(converted, toCurrency, converted >= 100 ? 2 : 4)}{" "}
                <span className="text-lg sm:text-xl font-bold text-emerald-700 dark:text-emerald-400">
                  {toCurrency}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-2.5 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                <span className="font-semibold">
                  1 {fromCurrency} = {formatRate(rate)} {toCurrency}
                </span>
                <span className="text-slate-400 dark:text-slate-500">•</span>
                <span>
                  1 {toCurrency} = {formatRate(inverseRate)} {fromCurrency}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-white dark:bg-slate-900 text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/60 transition-colors shrink-0"
            >
              {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              {copied ? "Copied!" : "Copy Result"}
            </button>
          </div>
        </div>
      </section>

      {/* Multi-Currency Watchlist */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              Multi-Currency Watchlist
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {formatNumber(numericAmount, 2, 0)} {fromCurrency} converted across your pinned currencies
            </p>
          </div>

          <CurrencySelect
            value={toCurrency}
            codes={sortedCodes}
            excludeCodes={watchlist}
            onChange={addWatchlistCurrency}
            label="Add Currency to Watchlist"
            compact
            buttonLabel="+ Add Currency"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {watchlist.map((code) => {
            const meta = getCurrencyMeta(code);
            const r = getCrossRate(data.rates, fromCurrency, code);
            const val = numericAmount * r;
            const isTarget = code === toCurrency;
            return (
              <div
                key={code}
                className={`group flex items-center justify-between gap-2 rounded-xl border p-3 transition-colors ${
                  isTarget
                    ? "border-emerald-300 dark:border-emerald-700 bg-emerald-50/50 dark:bg-emerald-950/25"
                    : "border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40 hover:border-slate-300 dark:hover:border-slate-700"
                }`}
              >
                <button
                  type="button"
                  onClick={() => onChangeTo(code)}
                  className="flex items-center gap-3 min-w-0 flex-1 text-left"
                >
                  <span className="text-2xl leading-none shrink-0" aria-hidden="true">
                    {meta.flag}
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-semibold text-sm text-slate-900 dark:text-white">
                        {code}
                      </span>
                      <span className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {meta.name}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                      1 {fromCurrency} = {formatRate(r)} {code}
                    </div>
                  </div>
                </button>

                <div className="flex items-center gap-2 shrink-0">
                  <div className="text-right tabular-nums">
                    <div className="text-sm font-bold text-slate-900 dark:text-white">
                      {formatMoney(val, code, val >= 100 ? 2 : 4)}
                    </div>
                  </div>
                  {watchlist.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeWatchlistCurrency(code)}
                      aria-label={`Remove ${code} from watchlist`}
                      className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {watchlist.length < 4 && (
          <button
            type="button"
            onClick={() => setWatchlist(DEFAULT_WATCHLIST)}
            className="mt-3 inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
          >
            <Plus className="w-3.5 h-3.5" /> Restore default Gulf & Major currencies
          </button>
        )}
      </section>

      {/* Daily Crawled Qatar Exchange House Remittance Rates */}
      <RemittanceRatesCard
        data={data}
        fromCurrency={fromCurrency}
        toCurrency={toCurrency}
        amount={numericAmount}
        onApplySpread={(nextSpread) => {
          setSpreadPct(nextSpread);
          setSpreadOpen(true);
        }}
      />

      {/* Collapsible Remittance / Bank Spread Simulator */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <button
          type="button"
          onClick={() => setSpreadOpen((prev) => !prev)}
          className="w-full flex items-center justify-between gap-3 px-4 sm:px-5 py-4 min-h-[56px] text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
          aria-expanded={spreadOpen}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 flex items-center justify-center shrink-0">
              <Building2 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white">
                Remittance & Bank Spread Simulator
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                Estimate real landed {toCurrency} after exchange-house margin & transfer fee
              </div>
            </div>
          </div>
          {spreadOpen ? (
            <ChevronUp className="w-5 h-5 text-slate-400 shrink-0" />
          ) : (
            <ChevronDown className="w-5 h-5 text-slate-400 shrink-0" />
          )}
        </button>

        {spreadOpen && (
          <div className="px-4 sm:px-5 pb-5 pt-1 border-t border-slate-100 dark:border-slate-800 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                    Exchange Margin / Spread (%)
                  </label>
                  <span className="text-xs font-bold text-slate-900 dark:text-white tabular-nums">
                    {spreadPct.toFixed(2)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={3}
                  step={0.1}
                  value={spreadPct}
                  onChange={(e) => setSpreadPct(Number(e.target.value))}
                  className="w-full accent-emerald-600"
                />
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {MARGIN_PRESETS.map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setSpreadPct(p)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold tabular-nums ${
                        Math.abs(spreadPct - p) < 0.01
                          ? "bg-emerald-600 text-white"
                          : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                      }`}
                    >
                      {p}%
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label
                  htmlFor="rp-transfer-fee"
                  className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5"
                >
                  Flat Transfer Fee ({fromCurrency})
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-400">
                    {fromMeta.symbol}
                  </span>
                  <input
                    id="rp-transfer-fee"
                    type="number"
                    min="0"
                    step="1"
                    value={flatFee}
                    onChange={(e) => setFlatFee(e.target.value)}
                    className="w-full min-h-[44px] pl-10 pr-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm font-semibold text-slate-900 dark:text-white tabular-nums focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div className="flex gap-1.5 mt-2">
                  {[0, 10, 15, 25].map((fee) => (
                    <button
                      key={fee}
                      type="button"
                      onClick={() => setFlatFee(String(fee))}
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold tabular-nums ${
                        feeNumeric === fee
                          ? "bg-emerald-600 text-white"
                          : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                      }`}
                    >
                      {fee} {fromCurrency}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-900/50 p-3.5">
                <div className="text-xs font-medium text-emerald-800 dark:text-emerald-300">
                  Estimated Landed Amount
                </div>
                <div className="text-xl font-extrabold text-slate-900 dark:text-white tabular-nums mt-1">
                  {formatMoney(landedAmount, toCurrency, 2)}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                  Mid-market: {formatMoney(midMarketAmount, toCurrency, 2)}
                </div>
              </div>

              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/70 p-3.5">
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Effective Landed Rate
                </div>
                <div className="text-xl font-bold text-slate-900 dark:text-white tabular-nums mt-1">
                  {formatRate(effectiveRate)} {toCurrency}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                  Offered FX: {formatRate(providerRate)} {toCurrency}
                </div>
              </div>

              <div className="rounded-xl bg-rose-50/70 dark:bg-rose-950/25 border border-rose-200/70 dark:border-rose-900/50 p-3.5">
                <div className="text-xs font-medium text-rose-700 dark:text-rose-300">
                  Total Cost vs Mid-Market
                </div>
                <div className="text-xl font-bold text-rose-700 dark:text-rose-400 tabular-nums mt-1">
                  -{formatMoney(totalCostTarget, toCurrency, 2)}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                  {midMarketAmount > 0
                    ? `${((totalCostTarget / midMarketAmount) * 100).toFixed(2)}% total cost`
                    : "0.00% total cost"}
                </div>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Live FX Trend Chart */}
      <TrendChart
        type="fx"
        base={fromCurrency}
        target={toCurrency}
        title={`${fromCurrency} → ${toCurrency} Exchange Rate Trend`}
        subtitle={`1 ${fromMeta.name} in ${toMeta.name} (${toCurrency})`}
        accent="emerald"
      />
    </div>
  );
}
