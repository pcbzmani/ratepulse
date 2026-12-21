import type { Config } from "@netlify/functions";
import {
  escapeHtml,
  evaluateMarketAlert,
  fetchUnifiedMarketData,
  getDefaultAlertRecipient,
  isEmailConfigured,
  isSupabaseConfigured,
  isValidEmail,
  sendAlertEmail,
  supabaseRest,
} from "./_shared.mts";

interface StoredAlertRow {
  id: string;
  device_id: string;
  kind: "fx" | "gold";
  base_currency: string;
  target_currency: string;
  purity: string | null;
  direction: "above" | "below";
  target_value: number | string;
  label: string | null;
  notify_email?: string | null;
  last_notified_at?: string | null;
  created_at: string;
}

const SNAPSHOT_INTERVAL_MS = 5.5 * 60 * 60 * 1000; // Persist a historical snapshot ~every 6 hours
const ALERT_COOLDOWN_MS = 24 * 60 * 60 * 1000; // Prevent duplicate emails within 24 hours per alert

const PURITY_LABELS: Record<string, string> = {
  k24: "24K Gold (99.9%)",
  k22: "22K Gold (91.6%)",
  k21: "21K Gold (87.5%)",
  k18: "18K Gold (75.0%)",
};

function formatAlertValue(kind: "fx" | "gold", value: number, targetCurrency: string): string {
  if (kind === "gold") {
    return `${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${targetCurrency}/g`;
  }
  const decimals = value >= 100 ? 2 : value >= 1 ? 4 : 6;
  return `${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: decimals })} ${targetCurrency}`;
}

