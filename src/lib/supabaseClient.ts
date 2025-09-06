// src/lib/supabaseClient.ts
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  console.warn(
    "[supabaseClient] Missing VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY. " +
    "Add them to .env.local"
  );
}

export const supabase: SupabaseClient = createClient(
  SUPABASE_URL ?? "",
  SUPABASE_ANON_KEY ?? "",
  { auth: { persistSession: false } }
);

// Expose globally for console debugging
declare global {
  interface Window {
    supabase?: SupabaseClient;
  }
}
if (typeof window !== "undefined") {
  window.supabase = supabase;
  console.log("[supabaseClient] window.supabase is ready");
}

export default supabase;