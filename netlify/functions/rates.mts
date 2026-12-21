import type { Config, Context } from "@netlify/functions";
import {
  fetchUnifiedMarketData,
  jsonResponse,
  optionsResponse,
} from "./_shared.mts";

export default async function handler(req: Request, _context: Context): Promise<Response> {
  if (req.method === "OPTIONS") {
    return optionsResponse(req);
  }

  if (req.method !== "GET") {
    return jsonResponse(
      req,
      { ok: false, error: "Method not allowed" },
      405,
      { "Cache-Control": "no-store" },
    );
  }

  try {
    const payload = await fetchUnifiedMarketData();
    return jsonResponse(req, payload, 200, {
      "Cache-Control": "public, max-age=30, must-revalidate",
      "Netlify-CDN-Cache-Control": "public, durable, s-maxage=60, stale-while-revalidate=300",
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to fetch live rates";
    return jsonResponse(
      req,
      { ok: false, error: message },
      502,
      { "Cache-Control": "no-store" },
    );
  }
}

export const config: Config = {
  path: "/api/rates",
};