function buildAlertEmail(params: {
  alert: StoredAlertRow;
  currentValue: number;
  targetValue: number;
  updatedAt: string;
}) {
  const { alert, currentValue, targetValue, updatedAt } = params;
  const appUrl = (process.env.URL?.trim() || "https://ratepulse-fx.netlify.app").replace(/\/+$/, "");

  const title =
    alert.kind === "gold"
      ? `${PURITY_LABELS[alert.purity ?? "k22"] ?? "22K Gold"} (${alert.target_currency}/g)`
      : `${alert.base_currency} → ${alert.target_currency}`;

  const conditionText = alert.direction === "above" ? "rose above (≥)" : "dropped below (≤)";
  const conditionSymbol = alert.direction === "above" ? "≥" : "≤";
  const currentFormatted = formatAlertValue(alert.kind, currentValue, alert.target_currency);
  const targetFormatted = formatAlertValue(alert.kind, targetValue, alert.target_currency);

  const subject = `RatePulse Alert: ${title} hit ${currentFormatted}`;

  const noteLineText = alert.label ? `\nNote: ${alert.label}` : "";
  const text = [
    `Your RatePulse target alert was triggered!`,
    ``,
    `Asset / Pair: ${title}`,
    `Live Rate:    ${currentFormatted}`,
    `Your Target:  ${conditionSymbol} ${targetFormatted} (${conditionText})`,
    noteLineText,
    ``,
    `Checked at:   ${updatedAt} (UTC)`,
    `Open RatePulse: ${appUrl}`,
    ``,
    `To avoid repeat spam, this alert pauses email notifications for 24 hours. Delete or update it anytime in RatePulse → FX Rates → Target Rate Alerts.`,
  ]
    .filter((line) => line !== undefined)
    .join("\n");

  const safeTitle = escapeHtml(title);
  const safeCurrent = escapeHtml(currentFormatted);
  const safeTarget = escapeHtml(`${conditionSymbol} ${targetFormatted}`);
  const safeLabel = alert.label ? escapeHtml(alert.label) : "";
  const safeTime = escapeHtml(updatedAt);
  const safeUrl = escapeHtml(appUrl);

  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
    <div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;">
      <div style="background:#059669;color:#ffffff;padding:18px 24px;">
        <div style="font-size:12px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;opacity:0.9;">RatePulse Target Alert</div>
        <div style="font-size:20px;font-weight:800;margin-top:4px;">${safeTitle}</div>
      </div>
      <div style="padding:24px;">
        <p style="margin:0 0 16px;font-size:14px;color:#334155;">
          Your alert condition was met: the live rate <strong>${escapeHtml(conditionText)}</strong> your target.
        </p>
        <table style="width:100%;border-collapse:collapse;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;">
          <tr>
            <td style="padding:12px 16px;font-size:12px;color:#64748b;border-bottom:1px solid #e2e8f0;">Live Rate</td>
            <td style="padding:12px 16px;font-size:16px;font-weight:800;color:#059669;text-align:right;border-bottom:1px solid #e2e8f0;">${safeCurrent}</td>
          </tr>
          <tr>
            <td style="padding:12px 16px;font-size:12px;color:#64748b;">Target Condition</td>
            <td style="padding:12px 16px;font-size:14px;font-weight:700;color:#0f172a;text-align:right;">${safeTarget}</td>
          </tr>
          ${
            safeLabel
              ? `<tr>
            <td style="padding:12px 16px;font-size:12px;color:#64748b;border-top:1px solid #e2e8f0;">Your Note</td>
            <td style="padding:12px 16px;font-size:13px;color:#334155;text-align:right;border-top:1px solid #e2e8f0;">${safeLabel}</td>
          </tr>`
              : ""
          }
        </table>
        <div style="margin-top:20px;text-align:center;">
          <a href="${safeUrl}" style="display:inline-block;padding:12px 22px;background:#059669;color:#ffffff;text-decoration:none;border-radius:10px;font-size:14px;font-weight:700;">Open RatePulse Live Board →</a>
        </div>
        <p style="margin:20px 0 0;font-size:11px;color:#64748b;line-height:1.5;">
          Checked at ${safeTime} UTC. Cooldown: this alert won't email again for 24 hours. Manage or delete alerts anytime in RatePulse → FX Rates.
        </p>
      </div>
    </div>
  </body>
</html>`;

  return { subject, html, text };
}

export default async function handler(): Promise<Response> {
  if (!isSupabaseConfigured()) {
    console.log("[snapshot-cron] Supabase not configured — skipping snapshot & alert check.");
    return new Response(
      JSON.stringify({ ok: true, skipped: true, reason: "supabase_not_configured" }),
      {
        status: 200,
        headers: { "Content-Type": "application/json" },
      },
    );
  }

  try {
    const data = await fetchUnifiedMarketData();
    const nowMs = Date.now();
    let snapshotInserted = false;

    // 1. Persist a historical snapshot roughly every 6 hours (keeps 90+ days cleanly inside query limits)
    try {
      const latest = await supabaseRest<Array<{ captured_at: string }>>(
        "rate_snapshots?select=captured_at&order=captured_at.desc&limit=1",
      );
      const lastCapturedMs = latest?.[0]?.captured_at ? Date.parse(latest[0].captured_at) : 0;

      if (!lastCapturedMs || nowMs - lastCapturedMs >= SNAPSHOT_INTERVAL_MS) {
        await supabaseRest("rate_snapshots", {
          method: "POST",
          headers: { Prefer: "return=minimal" },
          body: JSON.stringify({
            captured_at: data.updatedAt,
            fx_source: data.fxSource,
            metal_source: data.metalSource,
            gold_usd_oz: data.metals.goldUsdOz,
            silver_usd_oz: data.metals.silverUsdOz,
            rates: data.rates,
          }),
        });
        snapshotInserted = true;
      }
    } catch (snapErr) {
      console.error(
        "[snapshot-cron] Snapshot check/insert failed:",
        snapErr instanceof Error ? snapErr.message : snapErr,
      );
    }

    // 2. Evaluate all active target alerts and send email notifications (24h cooldown per alert)
    let alertsChecked = 0;
    let alertsTriggered = 0;
    let emailsSent = 0;
    let emailErrors = 0;

    const emailEnabled = isEmailConfigured();
    const defaultRecipient = getDefaultAlertRecipient();

    try {
      const alerts =
        (await supabaseRest<StoredAlertRow[]>(
          "rate_alerts?select=*&order=created_at.desc&limit=500",
        )) ?? [];
      alertsChecked = alerts.length;

      for (const alert of alerts) {
        const { currentValue, targetValue, triggered } = evaluateMarketAlert(alert, data);
        if (!triggered) continue;
        alertsTriggered += 1;

        if (!emailEnabled) continue;

        const lastNotifiedMs = alert.last_notified_at ? Date.parse(alert.last_notified_at) : 0;
        if (lastNotifiedMs && nowMs - lastNotifiedMs < ALERT_COOLDOWN_MS) {
          continue;
        }

        const recipient =
          alert.notify_email && isValidEmail(alert.notify_email)
            ? alert.notify_email.trim().toLowerCase()
            : defaultRecipient;

        if (!recipient) continue;

        try {
          const email = buildAlertEmail({
            alert,
            currentValue,
            targetValue,
            updatedAt: data.updatedAt,
          });
          await sendAlertEmail({
            to: recipient,
            subject: email.subject,
            html: email.html,
            text: email.text,
          });
          emailsSent += 1;

          // Record cooldown timestamp in Supabase
          try {
            await supabaseRest(`rate_alerts?id=eq.${encodeURIComponent(alert.id)}`, {
              method: "PATCH",
              headers: { Prefer: "return=minimal" },
              body: JSON.stringify({ last_notified_at: data.updatedAt }),
            });
          } catch (patchErr) {
            console.warn(
              `[snapshot-cron] Could not update last_notified_at for alert ${alert.id}:`,
              patchErr instanceof Error ? patchErr.message : patchErr,
            );
          }
        } catch (mailErr) {
          emailErrors += 1;
          console.error(
            `[snapshot-cron] Failed to email alert ${alert.id}:`,
            mailErr instanceof Error ? mailErr.message : mailErr,
          );
        }
      }
    } catch (alertErr) {
      console.error(
        "[snapshot-cron] Failed to load/evaluate rate_alerts:",
        alertErr instanceof Error ? alertErr.message : alertErr,
      );
    }

    const summary = {
      ok: true,
      capturedAt: data.updatedAt,
      snapshotInserted,
      emailEnabled,
      alertsChecked,
      alertsTriggered,
      emailsSent,
      emailErrors,
    };

    console.log(
      `[snapshot-cron] Done: snapshot=${snapshotInserted}, checked=${alertsChecked}, triggered=${alertsTriggered}, emailed=${emailsSent}, errors=${emailErrors}`,
    );

    return new Response(JSON.stringify(summary), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Scheduled cron failed";
    console.error("[snapshot-cron] Error:", message);
    return new Response(JSON.stringify({ ok: false, error: message }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
}

// Runs every hour on the hour: checks all target alerts & persists a 6-hourly market snapshot
export const config: Config = {
  schedule: "0 * * * *",
};
