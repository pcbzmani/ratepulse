import { useEffect, useId, useMemo, useState } from "react";
import { TrendingDown, TrendingUp } from "lucide-react";
import { fetchRateHistory } from "../lib/ratesApi";
import { formatMoney, formatRate, formatShortDate } from "../lib/format";
import type { GoldPurity, HistoryDays, HistoryPoint } from "../types/rates";

interface TrendChartProps {
  type: "fx" | "gold";
  base: string;
  target: string;
  purity?: GoldPurity;
  title: string;
  subtitle?: string;
  accent?: "emerald" | "amber";
  currencyDisplay?: string;
}

const DAY_OPTIONS: HistoryDays[] = [7, 30, 90];

export function TrendChart({
  type,
  base,
  target,
  purity,
  title,
  subtitle,
  accent = "emerald",
  currencyDisplay,
}: TrendChartProps) {
  const [days, setDays] = useState<HistoryDays>(30);
  const [points, setPoints] = useState<HistoryPoint[]>([]);
  const [source, setSource] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const gradientId = useId();

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setActiveIndex(null);

    fetchRateHistory({ type, base, target, days, purity })
      .then((res) => {
        if (cancelled) return;
        setPoints(res.points);
        setSource(res.source);
      })
      .catch((err) => {
        if (cancelled) return;
        setPoints([]);
        setError(err instanceof Error ? err.message : "Historical data unavailable");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [type, base, target, days, purity]);

  const stats = useMemo(() => {
    if (points.length === 0) return null;
    const values = points.map((p) => p.value);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const avg = values.reduce((acc, v) => acc + v, 0) / values.length;
    const first = values[0];
    const last = values[values.length - 1];
    const changePct = first > 0 ? ((last - first) / first) * 100 : 0;
    return { min, max, avg, first, last, changePct };
  }, [points]);

  const formatVal = (val: number) =>
    type === "gold" && currencyDisplay
      ? formatMoney(val, currencyDisplay, val >= 100 ? 0 : 2)
      : formatRate(val);

  // SVG Coordinate Calculations
  const width = 640;
  const height = 220;
  const padLeft = 14;
  const padRight = 14;
  const padTop = 18;
  const padBottom = 26;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const geometry = useMemo(() => {
    if (points.length < 2 || !stats) return null;
    const range = stats.max - stats.min;
    const safeRange = range === 0 ? Math.max(stats.max * 0.01, 0.0001) : range;
    const minPlot = stats.min - safeRange * 0.08;
    const maxPlot = stats.max + safeRange * 0.08;
    const plotRange = maxPlot - minPlot;

    const coords = points.map((pt, idx) => {
      const x = padLeft + (idx / (points.length - 1)) * plotW;
      const y = padTop + plotH - ((pt.value - minPlot) / plotRange) * plotH;
      return { x, y, pt };
    });

    const linePath = coords
      .map((c, idx) => `${idx === 0 ? "M" : "L"}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
      .join(" ");

    const areaPath = `${linePath} L${coords[coords.length - 1].x.toFixed(1)},${(padTop + plotH).toFixed(1)} L${coords[0].x.toFixed(1)},${(padTop + plotH).toFixed(1)} Z`;

    return { coords, linePath, areaPath };
  }, [points, stats, plotW, plotH]);

  const strokeColor = accent === "amber" ? "#d97706" : "#059669";
  const activePoint = activeIndex !== null && geometry ? geometry.coords[activeIndex] : null;
  const isUp = (stats?.changePct ?? 0) >= 0;

  const handlePointer = (clientX: number, rect: DOMRect) => {
    if (!geometry || geometry.coords.length === 0) return;
    const relX = ((clientX - rect.left) / rect.width) * width;
    let closestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < geometry.coords.length; i += 1) {
      const d = Math.abs(geometry.coords[i].x - relX);
      if (d < bestDist) {
        bestDist = d;
        closestIdx = i;
      }
    }
    setActiveIndex(closestIdx);
  };

  return (
    <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">{title}</h3>
            {stats && !loading && (
              <span
                className={`inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full tabular-nums ${
                  isUp
                    ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400"
                    : "bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-400"
                }`}
              >
                {isUp ? <TrendingUp className="w-3.5 h-3.5" /> : <TrendingDown className="w-3.5 h-3.5" />}
                {isUp ? "+" : ""}
                {stats.changePct.toFixed(2)}%
              </span>
            )}
          </div>
          {subtitle && (
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{subtitle}</p>
          )}
        </div>

        <div className="inline-flex items-center rounded-xl bg-slate-100 dark:bg-slate-800 p-1">
          {DAY_OPTIONS.map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setDays(d)}
              className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold transition-colors ${
                days === d
                  ? "bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              {d}D
            </button>
          ))}
        </div>
      </div>

      {/* Hover/Tap Active Readout Bar */}
      <div className="flex items-center justify-between text-xs mb-2 min-h-[24px]">
        {activePoint ? (
          <div className="flex items-center gap-2 text-slate-700 dark:text-slate-200 font-medium tabular-nums">
            <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
              {formatShortDate(activePoint.pt.date)}
            </span>
            <span className="font-bold text-slate-900 dark:text-white">
              {formatVal(activePoint.pt.value)}
            </span>
          </div>
        ) : (
          <span className="text-slate-400 dark:text-slate-500">
            Hover or tap chart to inspect daily closing rates
          </span>
        )}
        {source && !loading && (
          <span className="text-[11px] text-slate-400 dark:text-slate-500">
            Source: {source}
          </span>
        )}
      </div>

      {/* Chart Area */}
      <div className="relative w-full">
        {loading ? (
          <div className="h-[200px] rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-dashed border-slate-200 dark:border-slate-700 flex items-center justify-center text-sm text-slate-500 dark:text-slate-400">
            Loading {days}-day trend...
          </div>
        ) : error || !geometry || !stats ? (
          <div className="h-[200px] rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-dashed border-slate-200 dark:border-slate-700 flex flex-col items-center justify-center px-4 text-center">
            <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
              Chart unavailable for this selection
            </p>
            {error && (
              <p className="text-xs text-slate-400 dark:text-slate-500 mt-1 max-w-md">{error}</p>
            )}
          </div>
        ) : (
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="w-full h-[200px] sm:h-[220px] select-none touch-pan-y"
            onMouseMove={(e) => handlePointer(e.clientX, e.currentTarget.getBoundingClientRect())}
            onMouseLeave={() => setActiveIndex(null)}
            onTouchStart={(e) => {
              if (e.touches[0]) handlePointer(e.touches[0].clientX, e.currentTarget.getBoundingClientRect());
            }}
            onTouchMove={(e) => {
              if (e.touches[0]) handlePointer(e.touches[0].clientX, e.currentTarget.getBoundingClientRect());
            }}
            role="img"
            aria-label={`${title} ${days}-day trend chart`}
          >
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={strokeColor} stopOpacity="0.22" />
                <stop offset="100%" stopColor={strokeColor} stopOpacity="0.01" />
              </linearGradient>
            </defs>

            {/* Horizontal gridlines */}
            {[0, 0.5, 1].map((frac) => {
              const y = padTop + plotH * frac;
              return (
                <line
                  key={frac}
                  x1={padLeft}
                  y1={y}
                  x2={width - padRight}
                  y2={y}
                  className="stroke-slate-200 dark:stroke-slate-800"
                  strokeDasharray="3 4"
                  strokeWidth="1"
                />
              );
            })}

            {/* Area & Line */}
            <path d={geometry.areaPath} fill={`url(#${gradientId})`} />
            <path
              d={geometry.linePath}
              fill="none"
              stroke={strokeColor}
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />

            {/* Active Crosshair */}
            {activePoint && (
              <>
                <line
                  x1={activePoint.x}
                  y1={padTop}
                  x2={activePoint.x}
                  y2={padTop + plotH}
                  stroke={strokeColor}
                  strokeWidth="1.25"
                  strokeDasharray="3 3"
                />
                <circle
                  cx={activePoint.x}
                  cy={activePoint.y}
                  r="5"
                  fill={strokeColor}
                  className="stroke-white dark:stroke-slate-900"
                  strokeWidth="2"
                />
              </>
            )}

            {/* X-axis labels */}
            {points.length >= 2 && (
              <>
                <text
                  x={padLeft}
                  y={height - 6}
                  className="fill-slate-400 dark:fill-slate-500 text-[11px]"
                  textAnchor="start"
                >
                  {formatShortDate(points[0].date)}
                </text>
                <text
                  x={width / 2}
                  y={height - 6}
                  className="fill-slate-400 dark:fill-slate-500 text-[11px]"
                  textAnchor="middle"
                >
                  {formatShortDate(points[Math.floor(points.length / 2)].date)}
                </text>
                <text
                  x={width - padRight}
                  y={height - 6}
                  className="fill-slate-400 dark:fill-slate-500 text-[11px]"
                  textAnchor="end"
                >
                  {formatShortDate(points[points.length - 1].date)}
                </text>
              </>
            )}
          </svg>
        )}
      </div>

      {/* Period Summary Stats */}
      {stats && !loading && (
        <div className="grid grid-cols-3 gap-2.5 mt-4 pt-4 border-t border-slate-100 dark:border-slate-800">
          <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 px-3 py-2">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              {days}D High
            </div>
            <div className="text-sm font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
              {formatVal(stats.max)}
            </div>
          </div>
          <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 px-3 py-2">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              {days}D Low
            </div>
            <div className="text-sm font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
              {formatVal(stats.min)}
            </div>
          </div>
          <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 px-3 py-2">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              {days}D Average
            </div>
            <div className="text-sm font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
              {formatVal(stats.avg)}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
