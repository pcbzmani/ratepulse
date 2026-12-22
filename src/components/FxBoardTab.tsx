import { useMemo, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ArrowRightLeft,
  Bell,
  BellRing,
  Cloud,
  HardDrive,
  Lock,
  LogOut,
  Mail,
  Plus,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { getCurrencyMeta, MAJOR_GULF_CODES } from "../data/currencies";
import {
  formatMoney,
  formatRate,
  formatRelativeTime,
  getCrossRate,
  getGoldPriceInCurrency,
  PURITY_INFO,
} from "../lib/format";
import type { GoldPurity, RateAlert, RatesPayload } from "../types/rates";
import { AuthCard } from "./AuthCard";
import { CurrencySelect } from "./CurrencySelect";

const ALERT_EMAIL_STORAGE_KEY = "rp_alert_email_v1";
const SIMPLE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MAX_ALERT_EMAILS = 5;

function parseClientEmailList(raw: string): {
  emails: string[];
  invalid: string[];
  tooMany: boolean;
} {
  if (!raw.trim()) return { emails: [], invalid: [], tooMany: false };
  const unique = Array.from(
    new Set(
      raw
        .split(/[,;\s]+/)
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean),
    ),
  );
  const emails: string[] = [];
  const invalid: string[] = [];
  for (const item of unique) {
    if (SIMPLE_EMAIL_RE.test(item)) emails.push(item);
    else invalid.push(item);
  }
  return {
    emails: emails.slice(0, MAX_ALERT_EMAILS),
    invalid,
    tooMany: emails.length > MAX_ALERT_EMAILS,
  };
}

interface FxBoardTabProps {
  data: RatesPayload;
  sortedCodes: string[];
  alerts: RateAlert[];
  alertsMode: "supabase" | "local" | "auth_required";
  emailConfigured: boolean;
  defaultEmailSet: boolean;
  authEnabled: boolean;
  supabaseClient: SupabaseClient | null;
  userEmail: string | null;
  canAddExtraEmails: boolean;
  onSignOut: () => Promise<void>;
  onAddAlert: (input: {
    kind: "fx" | "gold";
    baseCurrency: string;
    targetCurrency: string;
    purity?: GoldPurity;
    direction: "above" | "below";
    targetValue: number;
    label?: string;
    notifyEmail?: string;
  }) => Promise<void>;
  onDeleteAlert: (id: string) => Promise<void>;
  onCheckAlertEmails: () => Promise<{
    ok: boolean;
    emailsSent: number;
    alertsTriggered: number;
    error?: string;
  }>;
  onConvertPair: (base: string, target: string) => void;
}

const BASE_QUICK_PILLS = ["QAR", "USD", "INR", "AED", "EUR", "GBP"];

export function evaluateAlert(
  alert: RateAlert,
  data: RatesPayload,
): { currentValue: number; triggered: boolean; deltaPct: number } {
  const currentValue =
    alert.kind === "gold"
      ? getGoldPriceInCurrency(data, alert.purity ?? "k22", alert.targetCurrency, "1g")
      : getCrossRate(data.rates, alert.baseCurrency, alert.targetCurrency);

  const triggered =
    currentValue > 0 &&
    (alert.direction === "above"
      ? currentValue >= alert.targetValue
      : currentValue <= alert.targetValue);

  const deltaPct =
    alert.targetValue > 0 ? ((currentValue - alert.targetValue) / alert.targetValue) * 100 : 0;

  return { currentValue, triggered, deltaPct };
}

