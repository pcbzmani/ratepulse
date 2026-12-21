import type { Config, Context } from "@netlify/functions";
import {
  isSupabaseConfigured,
  jsonResponse,
  optionsResponse,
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
    createdAt: row.created_at,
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
      return jsonResponse(req, { ok: true, mode: "local", alerts: [] }, 200, noStore);
    }

    try {
      const rows = await supabaseRest<SupabaseAlertRow[]>(
        `rate_alerts?device_id=eq.${encodeURIComponent(deviceId)}&order=created_at.desc&limit=50`,
      );
      return jsonResponse(
        req,
        { ok: true, mode: "supabase", alerts: (rows ?? []).map(mapRow) },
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
    const kind = String(body.kind ?? "").toLowerCase();
    const baseCurrency = String(body.baseCurrency ?? (kind === "gold" ? "XAU" : "")).toUpperCase();
    const targetCurrency = String(body.targetCurrency ?? "").toUpperCase();
    const purityRaw = body.purity ? String(body.purity).toLowerCase() : null;
    const direction = String(body.direction ?? "").toLowerCase();
    const targetValue = Number(body.targetValue);
    const label = body.label ? String(body.label).trim().slice(0, 80) : null;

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

    if (!isSupabaseConfigured()) {
      return jsonResponse(
        req,
        {
          ok: true,
          mode: "local",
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
            createdAt: new Date().toISOString(),
          },
        },
        200,
        noStore,
      );
    }

    try {
      const inserted = await supabaseRest<SupabaseAlertRow[]>("rate_alerts", {
        method: "POST",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({
          device_id: deviceId,
          kind,
          base_currency: baseCurrency,
          target_currency: targetCurrency,
          purity: kind === "gold" ? purityRaw ?? "k22" : null,
          direction,
          target_value: targetValue,
          label,
        }),
      });
      const row = inserted?.[0];
      return jsonResponse(
        req,
        { ok: true, mode: "supabase", alert: row ? mapRow(row) : null },
        201,
        noStore,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to save alert";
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
