import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export interface PublicAuthConfig {
  enabled: boolean;
  url?: string;
  anonKey?: string;
}

let cachedKey = "";
let cachedClient: SupabaseClient | null = null;

export function getEnvAuthConfig(): PublicAuthConfig {
  const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim();
  const anonKey = (
    (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ||
    (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined)
  )?.trim();

  if (url && anonKey) {
    return { enabled: true, url: url.replace(/\/+$/, ""), anonKey };
  }
  return { enabled: false };
}

export function getOrCreateSupabaseClient(config: PublicAuthConfig): SupabaseClient | null {
  if (!config.enabled || !config.url || !config.anonKey) {
    return null;
  }
  const key = `${config.url}::${config.anonKey}`;
  if (cachedClient && cachedKey === key) {
    return cachedClient;
  }
  cachedKey = key;
  cachedClient = createClient(config.url, config.anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
  return cachedClient;
}