export function FxBoardTab({
  data,
  sortedCodes,
  alerts,
  alertsMode,
  emailConfigured,
  defaultEmailSet,
  authEnabled,
  supabaseClient,
  userEmail,
  canAddExtraEmails,
  onSignOut,
  onAddAlert,
  onDeleteAlert,
  onCheckAlertEmails,
  onConvertPair,
}: FxBoardTabProps) {
  const [baseCurrency, setBaseCurrency] = useState<string>("QAR");
  const [scope, setScope] = useState<"major" | "all">("major");
  const [search, setSearch] = useState<string>("");

  // New Alert Form State
  const [alertKind, setAlertKind] = useState<"fx" | "gold">("fx");
  const [alertBase, setAlertBase] = useState<string>("QAR");
  const [alertTarget, setAlertTarget] = useState<string>("INR");
  const [alertPurity, setAlertPurity] = useState<GoldPurity>("k22");
  const [alertDirection, setAlertDirection] = useState<"above" | "below">("above");
  const [alertValue, setAlertValue] = useState<string>("");
  const [alertLabel, setAlertLabel] = useState<string>("");
  const [alertEmail, setAlertEmail] = useState<string>(() => {
    try {
      return localStorage.getItem(ALERT_EMAIL_STORAGE_KEY) ?? "";
    } catch {
      return "";
    }
  });
  const [alertError, setAlertError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [checkingEmail, setCheckingEmail] = useState(false);
  const [checkFeedback, setCheckFeedback] = useState<{
    kind: "success" | "info" | "error";
    text: string;
  } | null>(null);

  const pendingTriggeredCount = useMemo(
    () =>
      alerts.reduce((acc, alert) => {
        if (alert.lastNotifiedAt) return acc;
        return acc + (evaluateAlert(alert, data).triggered ? 1 : 0);
      }, 0),
    [alerts, data],
  );

  const handleCheckEmailsNow = async () => {
    setCheckingEmail(true);
    setCheckFeedback(null);
    try {
      const res = await onCheckAlertEmails();
      if (!res.ok) {
        setCheckFeedback({
          kind: "error",
          text: res.error || "Email send failed — verify SMTP_USER and SMTP_PASS in Netlify.",
        });
      } else if (res.emailsSent > 0) {
        setCheckFeedback({
          kind: "success",
          text: `Sent ${res.emailsSent} alert email${res.emailsSent > 1 ? "s" : ""}! Check your inbox (and Spam folder just in case).`,
        });
      } else {
        setCheckFeedback({
          kind: "info",
          text: "No new triggered alerts waiting to be emailed right now.",
        });
      }
    } catch (err) {
      setCheckFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not check/send alert emails.",
      });
    } finally {
      setCheckingEmail(false);
    }
  };

  const currentPreviewValue =
    alertKind === "gold"
      ? getGoldPriceInCurrency(data, alertPurity, alertTarget, "1g")
      : getCrossRate(data.rates, alertBase, alertTarget);

  const boardRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const pool =
      scope === "major"
        ? MAJOR_GULF_CODES.filter((c) => c in data.rates)
        : sortedCodes;

    return pool
      .filter((code) => code !== baseCurrency)
      .map((code) => {
        const meta = getCurrencyMeta(code);
        const direct = getCrossRate(data.rates, baseCurrency, code);
        const inverse = direct > 0 ? 1 / direct : 0;
        return { code, meta, direct, inverse };
      })
      .filter((row) => {
        if (!q) return true;
        return (
          row.code.toLowerCase().includes(q) ||
          row.meta.name.toLowerCase().includes(q)
        );
      });
  }, [baseCurrency, data.rates, scope, search, sortedCodes]);

  const handleSubmitAlert = async (e: React.FormEvent) => {
    e.preventDefault();
    setAlertError(null);
    const num = Number(alertValue);
    if (!Number.isFinite(num) || num <= 0) {
      setAlertError("Enter a valid positive target rate.");
      return;
    }
    const parsed =
      authEnabled && userEmail && !canAddExtraEmails
        ? { emails: [userEmail], invalid: [], tooMany: false }
        : parseClientEmailList(alertEmail);
    if (parsed.invalid.length > 0) {
      setAlertError(`Invalid email address: ${parsed.invalid[0]}`);
      return;
    }
    if (parsed.tooMany) {
      setAlertError(`You can enter up to ${MAX_ALERT_EMAILS} comma-separated emails.`);
      return;
    }
    const cleanEmail = parsed.emails.join(", ");
    setSubmitting(true);
    try {
      await onAddAlert({
        kind: alertKind,
        baseCurrency: alertKind === "gold" ? "XAU" : alertBase,
        targetCurrency: alertTarget,
        purity: alertKind === "gold" ? alertPurity : undefined,
        direction: alertDirection,
        targetValue: num,
        label: alertLabel.trim() || undefined,
        notifyEmail: cleanEmail || undefined,
      });
      if (cleanEmail) {
        try {
          localStorage.setItem(ALERT_EMAIL_STORAGE_KEY, cleanEmail);
        } catch {
          // Ignore storage quota errors
        }
      }
      setAlertValue("");
      setAlertLabel("");
    } catch (err) {
      setAlertError(err instanceof Error ? err.message : "Could not save alert");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Target Rate Alerts Panel */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <Bell className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Target Rate Alerts
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Checks once daily (7:00 AM Doha / 9:30 AM IST) and sends a one-time email to the recipient(s) you set
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
              {alertsMode === "auth_required" ? (
                <>
                  <Lock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                  Sign In Required
                </>
              ) : alertsMode === "supabase" ? (
                <>
                  <Cloud className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  {userEmail ? "Private Cloud Synced" : "Cloud Synced"}
                </>
              ) : (
                <>
                  <HardDrive className="w-3.5 h-3.5 text-slate-500" />
                  Saved on Device
                </>
              )}
            </span>

            {userEmail && (
              <button
                type="button"
                onClick={() => void onSignOut()}
                title="Sign out"
                className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-800 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-slate-600 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-400 transition-colors"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                <span className="max-w-[160px] truncate">{userEmail}</span>
                <LogOut className="w-3 h-3" />
              </button>
            )}

            {(alertsMode === "supabase" || alertsMode === "auth_required") && (
              <span
                className={`inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1 rounded-full ${
                  emailConfigured
                    ? "bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300"
                    : "bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300"
                }`}
              >
                <Mail className="w-3.5 h-3.5" />
                {emailConfigured ? "Email Alerts · Daily (1×)" : "Email Pending Setup"}
              </span>
            )}

            {alertsMode === "supabase" && emailConfigured && pendingTriggeredCount > 0 && (
              <button
                type="button"
                onClick={() => void handleCheckEmailsNow()}
                disabled={checkingEmail}
                className="inline-flex items-center gap-1.5 min-h-[28px] px-3 py-1 rounded-full bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-[11px] font-semibold transition-colors"
              >
                <Send className="w-3 h-3" />
                {checkingEmail
                  ? "Sending..."
                  : `Send Triggered Email (${pendingTriggeredCount})`}
              </button>
            )}
          </div>
        </div>

        {checkFeedback && (
          <div
            className={`mb-3 rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
              checkFeedback.kind === "success"
                ? "border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-200"
                : checkFeedback.kind === "error"
                  ? "border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 text-rose-800 dark:text-rose-200"
                  : "border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200"
            }`}
          >
            {checkFeedback.text}
          </div>
        )}

        {/* Sign-In Gate when Supabase Auth is active and user is not signed in */}
        {authEnabled && !userEmail && supabaseClient ? (
          <AuthCard supabase={supabaseClient} />
        ) : (
        <>
        {/* Create Alert Form */}
        <form
          onSubmit={handleSubmitAlert}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3.5 space-y-3"
        >
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg bg-slate-200/70 dark:bg-slate-800 p-0.5">
              <button
                type="button"
                onClick={() => setAlertKind("fx")}
                className={`min-h-[34px] px-3 rounded-md text-xs font-semibold ${
                  alertKind === "fx"
                    ? "bg-white dark:bg-slate-700 text-slate-900 dark:text-white"
                    : "text-slate-600 dark:text-slate-400"
                }`}
              >
                FX Pair Alert
              </button>
              <button
                type="button"
                onClick={() => setAlertKind("gold")}
                className={`min-h-[34px] px-3 rounded-md text-xs font-semibold ${
                  alertKind === "gold"
                    ? "bg-white dark:bg-slate-700 text-slate-900 dark:text-white"
                    : "text-slate-600 dark:text-slate-400"
                }`}
              >
                Gold / Gram Alert
              </button>
            </div>

            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              Current:{" "}
              <strong className="text-slate-900 dark:text-white">
                {alertKind === "gold"
                  ? formatMoney(currentPreviewValue, alertTarget, 2)
                  : `${formatRate(currentPreviewValue)} ${alertTarget}`}
              </strong>
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
            {alertKind === "fx" ? (
              <CurrencySelect
                value={alertBase}
                codes={sortedCodes}
                onChange={setAlertBase}
                label="Alert Base Currency"
                compact
              />
            ) : (
              <select
                value={alertPurity}
                onChange={(e) => setAlertPurity(e.target.value as GoldPurity)}
                aria-label="Gold purity"
                className="min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-semibold text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500"
              >
                <option value="k22">22K Gold / g</option>
                <option value="k24">24K Gold / g</option>
                <option value="k21">21K Gold / g</option>
                <option value="k18">18K Gold / g</option>
              </select>
            )}

            <CurrencySelect
              value={alertTarget}
              codes={sortedCodes}
              onChange={setAlertTarget}
              label="Alert Target Currency"
              compact
            />

            <select
              value={alertDirection}
              onChange={(e) => setAlertDirection(e.target.value as "above" | "below")}
              aria-label="Alert condition"
              className="min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-medium text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500"
            >
              <option value="above">Goes Above (≥)</option>
              <option value="below">Drops Below (≤)</option>
            </select>

            <input
              type="number"
              step="any"
              min="0"
              value={alertValue}
              onChange={(e) => setAlertValue(e.target.value)}
              placeholder={
                alertKind === "gold"
                  ? `Target (${alertTarget}/g)`
                  : `Target (${formatRate(currentPreviewValue)})`
              }
              className="min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-semibold text-slate-900 dark:text-white tabular-nums focus:outline-none focus:border-emerald-500"
              required
            />

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-sm font-semibold transition-colors"
            >
              <Plus className="w-4 h-4" />
              {submitting ? "Saving..." : "Add Alert"}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {authEnabled && userEmail && !canAddExtraEmails ? (
              <div className="flex items-center gap-2 min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-900/70 text-xs text-slate-600 dark:text-slate-300">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span className="truncate">
                  Verified alert inbox: <strong className="text-slate-900 dark:text-white">{userEmail}</strong>
                </span>
              </div>
            ) : (
              <div className="relative">
                <Mail className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  inputMode="email"
                  value={alertEmail}
                  onChange={(e) => setAlertEmail(e.target.value)}
                  maxLength={320}
                  placeholder={
                    userEmail
                      ? `${userEmail} (add comma-separated family emails if needed)`
                      : defaultEmailSet
                        ? "Your email(s), comma-separated (optional)"
                        : "Your email(s), e.g. you@gmail.com, wife@gmail.com"
                  }
                  aria-label="Alert notification email addresses"
                  className="w-full min-h-[38px] pl-8 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-emerald-500"
                />
              </div>
            )}

            <input
              type="text"
              value={alertLabel}
              onChange={(e) => setAlertLabel(e.target.value)}
              maxLength={80}
              placeholder="Optional note (e.g. Send monthly remittance to India)"
              aria-label="Alert note"
              className="w-full min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-emerald-500"
            />
          </div>

          {alertError && (
            <p className="text-xs font-medium text-rose-600 dark:text-rose-400">{alertError}</p>
          )}
        </form>

        {/* Active Alerts List */}
        {alerts.length === 0 ? (
          <div className="mt-3 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 px-4 py-5 text-center text-xs text-slate-500 dark:text-slate-400">
            No target alerts yet. Add a QAR → INR or 22K Gold target above to monitor live rates automatically.
          </div>
        ) : (
          <div className="mt-3 space-y-2">
            {alerts.map((alert) => {
              const { currentValue, triggered, deltaPct } = evaluateAlert(alert, data);
              const title =
                alert.kind === "gold"
                  ? `${PURITY_INFO[alert.purity ?? "k22"].label} (${alert.targetCurrency}/g)`
                  : `${alert.baseCurrency} → ${alert.targetCurrency}`;

              return (
                <div
                  key={alert.id}
                  className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3.5 ${
                    triggered
                      ? "border-emerald-400 dark:border-emerald-700 bg-emerald-50/70 dark:bg-emerald-950/35"
                      : "border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-sm text-slate-900 dark:text-white">
                        {title}
                      </span>
                      <span className="text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                        {alert.direction === "above" ? "≥" : "≤"}{" "}
                        {alert.kind === "gold"
                          ? formatMoney(alert.targetValue, alert.targetCurrency, 2)
                          : formatRate(alert.targetValue)}
                      </span>
                      {alert.lastNotifiedAt ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200">
                          <Mail className="w-3 h-3" />
                          Sent · Done
                        </span>
                      ) : triggered ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-600 text-white">
                          <BellRing className="w-3 h-3" />
                          Triggered!
                        </span>
                      ) : (
                        <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 tabular-nums">
                          {deltaPct >= 0 ? "+" : ""}
                          {deltaPct.toFixed(2)}% from target
                        </span>
                      )}
                    </div>
                    {alert.label && (
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {alert.label}
                      </div>
                    )}
                    {(alert.notifyEmail || alert.lastNotifiedAt || (emailConfigured && defaultEmailSet)) && (
                      <div className="flex flex-wrap items-center gap-2 mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                        {(alert.notifyEmail || (emailConfigured && defaultEmailSet)) && (
                          <span className="inline-flex items-center gap-1">
                            <Mail className="w-3 h-3 text-slate-400" />
                            {alert.notifyEmail ?? "Default alert email"}
                          </span>
                        )}
                        {alert.lastNotifiedAt && (
                          <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                            · Emailed {formatRelativeTime(alert.lastNotifiedAt, Date.now())}
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <div className="text-right tabular-nums">
                      <div className="text-[11px] text-slate-400">Live Rate</div>
                      <div className="text-sm font-bold text-slate-900 dark:text-white">
                        {alert.kind === "gold"
                          ? formatMoney(currentValue, alert.targetCurrency, 2)
                          : `${formatRate(currentValue)} ${alert.targetCurrency}`}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => onDeleteAlert(alert.id)}
                      aria-label="Delete alert"
                      className="inline-flex items-center justify-center w-9 h-9 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        </>
        )}
      </section>

      {/* Global FX Rates Board */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              Global FX Rates Board
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Live exchange rates quoted per 1 {baseCurrency} ({getCurrencyMeta(baseCurrency).name})
            </p>
          </div>

          <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-800 p-1">
            <button
              type="button"
              onClick={() => setScope("major")}
              className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold ${
                scope === "major"
                  ? "bg-white dark:bg-slate-700 text-slate-900 dark:text-white"
                  : "text-slate-600 dark:text-slate-400"
              }`}
            >
              Major & Gulf (25)
            </button>
            <button
              type="button"
              onClick={() => setScope("all")}
              className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold ${
                scope === "all"
                  ? "bg-white dark:bg-slate-700 text-slate-900 dark:text-white"
                  : "text-slate-600 dark:text-slate-400"
              }`}
            >
              All {sortedCodes.length}
            </button>
          </div>
        </div>

        {/* Base Currency Quick Selector + Search */}
        <div className="flex flex-col sm:flex-row gap-3 mb-4">
          <div className="flex flex-wrap items-center gap-1.5 flex-1">
            {BASE_QUICK_PILLS.map((code) => {
              const m = getCurrencyMeta(code);
              const active = baseCurrency === code;
              return (
                <button
                  key={code}
                  type="button"
                  onClick={() => setBaseCurrency(code)}
                  className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold transition-colors ${
                    active
                      ? "bg-emerald-600 text-white"
                      : "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700"
                  }`}
                >
                  {m.flag} {code}
                </button>
              );
            })}
            <CurrencySelect
              value={baseCurrency}
              codes={sortedCodes}
              onChange={setBaseCurrency}
              label="Select Base Currency"
              compact
            />
          </div>

          <div className="relative sm:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter currencies..."
              className="w-full min-h-[40px] pl-9 pr-8 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-emerald-500"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                aria-label="Clear filter"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Rates Table (Responsive) */}
        <div className="overflow-x-auto -mx-4 sm:mx-0">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                <th className="py-2.5 pl-4 sm:pl-3 pr-2">Currency</th>
                <th className="py-2.5 px-2 text-right">1 {baseCurrency} =</th>
                <th className="py-2.5 px-2 text-right hidden sm:table-cell">Inverse</th>
                <th className="py-2.5 pl-2 pr-4 sm:pr-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {boardRows.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                    No currencies match “{search}”.
                  </td>
                </tr>
              ) : (
                boardRows.map((row) => (
                  <tr
                    key={row.code}
                    className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-3 pl-4 sm:pl-3 pr-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="text-xl leading-none shrink-0" aria-hidden="true">
                          {row.meta.flag}
                        </span>
                        <div className="min-w-0">
                          <div className="font-semibold text-sm text-slate-900 dark:text-white">
                            {row.code}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-[140px] sm:max-w-[240px]">
                            {row.meta.name}
                          </div>
                        </div>
                      </div>
                    </td>

                    <td className="py-3 px-2 text-right tabular-nums">
                      <div className="text-sm font-bold text-slate-900 dark:text-white">
                        {formatRate(row.direct)}{" "}
                        <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                          {row.code}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400 sm:hidden">
                        1 {row.code} = {formatRate(row.inverse)} {baseCurrency}
                      </div>
                    </td>

                    <td className="py-3 px-2 text-right text-xs text-slate-500 dark:text-slate-400 tabular-nums hidden sm:table-cell">
                      1 {row.code} = {formatRate(row.inverse)} {baseCurrency}
                    </td>

                    <td className="py-3 pl-2 pr-4 sm:pr-3 text-right">
                      <button
                        type="button"
                        onClick={() => onConvertPair(baseCurrency, row.code)}
                        className="inline-flex items-center gap-1 min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:border-emerald-500 hover:text-emerald-700 dark:hover:text-emerald-400 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors"
                      >
                        <ArrowRightLeft className="w-3.5 h-3.5" />
                        Convert
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
