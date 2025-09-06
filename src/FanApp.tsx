// src/FanApp.tsx
import { useEffect, useState } from "react";
import {
  fanFetchEvents,
  fanFetchGame,
  fanFetchTeamsMap,
  fanFetchPublicGames,
  type FanEvent,
  type FanGame,
} from "./lib/fan";
import { GameSummaryPDF } from "./components/GameSummaryPDF";
// Import the shared client
import { supabase } from "./lib/supabase";

export default function FanApp() {
  const params = new URLSearchParams(window.location.search);
  const initialId = params.get("fan") || localStorage.getItem("fan_last_game") || "";
  const [gameId, setGameId] = useState<string>(initialId);
  const [list, setList] = useState<FanGame[]>([]);
  const [teams, setTeams] = useState<Map<string,string>>(new Map());
  const [loadingList, setLoadingList] = useState(true);

  useEffect(() => {
    (async () => {
      setLoadingList(true);
      try {
        const [games, map] = await Promise.all([
          fanFetchPublicGames(30, 90), // Look back 30 days to include more finalized games
          fanFetchTeamsMap(),
        ]);
        setList(games);
        setTeams(map);

        // expose teams map for debugging
        (window as any).__fanTeamsMap = Object.fromEntries(map);
        console.log("Teams map loaded:", (window as any).__fanTeamsMap);
      } finally {
        setLoadingList(false);
      }
    })();
  }, []);

  useEffect(() => {
    if (!gameId) return;
    localStorage.setItem("fan_last_game", gameId);
    const url = new URL(window.location.href);
    url.searchParams.set("fan", gameId);
    window.history.replaceState({}, "", url.toString());
  }, [gameId]);

  return (
    <div className="min-h-screen bg-slate-900 text-slate-100 p-6">
      <div className="max-w-4xl mx-auto space-y-6">
        <header className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold">Flag Football — Fan View</h1>
            <p className="text-slate-400 text-sm">Live scores & timeline</p>
          </div>
          <div className="flex items-center gap-2">
            <label className="text-sm text-slate-300">Game:</label>
            {loadingList ? (
              <div className="text-slate-400 text-sm">Loading games…</div>
            ) : (
              <select
                className="bg-slate-800 border border-slate-700 rounded px-3 py-2 text-sm"
                value={gameId}
                onChange={(e) => setGameId(e.target.value)}
              >
                <option value="">Select a game…</option>
                {list.map(g => {
                  const d = new Date(g.start_time);
                  const home = teams.get(g.home_team) || "Home";
                  const away = teams.get(g.away_team) || "Away";
                  const when = d.toLocaleString(undefined, { month:"short", day:"2-digit", hour:"2-digit", minute:"2-digit" });
                  const status = g.status.replace("_", " ");
                  return (
                    <option key={g.id} value={g.id}>
                      {when} — {home} vs {away} ({status})
                    </option>
                  );
                })}
              </select>
            )}
          </div>
        </header>

        {!gameId ? (
          <div className="text-slate-300">Choose a game above to view live updates.</div>
        ) : (
          <FanView gameId={gameId} teamsMap={teams} />
        )}
      </div>
    </div>
  );
}

function calculateTeamTimeouts(events: FanEvent[], teamId: string): number {
  const INITIAL_TIMEOUTS = 2;
  const timeoutsUsed = events.filter(e => {
    const isTimeout = e.kind === 'timeout';
    const matchesTeam = e.team === teamId || e.payload?.teamName === teamId;
    if (isTimeout) {
      console.log("Found timeout event:", {
        eventTeam: e.team,
        payloadTeam: e.payload?.teamName,
        lookingFor: teamId,
        matches: matchesTeam
      });
    }
    return isTimeout && matchesTeam;
  }).length;
  
  const remaining = Math.max(0, INITIAL_TIMEOUTS - timeoutsUsed);
  console.log(`Team ${teamId} has used ${timeoutsUsed} timeouts, ${remaining} remaining`);
  return remaining;
}

