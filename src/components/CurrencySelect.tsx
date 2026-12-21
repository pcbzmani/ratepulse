import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Search, X } from "lucide-react";
import { getCurrencyMeta, MAJOR_GULF_CODES } from "../data/currencies";

interface CurrencySelectProps {
  value: string;
  codes: string[];
  onChange: (code: string) => void;
  label?: string;
  compact?: boolean;
  excludeCodes?: string[];
  buttonLabel?: string;
}

export function CurrencySelect({
  value,
  codes,
  onChange,
  label,
  compact = false,
  excludeCodes,
  buttonLabel,
}: CurrencySelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  const selectedMeta = getCurrencyMeta(value);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    const timer = setTimeout(() => inputRef.current?.focus(), 30);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const filtered = useMemo(() => {
    const excluded = new Set(excludeCodes ?? []);
    const q = query.trim().toLowerCase();
    return codes
      .filter((code) => !excluded.has(code))
      .map((code) => getCurrencyMeta(code))
      .filter((meta) => {
        if (!q) return true;
        return (
          meta.code.toLowerCase().includes(q) ||
          meta.name.toLowerCase().includes(q) ||
          meta.symbol.toLowerCase().includes(q)
        );
      });
  }, [codes, excludeCodes, query]);

  const popularSet = useMemo(() => new Set(MAJOR_GULF_CODES), []);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={label ? `Select ${label}` : "Select currency"}
        className={
          compact
            ? "inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-emerald-500 dark:hover:border-emerald-500 text-sm font-medium text-slate-800 dark:text-slate-100 transition-colors"
            : "w-full flex items-center justify-between gap-2 min-h-[48px] px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60 hover:border-emerald-500 dark:hover:border-emerald-500 text-left transition-colors"
        }
      >
        {buttonLabel ? (
          <>
            <span className="text-sm font-medium">{buttonLabel}</span>
            <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
          </>
        ) : (
          <>
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="text-xl leading-none shrink-0" aria-hidden="true">
                {selectedMeta.flag}
              </span>
              <div className="min-w-0">
                <div className="font-semibold text-slate-900 dark:text-white leading-tight">
                  {selectedMeta.code}
                </div>
                {!compact && (
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {selectedMeta.name}
                  </div>
                )}
              </div>
            </div>
            <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
          </>
        )}
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 p-0 sm:p-4"
          onClick={() => setOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label={label ?? "Choose Currency"}
        >
          <div
            className="w-full sm:max-w-md max-h-[82vh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3.5 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                {label ?? "Select Currency"}
              </h3>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="inline-flex items-center justify-center w-9 h-9 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Close selector"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3 border-b border-slate-200 dark:border-slate-800">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={inputRef}
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search code or country (e.g. QAR, INR, Rupee)..."
                  className="w-full min-h-[44px] pl-9 pr-9 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-emerald-500"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600"
                    aria-label="Clear search"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            <div className="overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
              {filtered.length === 0 ? (
                <div className="px-4 py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                  No currencies matching “{query}”
                </div>
              ) : (
                filtered.map((meta) => {
                  const isSelected = meta.code === value && !buttonLabel;
                  return (
                    <button
                      key={meta.code}
                      type="button"
                      onClick={() => {
                        onChange(meta.code);
                        setOpen(false);
                      }}
                      className={`w-full flex items-center justify-between gap-3 px-4 py-3 min-h-[52px] text-left transition-colors ${
                        isSelected
                          ? "bg-emerald-50/80 dark:bg-emerald-950/40"
                          : "hover:bg-slate-50 dark:hover:bg-slate-800/60"
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="text-xl leading-none shrink-0" aria-hidden="true">
                          {meta.flag}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-sm text-slate-900 dark:text-white">
                              {meta.code}
                            </span>
                            {popularSet.has(meta.code) && !query && (
                              <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                                Popular
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                            {meta.name}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-xs font-mono text-slate-400 dark:text-slate-500">
                          {meta.symbol}
                        </span>
                        {isSelected && <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
