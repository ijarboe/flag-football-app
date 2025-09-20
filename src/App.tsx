import React, { useState, useEffect, useRef, useMemo } from "react";
import { supabase } from "./lib/supabaseClient";
import { getTeamIdByName } from "./lib/teams";
import { fetchScheduledGames, fetchTeamsMap, markGameInProgress, fetchFinalizedGames, type DbGame } from "./lib/games";
import { RealtimeChannel } from "@supabase/supabase-js";


// -- Helpers to resolve team name -> id, normalize events, and generate ids --

async function getTeamNameToId(supabase: any): Promise<Map<string,string>> {
  const { data, error } = await supabase.from("teams").select("id, name");
  if (error) throw error;
  return new Map((data || []).map((t: any) => [t.name, t.id]));
}

function cleanClock(clock: string | null | undefined) {
  return String(clock || "").replace(/^H\d+\s*/, ""); // strip "H1 "
}

function normalizePayload(p: any) {
  const playerName = p?.playerName ?? p?.player_name ?? null;
  const playerNumber = p?.playerNumber ?? p?.player_number ?? null;
  return { ...p, playerName, playerNumber };
}

function makeId() {
  // Always use crypto.randomUUID() for Supabase compatibility
  return crypto.randomUUID();
}

async function normalizeEventForInsert(ev: any, supabase: any) {
  // ev.team might be "Bears" | "Colts" | "Both"
  let teamId: string | null = null;
  if (ev.team && ev.team !== "Both") {
    // we need name -> id
    const nameToId = await getTeamNameToId(supabase);
    teamId = nameToId.get(String(ev.team)) ?? null;
  }

  const normalizedPayload = normalizePayload(ev.payload ?? ev);
  return {
    id: ev.id ?? makeId(),
    game_id: ev.game_id ?? ev.gameId ?? ev.remoteGameId, // adapt to your shape
    team: teamId,
    kind: ev.kind,
    real_time: ev.realISO ?? new Date().toISOString(),
    half: ev.half,
    game_clock: cleanClock(ev.gameClock),
    payload: normalizedPayload,
    playerName: normalizedPayload.playerName,
    playerNumber: normalizedPayload.playerNumber,
  };
}




/**
 * Flag Football Tracker – MVP single-file React app (updated)
 * - Import JSON button restored (Setup screen → League Rosters panel)
 * - Full-width layout (no max width constraint)
 * - lastTick made nullable (number | null) to avoid TS errors
 */



// ---------- Types ----------



type TeamKey = "Colts" | "Bears" | "Vikings" | (string & {});

interface Player { 
  id: string, 
  number: string, 
  name: string,
  originalTeam?: TeamKey  // Track original team for guest players
}
interface Coach { name: string }

interface Roster { team: TeamKey, players: Player[], coaches: Coach[] }

interface GameSetup {
  homeTeam: TeamKey | "",
  awayTeam: TeamKey | "",
  startTimeISO?: string // when game actually starts
}

interface GuestPlayerAssignment {
  id: string;
  game_id: string;
  player_id: string;
  temporary_team_id: string;
  original_team_id: string;
  created_at: string;
}

type Half = 1 | 2;

interface DbPlayer {
  id: string;
  name: string;
  number: string;
  team_id: string;
}

interface InitialGameState {
  events: GameEvent[];
  carries: Record<string, number>;
  limits: {
    home: { kickoffs: number; xpKicks: number; timeouts: number };
    away: { kickoffs: number; xpKicks: number; timeouts: number };
  };
  clock: {
    running: boolean;
    half: Half | 0;
    msRemainingInHalf: number;
    halftime: boolean;
    lastTick: number | null;
    lastTenRule: boolean;
  };
  scores?: {
    home: { total: number; tds: number; xpKicks: number; xpRunPass: number };
    away: { total: number; tds: number; xpKicks: number; xpRunPass: number };
  };
  status?: "scheduled" | "in_progress" | "final";
}

interface GameState {
  id: string; // YYYYMMDD-HHMM_<home>_vs_<away>
  setup: GameSetup;
  clock: {
    running: boolean;
    half: Half | 0;
    msRemainingInHalf: number; // counts down from 25 * 60 * 1000 by default
    halftime: boolean;
    lastTick: number | null; // perf.now() when started (nullable)
    lastTenRule: boolean; // informational flag only
  };
  limits: {
    home: { kickoffs: number; xpKicks: number; timeouts: number };
    away: { kickoffs: number; xpKicks: number; timeouts: number };
  };
  carries: Record<string, number>; // key: player.id -> count (per game)
  flags: Record<string, number>; // key: player.id -> flag pulls (per game)
  events: GameEvent[]; // timeline
  remoteGameId?: string;   
  mode: "game" | "practice";
  scores: {
    home: { total: number; tds: number; xpKicks: number; xpRunPass: number };
    away: { total: number; tds: number; xpKicks: number; xpRunPass: number };
  };
  status: "scheduled" | "in_progress" | "final";
  meta?: Record<string, any>;
}

type EventKind =
  | "carry"
  | "flag_pull"
  | "score_td"
  | "score_xp_kick"
  | "score_xp_runpass"
  | "kick_attempt"  // New event type for tracking kick attempts
  | "penalty"
  | "timeout"
  | "kickoff"
  | "violation"
  | "note";

interface GameEventBase { 
  id: string; 
  kind: EventKind; 
  team: TeamKey | "Both"; 
  realISO: string; 
  gameClock: string; 
  half: Half | 0;
  playerName?: string;
  playerNumber?: string;
}

interface CarryEvent extends GameEventBase { kind: "carry"; playerId: string; playerName: string; playerNumber: string; }
interface FlagPullEvent extends GameEventBase { kind: "flag_pull"; playerId: string; playerName: string; playerNumber: string; }
interface ScoreEvent extends GameEventBase { kind: "score_td" | "score_xp_kick" | "score_xp_runpass"; playerId?: string; playerName?: string; playerNumber?: string; points: number; }
interface PenaltyEvent extends GameEventBase { kind: "penalty"; playerId?: string; code: string; yards: number; }
interface TimeoutEvent extends GameEventBase { kind: "timeout"; }
interface KickoffEvent extends GameEventBase { 
  kind: "kickoff";
  playerId?: string;
  playerName?: string;
  playerNumber?: string;
  kickCount?: number;
}
interface KickAttemptEvent extends GameEventBase {
  kind: "kick_attempt";
  playerId?: string;
  playerName?: string;
  playerNumber?: string;
  kickType: "xp" | "fg";  // Type of kick attempted
  distance?: number;      // Optional: distance of the kick
  blocked?: boolean;      // Optional: whether the kick was blocked
}
interface ViolationEvent extends GameEventBase { kind: "violation"; note: string }
interface NoteEvent extends GameEventBase { kind: "note"; note: string }

type GameEvent = (CarryEvent | FlagPullEvent | ScoreEvent | PenaltyEvent | TimeoutEvent | KickoffEvent | KickAttemptEvent | ViolationEvent | NoteEvent) & {
  synced?: boolean; // local-only flag
};

// ---------- Initial League Data (editable in UI) ----------

const INITIAL_ROSTERS: Roster[] = [
  {
    team: "Colts",
    coaches: [],
    players: [],
  },
  {
    team: "Bears",
    coaches: [],
    players: [],
  },
  {
    team: "Vikings",
    coaches: [],
    players: [],
  },
];

// ---------- Utilities ----------

const STORAGE_KEY = "fft_mvp_v1";

function loadState() {
  try { const raw = localStorage.getItem(STORAGE_KEY); if (!raw) return null; return JSON.parse(raw); } catch { return null; }
}
function saveState(s: any) { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(s)); } catch {}
}
function nowISO() { return new Date().toISOString(); }
function fmtGameClock(msRemaining: number, half: Half | 0, halftime: boolean) {
  if (halftime) return "Halftime";
  if (half === 0) return "Pregame";
  const total = Math.max(0, msRemaining);
  const m = Math.floor(total / 60000);
  const s = Math.floor((total % 60000) / 1000);
  return `H${half} ${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}
function uid(prefix = "e") { return `${prefix}_${Math.random().toString(36).slice(2,9)}`; }

// ---------- App ----------

export default function App() {
  const params = new URLSearchParams(window.location.search);
  const fanId = params.get("fan");
  if (fanId) {
    return <FanView gameId={fanId} />;
  }
  
  const [league, setLeague] = useState<Roster[]>(() => {
    const persisted = loadState();
    return persisted?.league ?? INITIAL_ROSTERS;
  });

  const [game, setGame] = useState<GameState | null>(() => {
    const persisted = loadState();
    return persisted?.game ?? null;
  });
  
  const subscriptionRef = useRef<RealtimeChannel | null>(null);

  useEffect(() => {
    if (!game || game.mode === "practice" || !game.remoteGameId) {
      console.log("Skipping subscription setup:", { 
        hasGame: !!game, 
        mode: game?.mode, 
        remoteGameId: game?.remoteGameId 
      });
      return;
    }

    // Clean up any existing subscription
    if (subscriptionRef.current) {
      console.log("Cleaning up existing subscription");
      subscriptionRef.current.unsubscribe();
    }

    console.log("Setting up subscription for game:", game.remoteGameId);
    // Set up real-time subscription for the current game
    const channel = supabase
      .channel(`game-${game.remoteGameId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'events',
          filter: `game_id=eq.${game.remoteGameId}`
        },
        async (payload) => {
          console.log('Received real-time update:', payload);
          
          // Fetch the latest events for this game
          const { data: latestEvents, error } = await supabase
            .from('events')
            .select('*')
            .eq('game_id', game.remoteGameId)
            .order('real_time', { ascending: true });
            
          if (error) {
            console.error('Error fetching latest events:', error);
            return;
          }

          // Update local state with the new events and recalculate carries and timeouts
          setGame(currentGame => {
            if (!currentGame) return null;

            // Process events and count timeouts
            const timeoutsUsed = {
              [currentGame.setup.homeTeam]: 0,
              [currentGame.setup.awayTeam]: 0
            };

            // Initialize state trackers for reconstruction
            const newScores = {
              home: { total: 0, tds: 0, xpKicks: 0, xpRunPass: 0 },
              away: { total: 0, tds: 0, xpKicks: 0, xpRunPass: 0 }
            };
            const newCarries: Record<string, number> = {};
            const newFlags: Record<string, number> = {};

            // First pass: process events to reconstruct state
            latestEvents.forEach(ev => {
              // Get team name from payload or match to home/away team ID
              const teamName = ev.payload?.teamName || (ev.team === currentGame.setup.homeTeam ? currentGame.setup.homeTeam : 
                                                      ev.team === currentGame.setup.awayTeam ? currentGame.setup.awayTeam : null);

              // Track carries
              if (ev.kind === 'carry' && ev.payload?.playerId) {
                newCarries[ev.payload.playerId] = (newCarries[ev.payload.playerId] || 0) + 1;
              }

              // Track flag pulls
              if (ev.kind === 'flag_pull' && ev.payload?.playerId) {
                newFlags[ev.payload.playerId] = (newFlags[ev.payload.playerId] || 0) + 1;
              }

              // Track scores
              if (ev.kind === 'score_td' && teamName && ev.payload?.points) {
                const points = ev.payload?.points === '6' ? 6 : Number(ev.payload.points);
                if (teamName === currentGame.setup.homeTeam) {
                  newScores.home.total += points;
                  newScores.home.tds++;
                }
                if (teamName === currentGame.setup.awayTeam) {
                  newScores.away.total += points;
                  newScores.away.tds++;
                }
              }

              // Track XP kicks
              if (ev.kind === 'score_xp_kick' && teamName) {
                if (teamName === currentGame.setup.homeTeam) {
                  newScores.home.total += 2;
                  newScores.home.xpKicks++;
                }
                if (teamName === currentGame.setup.awayTeam) {
                  newScores.away.total += 2;
                  newScores.away.xpKicks++;
                }
              }

              // Track XP run/pass
              if (ev.kind === 'score_xp_runpass' && teamName) {
                if (teamName === currentGame.setup.homeTeam) {
                  newScores.home.total += 1;
                  newScores.home.xpRunPass++;
                }
                if (teamName === currentGame.setup.awayTeam) {
                  newScores.away.total += 1;
                  newScores.away.xpRunPass++;
                }
              }
            });

            // Second pass: map events and count timeouts
            const events = latestEvents.map(ev => {
              // Count timeouts as we process events
              if (ev.kind === 'timeout' && ev.team) {
                timeoutsUsed[ev.team] = (timeoutsUsed[ev.team] || 0) + 1;
              }
              
              return {
                ...ev,
                id: ev.id,
                team: ev.payload?.teamName || null,
                kind: ev.kind,
                realISO: ev.real_time,
                gameClock: ev.game_clock,
                half: ev.half,
                synced: true,
                ...ev.payload
              };
            });

            // Update game state with all reconstructed values
            return {
              ...currentGame,
              events,
              carries: newCarries,
              flags: newFlags,
              scores: newScores,
              status: currentGame.status // preserve the existing status
            };
          });
        }
      )
      .subscribe();

    subscriptionRef.current = channel;

    // Cleanup subscription on unmount or when game changes
    return () => {
      if (subscriptionRef.current) {
        subscriptionRef.current.unsubscribe();
        subscriptionRef.current = null;
      }
    };
  }, [game?.remoteGameId]);
  async function ensureRemoteGameId(g: GameState): Promise<string> {
  if (g.remoteGameId) return g.remoteGameId;
  throw new Error("This game is not linked to Supabase. Start it from the scheduled picker.");
}

