// src/lib/supabaseClient.ts
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// Loud boot log so we can see if this file runs at all
console.log("[supabaseClient] module evaluating…");

// Read env
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  console.warn("[supabaseClient] Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY");
  console.warn("[supabaseClient] Current env:", {
    VITE_SUPABASE_URL: SUPABASE_URL,
    VITE_SUPABASE_ANON_KEY: SUPABASE_ANON_KEY ? "***present***" : undefined
  });
}

// Always create a client (even with empty strings) so code paths don't crash
export const supabase: SupabaseClient = createClient(
  SUPABASE_URL ?? "",
  SUPABASE_ANON_KEY ?? "",
  { auth: { persistSession: false } }
);

// Expose to window unconditionally and log once
declare global {
  interface Window { supabase?: SupabaseClient }
}

if (typeof window !== "undefined") {
  window.supabase = supabase;
  console.log("[supabaseClient] window.supabase set:", !!window.supabase);
}

export default supabase;
