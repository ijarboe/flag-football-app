import { supabase } from "./supabaseClient";

const cache = new Map<string, string>();

export async function getTeamIdByName(name: string): Promise<string> {
  const key = name.trim();
  if (cache.has(key)) return cache.get(key)!;

  const { data, error } = await supabase
    .from("teams")
    .select("id")
    .eq("name", key)
    .single();

  if (error || !data) throw new Error(`Team not found in Supabase: ${key}`);
  cache.set(key, data.id);
  return data.id;
}
