export type DbGame = {
    id: string;
    home_team: string;
    away_team: string;
    start_time: string;
    status: "scheduled" | "in_progress" | "final";
    meta: Record<string, any> | null;
};
export declare function fetchTeamsMap(): Promise<Map<string, string>>;
export declare function fetchScheduledGames(): Promise<DbGame[]>;
export declare function markGameInProgress(gameId: string): Promise<void>;
