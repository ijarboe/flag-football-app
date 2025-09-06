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
};
/** ID -> display name map for teams */
export declare function fanFetchTeamsMap(): Promise<Map<string, string>>;
/** Public/upcoming games list (yesterday…+N days) */
export declare function fanFetchPublicGames(daysBack?: number, daysForward?: number): Promise<FanGame[]>;
/** Single game by id */
export declare function fanFetchGame(gameId: string): Promise<FanGame>;
/** Events for a game (must include team + payload for fan UI) */
export declare function fanFetchEvents(gameId: string): Promise<FanEvent[]>;
