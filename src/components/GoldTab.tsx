import { useMemo, useState } from "react";
import { Calculator, Coins, TrendingDown, TrendingUp } from "lucide-react";
import { getCurrencyMeta } from "../data/currencies";
import {
  formatMoney,
  formatNumber,
  getCrossRate,
  getGoldPriceInCurrency,
  getSilverPriceInCurrency,
  PURITY_INFO,
  UNIT_MULTIPLIERS,
} from "../lib/format";
import type { GoldPurity, MetalUnit, RatesPayload } from "../types/rates";
import { CurrencySelect } from "./CurrencySelect";
import { TrendChart } from "./TrendChart";

interface GoldTabProps {
  data: RatesPayload;
  sortedCodes: string[];
}

const QUICK_CURRENCIES = ["INR", "QAR", "AED", "USD"];
const UNIT_LIST: MetalUnit[] = ["1g", "8g", "10g", "100g", "1oz"];
const PURITY_LIST: GoldPurity[] = ["k24", "k22", "k21", "k18"];
const WEIGHT_CHIPS = [4, 8, 10, 20, 50];

export function GoldTab({ data, sortedCodes }: GoldTabProps) {
  const [currency, setCurrency] = useState<string>("INR");
  const [unit, setUnit] = useState<MetalUnit>("1g");
  const [chartPurity, setChartPurity] = useState<GoldPurity>("k22");

  // Jewellery Bill Calculator state
  const [weightInput, setWeightInput] = useState<string>("8");
  const [calcPurity, setCalcPurity] = useState<GoldPurity>("k22");
  const [makingPct, setMakingPct] = useState<string>("8");
  const [taxPct, setTaxPct] = useState<string>("3");

  const meta = getCurrencyMeta(currency);
  const goldDelta = data.metals.goldChangePct;
  const silverDelta = data.metals.silverChangePct;

  const bill = useMemo(() => {
    const grams = Math.max(0, Number(weightInput) || 0);
    const making = Math.max(0, Number(makingPct) || 0);
    const tax = Math.max(0, Number(taxPct) || 0);
    const ratePerGram = getGoldPriceInCurrency(data, calcPurity, currency, "1g");
    const metalValue = grams * ratePerGram;
    const makingValue = metalValue * (making / 100);
    const subtotal = metalValue + makingValue;
    const taxValue = subtotal * (tax / 100);
    const grandTotal = subtotal + taxValue;
    const grandTotalQar =
      currency === "QAR" ? grandTotal : grandTotal * getCrossRate(data.rates, currency, "QAR");
    const grandTotalInr =
      currency === "INR" ? grandTotal : grandTotal * getCrossRate(data.rates, currency, "INR");
    return {
      grams,
      ratePerGram,
      metalValue,
      makingValue,
      taxValue,
      grandTotal,
      grandTotalQar,
      grandTotalInr,
      making,
      tax,
    };
  }, [data, weightInput, calcPurity, makingPct, taxPct, currency]);

  const handleCurrencyPick = (code: string) => {
    setCurrency(code);
    // Helpful default tax presets when switching between India & Qatar/Gulf
    if (code === "INR") setTaxPct("3");
    else if (code === "QAR") setTaxPct("0");
    else if (code === "AED") setTaxPct("5");
  };

  return (
    <div className="space-y-5">
      {/* Controls & Spot Header */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Coins className="w-5 h-5 text-amber-600 dark:text-amber-400" />
              Live Gold & Silver Rates
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
              Intl. Spot: Gold{" "}
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                ${formatNumber(data.metals.goldUsdOz, 2, 2)}/oz
              </span>{" "}
              • Silver{" "}
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                ${formatNumber(data.metals.silverUsdOz, 2, 2)}/oz
              </span>
            </p>
          </div>

          {goldDelta !== null && (
            <span
              className={`inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-full tabular-nums ${
                goldDelta >= 0
                  ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400"
                  : "bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-400"
              }`}
            >
              {goldDelta >= 0 ? (
                <TrendingUp className="w-3.5 h-3.5" />
              ) : (
                <TrendingDown className="w-3.5 h-3.5" />
              )}
              Gold 24h {goldDelta >= 0 ? "+" : ""}
              {goldDelta.toFixed(2)}%
            </span>
          )}
        </div>

        {/* Currency Pills + Full Picker */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400 mr-1">
              Currency:
            </span>
            {QUICK_CURRENCIES.map((code) => {
              const m = getCurrencyMeta(code);
              const active = currency === code;
              return (
                <button
                  key={code}
                  type="button"
                  onClick={() => handleCurrencyPick(code)}
                  className={`min-h-[40px] px-3.5 rounded-xl text-xs sm:text-sm font-semibold transition-colors ${
                    active
                      ? "bg-amber-600 text-white"
                      : "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700"
                  }`}
                >
                  {m.flag} {code} {m.symbol}
                </button>
              );
            })}
            <CurrencySelect
              value={currency}
              codes={sortedCodes}
              onChange={handleCurrencyPick}
              label="Display Gold & Silver In"
              compact
            />
          </div>

          {/* Unit Pills */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400 mr-1">
              Weight:
            </span>
            {UNIT_LIST.map((u) => {
              const active = unit === u;
              return (
                <button
                  key={u}
                  type="button"
                  onClick={() => setUnit(u)}
                  className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold transition-colors ${
                    active
                      ? "bg-slate-900 dark:bg-white text-white dark:text-slate-900"
                      : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
                  }`}
                >
                  {UNIT_MULTIPLIERS[u].shortLabel}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Gold Purities + Silver Hero Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
        {PURITY_LIST.map((purity) => {
          const info = PURITY_INFO[purity];
          const price = getGoldPriceInCurrency(data, purity, currency, unit);
          const inrPrice = getGoldPriceInCurrency(data, purity, "INR", unit);
          const qarPrice = getGoldPriceInCurrency(data, purity, "QAR", unit);
          const isPrimary = purity === "k24" || purity === "k22";

          return (
            <div
              key={purity}
              className={`rounded-2xl border p-4 sm:p-5 ${
                isPrimary
                  ? "border-amber-200 dark:border-amber-900/60 bg-amber-50/40 dark:bg-amber-950/15"
                  : "border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-base font-bold text-slate-900 dark:text-white">
                      {info.label}
                    </span>
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300">
                      {info.fineness}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {info.subtitle}
                  </div>
                </div>
                {goldDelta !== null && (
                  <span
                    className={`text-[11px] font-semibold tabular-nums ${
                      goldDelta >= 0
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-rose-600 dark:text-rose-400"
                    }`}
                  >
                    {goldDelta >= 0 ? "▲" : "▼"} {Math.abs(goldDelta).toFixed(2)}%
                  </span>
                )}
              </div>

              <div className="mt-4">
                <div className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white tabular-nums tracking-tight">
                  {formatMoney(price, currency, price >= 100 ? 0 : 2)}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  per {UNIT_MULTIPLIERS[unit].label} in {currency}
                </div>
              </div>

              {/* Dual INR & QAR Quick Comparison */}
              <div className="mt-3.5 pt-3 border-t border-slate-200/70 dark:border-slate-800 flex items-center justify-between text-xs tabular-nums">
                <span className="text-slate-600 dark:text-slate-300">
                  🇮🇳 {formatMoney(inrPrice, "INR", 0)}
                </span>
                <span className="text-slate-600 dark:text-slate-300">
                  🇶🇦 {formatMoney(qarPrice, "QAR", 2)}
                </span>
              </div>
            </div>
          );
        })}

        {/* Silver 999 Card */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-900 p-4 sm:p-5 sm:col-span-2 lg:col-span-2">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-base font-bold text-slate-900 dark:text-white">
                  Silver (Fine 999)
                </span>
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                  99.9%
                </span>
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                International Spot Silver converted live to {meta.name}
              </div>
            </div>
            {silverDelta !== null && (
              <span
                className={`text-xs font-semibold tabular-nums ${
                  silverDelta >= 0
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-rose-600 dark:text-rose-400"
                }`}
              >
                {silverDelta >= 0 ? "▲" : "▼"} {Math.abs(silverDelta).toFixed(2)}% (24h)
              </span>
            )}
          </div>

          <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
            <div>
              <div className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white tabular-nums tracking-tight">
                {formatMoney(getSilverPriceInCurrency(data, currency, unit), currency, 2)}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                per {UNIT_MULTIPLIERS[unit].label} in {currency}
              </div>
            </div>

            <div className="flex flex-wrap gap-3 text-xs tabular-nums">
              <div className="rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-3 py-2">
                <div className="text-slate-400">🇮🇳 India (INR)</div>
                <div className="font-bold text-slate-900 dark:text-white mt-0.5">
                  {formatMoney(getSilverPriceInCurrency(data, "INR", unit), "INR", 2)}
                </div>
              </div>
              <div className="rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-3 py-2">
                <div className="text-slate-400">🇶🇦 Qatar (QAR)</div>
                <div className="font-bold text-slate-900 dark:text-white mt-0.5">
                  {formatMoney(getSilverPriceInCurrency(data, "QAR", unit), "QAR", 2)}
                </div>
              </div>
              <div className="rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-3 py-2">
                <div className="text-slate-400">1 Kg Silver ({currency})</div>
                <div className="font-bold text-slate-900 dark:text-white mt-0.5">
                  {formatMoney(getSilverPriceInCurrency(data, currency, "1g") * 1000, currency, 0)}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Jewellery Bill Calculator */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400 flex items-center justify-center shrink-0">
              <Calculator className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Jewellery Bill Calculator ({currency})
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Calculate exact showroom price including making charges & VAT / GST
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {QUICK_CURRENCIES.map((code) => {
              const m = getCurrencyMeta(code);
              const active = currency === code;
              return (
                <button
                  key={code}
                  type="button"
                  onClick={() => handleCurrencyPick(code)}
                  className={`min-h-[34px] px-2.5 rounded-lg text-xs font-semibold transition-colors ${
                    active
                      ? "bg-amber-600 text-white"
                      : "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700"
                  }`}
                >
                  {m.flag} {code}
                </button>
              );
            })}
            <CurrencySelect
              value={currency}
              codes={sortedCodes}
              onChange={handleCurrencyPick}
              label="Bill Calculator Currency"
              compact
            />
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[1.2fr_1fr] gap-5">
          {/* Inputs */}
          <div className="space-y-4">
            <div>
              <label
                htmlFor="rp-gold-weight"
                className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5"
              >
                Gold Weight (Grams)
              </label>
              <input
                id="rp-gold-weight"
                type="number"
                min="0"
                step="0.5"
                value={weightInput}
                onChange={(e) => setWeightInput(e.target.value)}
                className="w-full min-h-[46px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-base font-bold text-slate-900 dark:text-white tabular-nums focus:outline-none focus:border-amber-500"
              />
              <div className="flex flex-wrap gap-1.5 mt-2">
                {WEIGHT_CHIPS.map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => setWeightInput(String(w))}
                    className={`min-h-[32px] px-2.5 rounded-lg text-xs font-semibold tabular-nums ${
                      bill.grams === w
                        ? "bg-amber-600 text-white"
                        : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                    }`}
                  >
                    {w}g{w === 8 ? " (1 Pavan)" : ""}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <span className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                Gold Purity
              </span>
              <div className="grid grid-cols-4 gap-2">
                {PURITY_LIST.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setCalcPurity(p)}
                    className={`min-h-[42px] rounded-xl text-xs font-bold transition-colors ${
                      calcPurity === p
                        ? "bg-amber-600 text-white"
                        : "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
                    }`}
                  >
                    {p.toUpperCase().replace("K", "")}K
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="rp-making-pct"
                  className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5"
                >
                  Making Charge (%)
                </label>
                <input
                  id="rp-making-pct"
                  type="number"
                  min="0"
                  max="50"
                  step="0.5"
                  value={makingPct}
                  onChange={(e) => setMakingPct(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm font-bold text-slate-900 dark:text-white tabular-nums focus:outline-none focus:border-amber-500"
                />
                <div className="flex gap-1.5 mt-1.5">
                  {[0, 5, 8, 12].map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setMakingPct(String(m))}
                      className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-300"
                    >
                      {m}%
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label
                  htmlFor="rp-tax-pct"
                  className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5"
                >
                  Tax / GST / VAT (%)
                </label>
                <input
                  id="rp-tax-pct"
                  type="number"
                  min="0"
                  max="30"
                  step="0.5"
                  value={taxPct}
                  onChange={(e) => setTaxPct(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm font-bold text-slate-900 dark:text-white tabular-nums focus:outline-none focus:border-amber-500"
                />
                <div className="flex flex-wrap gap-1.5 mt-1.5">
                  <button
                    type="button"
                    onClick={() => handleCurrencyPick("INR")}
                    className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                      currency === "INR" && taxPct === "3"
                        ? "bg-amber-600 text-white"
                        : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                    }`}
                  >
                    3% India (INR)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCurrencyPick("QAR")}
                    className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                      currency === "QAR" && taxPct === "0"
                        ? "bg-amber-600 text-white"
                        : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                    }`}
                  >
                    0% Qatar (QAR)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCurrencyPick("AED")}
                    className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                      currency === "AED" && taxPct === "5"
                        ? "bg-amber-600 text-white"
                        : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                    }`}
                  >
                    5% UAE (AED)
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Itemized Receipt Breakdown */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4 sm:p-5 flex flex-col justify-between">
            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 mb-3">
                Estimated Invoice Breakdown
              </div>

              <dl className="space-y-2.5 text-sm tabular-nums">
                <div className="flex items-center justify-between">
                  <dt className="text-slate-600 dark:text-slate-300">
                    {PURITY_INFO[calcPurity].label} ({bill.grams}g ×{" "}
                    {formatMoney(bill.ratePerGram, currency, 2)})
                  </dt>
                  <dd className="font-semibold text-slate-900 dark:text-white">
                    {formatMoney(bill.metalValue, currency, 2)}
                  </dd>
                </div>

                <div className="flex items-center justify-between">
                  <dt className="text-slate-600 dark:text-slate-300">
                    Making Charges ({bill.making}%)
                  </dt>
                  <dd className="font-semibold text-slate-900 dark:text-white">
                    {formatMoney(bill.makingValue, currency, 2)}
                  </dd>
                </div>

                <div className="flex items-center justify-between">
                  <dt className="text-slate-600 dark:text-slate-300">
                    Tax / GST ({bill.tax}%)
                  </dt>
                  <dd className="font-semibold text-slate-900 dark:text-white">
                    {formatMoney(bill.taxValue, currency, 2)}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="mt-5 pt-4 border-t border-slate-200 dark:border-slate-700">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                  Grand Total
                </span>
                <span className="text-2xl sm:text-3xl font-extrabold text-amber-700 dark:text-amber-400 tabular-nums">
                  {formatMoney(bill.grandTotal, currency, 2)}
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1 mt-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                {currency !== "QAR" && (
                  <span>🇶🇦 ≈ {formatMoney(bill.grandTotalQar, "QAR", 2)}</span>
                )}
                {currency !== "INR" && (
                  <span>🇮🇳 ≈ {formatMoney(bill.grandTotalInr, "INR", 2)}</span>
                )}
              </div>
              <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-1.5">
                Based on live international bullion spot. Retail showroom premiums & local duties may vary.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Gold Historical Trend Chart */}
      <div className="space-y-2">
        <div className="flex items-center justify-end gap-2">
          <span className="text-xs text-slate-500 dark:text-slate-400">Chart Purity:</span>
          {(["k24", "k22"] as GoldPurity[]).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setChartPurity(p)}
              className={`min-h-[32px] px-3 rounded-lg text-xs font-semibold ${
                chartPurity === p
                  ? "bg-amber-600 text-white"
                  : "bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
              }`}
            >
              {PURITY_INFO[p].label}
            </button>
          ))}
        </div>

        <TrendChart
          type="gold"
          base="XAU"
          target={currency}
          purity={chartPurity}
          title={`${PURITY_INFO[chartPurity].label} Price Trend (${currency} / gram)`}
          subtitle={`Daily historical closing bullion price converted to ${meta.name}`}
          accent="amber"
          currencyDisplay={currency}
        />
      </div>
    </div>
  );
}
