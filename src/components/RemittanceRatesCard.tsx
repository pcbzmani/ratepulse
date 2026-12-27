import { useEffect, useMemo, useState } from "react";
import {
  Award,
  CalendarClock,
  ExternalLink,
  Info,
  Landmark,
  SlidersHorizontal,
} from "lucide-react";
import { getCurrencyMeta } from "../data/currencies";
import {
  formatMoney,
  formatNumber,
  formatRate,
  formatShortDate,
  getCrossRate,
} from "../lib/format";
import { fetchDailyRemittanceRates, readCachedRemittance } from "../lib/ratesApi";
import type { DailyRemittancePayload, RatesPayload } from "../types/rates";

interface RemittanceRatesCardProps {
  data: RatesPayload;
  fromCurrency: string;
  toCurrency: string;
  amount: number;
  onApplySpread?: (spreadPct: number) => void;
}

const FEATURED_CORRIDORS = [
  "INR",
  "PHP",
  "PKR",
  "NPR",
  "BDT",
  "LKR",
  "EGP",
  "IDR",
  "USD",
  "EUR",
  "GBP",
];

function formatDohaTimestamp(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "";
  try {
    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
      timeZone: "Asia/Qatar",
    }).format(dt);
  } catch {
    return iso.slice(0, 10);
  }
}

