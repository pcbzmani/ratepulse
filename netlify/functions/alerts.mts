import type { Config, Context } from "@netlify/functions";
import {
  fetchUnifiedMarketData,
  getDefaultAlertRecipients,
  getEmailProvider,
  isEmailConfigured,
  isSupabaseConfigured,
  jsonResponse,
  MAX_ALERT_RECIPIENTS,
  optionsResponse,
  parseEmailList,
  processDueAlertEmails,
  supabaseRest,
} from "./_shared.mts";

interface SupabaseAlertRow {
  id: string;
  device_id: string;
  kind: "fx" | "gold";
  base_currency: string;
  target_currency: string;
  purity: string | null;
  direction: "above" | "below";
  target_value: number;
  label: string | null;
  notify_email?: string | null;
  last_notified_at?: string | null;
  created_at: string;
}

const DEVICE_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;
const CURRENCY_RE = /^[A-Z]{3}$/;
const UUID_RE = /^[0-9a-fA-F-]{8,64}$/;
const VALID_PURITIES = new Set(["k24", "k22", "k21", "k18"]);

function mapRow(row: SupabaseAlertRow) {
  return {
    id: row.id,
    deviceId: row.device_id,
    kind: row.kind,
    baseCurrency: row.base_currency,
    targetCurrency: row.target_currency,
    purity: row.purity ?? undefined,
    direction: row.direction,
    targetValue: Number(row.target_value),
    label: row.label ?? undefined,
    notifyEmail: row.notify_email ?? undefined,
    lastNotifiedAt: row.last_notified_at ?? undefined,
    createdAt: row.created_at,
  };
}

function getEmailMeta() {
  return {
    emailConfigured: isEmailConfigured(),
    emailProvider: getEmailProvider(),
    defaultEmailSet: getDefaultAlertRecipients().length > 0,
  };
}

