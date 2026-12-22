import { useCallback, useEffect, useMemo, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import {
  Activity,
  AlertCircle,
  ArrowLeftRight,
  Coins,
  Globe2,
  LogIn,
  LogOut,
  Moon,
  RefreshCw,
  Sun,
  Timer,
  User,
  X,
} from "lucide-react";
import { getSortedCurrencyCodes } from "./data/currencies";
import { formatRelativeTime, getOrCreateDeviceId } from "./lib/format";
import {
  checkAndSendAlertEmails,
  createAlert,
  fetchLiveRates,
  loadAlerts,
  readCachedRates,
  removeAlert,
  saveLocalAlerts,
} from "./lib/ratesApi";
import {
  getEnvAuthConfig,
  getOrCreateSupabaseClient,
  type PublicAuthConfig,
} from "./lib/supabaseAuth";
import type { GoldPurity, RateAlert, RatesPayload, TabId } from "./types/rates";
import { AuthCard } from "./components/AuthCard";
import { ConverterTab } from "./components/ConverterTab";
import { GoldTab } from "./components/GoldTab";
import { evaluateAlert, FxBoardTab } from "./components/FxBoardTab";

const THEME_KEY = "rp_theme";

function getInitialTheme(): "light" | "dark" {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "dark" || saved === "light") return saved;
    if (window.matchMedia?.("(prefers-color-scheme: dark)").matches) return "dark";
  } catch {
    // Ignore
  }
  return "light";
}

