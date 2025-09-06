import { type SupabaseClient } from "@supabase/supabase-js";
export declare const supabase: SupabaseClient;
declare global {
    interface Window {
        supabase?: SupabaseClient;
    }
}
export default supabase;
