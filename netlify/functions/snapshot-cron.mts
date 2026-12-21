import type { Config } from "@netlify/functions";
import {
  fetchUnifiedMarketData,
  isSupabaseConfigured,
  supabaseRest,
} from "./_shared.mts";

export default async function handler(): Promise<Response> {
  if (!isSupabaseConfigured()) {
    console.log("[snapshot-cron] Supabase not configured — skipping snapshot.");
    return new Response(JSON.stringify({ ok: true, skipped: true, reason: "supabase_not_configured" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }

  try {
    const data = await fetchUnifiedMarketData();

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

    console.log(
      `[snapshot-cron] Stored snapshot at ${data.updatedAt} (Gold $${data.metals.goldUsdOz}/oz, QAR/INR ${(
        (data.rates.INR ?? 0) / (data.rates.QAR ?? 1)
      ).toFixed(4)})`,
    );

    return new Response(JSON.stringify({ ok: true, capturedAt: data.updatedAt }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Snapshot insert failed";
    console.error("[snapshot-cron] Error:", message);
    return new Response(JSON.stringify({ ok: false, error: message }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
}

export const config: Config = {
  schedule: "0 */6 * * *",
};