export default function App() {
  const [theme, setTheme] = useState<"light" | "dark">(getInitialTheme);
  const [activeTab, setActiveTab] = useState<TabId>("converter");
  const [fromCurrency, setFromCurrency] = useState<string>("QAR");
  const [toCurrency, setToCurrency] = useState<string>("INR");

  const [data, setData] = useState<RatesPayload | null>(() => readCachedRates());
  const [loading, setLoading] = useState<boolean>(() => !readCachedRates());
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState<boolean>(true);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const deviceId = useMemo(() => getOrCreateDeviceId(), []);
  const [alerts, setAlerts] = useState<RateAlert[]>([]);
  const [alertsMode, setAlertsMode] = useState<"supabase" | "local" | "auth_required">("local");
  const [emailConfigured, setEmailConfigured] = useState<boolean>(false);
  const [defaultEmailSet, setDefaultEmailSet] = useState<boolean>(false);
  const [canAddExtraEmails, setCanAddExtraEmails] = useState<boolean>(false);

  const [authConfig, setAuthConfig] = useState<PublicAuthConfig>(() => getEnvAuthConfig());
  const [session, setSession] = useState<Session | null>(null);
  const [showAuthModal, setShowAuthModal] = useState<boolean>(false);

  const supabaseClient = useMemo(
    () => getOrCreateSupabaseClient(authConfig),
    [authConfig],
  );
  const accessToken = session?.access_token;
  const userEmail = session?.user?.email ?? null;

  // Sync theme class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === "dark") {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // Ignore
    }
  }, [theme]);

  const refreshRates = useCallback(async (isInitial = false) => {
    if (isInitial) {
      setLoading((prev) => prev);
    }
    setRefreshing(true);
    setError(null);
    try {
      const fresh = await fetchLiveRates();
      setData(fresh);
      setNowMs(Date.now());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not refresh live rates");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  // Initial fetch on mount
  useEffect(() => {
    void refreshRates(true);
  }, [refreshRates]);

  // Subscribe to Supabase Auth session whenever authConfig becomes available
  useEffect(() => {
    if (!supabaseClient) return;
    let mounted = true;
    supabaseClient.auth.getSession().then(({ data: sessionData }) => {
      if (mounted) {
        setSession(sessionData.session ?? null);
      }
    });
    const {
      data: { subscription },
    } = supabaseClient.auth.onAuthStateChange((_event, nextSession) => {
      if (mounted) {
        setSession(nextSession ?? null);
        if (nextSession) {
          setShowAuthModal(false);
        }
      }
    });
    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [supabaseClient]);

  // Load alerts on mount and whenever auth session changes
  useEffect(() => {
    let cancelled = false;
    loadAlerts(deviceId, accessToken).then((res) => {
      if (cancelled) return;
      setAlerts(res.alerts);
      setAlertsMode(res.mode);
      setEmailConfigured(res.emailConfigured);
      setDefaultEmailSet(res.defaultEmailSet);
      setCanAddExtraEmails(res.canAddExtraEmails);
      if (res.authConfig.enabled && !authConfig.enabled) {
        setAuthConfig(res.authConfig);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [deviceId, accessToken, authConfig.enabled]);

  // Auto-refresh every 60s when toggled on
  useEffect(() => {
    if (!autoRefresh) return;
    const id = window.setInterval(() => {
      void refreshRates(false);
    }, 60_000);
    return () => window.clearInterval(id);
  }, [autoRefresh, refreshRates]);

  // Tick relative timestamp every 15s
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  const sortedCodes = useMemo(() => {
    if (!data) return ["QAR", "INR", "USD", "AED", "SAR", "EUR", "GBP"];
    return getSortedCurrencyCodes(data.rates);
  }, [data]);

  const triggeredCount = useMemo(() => {
    if (!data) return 0;
    return alerts.reduce((acc, alert) => {
      if (alert.lastNotifiedAt) return acc;
      const { triggered } = evaluateAlert(alert, data);
      return acc + (triggered ? 1 : 0);
    }, 0);
  }, [alerts, data]);

  const handleSwap = () => {
    setFromCurrency(toCurrency);
    setToCurrency(fromCurrency);
  };

  const handleConvertPair = (base: string, target: string) => {
    setFromCurrency(base);
    setToCurrency(target);
    setActiveTab("converter");
    window.scrollTo({ top: 0, behavior: "instant" });
  };

  const handleAddAlert = async (input: {
    kind: "fx" | "gold";
    baseCurrency: string;
    targetCurrency: string;
    purity?: GoldPurity;
    direction: "above" | "below";
    targetValue: number;
    label?: string;
    notifyEmail?: string;
  }) => {
    const res = await createAlert({ ...input, deviceId }, accessToken);
    setAlertsMode(res.mode);
    setEmailConfigured(res.emailConfigured);
    setDefaultEmailSet(res.defaultEmailSet);
    setCanAddExtraEmails(res.canAddExtraEmails);
    setAlerts((prev) => {
      const next = [res.alert, ...prev];
      saveLocalAlerts(next);
      return next;
    });
  };

  const handleDeleteAlert = async (id: string) => {
    setAlerts((prev) => {
      const next = prev.filter((a) => a.id !== id);
      saveLocalAlerts(next);
      return next;
    });
    await removeAlert(id, deviceId, accessToken);
  };

  const handleCheckAlertEmails = async () => {
    const res = await checkAndSendAlertEmails(deviceId, accessToken);
    if (Array.isArray(res.alerts)) {
      setAlerts(res.alerts);
    }
    return res;
  };

  const handleSignOut = async () => {
    if (!supabaseClient) return;
    await supabaseClient.auth.signOut();
    setAlerts([]);
  };

  const tabs: Array<{ id: TabId; label: string; shortLabel: string; icon: typeof ArrowLeftRight }> = [
    { id: "converter", label: "Converter", shortLabel: "Converter", icon: ArrowLeftRight },
    { id: "gold", label: "Gold & Silver", shortLabel: "Gold & Silver", icon: Coins },
    { id: "board", label: "FX Rates", shortLabel: "FX Rates", icon: Globe2 },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Sticky Top Header */}
      <header className="sticky top-0 z-30 border-b border-slate-200/90 dark:border-slate-800/90 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          {/* Brand + Live Status */}
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <Activity className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-base sm:text-lg font-extrabold tracking-tight text-slate-900 dark:text-white leading-none">
                  RatePulse
                </h1>
                {data && (
                  <span
                    className={`hidden sm:inline-flex items-center gap-1.5 text-[11px] font-medium px-2 py-0.5 rounded-full ${
                      data.fromCache
                        ? "bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300"
                        : "bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300"
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        data.fromCache ? "bg-amber-500" : "bg-emerald-500"
                      }`}
                    />
                    {data.fromCache
                      ? `Cached · ${formatRelativeTime(data.updatedAt, nowMs)}`
                      : `Updated ${formatRelativeTime(data.updatedAt, nowMs)}`}
                  </span>
                )}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 sm:hidden truncate mt-0.5 flex items-center gap-1.5">
                {data ? (
                  <>
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        data.fromCache ? "bg-amber-500" : "bg-emerald-500"
                      }`}
                    />
                    <span>
                      {data.fromCache ? "Cached" : "Updated"} {formatRelativeTime(data.updatedAt, nowMs)}
                    </span>
                  </>
                ) : (
                  <span>Live FX & Gold Rates</span>
                )}
              </div>
            </div>
          </div>

          {/* Action Controls */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void refreshRates(false)}
              disabled={refreshing}
              title="Refresh live rates"
              className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:border-emerald-500 text-xs font-semibold text-slate-700 dark:text-slate-200 disabled:opacity-60 transition-colors"
            >
              <RefreshCw className="w-4 h-4" />
              <span className="hidden sm:inline">{refreshing ? "Updating..." : "Refresh"}</span>
            </button>

            <button
              type="button"
              onClick={() => setAutoRefresh((v) => !v)}
              title={
                autoRefresh
                  ? "Auto-refresh every 60s is ON (click to pause)"
                  : "Auto-refresh every 60s is OFF (click to enable)"
              }
              aria-label="Toggle automatic 60-second rate refresh"
              aria-pressed={autoRefresh}
              className={`inline-flex items-center justify-center gap-1.5 min-h-[40px] px-2.5 sm:px-3 rounded-xl border text-xs font-semibold transition-colors ${
                autoRefresh
                  ? "border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300"
                  : "border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-500 dark:text-slate-400"
              }`}
            >
              <Timer className="w-4 h-4" />
              <span className="hidden sm:inline">Auto 60s</span>
            </button>

            {authConfig.enabled && supabaseClient && (
              userEmail ? (
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  title={`Signed in as ${userEmail} — click to sign out`}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-2.5 sm:px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:border-rose-400 hover:text-rose-600 dark:hover:text-rose-400 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors"
                >
                  <User className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span className="hidden md:inline max-w-[130px] truncate">{userEmail}</span>
                  <LogOut className="w-3.5 h-3.5 shrink-0" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowAuthModal(true)}
                  title="Sign in for private cross-device rate alerts"
                  className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors"
                >
                  <LogIn className="w-4 h-4" />
                  <span>Sign In</span>
                </button>
              )
            )}

            <button
              type="button"
              onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
              aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
              title={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
              className="inline-flex items-center justify-center w-10 h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:border-emerald-500 text-slate-700 dark:text-slate-200 transition-colors"
            >
              {theme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 pt-5 pb-24 md:pb-12">
        {/* Desktop Segmented Navigation */}
        <nav
          aria-label="Primary sections"
          className="hidden md:grid grid-cols-3 gap-2 p-1.5 rounded-2xl bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 mb-6"
        >
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-xl text-sm font-semibold transition-colors ${
                  active
                    ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs"
                    : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{tab.label}</span>
                {tab.id === "board" && triggeredCount > 0 && (
                  <span className="ml-0.5 inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-emerald-600 text-white text-[11px] font-bold tabular-nums">
                    {triggeredCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Non-blocking Error Banner */}
        {error && (
          <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/40 px-4 py-3 text-sm text-rose-800 dark:text-rose-200">
            <div className="flex items-center gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span className="truncate">{error}</span>
            </div>
            <button
              type="button"
              onClick={() => void refreshRates(false)}
              className="shrink-0 text-xs font-bold underline"
            >
              Retry
            </button>
          </div>
        )}

        {/* Loading State (only when no cached rates exist yet) */}
        {loading && !data ? (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center">
            <div className="text-base font-semibold text-slate-900 dark:text-white">
              Fetching live FX & Gold market rates...
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Connecting to live currency & international bullion feeds
            </p>
          </div>
        ) : data ? (
          <>
            {activeTab === "converter" && (
              <ConverterTab
                data={data}
                sortedCodes={sortedCodes}
                fromCurrency={fromCurrency}
                toCurrency={toCurrency}
                onChangeFrom={setFromCurrency}
                onChangeTo={setToCurrency}
                onSwap={handleSwap}
              />
            )}

            {activeTab === "gold" && (
              <GoldTab data={data} sortedCodes={sortedCodes} />
            )}

            {activeTab === "board" && (
              <FxBoardTab
                data={data}
                sortedCodes={sortedCodes}
                alerts={alerts}
                alertsMode={alertsMode}
                emailConfigured={emailConfigured}
                defaultEmailSet={defaultEmailSet}
                authEnabled={authConfig.enabled}
                supabaseClient={supabaseClient}
                userEmail={userEmail}
                canAddExtraEmails={canAddExtraEmails}
                onSignOut={handleSignOut}
                onAddAlert={handleAddAlert}
                onDeleteAlert={handleDeleteAlert}
                onCheckAlertEmails={handleCheckAlertEmails}
                onConvertPair={handleConvertPair}
              />
            )}
          </>
        ) : (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              Unable to reach live market feeds. Please check your connection and try again.
            </p>
            <button
              type="button"
              onClick={() => void refreshRates(true)}
              className="mt-4 inline-flex items-center gap-2 min-h-[42px] px-4 rounded-xl bg-emerald-600 text-white text-sm font-semibold"
            >
              <RefreshCw className="w-4 h-4" /> Try Again
            </button>
          </div>
        )}

        {/* Subtle Footer */}
        <footer className="mt-10 pt-6 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              Built by{" "}
              <a
                href="https://manikandanmuthiah.com/"
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-slate-700 dark:text-slate-200 hover:text-emerald-600 dark:hover:text-emerald-400 underline underline-offset-2"
              >
                Manikandan Muthiah
              </a>{" "}
              ·{" "}
              <a
                href="https://manikandanmuthiah.netlify.app/"
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-emerald-600 dark:hover:text-emerald-400 underline underline-offset-2"
              >
                Portfolio
              </a>
            </div>
            {data && (
              <div className="text-[11px] text-slate-400 dark:text-slate-500">
                FX: {data.fxSource} · Metals: {data.metalSource}
              </div>
            )}
          </div>
          <p className="text-[11px] text-slate-400 dark:text-slate-500 leading-relaxed">
            Rates shown are informational mid-market currency and international spot bullion reference rates. Exchange houses, banks, and jewellery showrooms may apply spreads, making charges, or local duties.
          </p>
        </footer>
      </main>

      {/* Sign-In Modal (when opened from header) */}
      {showAuthModal && supabaseClient && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Sign in to RatePulse"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60"
          onClick={() => setShowAuthModal(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-3">
              <span className="text-sm font-bold text-slate-900 dark:text-white">
                RatePulse Account
              </span>
              <button
                type="button"
                onClick={() => setShowAuthModal(false)}
                aria-label="Close sign in dialog"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <AuthCard
              supabase={supabaseClient}
              compact
              onSuccess={() => setShowAuthModal(false)}
            />
          </div>
        </div>
      )}

      {/* Fixed Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid grid-cols-3">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id);
                  window.scrollTo({ top: 0, behavior: "instant" });
                }}
                className={`relative flex flex-col items-center justify-center gap-1 min-h-[60px] py-2 text-[11px] font-semibold transition-colors ${
                  active
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-slate-500 dark:text-slate-400"
                }`}
              >
                {active && (
                  <span className="absolute top-0 inset-x-6 h-0.5 rounded-b-full bg-emerald-600 dark:bg-emerald-400" />
                )}
                <div className="relative">
                  <Icon className="w-5 h-5" />
                  {tab.id === "board" && triggeredCount > 0 && (
                    <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-emerald-600 text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                      {triggeredCount}
                    </span>
                  )}
                </div>
                <span>{tab.shortLabel}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