function FanView({ gameId, teamsMap }: { gameId: string; teamsMap: Map<string,string> }) {
  const [game, setGame] = useState<FanGame | null>(null);
  const [events, setEvents] = useState<FanEvent[]>([]);
  const [showPDF] = useState<boolean>(false); // Remove PDF state since we don't need it
  const [loading, setLoading] = useState(true);

  async function load() {
    setLoading(true);
    try {
      console.log("Loading game and events for:", gameId);
      const [g, e] = await Promise.all([
        fanFetchGame(gameId),
        fanFetchEvents(gameId),
      ]);

      if (!g) {
        console.error("Game not found:", gameId);
        setGame(null);
        setEvents([]);
        return;
      }

      setGame(g);
      setEvents(e || []);

      // expose objects globally for console inspection
      (window as any).__fanGame = g;
      (window as any).__fanEvents = e;

      console.log("Loaded game:", g);
      console.log("Loaded events (count):", e?.length || 0);
      if (e?.length) console.log("Latest event:", e[e.length - 1]);
      
      // Log game status to help debug
      console.log("Game status:", g.status);
      console.log("Game teams:", {
        home: g.home_team,
        away: g.away_team
      });
    } catch (error) {
      console.error("Error loading game data:", error);
      setGame(null);
      setEvents([]);
    } finally {
      setLoading(false);
    }
  }

  // Realtime instead of polling
  useEffect(() => {
    if (!gameId) return;

    load();

    console.log("Setting up real-time subscription for game:", gameId);
    const channel = supabase
      .channel(`fan-events-${gameId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "events", filter: `game_id=eq.${gameId}` },
        (payload) => {
          console.log("Received real-time event:", payload);
          setEvents((prev) => {
            const next = [...prev];
            if (payload.eventType === "INSERT" && payload.new) {
              console.log("Inserting new event:", payload.new);
              // Transform the payload to match FanEvent type
              const newEvent: FanEvent = {
                id: payload.new.id,
                game_id: payload.new.game_id,
                team: payload.new.team || payload.new.payload?.teamName,  // Try both locations
                kind: payload.new.kind,
                real_time: payload.new.real_time,
                game_clock: payload.new.game_clock,
                half: payload.new.half,
                payload: payload.new.payload
              };
              console.log("Processed new event:", newEvent);
              next.push(newEvent);
            } else if (payload.eventType === "UPDATE" && payload.new) {
              console.log("Updating event:", payload.new);
              const idx = next.findIndex(e => e.id === payload.new.id);
              if (idx !== -1) {
                next[idx] = {
                  ...next[idx],
                  ...payload.new as FanEvent
                };
              }
            } else if (payload.eventType === "DELETE" && payload.old) {
              console.log("Deleting event:", payload.old);
              const idx = next.findIndex(e => e.id === payload.old.id);
              if (idx !== -1) next.splice(idx, 1);
            }

            // maintain order by real_time
            next.sort((a, b) => new Date(a.real_time).getTime() - new Date(b.real_time).getTime());

            // update globals for debugging
            (window as any).__fanEvents = next;
            console.log("Updated events array (count):", next.length);
            if (next.length) console.log("Latest event:", next[next.length - 1]);

            return next;
          });

          // Also refresh the game data in case status changed
          fanFetchGame(gameId).then(g => setGame(g));
        }
      )
      .subscribe();

    return () => {
      try { supabase.removeChannel?.(channel); } catch {}
    };
  }, [gameId]);

  // quick debug readouts
  const latest = events[events.length - 1];
  const latestTeam = latest?.team ?? null;
  const latestTeamName = latestTeam ? (teamsMap.get(latestTeam) ?? "(no name)") : "(null)";
  const latestPlayer = latest?.payload?.playerName ?? null;

  if (loading && !game) {
    return <div className="text-slate-300">Loading…</div>;
  }
  if (!game) {
    return <div className="text-rose-300">Game not found.</div>;
  }

  const homeName = teamsMap.get(game.home_team) || "Home";
  const awayName = teamsMap.get(game.away_team) || "Away";

  // Score calculation: prefer payload.points, else fallback by kind
  let homeScore = 0, awayScore = 0;
  for (const ev of events) {
    const payloadPts = Number((ev as any)?.payload?.points);
    const fallbackPts =
      ev.kind === "score_td" ? 6 :
      ev.kind === "score_xp_kick" ? 1 :
      ev.kind === "score_xp_runpass" ? 2 :
      0;
    const pts = Number.isFinite(payloadPts) ? payloadPts : fallbackPts;
    if (!pts) continue;
    if (ev.team === game.home_team) homeScore += pts;
    else if (ev.team === game.away_team) awayScore += pts;
  }

  return (
    <section className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <div className="text-sm text-slate-400">
            {new Date(game.start_time).toLocaleString(undefined, { month:"short", day:"2-digit", hour:"2-digit", minute:"2-digit" })}
            {game.meta?.location ? ` • ${game.meta.location}` : ""}
          </div>
          <h2 className="text-3xl font-bold">{homeName} vs {awayName}</h2>
        </div>
        <div className="text-right">
          <div className="text-slate-400 text-xs uppercase">{game.status.replace("_"," ")}</div>
          <div className="text-4xl font-mono">{homeScore} — {awayScore}</div>
        </div>
      </div>

      {/* Lightweight debug panel */}
      <div className="space-y-2">
        <div className="flex justify-between items-center bg-slate-700/40 rounded p-2">
          <div className="text-sm">
            <div className="text-slate-300">Timeouts Remaining:</div>
            <div className="text-xl font-mono">
              {homeName}: {calculateTeamTimeouts(events, game.home_team)} | {awayName}: {calculateTeamTimeouts(events, game.away_team)}
            </div>
          </div>
        </div>

        <div className="text-xs text-slate-300/80 bg-slate-800/60 rounded p-2">
          <div>debug · events: {events.length}</div>
          <div>debug · latest.team: {String(latestTeam)}</div>
          <div>debug · latest.teamName: {latestTeamName}</div>
          <div>debug · latest.playerName: {latestPlayer ?? "(none)"}</div>
        </div>
      </div>

      <div className="bg-slate-800 rounded-xl p-4">
        <h3 className="text-lg font-semibold mb-3">Timeline</h3>
        {events.length === 0 ? (
          <div className="text-slate-400 text-sm">No events yet.</div>
        ) : (
          <ol className="space-y-2">
            {events.map(ev => (
              <li key={String(ev.id)} className="border-b border-slate-700/60 pb-2">
                <span className="font-mono text-xs mr-2">
                  {new Date(ev.real_time).toLocaleTimeString()}
                </span>
                <span className="mr-2">H{ev.half ?? "?"}</span>
                <span className="mr-2">{(ev.game_clock || "").replace(/^H\d+\s*/, "")}</span>
                <span className="mr-2">
                  [
                    {(() => {
                      const t = ev.team;
                      if (!t) return "—";
                      return teamsMap.get(t) ?? String(t); // fallback to raw label (e.g., "Colts")
                    })()}
                  ]
                </span>
                <FanEventText ev={ev} />

              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}

function FanEventText({ ev }: { ev: FanEvent }) {
  const p = (ev as any)?.payload || {};

  const numRaw =
    p.playerNumber ?? p.player_number ?? p.number ?? p.jersey ?? p.jersey_number ?? null;
  const nameRaw =
    p.playerName ?? p.player_name ?? p.name ?? p.displayName ?? null;

  const num = numRaw ? `#${numRaw}` : "";
  const who = nameRaw ? `${num ? num + " " : ""}${nameRaw}` : (num || "");
  const byStr = who ? ` by ${who}` : "";

  const ptsRaw = p.points ?? p.point ?? p.value ?? null;
  const pts = Number.isFinite(Number(ptsRaw)) && Number(ptsRaw) !== 0 ? ` (+${Number(ptsRaw)})` : "";

  switch (ev.kind) {
    case "score_td": return <span>Touchdown{pts || " (+6)"}</span>;
    case "score_xp_kick": return <span>XP Kick{pts || " (+1)"}</span>;
    case "score_xp_runpass": return <span>XP Run/Pass{pts || " (+2)"}</span>;
    case "penalty": return <span>Penalty{p.code ? `: ${p.code}` : ""}{p.yards ? ` (${p.yards} yd)` : ""}</span>;
    case "timeout": return <span>Timeout</span>;
    case "kickoff": return <span>Kickoff</span>;
    case "violation": return <span>Violation{p.note ? `: ${p.note}` : ""}</span>;
    case "carry": return <span>Carry{byStr}</span>;
    default: return <span>{ev.kind}{byStr}{pts}</span>;
  }
}
// Note: this component is not using the shared supabase client from lib/supabase.ts


