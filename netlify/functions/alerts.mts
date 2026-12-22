import type { Config, Context } from "@netlify/functions";
import {
  fetchUnifiedMarketData,
  getDefaultAlertRecipients,
  getEmailProvider,
  getPublicSupabaseAuthConfig,
  isEmailConfigured,
  isOwnerEmail,
  isSupabaseConfigured,
  jsonResponse,
  MAX_ALERT_RECIPIENTS,
  optionsResponse,
  parseEmailList,
  processDueAlertEmails,
  supabaseRest,
  verifySupabaseAuthUser,
} from "./_shared.mts";

interface SupabaseAlertRow {
  id: string;
  device_id: string;
  user_id?: string | null;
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
    userId: row.user_id ?? undefined,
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

function getSharedMeta(authUserEmail?: string | null) {
  const authConfig = getPublicSupabaseAuthConfig();
  return {
    emailConfigured: isEmailConfigured(),
    emailProvider: getEmailProvider(),
    defaultEmailSet: getDefaultAlertRecipients().length > 0,
    authConfig,
    canAddExtraEmails: authUserEmail ? isOwnerEmail(authUserEmail) : false,
  };
}

export default async function handler(req: Request, _context: Context): Promise<Response> {
  if (req.method === "OPTIONS") {
    return optionsResponse(req);
  }

  const noStore = { "Cache-Control": "no-store" };
  const url = new URL(req.url);
  const authConfig = getPublicSupabaseAuthConfig();
  const authEnabled = authConfig.enabled;
  const authUser = authEnabled ? await verifySupabaseAuthUser(req) : null;

  // -------------------------------------------------------------------------
  // GET /api/alerts
  // -------------------------------------------------------------------------
  if (req.method === "GET") {
    const deviceId = url.searchParams.get("deviceId")?.trim() ?? "";

    if (!isSupabaseConfigured()) {
      return jsonResponse(
        req,
        { ok: true, mode: "local", alerts: [], ...getSharedMeta() },
        200,
        noStore,
      );
    }

    // When Supabase Auth is enabled, require sign-in to load personal cloud alerts
    if (authEnabled) {
      if (!authUser) {
        return jsonResponse(
          req,
          {
            ok: true,
            mode: "auth_required",
            authRequired: true,
            alerts: [],
            ...getSharedMeta(),
          },
          200,
          noStore,
        );
      }

      try {
        // Seamless migration: claim any pre-login alerts created on this browser for this user
        if (DEVICE_ID_RE.test(deviceId)) {
          try {
            await supabaseRest(
              `rate_alerts?device_id=eq.${encodeURIComponent(deviceId)}&user_id=is.null`,
              {
                method: "PATCH",
                headers: { Prefer: "return=minimal" },
                body: JSON.stringify({ user_id: authUser.id }),
              },
            );
          } catch {
            // Non-fatal if user_id column isn't migrated yet
          }
        }

        const rows = await supabaseRest<SupabaseAlertRow[]>(
          `rate_alerts?user_id=eq.${encodeURIComponent(authUser.id)}&order=created_at.desc&limit=50`,
        );
        return jsonResponse(
          req,
          {
            ok: true,
            mode: "supabase",
            authenticated: true,
            userEmail: authUser.email,
            alerts: (rows ?? []).map(mapRow),
            ...getSharedMeta(authUser.email),
          },
          200,
          noStore,
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : "Failed to load alerts";
        if (message.includes("user_id")) {
          return jsonResponse(
            req,
            {
              ok: false,
              error: "Run db/migration-user-auth.sql in Supabase SQL Editor to enable user accounts.",
              ...getSharedMeta(authUser.email),
            },
            400,
            noStore,
          );
        }
        return jsonResponse(req, { ok: false, error: message }, 502, noStore);
      }
    }

    // Legacy device-scoped mode (when SUPABASE_ANON_KEY is not configured yet)
    if (!DEVICE_ID_RE.test(deviceId)) {
      return jsonResponse(req, { ok: false, error: "Invalid deviceId" }, 400, noStore);
    }

    try {
      const rows = await supabaseRest<SupabaseAlertRow[]>(
        `rate_alerts?device_id=eq.${encodeURIComponent(deviceId)}&order=created_at.desc&limit=50`,
      );
      return jsonResponse(
        req,
        { ok: true, mode: "supabase", alerts: (rows ?? []).map(mapRow), ...getSharedMeta() },
        200,
        noStore,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to load alerts";
      return jsonResponse(req, { ok: false, error: message }, 502, noStore);
    }
  }

  // -------------------------------------------------------------------------
  // POST /api/alerts (create alert OR action="check")
  // -------------------------------------------------------------------------
  if (req.method === "POST") {
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return jsonResponse(req, { ok: false, error: "Invalid JSON body" }, 400, noStore);
    }

    if (authEnabled && !authUser) {
      return jsonResponse(
        req,
        {
          ok: false,
          authRequired: true,
          error: "Please sign in to create or send personal rate alerts.",
          ...getSharedMeta(),
        },
        401,
        noStore,
      );
    }

    const deviceId = String(body.deviceId ?? "").trim();

    // On-demand check for this user's/device's triggered un-notified alerts (strictly one-time)
    if (body.action === "check") {
      if (!authEnabled && !DEVICE_ID_RE.test(deviceId)) {
        return jsonResponse(req, { ok: false, error: "Invalid deviceId" }, 400, noStore);
      }
      if (!isSupabaseConfigured()) {
        return jsonResponse(req, { ok: false, error: "Cloud storage is not connected" }, 400, noStore);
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
        const result = authUser
          ? await processDueAlertEmails({ data, userId: authUser.id })
          : await processDueAlertEmails({ data, deviceId });

        const reloadQuery = authUser
          ? `rate_alerts?user_id=eq.${encodeURIComponent(authUser.id)}&order=created_at.desc&limit=50`
          : `rate_alerts?device_id=eq.${encodeURIComponent(deviceId)}&order=created_at.desc&limit=50`;

        const updatedRows = await supabaseRest<SupabaseAlertRow[]>(reloadQuery);
        return jsonResponse(
          req,
          {
            ok: result.emailErrors === 0,
            mode: "supabase",
            ...getSharedMeta(authUser?.email),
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

    // Recipient resolution:
    // - Signed-in regular users are locked to their OWN verified login email (prevents email spam abuse)
    // - Signed-in app owner can optionally specify multiple comma-separated family emails
    let notifyEmail: string | null = null;
    if (authUser) {
      if (isOwnerEmail(authUser.email) && notifyEmailRaw) {
        const parsed = parseEmailList(notifyEmailRaw, MAX_ALERT_RECIPIENTS);
        if (parsed.invalid.length > 0) {
          return jsonResponse(req, { ok: false, error: `Invalid email address: ${parsed.invalid[0]}` }, 400, noStore);
        }
        if (parsed.tooMany) {
          return jsonResponse(req, { ok: false, error: `You can add at most ${MAX_ALERT_RECIPIENTS} emails per alert` }, 400, noStore);
        }
        notifyEmail = parsed.emails.length > 0 ? parsed.emails.join(", ") : authUser.email;
      } else {
        notifyEmail = authUser.email;
      }
    } else if (notifyEmailRaw) {
      const parsed = parseEmailList(notifyEmailRaw, MAX_ALERT_RECIPIENTS);
      if (parsed.invalid.length > 0) {
        return jsonResponse(req, { ok: false, error: `Invalid email address: ${parsed.invalid[0]}` }, 400, noStore);
      }
      if (parsed.tooMany) {
        return jsonResponse(req, { ok: false, error: `You can add at most ${MAX_ALERT_RECIPIENTS} emails per alert` }, 400, noStore);
      }
      notifyEmail = parsed.emails.length > 0 ? parsed.emails.join(", ") : null;
    }

    if (!isSupabaseConfigured()) {
      return jsonResponse(
        req,
        {
          ok: true,
          mode: "local",
          ...getSharedMeta(authUser?.email),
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

    const payload: Record<string, unknown> = {
      device_id: deviceId,
      kind,
      base_currency: baseCurrency,
      target_currency: targetCurrency,
      purity: kind === "gold" ? purityRaw ?? "k22" : null,
      direction,
      target_value: targetValue,
      label,
      notify_email: notifyEmail,
    };
    if (authUser) {
      payload.user_id = authUser.id;
    }

    try {
      const inserted = await supabaseRest<SupabaseAlertRow[]>("rate_alerts", {
        method: "POST",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify(payload),
      });
      const row = inserted?.[0];
      return jsonResponse(
        req,
        { ok: true, mode: "supabase", ...getSharedMeta(authUser?.email), alert: row ? mapRow(row) : null },
        201,
        noStore,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to save alert";
      if (message.includes("user_id")) {
        return jsonResponse(
          req,
          {
            ok: false,
            error: "Run db/migration-user-auth.sql in Supabase SQL Editor to enable user accounts.",
          },
          400,
          noStore,
        );
      }
      return jsonResponse(req, { ok: false, error: message }, 502, noStore);
    }
  }

  // -------------------------------------------------------------------------
  // DELETE /api/alerts
  // -------------------------------------------------------------------------
  if (req.method === "DELETE") {
    const id = url.searchParams.get("id")?.trim() ?? "";
    const deviceId = url.searchParams.get("deviceId")?.trim() ?? "";

    if (!UUID_RE.test(id)) {
      return jsonResponse(req, { ok: false, error: "Invalid alert id" }, 400, noStore);
    }
    if (authEnabled && !authUser) {
      return jsonResponse(
        req,
        { ok: false, authRequired: true, error: "Please sign in to delete your alerts." },
        401,
        noStore,
      );
    }
    if (!authEnabled && !DEVICE_ID_RE.test(deviceId)) {
      return jsonResponse(req, { ok: false, error: "Invalid deviceId" }, 400, noStore);
    }

    if (!isSupabaseConfigured()) {
      return jsonResponse(req, { ok: true, mode: "local" }, 200, noStore);
    }

    try {
      const deleteFilter = authUser
        ? `rate_alerts?id=eq.${encodeURIComponent(id)}&user_id=eq.${encodeURIComponent(authUser.id)}`
        : `rate_alerts?id=eq.${encodeURIComponent(id)}&device_id=eq.${encodeURIComponent(deviceId)}`;

      await supabaseRest(deleteFilter, {
        method: "DELETE",
        headers: { Prefer: "return=minimal" },
      });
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