export function RemittanceRatesCard({
  data,
  fromCurrency,
  toCurrency,
  amount,
  onApplySpread,
}: RemittanceRatesCardProps) {
  const [remittance, setRemittance] = useState<DailyRemittancePayload | null>(() =>
    readCachedRemittance(),
  );
  const [loading, setLoading] = useState<boolean>(() => !readCachedRemittance());
  const [selectedCorridor, setSelectedCorridor] = useState<string>("INR");

  useEffect(() => {
    let cancelled = false;
    fetchDailyRemittanceRates()
      .then((res) => {
        if (!cancelled && res) {
          setRemittance(res);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const okProviders = useMemo(
    () => (remittance?.providers ?? []).filter((p) => p.ok && Object.keys(p.rates).length > 0),
    [remittance],
  );

  // Determine available quick corridor pills supported by at least one crawled provider
  const availableCorridors = useMemo(() => {
    const supported = new Set<string>();
    for (const p of okProviders) {
      for (const code of Object.keys(p.rates)) {
        supported.add(code);
      }
    }
    const list = FEATURED_CORRIDORS.filter((c) => supported.has(c));
    if (fromCurrency === "QAR" && supported.has(toCurrency) && !list.includes(toCurrency)) {
      return [toCurrency, ...list];
    }
    return list;
  }, [okProviders, fromCurrency, toCurrency]);

  // Automatically track the active converter pair when converting from QAR to a supported corridor
  useEffect(() => {
    if (fromCurrency === "QAR" && availableCorridors.includes(toCurrency)) {
      setSelectedCorridor(toCurrency);
    }
  }, [fromCurrency, toCurrency, availableCorridors]);

  const activeCorridor = availableCorridors.includes(selectedCorridor)
    ? selectedCorridor
    : availableCorridors[0] ?? "INR";

  const midRate = getCrossRate(data.rates, "QAR", activeCorridor);
  const targetMeta = getCurrencyMeta(activeCorridor);

  // Use converter's QAR amount when converting from QAR; otherwise show 1,000 QAR benchmark
  const displayQarAmount = fromCurrency === "QAR" && amount > 0 ? amount : 1000;

  const rankedRows = useMemo(() => {
    return okProviders
      .map((provider) => {
        const rate = provider.rates[activeCorridor];
        if (typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0) {
          return null;
        }
        const spreadPct = midRate > 0 ? ((midRate - rate) / midRate) * 100 : null;
        return {
          provider,
          rate,
          spreadPct,
          payout: displayQarAmount * rate,
        };
      })
      .filter((row): row is NonNullable<typeof row> => row !== null)
      .sort((a, b) => b.rate - a.rate);
  }, [okProviders, activeCorridor, midRate, displayQarAmount]);

  const canApplyToSimulator =
    Boolean(onApplySpread) && fromCurrency === "QAR" && toCurrency === activeCorridor;

  return (
    <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2.5 mb-3.5">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0 mt-0.5">
            <Landmark className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                Qatar Exchange House Rates
              </h3>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                <CalendarClock className="w-3 h-3" />
                Updated Daily (1×/day)
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {remittance ? (
                <>
                  QAR → {activeCorridor} transfer rates · Snapshot{" "}
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    {formatShortDate(remittance.capturedDate)}
                  </span>{" "}
                  ({formatDohaTimestamp(remittance.capturedAt)} Doha)
                </>
              ) : (
                "Daily transfer rates crawled from Qatar exchange houses"
              )}
            </p>
          </div>
        </div>

        {midRate > 0 && rankedRows.length > 0 && (
          <div className="text-right tabular-nums shrink-0">
            <div className="text-[11px] text-slate-400 dark:text-slate-500">Mid-Market Ref</div>
            <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              1 QAR = {formatRate(midRate)} {activeCorridor}
            </div>
          </div>
        )}
      </div>

      {/* Corridor Quick Pills */}
      {availableCorridors.length > 1 && (
        <div className="flex flex-wrap gap-1.5 mb-3.5">
          {availableCorridors.map((code) => {
            const active = code === activeCorridor;
            const meta = getCurrencyMeta(code);
            return (
              <button
                key={code}
                type="button"
                onClick={() => setSelectedCorridor(code)}
                className={`inline-flex items-center gap-1 min-h-[30px] px-2.5 rounded-lg text-xs font-semibold transition-colors ${
                  active
                    ? "bg-emerald-600 text-white"
                    : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
                }`}
              >
                <span aria-hidden="true">{meta.flag}</span>
                <span>QAR→{code}</span>
              </button>
            );
          })}
        </div>
      )}

      {loading && !remittance ? (
        <div className="rounded-xl border border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4 text-xs text-slate-500 dark:text-slate-400">
          Loading today&apos;s daily Qatar exchange house rates...
        </div>
      ) : rankedRows.length === 0 ? (
        <div className="rounded-xl border border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4 text-xs text-slate-500 dark:text-slate-400">
          Daily Qatar exchange house rates load via Netlify Functions (
          <code className="font-mono">/api/remittance</code>) on the live site or with{" "}
          <code className="font-mono">npx netlify dev</code>.
        </div>
      ) : (
        <div className="space-y-2">
          {rankedRows.map((row, idx) => {
            const isBest = idx === 0;
            const clampedSpread =
              row.spreadPct !== null
                ? Number(Math.max(0, Math.min(3, row.spreadPct)).toFixed(2))
                : 0;
            return (
              <div
                key={row.provider.id}
                className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3.5 py-3 transition-colors ${
                  isBest
                    ? "border-emerald-300 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-950/25"
                    : "border-slate-200/90 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40"
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <a
                      href={row.provider.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-sm font-semibold text-slate-900 dark:text-white hover:text-emerald-600 dark:hover:text-emerald-400"
                    >
                      <span>{row.provider.name}</span>
                      <ExternalLink className="w-3.5 h-3.5 text-slate-400" />
                    </a>
                    {isBest && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-bold">
                        <Award className="w-3 h-3" />
                        Best Rate
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    <span>{row.provider.rateType}</span>
                    {row.spreadPct !== null && (
                      <>
                        <span>•</span>
                        <span
                          className={
                            row.spreadPct <= 0.4
                              ? "text-emerald-700 dark:text-emerald-400 font-medium"
                              : "text-slate-500 dark:text-slate-400"
                          }
                        >
                          {row.spreadPct <= 0
                            ? `${Math.abs(row.spreadPct).toFixed(2)}% above mid`
                            : `${row.spreadPct.toFixed(2)}% spread vs mid`}
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  <div className="text-right tabular-nums">
                    <div className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white">
                      1 QAR = {formatRate(row.rate)} {activeCorridor}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {formatNumber(displayQarAmount, 0, 0)} QAR →{" "}
                      <span className="font-semibold text-slate-700 dark:text-slate-200">
                        {formatMoney(row.payout, activeCorridor, row.payout >= 100 ? 2 : 4)}
                      </span>
                    </div>
                  </div>

                  {canApplyToSimulator && onApplySpread && (
                    <button
                      type="button"
                      onClick={() => onApplySpread(clampedSpread)}
                      title={`Simulate ${row.provider.name}'s spread (${clampedSpread}%) with transfer fee`}
                      className="inline-flex items-center gap-1 min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-emerald-500 hover:text-emerald-600 dark:hover:text-emerald-400 text-[11px] font-semibold text-slate-600 dark:text-slate-300 transition-colors"
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Simulate</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="mt-3 flex items-start gap-2 text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
        <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-slate-400" />
        <p>
          Indicative {targetMeta.name} transfer rates crawled once daily at 07:00 AM Doha from
          public Qatar exchange house websites (excluding transfer fees). App-only wallets like{" "}
          <span className="font-medium text-slate-600 dark:text-slate-300">
            iPay, Unimoni, and Transfast-backed mobile wallets
          </span>{" "}
          require in-app login and do not publish public web rate tables — use the Spread Simulator
          below to estimate their landed payout.
        </p>
      </div>
    </section>
  );
}