export default async function handler(req: Request, _context: Context): Promise<Response> {
  if (req.method === "OPTIONS") {
    return optionsResponse(req);
  }

  const noStore = { "Cache-Control": "no-store" };
  const url = new URL(req.url);

  if (req.method === "GET") {
    const deviceId = url.searchParams.get("deviceId")?.trim() ?? "";
    if (!DEVICE_ID_RE.test(deviceId)) {
      return jsonResponse(req, { ok: false, error: "Invalid deviceId" }, 400, noStore);
    }

    if (!isSupabaseConfigured()) {
      return jsonResponse(
        req,
        { ok: true, mode: "local", alerts: [], ...getEmailMeta() },
        200,
        noStore,
      );
    }

    try {
      const rows = await supabaseRest<SupabaseAlertRow[]>(
        `rate_alerts?device_id=eq.${encodeURIComponent(deviceId)}&order=created_at.desc&limit=50`,
      );
      return jsonResponse(
        req,
        { ok: true, mode: "supabase", alerts: (rows ?? []).map(mapRow), ...getEmailMeta() },
        200,
        noStore,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to load alerts";
      return jsonResponse(req, { ok: false, error: message }, 502, noStore);
    }
  }

  if (req.method === "POST") {
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return jsonResponse(req, { ok: false, error: "Invalid JSON body" }, 400, noStore);
    }

    const deviceId = String(body.deviceId ?? "").trim();

    // On-demand check for this device's triggered un-notified alerts (still strictly one-time)
    if (body.action === "check") {
      if (!DEVICE_ID_RE.test(deviceId)) {
        return jsonResponse(req, { ok: false, error: "Invalid deviceId" }, 400, noStore);
      }
      if (!isSupabaseConfigured()) {
        return jsonResponse(
          req,
          { ok: false, error: "Cloud storage is not connected" },
          400,
          noStore,
        );
      }
      if (!isEmailConfigured()) {
        return jsonResponse(
          req,
          { ok: false, error: "Email delivery is not configured yet in Netlify" },
          400,
          noStore,
        );
      }

      try {
        const data = await fetchUnifiedMarketData();
        const result = await processDueAlertEmails({ data, deviceId });
        const updatedRows = await supabaseRest<SupabaseAlertRow[]>(
          `rate_alerts?device_id=eq.${encodeURIComponent(deviceId)}&order=created_at.desc&limit=50`,
        );
        return jsonResponse(
          req,
          {
            ok: result.emailErrors === 0,
            mode: "supabase",
            ...getEmailMeta(),
            alertsChecked: result.alertsChecked,
            alertsTriggered: result.alertsTriggered,
            emailsSent: result.emailsSent,
            emailErrors: result.emailErrors,
            error: result.errorMessages[0] ?? undefined,
            alerts: (updatedRows ?? []).map(mapRow),
          },
          result.emailErrors > 0 ? 502 : 200,
          noStore,
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : "Alert check failed";
        return jsonResponse(req, { ok: false, error: message }, 502, noStore);
      }
    }

    const kind = String(body.kind ?? "").toLowerCase();
    const baseCurrency = String(body.baseCurrency ?? (kind === "gold" ? "XAU" : "")).toUpperCase();
    const targetCurrency = String(body.targetCurrency ?? "").toUpperCase();
    const purityRaw = body.purity ? String(body.purity).toLowerCase() : null;
    const direction = String(body.direction ?? "").toLowerCase();
    const targetValue = Number(body.targetValue);
    const label = body.label ? String(body.label).trim().slice(0, 80) : null;
    const notifyEmailRaw = body.notifyEmail ? String(body.notifyEmail).trim().slice(0, 320) : "";
    const parsedEmails = parseEmailList(notifyEmailRaw, MAX_ALERT_RECIPIENTS);
    const notifyEmail = parsedEmails.emails.length > 0 ? parsedEmails.emails.join(", ") : null;

    if (!DEVICE_ID_RE.test(deviceId)) {
      return jsonResponse(req, { ok: false, error: "Invalid deviceId" }, 400, noStore);
    }
    if (kind !== "fx" && kind !== "gold") {
      return jsonResponse(req, { ok: false, error: "Invalid kind (fx or gold)" }, 400, noStore);
    }
    if (!CURRENCY_RE.test(baseCurrency) || !CURRENCY_RE.test(targetCurrency)) {
      return jsonResponse(req, { ok: false, error: "Invalid currency code" }, 400, noStore);
    }
    if (kind === "gold" && purityRaw && !VALID_PURITIES.has(purityRaw)) {
      return jsonResponse(req, { ok: false, error: "Invalid gold purity" }, 400, noStore);
    }
    if (direction !== "above" && direction !== "below") {
      return jsonResponse(req, { ok: false, error: "Invalid direction (above or below)" }, 400, noStore);
    }
    if (!Number.isFinite(targetValue) || targetValue <= 0 || targetValue > 1e12) {
      return jsonResponse(req, { ok: false, error: "targetValue must be a positive finite number" }, 400, noStore);
    }
    if (parsedEmails.invalid.length > 0) {
      return jsonResponse(
        req,
        { ok: false, error: `Invalid email address: ${parsedEmails.invalid[0]}` },
        400,
        noStore,
      );
    }
    if (parsedEmails.tooMany) {
      return jsonResponse(
        req,
        { ok: false, error: `You can add at most ${MAX_ALERT_RECIPIENTS} emails per alert` },
        400,
        noStore,
      );
    }

    if (!isSupabaseConfigured()) {
      return jsonResponse(
        req,
        {
          ok: true,
          mode: "local",
          ...getEmailMeta(),
          alert: {
            id: `local-${Date.now()}`,
            deviceId,
            kind,
            baseCurrency,
            targetCurrency,
            purity: kind === "gold" ? purityRaw ?? "k22" : undefined,
            direction,
            targetValue,
            label: label ?? undefined,
            notifyEmail: notifyEmail ?? undefined,
            createdAt: new Date().toISOString(),
          },
        },
        200,
        noStore,
      );
    }

    const basePayload = {
      device_id: deviceId,
      kind,
      base_currency: baseCurrency,
      target_currency: targetCurrency,
      purity: kind === "gold" ? purityRaw ?? "k22" : null,
      direction,
      target_value: targetValue,
      label,
    };

    try {
      const inserted = await supabaseRest<SupabaseAlertRow[]>("rate_alerts", {
        method: "POST",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({
          ...basePayload,
          notify_email: notifyEmail,
        }),
      });
      const row = inserted?.[0];
      return jsonResponse(
        req,
        { ok: true, mode: "supabase", ...getEmailMeta(), alert: row ? mapRow(row) : null },
        201,
        noStore,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to save alert";
      // Backward-compatible fallback if Supabase table hasn't been migrated with notify_email yet
      if (message.includes("notify_email")) {
        if (!notifyEmail) {
          try {
            const inserted = await supabaseRest<SupabaseAlertRow[]>("rate_alerts", {
              method: "POST",
              headers: { Prefer: "return=representation" },
              body: JSON.stringify(basePayload),
            });
            const row = inserted?.[0];
            return jsonResponse(
              req,
              { ok: true, mode: "supabase", ...getEmailMeta(), alert: row ? mapRow(row) : null },
              201,
              noStore,
            );
          } catch (retryErr) {
            const retryMsg = retryErr instanceof Error ? retryErr.message : "Failed to save alert";
            return jsonResponse(req, { ok: false, error: retryMsg }, 502, noStore);
          }
        }
        return jsonResponse(
          req,
          {
            ok: false,
            error: "Run db/migration-email-alerts.sql in Supabase SQL Editor to enable per-alert emails.",
          },
          400,
          noStore,
        );
      }
      return jsonResponse(req, { ok: false, error: message }, 502, noStore);
    }
  }

  if (req.method === "DELETE") {
    const id = url.searchParams.get("id")?.trim() ?? "";
    const deviceId = url.searchParams.get("deviceId")?.trim() ?? "";

    if (!UUID_RE.test(id) || !DEVICE_ID_RE.test(deviceId)) {
      return jsonResponse(req, { ok: false, error: "Invalid id or deviceId" }, 400, noStore);
    }

    if (!isSupabaseConfigured()) {
      return jsonResponse(req, { ok: true, mode: "local" }, 200, noStore);
    }

    try {
      await supabaseRest(
        `rate_alerts?id=eq.${encodeURIComponent(id)}&device_id=eq.${encodeURIComponent(deviceId)}`,
        {
          method: "DELETE",
          headers: { Prefer: "return=minimal" },
        },
      );
      return jsonResponse(req, { ok: true, mode: "supabase" }, 200, noStore);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to delete alert";
      return jsonResponse(req, { ok: false, error: message }, 502, noStore);
    }
  }

  return jsonResponse(req, { ok: false, error: "Method not allowed" }, 405, noStore);
}

export const config: Config = {
  path: "/api/alerts",
};
