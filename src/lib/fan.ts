// src/lib/fan.ts
import { supabase } from "./supabaseClient";

/**
 * Always-on debug globals so you can type in the browser console:
 *   __fanTeamsMap   -> object { [teamId]: teamName }
 *   __fanGames      -> array of games from list call
 *   __fanGame       -> the selected game object
 *   __fanEvents     -> array of events for the selected game
 */
const w = window as any;
if (!w.__fanTeamsMap) w.__fanTeamsMap = {};
if (!w.__fanGames) w.__fanGames = [];
if (!w.__fanGame) w.__fanGame = null;
if (!w.__fanEvents) w.__fanEvents = [];

// ---- Types ----
export type FanGame = {
  id: string;
  home_team: string;
  away_team: string;
  start_time: string;
  status: string;
  meta?: any | null;
};

export type FanEvent = {
  id: string;
  game_id: string;
  team: string | null;
  kind: string;
  real_time: string;
  game_clock: string | null;
  half: number | null;
  payload: any | null;
  playerName?: string;
  playerNumber?: string;
};

// Small helper to print a compact sample of rows
function logSample(label: string, rows: any[] | null | undefined, fields?: string[]) {
  const arr = rows || [];
  const head = arr.slice(0, 2).map((r) => {
    if (!fields) return r;
    const o: Record<string, any> = {};
    for (const f of fields) o[f] = (r as any)[f];
    return o;
  });
  console.log(`${label}: count=${arr.length}`, head);
}

/** ID -> display name map for teams */
export async function fanFetchTeamsMap(): Promise<Map<string, string>> {
  const { data, error } = await supabase
    .from("teams")
    .select("id, name"); // ← only columns that exist
  if (error) throw error;

  const map = new Map<string, string>();
  (data || []).forEach((t: { id: string; name: string | null }) => {
    map.set(t.id, t.name ?? t.id);
  });
  // optional for console debugging
  (window as any).__fanTeamsMap = Object.fromEntries(map);
  return map;
}


/** Public/upcoming games list (yesterday…+N days) */
export async function fanFetchPublicGames(daysBack = 1, daysForward = 7): Promise<FanGame[]> {
  const now = new Date();
  const from = new Date(now);
  from.setDate(from.getDate() - daysBack);
  const to = new Date(now);
  to.setDate(to.getDate() + daysForward);

  const { data, error } = await supabase
    .from("games")
    .select("id, home_team, away_team, start_time, status, meta")
    .gte("start_time", from.toISOString())
    .lte("start_time", to.toISOString())
    .order("start_time", { ascending: true });

  if (error) {
    console.error("fanFetchPublicGames error:", error);
    throw error;
  }

  logSample("fanFetchPublicGames rows", data, ["id", "start_time", "status", "home_team", "away_team"]);
  w.__fanGames = data || [];
  return (data || []) as FanGame[];
}

/** Single game by id */
export async function fanFetchGame(gameId: string): Promise<FanGame> {
  console.log("Fetching game:", gameId);
  const { data, error } = await supabase
    .from("games")
    .select("id, home_team, away_team, start_time, status, meta")
    .eq("id", gameId)
    .maybeSingle();

  if (error) {
    console.error("fanFetchGame error:", error);
    throw error;
  }

  console.log("fanFetchGame row:", data);
  w.__fanGame = data;
  return data as FanGame;
}

/** Events for a game (must include team + payload for fan UI) */
export async function fanFetchEvents(gameId: string): Promise<FanEvent[]> {
  const { data, error } = await supabase
    .from("events")
    .select("id, game_id, team, kind, real_time, game_clock, half, payload")
    .eq("game_id", gameId)
    .order("real_time", { ascending: false });

  if (error) {
    console.error("fanFetchEvents error:", error);
    throw error;
  }

  logSample("fanFetchEvents rows", data, ["id", "team", "kind", "half", "game_clock"]);
  w.__fanEvents = data || [];
  console.log("fanFetchEvents fetched", data?.length ?? 0, "rows");

  return (data || []) as FanEvent[];
}
