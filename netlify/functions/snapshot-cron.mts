import type { Config } from "@netlify/functions";
import {
  fetchUnifiedMarketData,
  isEmailConfigured,
  isSupabaseConfigured,
  processDueAlertEmails,
  supabaseRest,
} from "./_shared.mts";

export default async function handler(): Promise<Response> {
  if (!isSupabaseConfigured()) {
    console.log("[snapshot-cron] Supabase not configured — skipping daily snapshot & alert check.");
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
    let snapshotInserted = false;

    // 1. Persist the daily market snapshot into Supabase Postgres
    try {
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
    } catch (snapErr) {
      console.error(
        "[snapshot-cron] Snapshot insert failed:",
        snapErr instanceof Error ? snapErr.message : snapErr,
      );
    }

    // 2. Evaluate all active (un-notified) target alerts once per day and send one-time emails
    let alertSummary = {
      alertsChecked: 0,
      alertsTriggered: 0,
      emailsSent: 0,
      emailErrors: 0,
      errorMessages: [] as string[],
    };

    try {
      alertSummary = await processDueAlertEmails({ data });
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
      emailEnabled: isEmailConfigured(),
      alertsChecked: alertSummary.alertsChecked,
      alertsTriggered: alertSummary.alertsTriggered,
      emailsSent: alertSummary.emailsSent,
      emailErrors: alertSummary.emailErrors,
    };

    console.log(
      `[snapshot-cron] Daily run done: snapshot=${snapshotInserted}, checked=${summary.alertsChecked}, triggered=${summary.alertsTriggered}, emailed=${summary.emailsSent}, errors=${summary.emailErrors}`,
    );

    return new Response(JSON.stringify(summary), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Daily scheduled cron failed";
    console.error("[snapshot-cron] Error:", message);
    return new Response(JSON.stringify({ ok: false, error: message }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
}

// Runs once daily at 04:00 UTC (07:00 AM Doha / 09:30 AM IST):
// persists daily market snapshot & sends one-time email alerts to each alert's user email(s).
export const config: Config = {
  schedule: "0 4 * * *",
};