async function syncToSupabase() {
  if (!game) return;
  if (game.mode === "practice") {
    alert("Practice game: nothing to sync.");
    return;
  }
  try {
    const remoteGameId = await ensureRemoteGameId(game);

    const unsynced = game.events.filter(e => !e.synced);
    if (unsynced.length === 0) {
      alert("Nothing to sync.");
      return;
    }

// Build name -> id map (so we can go from "Colts" to its UUID)
const { data: teamRows, error: teamErr } = await supabase
  .from("teams")
  .select("id, name");
if (teamErr) throw teamErr;
const nameToId = new Map<string, string>(
  (teamRows || []).map(t => [t.name, t.id])
);

// Construct rows with a proper team id and a clean clock (no "H1 " prefix)
const rows = unsynced.map(ev => {
  let teamId: string | null = null;
  if (ev.team && ev.team !== "Both") {
    teamId = nameToId.get(String(ev.team)) ?? null;
  }

  return {
    game_id: remoteGameId,
    team: teamId,                                   // ← now a real UUID (or null for "Both")
    kind: ev.kind,
    real_time: ev.realISO,
    game_clock: String(ev.gameClock || "").replace(/^H\d+\s*/, ""), // strip "H1 "
    half: ev.half,
    payload: {
      teamName: ev.team ?? null,                    // optional: keep original for audit
      playerId: (ev as any).playerId ?? null,
      playerName: (ev as any).playerName ?? null,
      playerNumber: (ev as any).playerNumber ?? null,
      points: (ev as any).points ?? null,
      code: (ev as any).code ?? null,
      yards: (ev as any).yards ?? null,
      note: (ev as any).note ?? null,
    },
  };
});

const { error } = await supabase.from("events").insert(rows);
if (error) throw error;



    
    if (error) throw error;

    setGame({ ...game, events: game.events.map(e => ({ ...e, synced: true })) });
    alert(`Synced ${unsynced.length} event(s).`);
  } catch (err: any) {
    console.error(err);
    alert("Sync failed: " + (err?.message || err));
  }
}


  async function endGame() {
    if (!game?.remoteGameId) return alert("No remote game id on this game.");
    const { error } = await supabase
      .from("games")
      .update({ status: "final" })
      .eq("id", game.remoteGameId);
    if (error) return alert("Failed to finalize: " + error.message);
    alert("Game finalized.");
    setGame(null);
}

  function exitToSetup() {
    if (confirm("Exit to Setup? The current game will remain saved locally.")) {
      setGame(null);
    }
  }



  useEffect(() => { 
    // Only save state if we're not viewing a finalized game
    if (!game?.remoteGameId) {
      saveState({ league, game }); 
    }
  }, [league, game]);

  function handleInstallClick() {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      deferredPrompt.userChoice?.then(() => setDeferredPrompt(null));
    } else {
      alert("To install: On iOS Safari → Share → Add to Home Screen. On Chrome/Edge → Menu → Install App. Ensure manifest & service worker are present.");
    }
  }


  // PWA install prompt
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  useEffect(() => {
    const handler = (e: any) => {
      // Prevent the mini-infobar and store the event for your button
      e.preventDefault();
      setDeferredPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  // --- Supabase test state & loader ---
  const [players, setPlayers] = useState<DbPlayer[]>([]);
  const [playersLoading, setPlayersLoading] = useState(false);

  async function loadPlayers() {
    setPlayersLoading(true);
    const { data, error } = await supabase.from("players").select("*");
    setPlayersLoading(false);

    if (error) {
      console.error("Error loading players:", error.message);
    } else {
      setPlayers(data ?? []);
    }
  }



  interface DbTeam {
    id: string,
    name: string
  }
  const [teamsTest, setTeamsTest] = useState<DbTeam[]>([]);
  const [teamsLoading, setTeamsLoading] = useState(false);
  const loadTeams = async () => {
    setTeamsLoading(true);
    const { data, error } = await supabase.from('teams').select('*');
    setTeamsLoading(false);
    if (error) {
      console.error('Error loading teams:', error);
      alert('Failed to load teams — check console for details.');
    } else {
      setTeamsTest(data || []);
    }
  };
  
  const startPracticeGame = (home: TeamKey, away: TeamKey) => {
  const id = `practice_${new Date().toISOString().replace(/[-:T]/g, "").slice(0,12)}_${home}_vs_${away}`;
  setGame({
    id,
    setup: { homeTeam: home, awayTeam: away },
    clock: { running: false, half: 0 as const, msRemainingInHalf: 25*60*1000, halftime: false, lastTick: null, lastTenRule: false },
    limits: {
      home: { kickoffs: 0, xpKicks: 0, timeouts: 2 },
      away: { kickoffs: 0, xpKicks: 0, timeouts: 2 },
    },
    carries: {},
    flags: {},
    events: [],
    mode: "practice",
    remoteGameId: undefined,       // ensure there is no Supabase linkage
    scores: {
      home: { total: 0, tds: 0, xpKicks: 0, xpRunPass: 0 },
      away: { total: 0, tds: 0, xpKicks: 0, xpRunPass: 0 }
    },
    status: "scheduled"
  });
};


  const startNewGame = (
    home: TeamKey,
    away: TeamKey,
    remoteGameId: string,
    existingEvents?: GameEvent[],
    existingCarries?: Record<string, number>,
    initialState?: InitialGameState
  ) => {
    const id = `${new Date().toISOString().replace(/[-:T]/g, "").slice(0,12)}_${home}_vs_${away}`;
    setGame({
      id,
      setup: { homeTeam: home, awayTeam: away },
      clock: initialState?.clock || { 
        running: false,
        half: 0 as const,
        msRemainingInHalf: 25*60*1000,
        halftime: false,
        lastTick: null,
        lastTenRule: false
      },
      limits: initialState?.limits || {
        home: { kickoffs: 0, xpKicks: 0, timeouts: 2 },
        away: { kickoffs: 0, xpKicks: 0, timeouts: 2 }
      },
      carries: existingCarries || {},
      flags: {},
      events: existingEvents || [],
      remoteGameId,
      mode: "game",
      scores: initialState?.scores || {
        home: { total: 0, tds: 0, xpKicks: 0, xpRunPass: 0 },
        away: { total: 0, tds: 0, xpKicks: 0, xpRunPass: 0 }
      },
      status: initialState?.status || "in_progress",
      meta: {}
    });
  };

  const startExistingGame = (gameState: GameState) => {
    setGame(gameState);
  };


  const resetAll = () => { if (confirm("Reset app state?")) { localStorage.removeItem(STORAGE_KEY); location.reload(); } };

  return (
    <div className="min-h-screen bg-slate-900 text-slate-100 p-4">
      <div className="w-full max-w-none mx-auto">
        <header className="flex items-center justify-between mb-4">
          <h1 className="text-2xl font-semibold">Tell City Flag Football Tracker</h1>
              <div className="flex gap-2 items-center">
                {game?.mode === "practice" && (
                  <span className="text-xs px-2 py-1 rounded bg-amber-700 uppercase tracking-wide">
                    Practice Mode
                  </span>
                )}

                <button className="px-3 py-1 rounded bg-slate-700" onClick={resetAll}>
                  Reset
                </button>

                <button className="px-3 py-1 rounded bg-slate-700" onClick={exitToSetup}>Exit to Setup</button>

                

                <ExportButtons league={league} game={game} />

                {/* Install PWA button (appears when available) */}
                <button className="px-3 py-1 rounded bg-teal-600" onClick={handleInstallClick}>Install App</button>

                {/* Hide Sync / End / Share in practice */}
                {game?.mode !== "practice" && (
                  <>
                    <button className="px-3 py-1 rounded bg-indigo-600" onClick={syncToSupabase}>
                      Sync
                    </button>
                    <button className="px-3 py-1 rounded bg-rose-600" onClick={endGame}>
                      End Game
                    </button>
                    {game?.remoteGameId && (
                      <button
                        className="px-3 py-1 rounded bg-blue-600"
                        onClick={() => {
                          const url = `${location.origin}${location.pathname}?fan=${game.remoteGameId}`;
                          navigator.clipboard?.writeText(url);
                          alert("Fan link copied:\n" + url);
                        }}
                      >
                        Share Fan Link
                      </button>
                    )}
                  </>
                )}
              </div>
            </header>
          


        {/* Supabase Test Results */}
        {teamsTest.length > 0 && (
          <div className="mb-4 p-3 rounded bg-slate-800">
            <div className="text-sm text-slate-400 mb-2">Teams from Supabase:</div>
            <ul className="list-disc list-inside">
              {teamsTest.map((t: {id: string, name: string}) => (<li key={t.id}>{t.name}</li>))}
            </ul>
          </div>
        )}
        {playersLoading && <p className="text-gray-400">Loading players…</p>}
        {players.length > 0 && (
          <div className="mt-4 p-2 bg-gray-800 rounded">
            <h3 className="font-semibold">Players</h3>
            <ul className="list-disc ml-5">
              {players.map((p: DbPlayer) => (
                <li key={p.id}>
                  {p.name} #{p.number} – {p.team_id}
                </li>
              ))}
            </ul>
          </div>
        )}


        {!game ? (
          <SetupScreen league={league} setLeague={setLeague} onStart={startNewGame} onStartExisting={startExistingGame} onStartPractice={startPracticeGame} />

        ) : (
          <GameScreen league={league} game={game} setGame={setGame} />
        )}
      </div>
    </div>
  );
}

// ---------- Setup Screen ----------

function SetupScreen({
  league, setLeague, onStart, onStartExisting, onStartPractice
}: {
  league: Roster[];
  setLeague: (r: Roster[]) => void;
  onStart: (
    home: TeamKey, 
    away: TeamKey, 
    remoteGameId: string,
    existingEvents?: GameEvent[],
    existingCarries?: Record<string, number>,
    initialState?: InitialGameState
  ) => void;
  onStartExisting: (gameState: GameState) => void;
  onStartPractice: (home: TeamKey, away: TeamKey) => void;  

}) {
  const [home, setHome] = useState<TeamKey | "">("");
  const [away, setAway] = useState<TeamKey | "">("");

  const fileInputRef = useRef<HTMLInputElement>(null);

  const addPlayer = (team: TeamKey) => {
    const name = prompt("Player first name?");
    if (!name) return;
    const number = prompt("Jersey number?") || "";
    setLeague(league.map(r => r.team===team ? { ...r, players: [...r.players, { id: uid(team.toLowerCase()), name, number }] } : r));
  };

  const addGuestPlayer = (toTeam: TeamKey) => {
    // Get all available players from other teams
    const availableTeams = league.filter(r => r.team !== toTeam);
    if (availableTeams.length === 0) {
      alert("No other teams available for guest players");
      return;
    }

    // Show team selection
    const teamOptions = availableTeams.map((team, index) => `${index + 1}: ${team.team} (${team.players.length} players)`).join('\n');
    const teamChoice = prompt(`Select source team:\n${teamOptions}`);
    if (!teamChoice) return;

    const teamIndex = parseInt(teamChoice) - 1;
    const sourceTeam = availableTeams[teamIndex];
    if (!sourceTeam) {
      alert("Invalid team selection");
      return;
    }

    // Show player selection from source team
    const playerOptions = sourceTeam.players.map((p, index) => `${index + 1}: ${p.name} #${p.number}`).join('\n');
    const playerChoice = prompt(`Select player from ${sourceTeam.team}:\n${playerOptions}`);
    if (!playerChoice) return;

    const playerIndex = parseInt(playerChoice) - 1;
    const selectedPlayer = sourceTeam.players[playerIndex];
    if (!selectedPlayer) {
      alert("Invalid player selection");
      return;
    }

    // Create guest player (preserves original ID and adds originalTeam)
    const guestPlayer: Player = {
      ...selectedPlayer,
      originalTeam: sourceTeam.team
    };

    // Add to target team roster
    setLeague(league.map(r => 
      r.team === toTeam ? 
        { ...r, players: [...r.players, guestPlayer] } : 
        r
    ));

    alert(`${selectedPlayer.name} #${selectedPlayer.number} added as guest player to ${toTeam} (stats will remain with ${sourceTeam.team})`);
  };

  const removeGuestPlayers = (team: TeamKey) => {
    const roster = league.find(r => r.team === team);
    if (!roster) return;

    const guestCount = roster.players.filter(p => p.originalTeam).length;
    if (guestCount === 0) {
      alert("No guest players to remove");
      return;
    }

    if (confirm(`Remove all ${guestCount} guest player(s) from ${team}?`)) {
      setLeague(league.map(r => 
        r.team === team ? 
          { ...r, players: r.players.filter(p => !p.originalTeam) } : 
          r
      ));
      alert(`Removed ${guestCount} guest player(s) from ${team}`);
    }
  };

  

  // --- Merge helpers ---
type MergeKey = string;
const mergeKey = (p: Player): MergeKey =>
  (p.id && p.id.trim()) ? `id:${p.id}` : `nk:${(p.number||"").trim()}|${(p.name||"").trim().toLowerCase()}`;

function mergePlayers(existing: Player[], incoming: Player[]): Player[] {
  // Index existing
  const map = new Map<MergeKey, Player>();
  for (const p of existing) map.set(mergeKey(p), { ...p });

  // Apply incoming (Supabase) as canonical for name/number if conflict
  for (const inc of incoming) {
    const key = mergeKey(inc);
    if (map.has(key)) {
      const cur = map.get(key)!;
      map.set(key, {
        ...cur,
        // prefer Supabase values when present
        id: inc.id || cur.id,
        name: inc.name?.trim() || cur.name,
        number: inc.number?.trim() || cur.number,
        // preserve originalTeam field for guest players
        originalTeam: cur.originalTeam
      });
    } else {
      map.set(key, { id: inc.id, name: inc.name?.trim() || "", number: inc.number?.trim() || "" });
    }
  }

  // Return sorted by jersey number (numeric when possible)
  const arr = Array.from(map.values());
  arr.sort((a, b) => {
    const an = parseInt(a.number || "0", 10);
    const bn = parseInt(b.number || "0", 10);
    if (Number.isFinite(an) && Number.isFinite(bn)) return an - bn;
    return (a.number || "").localeCompare(b.number || "");
  });
  return arr;
}

async function syncRostersFromSupabase() {
  try {
    // Fetch teams and players from Supabase
    const [{ data: tData, error: tErr }, { data: pData, error: pErr }] = await Promise.all([
      supabase.from("teams").select("id,name"),
      supabase.from("players").select("id,first_name,number,team_id"),
    ]);
    if (tErr) throw tErr;
    if (pErr) throw pErr;

    // Build maps
    const idToTeamName = new Map<string, TeamKey>();
    (tData || []).forEach(t => idToTeamName.set(t.id, t.name as TeamKey));

    // Group Supabase players by team name
    const sbByTeam = new Map<TeamKey, Player[]>();
    (pData || []).forEach(p => {
      const teamName = idToTeamName.get(p.team_id);
      if (!teamName) return;
      const arr = sbByTeam.get(teamName) || [];
      arr.push({
        id: String(p.id),                                // keep Supabase id
        name: String(p.first_name || "").trim(),         // first name only per your requirement
        number: String(p.number ?? "").trim(),
      });
      sbByTeam.set(teamName, arr);
    });

    // Index existing league by team
    const existingByTeam = new Map<TeamKey, Roster>(league.map(r => [r.team, r]));

    // Union of teams: any team in Supabase OR already in local state
    const teamNames = Array.from(
      new Set<TeamKey>([
        ...Array.from(sbByTeam.keys()),
        ...league.map(r => r.team),
      ])
    ).sort();

    const nextLeague: Roster[] = teamNames.map(teamName => {
      const existing = existingByTeam.get(teamName);
      const existingPlayers = existing?.players ?? [];
      const incomingPlayers = sbByTeam.get(teamName) ?? [];

      return {
        team: teamName,
        coaches: existing?.coaches ?? [],                     // preserve coaches
        players: mergePlayers(existingPlayers, incomingPlayers),
      } as Roster;
    });

    setLeague(nextLeague);
    alert("Rosters merged from Supabase.");
  } catch (e: any) {
    console.error(e);
    alert("Failed to merge rosters: " + (e?.message || e));
  }
}



  

  const importLeagueFromFile = async (file: File) => {
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      if (!Array.isArray(data)) throw new Error("Expected an array of team objects");
      const parsed: Roster[] = data.map((t: any) => {
        if (!t.team) throw new Error("Missing team name");
        const players = Array.isArray(t.players) ? t.players.map((p: any) => {
          const name = String(p.name ?? "").trim();
          const number = String(p.number ?? "").trim();
          if (!name || !number) throw new Error(`Bad player entry on team ${t.team}`);
          const id = String(p.id ?? `${String(t.team).slice(0,3).toLowerCase()}-${number}`);
          const originalTeam = p.originalTeam ? String(p.originalTeam) as TeamKey : undefined;
          return { id, name, number, originalTeam } as Player;
        }) : [];
        const coaches = Array.isArray(t.coaches) ? t.coaches.map((c:any)=>({ name: String(c.name||"") })) : [];
        return { team: t.team as TeamKey, players, coaches } as Roster;
      });
      setLeague(parsed);
      alert("League imported successfully.");
    } catch (e:any) {
      alert("Import failed: " + (e?.message || e));
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
      {/* --- Start Scheduled Game --- */}
      <div className="lg:col-span-2 bg-slate-800 rounded-xl p-4">
    <StartScheduledGame onStart={onStart} onStartExisting={onStartExisting} />
      </div>

    <div className="bg-slate-800 rounded-xl p-4">
      <StartPractice onStartPractice={onStartPractice} teamOptions={league.map(l => l.team)} />
    </div>



      <div className="bg-slate-800 rounded-xl p-4">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-lg font-medium">League Rosters</h2>
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-2">
              <button
                className="text-sm px-2 py-1 rounded bg-slate-700"
                onClick={() => fileInputRef.current?.click()}
              >
                Import JSON
              </button>
              <button
                className="text-sm px-2 py-1 rounded bg-indigo-600 hover:bg-indigo-500"
                onClick={syncRostersFromSupabase}
              >
                Sync from Supabase
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                hidden
                onChange={(e) => { const f = e.target.files?.[0]; if (f) importLeagueFromFile(f); }}
              />
            </div>

            {/* <button className="text-sm px-2 py-1 rounded bg-slate-700" onClick={()=>fileInputRef.current?.click()}>Import JSON</button>
            <input ref={fileInputRef} type="file" accept="application/json,.json" hidden onChange={e=>{ const f=e.target.files?.[0]; if (f) importLeagueFromFile(f); }} /> */}
          </div>
        </div>
        

        <div className="mb-4 p-3 rounded bg-blue-900/30 border border-blue-700">
          <div className="text-sm text-blue-300 mb-1">
            <strong>Guest Players:</strong> Add players from other teams temporarily. 
            Their stats will remain tied to their original team.
          </div>
          <div className="text-xs text-blue-400">
            Guest players appear in orange with their original team in parentheses.
          </div>
        </div>

        <div className="space-y-4">
          {league.map(r => {
            const guestCount = r.players.filter(p => p.originalTeam).length;
            return (
              <div key={r.team} className="border border-slate-700 rounded-lg">
                <div className="flex justify-between items-center px-3 py-2 bg-slate-700/40">
                  <div className="flex items-center gap-3">
                    <span className="font-semibold">{r.team}</span>
                    {guestCount > 0 && <span className="text-xs text-orange-400">({guestCount} guest{guestCount > 1 ? 's' : ''})</span>}
                  </div>
                  <div className="flex gap-2">
                    <button className="text-sm px-2 py-1 rounded bg-slate-700" onClick={()=>addPlayer(r.team)}>+ Player</button>
                    <button className="text-sm px-2 py-1 rounded bg-orange-600" onClick={()=>addGuestPlayer(r.team)}>+ Guest</button>
                    {guestCount > 0 && (
                      <button className="text-sm px-2 py-1 rounded bg-red-600" onClick={()=>removeGuestPlayers(r.team)}>Remove Guests</button>
                    )}
                  </div>
                </div>
                <div className="p-3 grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-2 text-sm">
                  {r.players.map(p => (
                    <div key={p.id} className="flex items-center gap-2">
                      <span className="text-slate-400">#{p.number}</span>
                      <span className={p.originalTeam ? "text-orange-300" : ""}>{p.name}</span>
                      {p.originalTeam && <span className="text-xs text-orange-400">({p.originalTeam})</span>}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
        {/* --- Create Game (Supabase) --- */}
        <div className="bg-slate-800 rounded-xl p-4">
          <h2 className="text-lg font-medium mb-3">Create Game (Supabase)</h2>

          <CreateGameForm
            teamOptions={league.map(l => l.team)}
            league={league}
            onCreated={(g) => alert(`Game created: ${g.id}`)}
          />
        </div>
      </div>
    </div>
  );
}

// ---------- Game Screen ----------

function GameScreen({ league, game, setGame }: { league: Roster[]; game: GameState; setGame: (g: GameState)=>void }) {
  const home = league.find(r => r.team===game.setup.homeTeam);
  const away = league.find(r => r.team===game.setup.awayTeam);
  
  // Return early if teams not found to prevent crash
  if (!home || !away) {
    console.error("Team lookup failed:", {
      homeTeam: game.setup.homeTeam,
      awayTeam: game.setup.awayTeam,
      availableTeams: league.map(r => r.team),
      foundHome: !!home,
      foundAway: !!away
    });
    return (
      <div className="p-4 bg-red-900 text-white rounded">
        <h2>Error: Teams not found</h2>
        <p>Home team: {game.setup.homeTeam} (found: {home ? 'Yes' : 'No'})</p>
        <p>Away team: {game.setup.awayTeam} (found: {away ? 'Yes' : 'No'})</p>
        <p>Available teams: {league.map(r => r.team).join(', ')}</p>
        <button onClick={() => window.location.reload()} className="mt-2 px-3 py-1 bg-blue-600 rounded">
          Reload Page
        </button>
      </div>
    );
  }
  
  const isViewingFinalizedGame = Boolean(game.status === 'final');
  
  // Debug logging for button state
  console.log("🚨 GameScreen Debug Info:");
  console.log("game.mode:", game.mode);
  console.log("game.remoteGameId:", game.remoteGameId);
  console.log("game.status:", game.status);
  console.log("isViewingFinalizedGame:", isViewingFinalizedGame);

  // clock ticking
  useEffect(() => {
    if (!game.clock.running) return;
    let raf = 0;
    const tick = () => {
      setGame({ ...game, clock: consumeTick(game.clock) });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game.clock.running, game.clock.lastTick]);

  const toggleClock = () => {
    console.log("🕒 toggleClock function called!");
    console.log("Current clock state:", game.clock);
    
    const c = { ...game.clock };
    console.log("Clock copy:", c);
    
    if (c.half === 0) { 
      console.log("Setting half to 1 and time to 25 minutes");
      c.half = 1; 
      c.msRemainingInHalf = 25*60*1000; 
    }
    if (c.halftime) { 
      console.log("Ending halftime, starting half 2");
      c.halftime = false; 
      c.half = 2; 
      c.msRemainingInHalf = 25*60*1000; 
    }
    if (c.running) {
      console.log("Stopping clock");
      c.running = false; 
      c.lastTick = null;
    } else {
      console.log("Starting clock");
      c.running = true; 
      c.lastTick = performance.now();
    }
    
    console.log("New clock state:", c);
    console.log("Calling setGame with new clock...");
    setGame({ ...game, clock: c });
    console.log("setGame called successfully");
  };
  const stopClock = () => {
    console.log("⏹️ stopClock function called!");
    setGame({ ...game, clock: { ...game.clock, running:false, lastTick: null } });
  };

  function consumeTick(c: GameState["clock"]) {
    if (!c.running || c.lastTick == null) return c;
    const now = performance.now();
    const elapsed = now - c.lastTick;
    let next: typeof c = { ...c, lastTick: now };
    const nextRemaining = c.msRemainingInHalf - elapsed;
    next.msRemainingInHalf = nextRemaining;
    if (nextRemaining <= 0) { // end of half
      next.running = false; next.lastTick = null;
      if (c.half === 1) next.halftime = true; else next.half = 0; // game over state (simple MVP)
      next.msRemainingInHalf = 0;
    }
    next.lastTenRule = next.half!==0 && !next.halftime && next.msRemainingInHalf <= (10*60*1000);
    return next;
  }

  // ...inside your GameScreen or wherever you define recordEvent...

  // Helper to get team UUID from name
  async function getTeamIdByName(teamName: string): Promise<string | null> {
    const { data, error } = await supabase.from("teams").select("id, name");
    if (error || !data) return null;
    const found = data.find(t => t.name === teamName);
    return found ? found.id : null;
  }

  async function recordEvent(ev: GameEvent) {
    if (!game) return;
    
    const shouldSync = game.mode !== "practice" && game.remoteGameId;
    
    setGame({ 
      ...game, 
      events: [...game.events, { ...ev, synced: false }] 
    });

    if (shouldSync) {
      try {
        const teamId = ev.team !== "Both" ? await getTeamIdByName(ev.team) : null;
        
        const row = {
          id: ev.id,
          game_id: game.remoteGameId,
          team: teamId,
          kind: ev.kind,
          real_time: ev.realISO,
          game_clock: cleanClock(ev.gameClock),
          half: ev.half,
          payload: {
            teamName: ev.team,
            playerId: (ev as any).playerId,
            playerName: (ev as any).playerName,
            playerNumber: (ev as any).playerNumber,
            points: (ev as any).points,
            code: (ev as any).code,
            yards: (ev as any).yards,
            note: (ev as any).note,
            kickType: (ev as any).kickType,
            blocked: (ev as any).blocked,
            distance: (ev as any).distance
          },
        };

        const { error } = await supabase
          .from("events")
          .upsert([row], { onConflict: "id" });
          
        if (error) throw error;
      } catch (err) {
        console.error("Event sync failed:", err);
      }
    }
  }

  // Helpers to create events with clocks


  const mkBase = (team: TeamKey | "Both" = "Both"): GameEventBase => ({
    id: crypto.randomUUID(),
    kind: "note" as any, 
    team, 
    realISO: nowISO(), 
    gameClock: fmtGameClock(game.clock.msRemainingInHalf, game.clock.half, game.clock.halftime), 
    half: game.clock.halftime ? 0 : game.clock.half,
  });

  const adjustCarry = async (team: TeamKey, p: Player, delta: 1 | -1) => {
    console.log('[adjustCarry] Adjusting carry for:', { team, player: p, delta });
    const key = p.id;
    const currentCarries = game.carries[key] || 0;
    const nextCarries = { ...game.carries };
    nextCarries[key] = Math.max(0, currentCarries + delta);
    
    console.log('[adjustCarry] Carry update:', { 
      playerId: key,
      currentCarries,
      newCarries: nextCarries[key],
      delta
    });
    
    setGame({
      ...game,
      carries: nextCarries
    });

    const ev: CarryEvent = {
      ...mkBase(team),
      kind: "carry",
      playerId: p.id,
      playerName: p.name,
      playerNumber: p.number,
      team,
    };

    try {
      await recordEvent(ev);
      console.log('[adjustCarry] Successfully recorded carry event:', ev);
    } catch (err) {
      console.error('[adjustCarry] Error recording carry:', err);
    }
  };

  const adjustFlag = async (team: TeamKey, p: Player, delta: 1 | -1) => {
    console.log('[adjustFlag] Adjusting flag pull for:', { team, player: p, delta });
    const key = p.id;
    const currentFlags = game.flags[key] || 0;
    const nextFlags = { ...game.flags };
    nextFlags[key] = Math.max(0, currentFlags + delta);
    
    console.log('[adjustFlag] Flag update:', { 
      playerId: key,
      currentFlags,
      newFlags: nextFlags[key],
      delta
    });
    
    setGame({
      ...game,
      flags: nextFlags
    });

    const ev: FlagPullEvent = {
      ...mkBase(team),
      kind: "flag_pull",
      playerId: p.id,
      playerName: p.name,
      playerNumber: p.number,
      team,
    };

    try {
      await recordEvent(ev);
      console.log('[adjustFlag] Successfully recorded flag pull event:', ev);
    } catch (err) {
      console.error('[adjustFlag] Error recording flag pull:', err);
    }
  };

  const teamLimits = (team: TeamKey) => team===home.team ? game.limits.home : game.limits.away;
  const setTeamLimits = (team: TeamKey, updater: (t: { kickoffs:number; xpKicks:number; timeouts:number })=>{ kickoffs:number; xpKicks:number; timeouts:number }) => {
    if (team===home.team) setGame({ ...game, limits: { ...game.limits, home: updater(game.limits.home) } });
    else setGame({ ...game, limits: { ...game.limits, away: updater(game.limits.away) } });
  };

  const addKickoff = async (team: TeamKey) => {
    const currentLimits = teamLimits(team);
    if (currentLimits.kickoffs >= 2) {
      alert(`${team} has already used their maximum number of kicks (2)`);
      return;
    }

    const roster = league.find(r => r.team === team);
    if (!roster) return;
    
    // Show player list for selection
    const playerIndex = prompt(`Select player number (1-${roster.players.length}):\n${roster.players.map((p, i) => `${i + 1}: ${p.name} (#${p.number})`).join('\n')}`);
    if (!playerIndex) return;
    
    const player = roster.players[parseInt(playerIndex) - 1];
    if (!player) {
      alert("Invalid player selection");
      return;
    }
    
    setTeamLimits(team, t => ({ ...t, kickoffs: Math.max(0, t.kickoffs + 1) }));
    await recordEvent({ 
      ...mkBase(team), 
      kind: "kickoff", 
      team,
      playerId: player.id,
      playerNumber: player.number,
      playerName: player.name,
      kickCount: currentLimits.kickoffs + 1
    });
  };
  const addXPKick = async (team: TeamKey) => {
    const roster = league.find(r => r.team === team);
    if (!roster) return;
    
    // Show player list for selection
    const playerIndex = prompt(`Select player number (1-${roster.players.length}):\n${roster.players.map((p, i) => `${i + 1}: ${p.name} (#${p.number})`).join('\n')}`);
    if (!playerIndex) return;
    
    const player = roster.players[parseInt(playerIndex) - 1];
    if (!player) {
      alert("Invalid player selection");
      return;
    }

    // Ask about the kick result
    const result = prompt("Was the kick successful?\n1: Yes (2 points)\n2: No (missed)\n3: Blocked");
    if (!result) return;

    console.log("Recording kick attempt for:", { player, team, result });

    try {
      // First record the attempt
      await recordEvent({
        ...mkBase(team),
        kind: "kick_attempt",
        team,
        playerId: player.id,  // Add the player ID
        playerNumber: player.number,
        playerName: player.name,
        kickType: "xp",
        blocked: result === "3"
      });

      // If successful, record the score
      if (result === "1") {
        setTeamLimits(team, t => ({ ...t, xpKicks: Math.max(0, t.xpKicks + 1) }));
        await recordEvent({ 
          ...mkBase(team), 
          kind: "score_xp_kick", 
          points: 2, 
          team,
          playerId: player.id,  // Add the player ID
          playerNumber: player.number,
          playerName: player.name
        });
      }
      console.log("Successfully recorded kick events");
    } catch (err) {
      console.error("Error recording kick:", err);
      alert("Error recording kick: " + String(err));
    }
  };
  const addXPRunPass = async (team: TeamKey) => {
    const playerNumber = prompt("Enter player number who scored:");
    if (!playerNumber) return;

    // Look up player name from roster
    const roster = team === home.team ? home : away;
    const player = roster.players.find((p: Player) => p.number === playerNumber);

    await recordEvent({ 
      ...mkBase(team), 
      kind: "score_xp_runpass", 
      points: 1, 
      team,
      playerNumber,
      playerName: player?.name
    });
  };
  
  const addTD = async (team: TeamKey) => {
    const roster = league.find(r => r.team === team);
    if (!roster) return;
    
    const playerIndex = prompt(`Select player number (1-${roster.players.length}):
${roster.players.map((p, i) => `${i + 1}: ${p.name} (#${p.number})`).join('\n')}`);
    
    if (!playerIndex) return;
    const player = roster.players[parseInt(playerIndex) - 1];
    if (!player) return;
    
    await recordEvent({ 
      ...mkBase(team), 
      kind: "score_td", 
      points: 6, 
      team,
      playerId: player.id,
      playerName: player.name,
      playerNumber: player.number
    });
  };

  const takeTimeout = async (team: TeamKey) => {
    setTeamLimits(team, t => ({ ...t, timeouts: Math.max(0, t.timeouts - 1) }));
    await recordEvent({ ...mkBase(team), kind: "timeout", team });
  };

  const addPenalty = async (team: TeamKey) => {
    const code = prompt("Penalty (e.g., Holding, Offside, Delay)") || "Penalty";
    const yards = Number(prompt("Yards? (default 5)") || 5);
    const playerId = prompt("Player ID (optional) – use roster ID or leave blank") || undefined;
    const ev: PenaltyEvent = { ...mkBase(team), kind: "penalty", code, yards, playerId, team };
    await recordEvent(ev);
  };

  const addViolation = async (team: TeamKey) => {
    const note = prompt("Describe violation (e.g., early rush <3s, >2 rushers)") || "Violation";
    await recordEvent({ ...mkBase(team), kind: "violation", note, team });
  };

  const [showLog, setShowLog] = useState(true);

  // Derived summaries
  const summary = useMemo(() => summarize(game, league), [game, league]);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
      {/* LEFT: Clock & Teams */}
      <div className="xl:col-span-2 space-y-4">
        <div className="bg-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-sm text-slate-400">Game Clock</div>
              <div className="text-3xl font-mono">{fmtGameClock(game.clock.msRemainingInHalf, game.clock.half, game.clock.halftime)}</div>
              {game.clock.lastTenRule && <div className="text-amber-400 text-sm">Last 10 minutes rule in effect (info only)</div>}
            </div>
            <div className="flex gap-2">
              <button 
              className="px-3 py-2 rounded bg-emerald-600" 
              onClick={() => {
                console.log("🔴 Start/Resume button clicked!");
                console.log("isViewingFinalizedGame:", isViewingFinalizedGame);
                toggleClock();
              }}
              disabled={isViewingFinalizedGame}
            >
              {game.clock.running ? "Pause" : "Start/Resume"}
            </button>
            <button 
              className="px-3 py-2 rounded bg-slate-700" 
              onClick={stopClock}
              disabled={isViewingFinalizedGame}
            >
              Stop
            </button>
              {game.clock.halftime && <button className="px-3 py-2 rounded bg-indigo-600" onClick={()=>setGame({ ...game, clock: { ...game.clock, halftime:false, half:2, msRemainingInHalf:25*60*1000, lastTick: null } })}>Start 2nd Half</button>}
            </div>
          </div>
        </div>

        <TeamPanel
          title={`Home – ${home.team}`}
          roster={home}
          carries={game.carries}
          flags={game.flags}
          onCarry={(p, d) => adjustCarry(home.team, p, d)}
          onFlag={(p, d) => adjustFlag(home.team, p, d)}
          limits={teamLimits(home.team)}
          onKickoff={()=>addKickoff(home.team)}
          onXPKick={()=>addXPKick(home.team)}
          onXPRunPass={()=>addXPRunPass(home.team)}
          onTimeout={()=>takeTimeout(home.team)}
          onPenalty={()=>addPenalty(home.team)}
          onViolation={()=>addViolation(home.team)}
        />

        <TeamPanel
          title={`Away – ${away.team}`}
          roster={away}
          carries={game.carries}
          flags={game.flags}
          onCarry={(p, d) => adjustCarry(away.team, p, d)}
          onFlag={(p, d) => adjustFlag(away.team, p, d)}
          limits={teamLimits(away.team)}
          onKickoff={()=>addKickoff(away.team)}
          onXPKick={()=>addXPKick(away.team)}
          onXPRunPass={()=>addXPRunPass(away.team)}
          onTimeout={()=>takeTimeout(away.team)}
          onPenalty={()=>addPenalty(away.team)}
          onViolation={()=>addViolation(away.team)}
        />
      </div>

      {/* RIGHT: Summary & Log */}
      <div className="space-y-4">
        <div className="bg-slate-800 rounded-xl p-4">
          <h3 className="text-lg font-semibold mb-2">Compliance & Alerts</h3>
          <CompliancePanel summary={summary} />
        </div>

        <div className="bg-slate-800 rounded-xl p-4">
          <h3 className="text-lg font-semibold mb-2">Scoring Quick Add</h3>
          <div className="grid grid-cols-2 gap-2">
            <button 
              className="bg-teal-700 rounded p-2" 
              onClick={() => {
                try {
                  // Test if console is working
                  console.log('%c[Diagnostic] Console Test:', 'background: #2196F3; color: white; padding: 2px 5px; border-radius: 2px;', 'If you see this, console.log is working');
                  
                  // Log the click event
                  console.log('%c[TD Button] Clicked for home team:', 'color: #4CAF50; font-weight: bold', home.team);
                  
                  // Test alert
                  //window.alert('TD Button clicked - check console for logs');
                  
                  // Call the actual function
                  addTD(home.team);
                } catch (err) {
                  alert('Error in TD button click: ' + String(err));
                }
              }}
            >
              TD – {home.team}
            </button>
            <button 
              className="bg-teal-700 rounded p-2" 
              onClick={() => {
                try {
                  console.log('%c[TD Button] Clicked for away team:', 'color: #4CAF50; font-weight: bold', away.team);
                  addTD(away.team);
                } catch (err) {
                  alert('Error in TD button click: ' + String(err));
                }
              }}
            >
              TD – {away.team}
            </button>
            <button className="bg-fuchsia-700 rounded p-2" onClick={()=>addXPKick(home.team)}>XP Kick (2) – {home.team}</button>
            <button className="bg-fuchsia-700 rounded p-2" onClick={()=>addXPKick(away.team)}>XP Kick (2) – {away.team}</button>
            <button className="bg-sky-700 rounded p-2" onClick={()=>addXPRunPass(home.team)}>XP Run/Pass (1) – {home.team}</button>
            <button className="bg-sky-700 rounded p-2" onClick={()=>addXPRunPass(away.team)}>XP Run/Pass (1) – {away.team}</button>
          </div>
        </div>

        <div className="bg-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-semibold">Event Log</h3>
            <button className="text-sm px-2 py-1 bg-slate-700 rounded" onClick={()=>setShowLog(v=>!v)}>{showLog?"Hide":"Show"}</button>
          </div>
          {showLog && <EventLog events={game.events} league={league} />}
        </div>
      </div>
    </div>
  );
}

function TeamPanel({ title, roster, carries, flags, onCarry, onFlag, limits, onKickoff, onXPKick, onXPRunPass, onTimeout, onPenalty, onViolation }:{
  title: string; roster: Roster; carries: Record<string,number>; flags: Record<string,number>; onCarry:(p:Player, d:1|-1)=>void; onFlag:(p:Player, d:1|-1)=>void;
  limits:{ kickoffs:number; xpKicks:number; timeouts:number };
  onKickoff:()=>void; onXPKick:()=>void; onXPRunPass:()=>void; onTimeout:()=>void; onPenalty:()=>void; onViolation:()=>void;
}){
  return (
    <div className="bg-slate-800 rounded-xl p-4">
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-lg font-semibold">{title}</h3>
        <div className="flex gap-2 text-sm">
          <Badge label={`Kickoffs ${limits.kickoffs}/2`} warn={limits.kickoffs>=2} />
          <Badge label={`XP Kicks ${limits.xpKicks}/2`} warn={limits.xpKicks>=2} />
          <Badge label={`Timeouts ${limits.timeouts}/2`} warn={limits.timeouts===0} />
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-2">
        {roster.players.map(p => (
          <div key={p.id} className="bg-slate-900 rounded-lg p-2">
            <div className="text-sm text-slate-400">#{p.number}</div>
            <div className={`font-medium ${p.originalTeam ? "text-orange-300" : ""}`}>
              {p.name}
              {p.originalTeam && <div className="text-xs text-orange-400">({p.originalTeam})</div>}
            </div>
            <div className="flex items-center gap-2 mt-2">
              <button className="px-2 py-1 bg-slate-700 rounded" onClick={()=>onCarry(p,-1)}>-</button>
              <div className={`px-2 py-1 rounded ${((carries[p.id]||0)===0?"bg-slate-800":"bg-slate-700")}`}>{carries[p.id]||0} carries</div>
              <button className="px-2 py-1 bg-emerald-700 rounded" onClick={()=>onCarry(p,1)}>+</button>
            </div>
            <div className="flex items-center gap-2 mt-1">
              <button className="px-2 py-1 bg-slate-700 rounded" onClick={()=>onFlag(p,-1)}>-</button>
              <div className={`px-2 py-1 rounded ${((flags[p.id]||0)===0?"bg-slate-800":"bg-red-700")}`}>{flags[p.id]||0} flags</div>
              <button className="px-2 py-1 bg-red-600 rounded" onClick={()=>onFlag(p,1)}>+</button>
            </div>
            <div className="text-xs mt-1">
              <span className={(carries[p.id]||0)>=5?"text-amber-400":"text-slate-400"}>max 5 carries</span>
            </div>
          </div>
        ))}
      </div>

      <div className="mt-3 grid grid-cols-2 md:grid-cols-3 gap-2">
        <button className="bg-indigo-700 rounded p-2" onClick={onKickoff}>Add Kickoff</button>
        <button className="bg-fuchsia-700 rounded p-2" onClick={onXPKick}>Add XP Kick (2)</button>
        <button className="bg-sky-700 rounded p-2" onClick={onXPRunPass}>Add XP Run/Pass (1)</button>
        <button className="bg-rose-700 rounded p-2" onClick={onTimeout}>Timeout</button>
        <button className="bg-amber-700 rounded p-2" onClick={onPenalty}>Penalty</button>
        <button className="bg-orange-700 rounded p-2" onClick={onViolation}>Violation Log</button>
      </div>
    </div>
  );
}

function Badge({ label, warn }:{ label:string; warn?:boolean }){
  return <span className={`px-2 py-1 rounded ${warn?"bg-amber-600":"bg-slate-700"}`}>{label}</span>
}

function EventLog({ events, league }:{ events: GameEvent[]; league: Roster[] }){
  const nameById = useMemo(()=>{
    const m = new Map<string, string>();
    league.forEach(r=>r.players.forEach(p=>m.set(p.id, `#${p.number} ${p.name}`)));
    return (id?:string)=> id? (m.get(id)||id) : "";
  }, [league]);

  return (
    <ol className="text-sm space-y-1 max-h-[360px] overflow-auto pr-2">
      {events.slice().reverse().map(ev => (
        <li key={ev.id} className="border-b border-slate-700/60 pb-1">
          <div className="text-slate-300">
            <span className="font-mono text-xs mr-2">{new Date(ev.realISO).toLocaleTimeString()}</span>
            <span className="mr-2">{ev.gameClock}</span>
            <span className="mr-2">[{ev.team}]</span>
            <EventText ev={ev} nameById={nameById} />
          </div>
        </li>
      ))}
    </ol>
  );
}

function EventText({ ev, nameById }:{ ev: GameEvent; nameById: (id?:string)=>string }){
  switch (ev.kind) {
    case "carry": return <span>Carry by <b>{nameById((ev as CarryEvent).playerId)}</b></span>;
    case "flag_pull": return <span>Flag pull by <b>{nameById((ev as FlagPullEvent).playerId)}</b></span>;
    case "score_td": return <span>Touchdown (+6) - {ev.playerName || ev.playerNumber || 'Unknown player'}</span>;
    case "score_xp_kick": return <span>XP Kick (+2) - {ev.playerName || ev.playerNumber || 'Unknown player'}</span>;
    case "score_xp_runpass": return <span>XP Run/Pass (+1) - {ev.playerName || ev.playerNumber || 'Unknown player'}</span>;
    case "timeout": return <span>Timeout taken</span>;
    case "kickoff": return <span>Kickoff - {ev.playerName || ev.playerNumber || 'Unknown player'} (Kick #{ev.kickCount})</span>;
    case "penalty": {
      const p = ev as PenaltyEvent; return <span>Penalty: {p.code} ({p.yards} yd){p.playerId?` on ${nameById(p.playerId)}`:""}</span>;
    }
    case "violation": return <span>Violation: {(ev as ViolationEvent).note}</span>;
    case "note": return <span>Note: {(ev as NoteEvent).note}</span>;
  }
}

// ---------- Compliance Summary ----------

function summarize(game: GameState, league: Roster[]) {
  const playersInGame = new Map<string, { 
    team: TeamKey; 
    number: string; 
    name: string; 
    carries: number;
    flags: number;
    kickoffs: number;
    fieldGoals: number;
    kickAttempts: number;
    xpAttempts: number;
  }>();
  
  const addTeam = (r: Roster) => r.players.forEach(p => playersInGame.set(p.id, { 
    team: p.originalTeam || r.team,  // Use original team for guest players, current team for regular players
    number: p.number, 
    name: p.name, 
    carries: game.carries[p.id] || 0,
    flags: game.flags[p.id] || 0,
    kickoffs: 0,
    fieldGoals: 0,
    kickAttempts: 0,
    xpAttempts: 0
  }));
  
  const home = league.find(r=>r.team===game.setup.homeTeam); if (home) addTeam(home);
  const away = league.find(r=>r.team===game.setup.awayTeam); if (away) addTeam(away);

  // Track kicks by searching through events
  game.events.forEach(ev => {
    if (ev.playerNumber) {
      // First try to find by player ID from the event payload
      let player = (ev as any).playerId ? playersInGame.get((ev as any).playerId) : undefined;
      
      // Fallback to finding by team and number if no ID match
      if (!player) {
        player = Array.from(playersInGame.values()).find(p => 
          p.team === ev.team && p.number === ev.playerNumber
        );
      }

      if (player) {
        if (ev.kind === 'kickoff') {
          player.kickoffs++;
        } else if (ev.kind === 'score_xp_kick') {
          player.fieldGoals++;
        } else if (ev.kind === 'kick_attempt') {
          // All kick attempts count towards total kicks
          player.kickAttempts++;
          // Track XP attempts separately
          if ((ev as any).kickType === 'xp') {
            player.xpAttempts++;
          }
        }
      }
    }
  });

  const needsCarry = Array.from(playersInGame.values()).filter(p => p.carries===0);
  const atMax = Array.from(playersInGame.values()).filter(p => p.carries>=5);
  const kickers = Array.from(playersInGame.values()).filter(p => p.kickoffs > 0 || p.kickAttempts > 0);
  const flagPullers = Array.from(playersInGame.values()).filter(p => p.flags > 0);

  const score = { home: 0, away: 0 };
  game.events.forEach(ev => {
    const add = (t: TeamKey, pts: number) => {
      if (t === game.setup.homeTeam) score.home += pts; else if (t === game.setup.awayTeam) score.away += pts;
    };
    if (ev.kind === "score_td") add(ev.team as TeamKey, 6);
    if (ev.kind === "score_xp_kick") add(ev.team as TeamKey, 2);
    if (ev.kind === "score_xp_runpass") add(ev.team as TeamKey, 1);
  });

  return { needsCarry, atMax, score, kickers, flagPullers };
}

function CompliancePanel({ summary }:{ summary: ReturnType<typeof summarize> }){
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="text-slate-300">Score</div>
        <div className="font-mono">Home {summary.score.home} – {summary.score.away} Away</div>
      </div>

      <div>
        <div className="text-slate-300 mb-1">Players needing at least one carry</div>
        <div className="flex flex-wrap gap-2">
          {summary.needsCarry.length===0 ? <span className="text-slate-400 text-sm">All players have a carry ✔</span> : summary.needsCarry.map(p => (
            <span key={`${p.team}-${p.number}-${p.name}`} className="text-xs bg-slate-700 rounded px-2 py-1">[{p.team}] #{p.number} {p.name}</span>
          ))}
        </div>
      </div>

      <div>
        <div className="text-slate-300 mb-1">Players at or above 5 carries</div>
        <div className="flex flex-wrap gap-2">
          {summary.atMax.length===0 ? <span className="text-slate-400 text-sm">None</span> : summary.atMax.map(p => (
            <span key={`${p.team}-${p.number}-${p.name}-${p.carries}`} className="text-xs bg-amber-700 rounded px-2 py-1">[{p.team}] #{p.number} {p.name} ({p.carries})</span>
          ))}
        </div>
      </div>

      <div>
        <div className="text-slate-300 mb-1">Flag Pull Stats</div>
        <div className="flex flex-wrap gap-2">
          {summary.flagPullers.length === 0 ? 
            <span className="text-slate-400 text-sm">No flags recorded</span> : 
            summary.flagPullers.map(p => (
              <span key={`${p.team}-${p.number}-${p.name}-${p.flags}`} className="text-xs bg-red-700 rounded px-2 py-1">
                [{p.team}] #{p.number} {p.name} ({p.flags})
              </span>
            ))
          }
        </div>
      </div>

      <div>
        <div className="text-slate-300 mb-1">Kicking Stats</div>
        <div className="flex flex-wrap gap-2">
          {summary.kickers.length===0 ? <span className="text-slate-400 text-sm">No kicks recorded</span> : summary.kickers.map(p => (
            <span key={`${p.team}-${p.number}-${p.name}`} className="text-xs bg-blue-700 rounded px-2 py-1">
              [{p.team}] #{p.number} {p.name} (Kickoffs: {p.kickoffs}, XP: {p.fieldGoals}/{p.xpAttempts})
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

// ---------- Guest Player Database Operations ----------

async function saveGuestPlayerAssignments(gameId: string, guestPlayers: Player[]) {
  try {
    // Get all team IDs first
    const { data: teams } = await supabase
      .from("teams")
      .select("id,name");
    
    if (!teams) throw new Error("Could not fetch teams");
    
    const teamIdMap = new Map(teams.map(t => [t.name, t.id]));
    
    // Prepare guest player assignments
    const assignments = guestPlayers.map(player => ({
      game_id: gameId,
      player_id: player.id,
      temporary_team_id: teamIdMap.get(player.originalTeam!),
      original_team_id: teamIdMap.get(player.originalTeam!)
    }));

    // Insert all guest player assignments
    const { error } = await supabase
      .from("guest_player_assignments")
      .insert(assignments);

    if (error) throw error;
  } catch (error) {
    console.error('Error saving guest player assignments:', error);
    throw error;
  }
}

async function loadGuestPlayerAssignments(gameId: string): Promise<GuestPlayerAssignment[]> {
  const { data, error } = await supabase
    .from("guest_player_assignments")
    .select("*")
    .eq("game_id", gameId);

  if (error) throw error;
  return data || [];
}

// ---------- Export (CSV / JSON backup) ----------
import { GameSummaryPDF } from './components/GameSummaryPDF';

function ExportButtons({ league, game }:{ league:Roster[]; game: GameState | null }){
  const [showPDF, setShowPDF] = useState(false);

  const jsonHref = useMemo(() => {
    const blob = new Blob([JSON.stringify({ league, game }, null, 2)], { type: "application/json" });
    return URL.createObjectURL(blob);
  }, [league, game]);

  const csvHref = useMemo(() => {
    const rows: string[] = [
      ["id","kind","team","realISO","gameClock","half","player","points","penalty","yards"].join(",")
    ];
    if (game) {
      for (const ev of game.events) {
        const base = [ev.id, ev.kind, ev.team, ev.realISO, ev.gameClock, String(ev.half)];
        let player = ""; let points = ""; let penalty = ""; let yards = "";
        if (ev.kind==="carry") player = (ev as CarryEvent).playerName;
        if (ev.kind==="score_td" || ev.kind==="score_xp_kick" || ev.kind==="score_xp_runpass") points = String((ev as ScoreEvent).points);
        if (ev.kind==="penalty") { penalty=(ev as PenaltyEvent).code; yards=String((ev as PenaltyEvent).yards); }
        rows.push([...base, player, points, penalty, yards].map(q=>`"${q}"`).join(","));
      }
    }
    const blob = new Blob([rows.join("\n")], { type: "text/csv" });
    return URL.createObjectURL(blob);
  }, [game]);

  return (
    <>
      <div className="flex gap-2 items-center">
        <a className="px-3 py-1 rounded bg-slate-700" href={jsonHref} download={`fft-backup-${Date.now()}.json`}>Export JSON</a>
        <a className="px-3 py-1 rounded bg-slate-700" href={csvHref} download={`fft-events-${Date.now()}.csv`}>Export CSV</a>
        {game && (
          <button
            className="px-3 py-1 rounded bg-blue-600 hover:bg-blue-700"
            onClick={() => setShowPDF(true)}
          >
            Export PDF Summary
          </button>
        )}
      </div>

      {showPDF && game && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-lg w-full max-w-6xl h-[80vh] overflow-hidden flex flex-col">
            <div className="p-4 flex justify-between items-center border-b">
              <h3 className="text-lg font-semibold text-gray-900">Game Summary</h3>
              <button
                onClick={() => setShowPDF(false)}
                className="text-gray-500 hover:text-gray-700"
              >
                Close
              </button>
            </div>
            <div className="flex-1 overflow-auto">
              <GameSummaryPDF 
                game={{
                  id: game.remoteGameId || game.id,
                  home_team: game.setup.homeTeam,
                  away_team: game.setup.awayTeam,
                  start_time: new Date().toISOString(), // We could store this in game state if needed
                  status: game.mode || 'in_progress'
                }}
                events={game.events.map(ev => {
                  // Determine correct points value based on event type
                  let points;
                  if ('points' in ev) {
                    points = ev.points;
                  } else if ((ev.kind as string) === 'score_td') {
                    points = 6;
                  } else if ((ev.kind as string) === 'score_xp_kick') {
                    points = 2;
                  } else if ((ev.kind as string) === 'score_xp_runpass') {
                    points = 1;
                  }
                  
                  return {
                    id: ev.id,
                    game_id: game.remoteGameId || game.id,
                    team: ev.team,
                    kind: ev.kind,
                    real_time: ev.realISO,
                    game_clock: ev.gameClock,
                    half: ev.half,
                    // Pass all player info and other fields
                    playerName: 'playerName' in ev ? ev.playerName : undefined,
                    playerNumber: 'playerNumber' in ev ? ev.playerNumber : undefined,
                    playerId: 'playerId' in ev ? ev.playerId : undefined,
                    points: points,  // Add points at top level
                    payload: {
                      points: points, // Include points in payload too
                      playerName: 'playerName' in ev ? ev.playerName : undefined,
                      playerNumber: 'playerNumber' in ev ? ev.playerNumber : undefined,
                      player_name: 'playerName' in ev ? ev.playerName : undefined,
                      player_number: 'playerNumber' in ev ? ev.playerNumber : undefined,
                      playerId: 'playerId' in ev ? ev.playerId : undefined,
                      kickType: 'kickType' in ev ? ev.kickType : undefined,
                      blocked: 'blocked' in ev ? ev.blocked : undefined
                    }
                  };
                })}
                // Make sure team IDs and display names match exactly
                teamsMap={new Map(Object.entries({
                  [game.setup.homeTeam]: game.setup.homeTeam,
                  [game.setup.awayTeam]: game.setup.awayTeam
                }))}
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function CreateGameForm({
  teamOptions,
  onCreated,
  league,
}: {
  teamOptions: string[];
  league: Roster[];
  onCreated?: (game: { id: string; home_team: string; away_team: string }) => void;
}) {
  const [home, setHome] = useState<string>("");
  const [away, setAway] = useState<string>("");
  const [date, setDate] = useState<string>("");       // YYYY-MM-DD
  const [time, setTime] = useState<string>("10:00");  // HH:MM (local)
  const [location, setLocation] = useState<string>("Castle Park");
  const [notes, setNotes] = useState<string>("");
  const [saving, setSaving] = useState(false);

  // Convert local date+time (Central) to UTC ISO string for Supabase
  function toUtcIsoFromLocal(d: string, t: string) {
  return new Date(`${d}T${t}:00`).toISOString();
}

  async function createGame() {
    if (!home || !away || home === away || !date || !time) {
      alert("Pick Home/Away (different teams), date and time.");
      return;
    }
    setSaving(true);
    try {
      const [homeId, awayId] = await Promise.all([
        getTeamIdByName(home),
        getTeamIdByName(away),
      ]);

      const start_time = toUtcIsoFromLocal(date, time);

      const { data, error } = await supabase
        .from("games")
        .insert({
          home_team: homeId,
          away_team: awayId,
          start_time,
          status: "scheduled",
          meta: { location, notes },
        })
        .select("id, home_team, away_team")
        .single();

      if (error) throw error;

      // Find any guest players in the teams and save their assignments
      const homeTeam = league.find((r: Roster) => r.team === home);
      const awayTeam = league.find((r: Roster) => r.team === away);
      
      const guestPlayers = [
        ...(homeTeam?.players.filter((p: Player) => p.originalTeam) || []),
        ...(awayTeam?.players.filter((p: Player) => p.originalTeam) || [])
      ];

      if (guestPlayers.length > 0) {
        await saveGuestPlayerAssignments(data.id, guestPlayers);
      }

      onCreated?.({
        id: data!.id,
        home_team: home,  // Use the team names instead of IDs
        away_team: away
      });

      setHome(""); setAway(""); setNotes("");
    } catch (e: any) {
      alert("Create failed: " + (e?.message || e));
      console.error(e);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
      <div>
        <label className="text-sm block mb-1">Home</label>
        <select className="w-full bg-slate-900 rounded p-2" value={home} onChange={e=>setHome(e.target.value)}>
          <option value="">Select…</option>
          {teamOptions.map(t => <option key={t} value={t}>{t}</option>)}
        </select>
      </div>
      <div>
        <label className="text-sm block mb-1">Away</label>
        <select className="w-full bg-slate-900 rounded p-2" value={away} onChange={e=>setAway(e.target.value)}>
          <option value="">Select…</option>
          {teamOptions.map(t => <option key={t} value={t}>{t}</option>)}
        </select>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="text-sm block mb-1">Date</label>
          <input type="date" className="w-full bg-slate-900 rounded p-2" value={date} onChange={e=>setDate(e.target.value)} />
        </div>
        <div>
          <label className="text-sm block mb-1">Time</label>
          <input type="time" className="w-full bg-slate-900 rounded p-2" value={time} onChange={e=>setTime(e.target.value)} />
        </div>
      </div>
      <div className="md:col-span-2">
        <label className="text-sm block mb-1">Location</label>
        <input className="w-full bg-slate-900 rounded p-2" value={location} onChange={e=>setLocation(e.target.value)} />
      </div>
      <div className="md:col-span-3">
        <label className="text-sm block mb-1">Notes</label>
        <input className="w-full bg-slate-900 rounded p-2" value={notes} onChange={e=>setNotes(e.target.value)} />
      </div>
      <div className="md:col-span-3">
        <button
          onClick={createGame}
          disabled={saving}
          className="bg-emerald-600 hover:bg-emerald-500 rounded px-4 py-2 disabled:opacity-50"
        >
          {saving ? "Creating…" : "Create Game"}
        </button>
      </div>
    </div>
  );
}
function StartScheduledGame({ onStart, onStartExisting }: { 
  onStart: (
    homeName: string,
    awayName: string,
    remoteGameId: string,
    existingEvents?: GameEvent[],
    existingCarries?: Record<string, number>,
    gameState?: {
      events: GameEvent[],
      carries: Record<string, number>,
      limits: {
        home: { kickoffs: number, xpKicks: number, timeouts: number },
        away: { kickoffs: number, xpKicks: number, timeouts: number }
      },
      clock: {
        running: boolean,
        half: Half | 0,
        msRemainingInHalf: number,
        halftime: boolean,
        lastTick: number | null,
        lastTenRule: boolean
      }
    }
  ) => void;
  onStartExisting: (gameState: GameState) => void;
}) {
  const [games, setGames] = useState<DbGame[]>([]);
  const [finalGames, setFinalGames] = useState<DbGame[]>([]);
  const [teams, setTeams] = useState<Map<string, string>>(new Map());
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<string>("");
  const [tab, setTab] = useState<'scheduled'|'final'>('scheduled');
  const isViewingFinalizedGame = Boolean(tab === 'final' && selected);

  // Debug selected state changes
  useEffect(() => {
    console.log("Selected state changed:", { selected, tab });
  }, [selected, tab]);

  const load = async () => {
    setLoading(true);
    try {
      const [m, g, f] = await Promise.all([
        fetchTeamsMap(), 
        fetchScheduledGames(),
        fetchFinalizedGames()
      ]);
      setTeams(m);
      setGames(g);
      setFinalGames(f);
      const newGames = tab === 'scheduled' ? g : f;
      
      // Keep current selection if it exists in the new list
      if (selected && newGames.find(x => x.id === selected)) {
        // Keep current selection
        console.log("Keeping current selection:", selected);
      } else if (newGames.length > 0) {
        // Select first game in the list
        console.log("Setting new selection to first game:", newGames[0].id);
        setSelected(newGames[0].id);
      } else {
        // No games available
        console.log("No games available, clearing selection");
        setSelected('');
      }
    } catch (e:any) {
      alert("Failed to load schedule: " + (e?.message || e));
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []); // load once

  const labelFor = (game: DbGame) => {
    const home = teams.get(game.home_team) || "Home?";
    const away = teams.get(game.away_team) || "Away?";
    const when = new Date(game.start_time).toLocaleString(undefined, {
      month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit"
    });
    const loc = (game.meta && (game.meta as any).location) || "";
    return `${when} — ${home} vs ${away}${loc ? " @ " + loc : ""}`;
  };

      const startGame = async () => {
    console.log("Starting game with tab:", tab, "selected:", selected);

    // Get the game from either scheduled or finalized list
    const g = tab === 'scheduled' 
      ? games.find(x => x.id === selected)
      : finalGames.find(x => x.id === selected);
      
    // Initialize debug logging
    console.log("Selected game:", g);    if (!g) {
      console.error("No game found for id:", selected);
      return;
    }

      console.log("Found game:", g);
    
    const homeName = teams.get(g.home_team);
    const awayName = teams.get(g.away_team);
    
    if (!homeName || !awayName) {
      console.error("Could not resolve team names:", { 
        home_team: g.home_team, 
        away_team: g.away_team,
        teams: Array.from(teams.entries())
      });
      return alert("Team names not resolved yet—try refresh.");
    }

    try {
      // Always fetch events for both scheduled and finalized games
      const { data: existingEvents, error: eventsError } = await supabase
        .from("events")
        .select("*")
        .eq("game_id", g.id)
        .order("real_time", { ascending: true });

      if (eventsError) {
        console.error("Error fetching events:", eventsError);
        throw eventsError;
      }

      if (!existingEvents || existingEvents.length === 0) {
        console.log("No events found for game:", g.id, "- starting fresh game");
        // For games with no events, start with default state
        const gameState: GameState = {
          id: `${g.id}_${new Date().toISOString()}`,
          setup: { homeTeam: homeName as TeamKey, awayTeam: awayName as TeamKey },
          clock: { running: false, half: 0 as const, msRemainingInHalf: 25*60*1000, halftime: false, lastTick: null, lastTenRule: false },
          limits: {
            home: { kickoffs: 0, xpKicks: 0, timeouts: 2 },
            away: { kickoffs: 0, xpKicks: 0, timeouts: 2 }
          },
          carries: {},
          flags: {},
          events: [],
          scores: {
            home: { total: 0, tds: 0, xpKicks: 0, xpRunPass: 0 },
            away: { total: 0, tds: 0, xpKicks: 0, xpRunPass: 0 }
          },
          status: g.status as "scheduled" | "in_progress" | "final",
          mode: "game",
          remoteGameId: g.id,
          meta: g.meta || {}
        };
        
        // Mark as in progress if from scheduled tab
        if (tab === 'scheduled') {
          await markGameInProgress(g.id);
        }
        
        onStartExisting(gameState);
        return;
      }

      console.log("Loaded events for game:", existingEvents.length);

      // Get clock state from last event
      const lastEvent = existingEvents[existingEvents.length - 1];
      let clockMs = 25 * 60 * 1000; // Default to full period
      if (lastEvent.game_clock) {
        const [mins, secs] = lastEvent.game_clock.split(":").map(Number);
        if (!isNaN(mins) && !isNaN(secs)) {
          clockMs = (mins * 60 + secs) * 1000;
        }
      }

      // Initialize state trackers for reconstruction
      const carries: Record<string, number> = {};
      const flags: Record<string, number> = {};
      const scores = {
        home: { total: 0, tds: 0, xpKicks: 0, xpRunPass: 0 },
        away: { total: 0, tds: 0, xpKicks: 0, xpRunPass: 0 }
      };
      const limits = {
        home: { kickoffs: 0, xpKicks: 0, timeouts: 0 },
        away: { kickoffs: 0, xpKicks: 0, timeouts: 0 }
      };

      // Process and convert events to GameEvent format while tracking state
      const processedEvents = (existingEvents || []).map(ev => {
        const teamName = ev.payload?.teamName || (ev.team ? teams.get(ev.team) : null);
        
        // Track carries
        if (ev.kind === 'carry' && ev.payload?.playerId) {
          carries[ev.payload.playerId] = (carries[ev.payload.playerId] || 0) + 1;
        }

        // Track flag pulls
        if (ev.kind === 'flag_pull' && ev.payload?.playerId) {
          flags[ev.payload.playerId] = (flags[ev.payload.playerId] || 0) + 1;
        }

        // Track timeouts
        if (ev.kind === 'timeout' && teamName) {
          if (teamName === homeName) limits.home.timeouts++;
          if (teamName === awayName) limits.away.timeouts++;
        }

        // Track kickoffs
        if (ev.kind === 'kickoff' && teamName) {
          if (teamName === homeName) limits.home.kickoffs++;
          if (teamName === awayName) limits.away.kickoffs++;
        }

        // Track scores for TDs
        if (ev.kind === 'score_td' && teamName && ev.payload?.points) {
          const points = ev.payload?.points === '6' ? 6 : Number(ev.payload.points);
          if (teamName === homeName) {
            scores.home.total += points;
            scores.home.tds++;
          }
          if (teamName === awayName) {
            scores.away.total += points;
            scores.away.tds++;
          }
          console.log(`TD scored by ${teamName}: ${points} points. New total: ${teamName === homeName ? scores.home.total : scores.away.total}`);
        }

        // Track XP kicks
        if (ev.kind === 'score_xp_kick' && teamName) {
          if (teamName === homeName) {
            scores.home.total += 2;
            scores.home.xpKicks++;
            limits.home.xpKicks++;
            console.log(`XP Kick by ${teamName}: +2 points. New total: ${scores.home.total}`);
          }
          if (teamName === awayName) {
            scores.away.total += 2;
            scores.away.xpKicks++;
            limits.away.xpKicks++;
            console.log(`XP Kick by ${teamName}: +2 points. New total: ${scores.away.total}`);
          }
        }

        // Track XP run/pass
        if (ev.kind === 'score_xp_runpass' && teamName) {
          if (teamName === homeName) {
            scores.home.total += 1;
            scores.home.xpRunPass++;
            console.log(`XP Run/Pass by ${teamName}: +1 point. New total: ${scores.home.total}`);
          }
          if (teamName === awayName) {
            scores.away.total += 1;
            scores.away.xpRunPass++;
            console.log(`XP Run/Pass by ${teamName}: +1 point. New total: ${scores.away.total}`);
          }
        }

        // Return the processed event
        return {
          id: ev.id,
          team: teamName || "Both",
          kind: ev.kind,
          realISO: ev.real_time,
          gameClock: ev.game_clock,
          half: ev.half,
          playerId: ev.payload?.playerId,
          playerName: ev.payload?.playerName,
          playerNumber: ev.payload?.playerNumber,
          points: ev.payload?.points,
          code: ev.payload?.code,
          yards: ev.payload?.yards,
          note: ev.payload?.note,
          synced: true
        } as GameEvent;
      });

      // Store processed state for debugging
      (window as any).__fanEvents = processedEvents || [];
      (window as any).__carries = carries;
      (window as any).__scores = scores;
      
      console.log("Final game state:", {
        events: processedEvents?.length ?? 0,
        carries,
        scores,
        limits,
        teamNames: { home: homeName, away: awayName }
      });

      // Create game state with all the processed data
      const gameState: GameState = {
        id: g.id,
        setup: {
          homeTeam: homeName as TeamKey,
          awayTeam: awayName as TeamKey,
          startTimeISO: g.start_time
        },
        events: processedEvents,
        carries,
        flags: {},
        limits: {
          home: {
            kickoffs: limits.home.kickoffs,
            xpKicks: limits.home.xpKicks,
            timeouts: 2 - limits.home.timeouts
          },
          away: {
            kickoffs: limits.away.kickoffs,
            xpKicks: limits.away.xpKicks,
            timeouts: 2 - limits.away.timeouts
          }
        },
        clock: {
          running: false,
          half: (lastEvent.half || 1) as Half,
          msRemainingInHalf: clockMs,
          halftime: g.status === 'final',
          lastTick: null,
          lastTenRule: clockMs <= (10 * 60 * 1000)
        },
        scores: {
          home: {
            total: scores.home.total,
            tds: scores.home.tds,
            xpKicks: scores.home.xpKicks,
            xpRunPass: scores.home.xpRunPass
          },
          away: {
            total: scores.away.total,
            tds: scores.away.tds,
            xpKicks: scores.away.xpKicks,
            xpRunPass: scores.away.xpRunPass
          }
        },
        status: g.status as "scheduled" | "in_progress" | "final",
        mode: "game" as const,
        remoteGameId: g.id,
        meta: g.meta || {}
      };

      // Clear local storage to prevent conflicts with old state
      localStorage.removeItem(STORAGE_KEY);
      
      // Only mark as in_progress if not coming from finalized tab
      if (tab !== 'final') {
        await markGameInProgress(g.id);
      }
      
      // Start the game with the final state
      onStartExisting(gameState);
    } catch (e: any) {
      console.error("Failed to process game:", e);
      alert("Warning: " + (e?.message || String(e)));
    }
  };

  return (
    <div>
      <div className="flex justify-between items-center mb-3">
        <h2 className="text-lg font-medium">Start Game</h2>
        {isViewingFinalizedGame && (
          <div className="text-amber-400 text-sm">Viewing finalized game - editing disabled</div>
        )}
        <div className="flex gap-2">
          <button 
            className={`px-3 py-1 rounded ${tab === 'scheduled' ? 'bg-slate-600' : 'bg-slate-800'}`}
            onClick={() => { 
              console.log("Switching to scheduled tab");
              setTab('scheduled');
              // When switching tabs, try to keep selection if game exists in new list
              const game = games.find(g => g.id === selected);
              if (!game) {
                console.log("Selected game not found in scheduled games, selecting first available");
                setSelected(games.length > 0 ? games[0].id : '');
              }
            }}
          >
            Scheduled
          </button>
          <button 
            className={`px-3 py-1 rounded ${tab === 'final' ? 'bg-slate-600' : 'bg-slate-800'}`}
            onClick={() => { 
              console.log("Switching to final tab");
              setTab('final');
              // When switching tabs, try to keep selection if game exists in new list
              const game = finalGames.find(g => g.id === selected);
              if (!game) {
                console.log("Selected game not found in finalized games, selecting first available");
                setSelected(finalGames.length > 0 ? finalGames[0].id : '');
              }
            }}
          >
            Finalized
          </button>
        </div>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
        <div className="md:col-span-2">
          <label className="text-sm block mb-1">{tab === 'scheduled' ? 'Scheduled games' : 'Finalized games'}</label>
          <select
            className="w-full bg-slate-900 rounded p-2"
            value={selected}
            onChange={e => {
              console.log("Selection changed to:", e.target.value);
              setSelected(e.target.value);
            }}
          >
            <option value="">Select a game...</option>
            {(tab === 'scheduled' ? games : finalGames).map(g => (
              <option key={g.id} value={g.id}>{labelFor(g)}</option>
            ))}
            {((tab === 'scheduled' ? games : finalGames).length === 0) && 
              <option value="" disabled>{tab === 'scheduled' ? 'No scheduled games' : 'No finalized games'}</option>}
          </select>
          <button className="text-xs mt-2 px-2 py-1 bg-slate-700 rounded" onClick={load} disabled={loading}>
            {loading ? "Refreshing…" : "Refresh"}
          </button>
        </div>
        <button
          className="bg-emerald-600 hover:bg-emerald-500 rounded p-3 disabled:opacity-40"
          disabled={!selected || selected === ""}
          onClick={startGame}
        >
          {tab === 'scheduled' ? 'Start Game' : 'View Game'}
        </button>
      </div>
    </div>
  );
}

import { fanFetchEvents, fanFetchGame, fanFetchTeamsMap, type FanEvent, type FanGame } from "./lib/fan";

function FanView({ gameId }: { gameId: string }) {
  const [game, setGame] = useState<FanGame | null>(null);
  const [events, setEvents] = useState<FanEvent[]>([]);
  const [teams, setTeams] = useState<Map<string,string>>(new Map());
  const [loading, setLoading] = useState(true);

  async function load() {
    setLoading(true);
    try {
      const [g, e, m] = await Promise.all([
        fanFetchGame(gameId),
        fanFetchEvents(gameId),
        fanFetchTeamsMap(),
      ]);
      setGame(g); setEvents(e); setTeams(m);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    const t = setInterval(load, 15000); // auto-refresh every 15s
    return () => clearInterval(t);
  }, [gameId]);

  useEffect(() => {
    let cancelled = false;
    load();

    // Subscribe to realtime changes
    const channel = supabase
      .channel("fan-events-" + gameId)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "events",
          filter: `game_id=eq.${gameId}`,
        },
        (payload) => {
          load();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
      cancelled = true;
    };
  }, [gameId]);

  if (loading && !game) {
    return <div className="min-h-screen grid place-items-center text-slate-300">Loading…</div>;
  }
  if (!game) {
    return <div className="min-h-screen grid place-items-center text-rose-300">Game not found.</div>;
  }

  const homeName = teams.get(game.home_team) || "Home";
  const awayName = teams.get(game.away_team) || "Away";

  // compute score from events
  let homeScore = 0, awayScore = 0;
  for (const ev of events) {
    const pts = ev.kind === "score_td" ? 6
             : ev.kind === "score_xp_kick" ? 2
             : ev.kind === "score_xp_runpass" ? 1
             : 0;
    if (!pts) continue;
    if (ev.team === game.home_team) homeScore += pts;
    else if (ev.team === game.away_team) awayScore += pts;
  }

  return (
    <div className="min-h-screen bg-slate-900 text-slate-100 p-6">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <div className="text-sm text-slate-400">
              {new Date(game.start_time).toLocaleString(undefined, { month:"short", day:"2-digit", hour:"2-digit", minute:"2-digit" })}
              {game.meta?.location ? ` • ${game.meta.location}` : ""}
            </div>
            <h1 className="text-3xl font-bold">{homeName} vs {awayName}</h1>
          </div>
          <div className="text-right">
            <div className="text-slate-400 text-xs uppercase">{game.status}</div>
            <div className="text-4xl font-mono">{homeScore} — {awayScore}</div>
          </div>
        </div>

        <div className="bg-slate-800 rounded-xl p-4">
          <h2 className="text-lg font-semibold mb-3">Timeline</h2>
          {events.length === 0 ? (
            <div className="text-slate-400 text-sm">No events yet.</div>
          ) : (
            <ol className="space-y-2">
              {events.map(ev => (
                <li key={String(ev.id)} className="border-b border-slate-700/60 pb-2">
                  <div className="text-slate-300">
                    <span className="font-mono text-xs mr-2">{new Date(ev.real_time).toLocaleTimeString()}</span>
                    <span className="mr-2">{(ev.game_clock || "").replace(/^H\d+\s*/, "")}</span>
                    <span className="mr-2">
  [
    {(() => {
      const t = ev.team as unknown as string | null;
      if (!t) return (ev.payload?.teamName ?? "—");
      const nameFromMap = teams.get(t);
      return nameFromMap ?? (ev.payload?.teamName ?? String(t));
    })()}
  ]
</span>
                    <FanEventText ev={ev} />
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </div>
  );
}

function FanEventText({ ev }: { ev: FanEvent }) {
  const p = (ev as any)?.payload || {};

  // Read from top-level fields first, then from payload with various key formats
  const numRaw =
    ev.playerNumber ??
    p.playerNumber ?? p.player_number ?? p.number ?? p.jersey ?? p.jersey_number ?? null;
  const nameRaw =
    ev.playerName ??
    p.playerName ?? p.player_name ?? p.name ?? p.displayName ?? null;

  const num = numRaw ? `#${numRaw}` : "";
  const who = nameRaw ? `${num ? num + " " : ""}${nameRaw}` : (num || "");
  const byStr = who ? ` by ${who}` : "";

  const ptsRaw = p.points ?? p.point ?? p.value ?? null;
  const pts = Number.isFinite(Number(ptsRaw)) && Number(ptsRaw) !== 0 ? ` (+${Number(ptsRaw)})` : "";

  switch (ev.kind) {
    case "score_td":       return <span>Touchdown{pts || " (+6)"}</span>;
    case "score_xp_kick":  return <span>XP Kick{pts || " (+2)"}</span>;
    case "score_xp_runpass": return <span>XP Run/Pass{pts || " (+1)"}</span>;
    case "penalty":        return <span>Penalty{p.code ? `: ${p.code}` : ""}{p.yards ? ` (${p.yards} yd)` : ""}</span>;
    case "timeout":        return <span>Timeout</span>;
    case "kickoff":        return <span>Kickoff</span>;
    case "violation":      return <span>Violation{p.note ? `: ${p.note}` : ""}</span>;
    case "carry":          return <span>Carry{byStr}</span>;
    default:               return <span>{ev.kind}{byStr}{pts}</span>;
  }
}

function StartPractice({
  teamOptions,
  onStartPractice,
}: {
  teamOptions: TeamKey[];
  onStartPractice: (home: TeamKey, away: TeamKey) => void;
}) {
  const [home, setHome] = useState<TeamKey | "">("");
  const [away, setAway] = useState<TeamKey | "">("");

  return (
    <form
      className="flex gap-2 items-center"
      onSubmit={e => {
        e.preventDefault();
        if (home && away && home !== away) {
          onStartPractice(home, away);
        }
      }}
    >
      <select value={home} onChange={e => setHome(e.target.value as TeamKey)}>
        <option value="">Home</option>
        {teamOptions.map(t => (
          <option key={t} value={t}>{t}</option>
        ))}
      </select>
      <span>vs</span>
      <select value={away} onChange={e => setAway(e.target.value as TeamKey)}>
        <option value="">Away</option>
        {teamOptions.map(t => (
          <option key={t} value={t}>{t}</option>
        ))}
      </select>
      <button type="submit" disabled={!home || !away || home === away}>
        Start Practice
      </button>
    </form>
  );
}

