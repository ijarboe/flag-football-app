// src/fanMain.tsx
import React, { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import "./index.css";
import FanApp from "./FanApp";

console.log("[fanMain] evaluating…");

// 🔧 Create Supabase client *inline* and expose globally, so the console can use it
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

console.log("[fanMain] env check:", {
  VITE_SUPABASE_URL: SUPABASE_URL,
  VITE_SUPABASE_ANON_KEY: SUPABASE_ANON_KEY ? "***present***" : undefined,
});

let supabase: SupabaseClient | null = null;
if (SUPABASE_URL && SUPABASE_ANON_KEY) {
  supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false },
  });
  (window as any).supabase = supabase;
  console.log("[fanMain] window.supabase set:", !!(window as any).supabase);
} else {
  console.warn("[fanMain] Missing VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY");
}

// 🧪 Optional: run a tiny smoke query so you see output immediately
(async () => {
  try {
    if (!supabase) return;
    const { data, error } = await supabase.from("games").select("id, status").limit(1);
    console.log("[fanMain] smoke query games =>", { data, error });
  } catch (err) {
    console.error("[fanMain] smoke query error:", err);
  }
})();

// React mount (single root)
const container = document.getElementById("root");
if (!container) throw new Error("Missing #root element in fan.html");

createRoot(container).render(
  <StrictMode>
    <FanApp />
  </StrictMode>
);

// Optional SW
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(console.error);
  });
}
// Expose supabase client globally for debugging