import { supabase } from "./supabaseClient";

export type DbGame = {
  id: string;
  home_team: string;
  away_team: string;
  start_time: string; // UTC ISO
  status: "scheduled" | "in_progress" | "final";
  meta: Record<string, any> | null;
};

export async function fetchTeamsMap(): Promise<Map<string, string>> {
  const { data, error } = await supabase.from("teams").select("id,name");
  if (error) throw error;
  const m = new Map<string, string>();
  (data || []).forEach((t: any) => m.set(t.id, t.name));
  return m;
}

export async function fetchScheduledGames(): Promise<DbGame[]> {
  const { data, error } = await supabase
    .from("games")
    .select("id,home_team,away_team,start_time,status,meta")
    .eq("status", "scheduled")
    .order("start_time", { ascending: true });
  if (error) throw error;
  return (data || []) as DbGame[];
}

export async function fetchFinalizedGames(): Promise<DbGame[]> {
  console.log("Fetching finalized games...");
  const { data, error } = await supabase
    .from("games")
    .select("id,home_team,away_team,start_time,status,meta")
    .in("status", ["final", "in_progress"])  // Show both final and in_progress games
    .order("start_time", { ascending: false });
  
  if (error) {
    console.error("Error fetching finalized games:", error);
    throw error;
  }
  
  console.log("Found finalized games:", data);
  return (data || []) as DbGame[];
}

export async function markGameInProgress(gameId: string): Promise<void> {
  const { error } = await supabase
    .from("games")
    .update({ status: "in_progress" })
    .eq("id", gameId);
  if (error) throw error;
}

export async function updateGameStatus(gameId: string, status: DbGame['status']): Promise<void> {
  const { error } = await supabase
    .from("games")
    .update({ status })
    .eq("id", gameId);
  if (error) throw error;
}
