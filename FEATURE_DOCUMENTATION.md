# Flag Football App - Feature Documentation

## Overview
This documentation covers all the features, components, and structures in the Flag Football Web Application, with special focus on the flag tracking feature added for defensive statistics.

## Table of Contents
1. [Core Data Structures](#core-data-structures)
2. [Event System](#event-system)
3. [Game State Management](#game-state-management)
4. [UI Components](#ui-components)
5. [Statistics & Compliance](#statistics--compliance)
6. [PDF Export](#pdf-export)
7. [Database Integration](#database-integration)
8. [Flag Tracking Feature](#flag-tracking-feature)

## Core Data Structures

### GameState Interface
The central data structure that maintains all game information.

```typescript
interface GameState {
  id: string;
  setup: GameSetup;
  status: GameStatus;
  clock: ClockState;
  score: { home: number; away: number };
  carries: Record<string, number>;  // Player ID -> carry count
  flags: Record<string, number>;    // Player ID -> flag pull count
  timeouts: { home: number; away: number };
  events: GameEvent[];             // Complete event timeline
}
```

**Key Properties:**
- `carries`: Tracks offensive statistics (ball carries)
- `flags`: Tracks defensive statistics (flag pulls/tackles)
- `events`: Complete chronological record of all game actions
- `clock`: Real-time game clock management
- `score`: Live scoring for both teams

### Player Interface
Represents individual players in team rosters.

```typescript
interface Player {
  id: string;      // Unique identifier
  name: string;    // Player name
  number: string;  // Jersey number
}
```

### TeamKey & Roster
```typescript
type TeamKey = "Bears" | "Colts" | "Vikings";

interface Roster {
  team: TeamKey;
  players: Player[];
}
```

## Event System

### Event Types
The app uses a comprehensive event system to track all game actions:

```typescript
type EventKind = 
  | "carry"           // Ball carries (offensive)
  | "flag_pull"       // Flag pulls (defensive)
  | "score_td"        // Touchdowns
  | "score_xp_kick"   // Extra point kicks
  | "score_xp_runpass" // Extra point run/pass
  | "timeout"         // Team timeouts
  | "kickoff"         // Kickoffs
  | "penalty"         // Penalties
  | "violation"       // Rule violations
  | "note"            // General notes
  | "kick_attempt";   // Kick attempts
```

### Event Interfaces

#### CarryEvent
Tracks ball carries (offensive plays):
```typescript
interface CarryEvent extends GameEventBase {
  kind: "carry";
  playerId: string;     // Player who carried the ball
  playerName?: string;
  playerNumber?: string;
}
```

#### FlagPullEvent
Tracks flag pulls (defensive plays):
```typescript
interface FlagPullEvent extends GameEventBase {
  kind: "flag_pull";
  playerId: string;     // Player who pulled the flag
  playerName?: string;
  playerNumber?: string;
}
```

#### Base Event Structure
```typescript
interface GameEventBase {
  id: string;
  kind: EventKind;
  team: string;
  realISO: string;      // Real-world timestamp
  gameClock: string;    // Game clock time
  half: number;         // Game half
  synced: boolean;      // Database sync status
}
```

## Game State Management

### Key Functions

#### `adjustCarry(playerId: string, delta: number)`
Manages ball carry statistics:
- Updates player carry count
- Records CarryEvent in timeline
- Handles both increment (+1) and decrement (-1)
- Logs actions for debugging

#### `adjustFlag(playerId: string, delta: number)`
Manages flag pull statistics:
- Updates player flag pull count
- Records FlagPullEvent in timeline
- Handles both increment (+1) and decrement (-1)
- Logs defensive actions

#### `syncToSupabase()`
Synchronizes local game state with database:
- Uploads unsynced events
- Maintains event ordering
- Handles connection errors gracefully
- Updates sync status

#### `fetchLatestGame()`
Retrieves and reconstructs game state:
- Fetches events from database
- Reconstructs carries and flags from event history
- Processes all event types
- Maintains real-time synchronization

## UI Components

### TeamPanel Component
Displays team rosters with interactive player statistics.

```typescript
interface TeamPanelProps {
  title: string;
  roster: Roster;
  carries: Record<string, number>;
  flags: Record<string, number>;        // Flag pull tracking
  onCarry: (playerId: string) => void;
  onFlag: (playerId: string) => void;   // Flag pull callback
  gameActive: boolean;
}
```

**Features:**
- Player cards with jersey numbers and names
- Carry tracking with blue "+/-" buttons
- Flag tracking with red "+/-" buttons
- Real-time stat updates
- Disabled state when game inactive

### ClockPanel Component
Manages game timing and clock controls.

**Features:**
- Start/Stop game functionality
- Real-time clock display
- Half management
- Game status indicators

### ScorePanel Component
Handles scoring actions and displays.

**Features:**
- Touchdown buttons (+6 points)
- Extra point options (kick +2, run/pass +1)
- Live score display
- Scoring event recording

### EventLog Component
Displays chronological game timeline.

```typescript
function EventLog({ events, league }: { 
  events: GameEvent[]; 
  league: Roster[]; 
})
```

**Features:**
- Reverse chronological display
- Player name resolution
- Event type formatting
- Real-time updates
- Scrollable history

#### Event Display Examples:
- `"Carry by #12 John Smith"`
- `"Flag pull by #25 Mike Johnson"`
- `"Touchdown (+6) - #8 Sarah Wilson"`
- `"Timeout taken"`

## Statistics & Compliance

### Compliance Tracking
The app monitors various game compliance requirements:

#### Carry Compliance
- **Minimum requirement**: Every player must have at least 1 carry
- **Maximum tracking**: Identifies players with 5+ carries
- **Display**: Shows players needing carries and those at maximum

#### Flag Pull Statistics
- **Defensive tracking**: Records all flag pulls by player
- **Team totals**: Aggregates flag pulls by team
- **Individual stats**: Tracks personal defensive performance

### `summarize()` Function
Generates comprehensive game statistics:

```typescript
function summarize(game: GameState, league: Roster[]) {
  return {
    needsCarry: Player[],    // Players with 0 carries
    atMax: Player[],         // Players with 5+ carries
    flagPullers: Player[],   // Players with flag pulls
    kickers: Player[],       // Players with kicks
    score: { home: number, away: number }
  };
}
```

### CompliancePanel Component
Displays real-time compliance status:
- Score tracking
- Carry compliance monitoring
- Flag pull statistics
- Kicking statistics
- Color-coded status indicators

## PDF Export

### GameSummaryPDF Component
Generates comprehensive game reports with flag tracking.

#### Team Summary Table
| Team | Score | TD | Carries | Flag Pulls | Timeouts Used |
|------|-------|----|---------|-----------|--------------| 
| Bears| 24    | 4  | 45      | 23        | 2            |
| Colts| 18    | 3  | 38      | 28        | 1            |

#### Player Statistics Tables
For each team, displays detailed player stats:

| Player | Carries | Flags | Total Kicks | Kickoff | Field Goal | XP | TD |
|--------|---------|-------|-------------|---------|------------|----|----|
| #12 Smith | 8 | 3 | 2 | 1 | 1/2 | 0 | 2 |
| #25 Johnson | 4 | 7 | 0 | 0 | 0/0 | 1 | 1 |

#### PDF Features:
- Team logos and branding
- Complete game timeline
- Player performance rankings
- Compliance verification
- Professional formatting

### PDF Data Processing
```typescript
// Player statistics structure
interface PlayerStats {
  name: string;
  number?: string;
  team: string;
  carries: number;
  flags: number;           // Flag pull count
  touchdowns: number;
  kickoffs: number;
  fieldGoals: number;
  fieldGoalAttempts: number;
  xpKicks: number;
  xpKickAttempts: number;
  xpRunPass: number;
}
```

## Database Integration

### Supabase Schema
The app uses Supabase for real-time data synchronization.

#### Events Table
```sql
CREATE TABLE events (
  id TEXT PRIMARY KEY,
  game_id TEXT,
  kind TEXT,
  team TEXT,
  real_iso TEXT,
  game_clock TEXT,
  half INTEGER,
  payload JSONB,
  created_at TIMESTAMP DEFAULT NOW()
);
```

#### Games Table
```sql
CREATE TABLE games (
  id TEXT PRIMARY KEY,
  home_team TEXT,
  away_team TEXT,
  status TEXT,
  created_at TIMESTAMP DEFAULT NOW()
);
```

### Real-time Features
- **Live synchronization**: Events sync across devices
- **Conflict resolution**: Handles concurrent updates
- **Offline support**: Queues events when disconnected
- **Event replay**: Reconstructs game state from events

## Flag Tracking Feature

### Overview
The flag tracking feature adds comprehensive defensive statistics to complement existing offensive (carry) tracking.

### Implementation Details

#### Data Flow
1. **User Action**: Clicks red "Flag +" button on player card
2. **State Update**: `adjustFlag()` function called
3. **Event Recording**: `FlagPullEvent` created and added to timeline
4. **Database Sync**: Event synchronized to Supabase
5. **UI Update**: Flag count displayed in red badge
6. **Log Display**: Event appears in timeline as "Flag pull by #X PlayerName"

#### Key Components Modified

**App.tsx Changes:**
- Added `flags: Record<string, number>` to GameState
- Added `FlagPullEvent` interface
- Added `adjustFlag()` function
- Updated game state reconstruction
- Added flag display in EventText component

**TeamPanel Changes:**
- Added `flags` prop and `onFlag` callback
- Added red flag tracking buttons
- Added flag count display with red styling
- Updated player card layout

**GameSummaryPDF Changes:**
- Added flags to team summary tables
- Added flags to player statistics tables
- Updated player sorting to include flags
- Added flag processing in event handlers

### Usage Examples

#### In-Game Usage:
1. **Offensive Play**: Player #12 carries the ball → Click blue "Carry +" 
2. **Defensive Play**: Player #25 pulls the flag → Click red "Flag +"
3. **Result**: Both players' stats updated, events logged

#### Statistics View:
- **Compliance Panel**: Shows top flag pullers
- **Event Log**: "Flag pull by #25 Mike Johnson"
- **PDF Export**: Complete defensive statistics included

### Benefits
- **Complete Statistics**: Tracks both offensive and defensive performance
- **Team Analytics**: Identifies top defenders and ball carriers
- **Game Flow**: Comprehensive timeline of all game actions
- **Compliance**: Ensures balanced participation across all players
- **Professional Reports**: PDF exports include all statistics

### Technical Architecture
- **Event-Driven**: All actions recorded as immutable events
- **Real-Time**: Immediate updates across all connected devices
- **Persistent**: All data stored in Supabase database
- **Recoverable**: Game state can be reconstructed from events
- **Extensible**: Easy to add new event types and statistics

## Development Notes

### Code Organization
- **src/App.tsx**: Main application logic and state management
- **src/components/**: Reusable UI components
- **src/lib/**: Utility functions and database clients
- **src/components/GameSummaryPDF.tsx**: PDF generation

### State Management Pattern
The app uses a combination of:
- **Local React State**: For immediate UI responsiveness
- **Event Sourcing**: For data persistence and synchronization
- **Real-time Subscriptions**: For multi-device coordination

### Performance Considerations
- **Event Batching**: Multiple events can be synced together
- **Optimistic Updates**: UI updates immediately, syncs in background
- **Conflict Resolution**: Last-write-wins for simplicity
- **Memory Management**: Events are paginated for large games

## Future Enhancement Opportunities

### Potential Features
1. **Advanced Analytics**: Play-by-play analysis, heat maps
2. **Video Integration**: Link events to video timestamps
3. **Tournament Mode**: Multi-game tournaments and brackets
4. **Coach Tools**: Strategic planning and playbook integration
5. **Mobile App**: Native mobile application
6. **Advanced Statistics**: Yards per carry, defensive efficiency, etc.

### Technical Improvements
1. **Offline Mode**: Full offline capability with sync when reconnected
2. **Performance**: Event compression and advanced caching
3. **Security**: Enhanced authentication and authorization
4. **Scalability**: Support for larger leagues and tournaments
5. **API**: REST/GraphQL API for third-party integrations

---

## Conclusion

The Flag Football App provides a comprehensive solution for managing flag football games with professional-grade statistics tracking, real-time synchronization, and detailed reporting. The flag tracking feature adds essential defensive statistics to create a complete picture of game performance.

**Key Strengths:**
- ✅ Complete offensive and defensive statistics
- ✅ Real-time multi-device synchronization  
- ✅ Professional PDF reports
- ✅ Compliance monitoring
- ✅ Event-driven architecture
- ✅ Extensible design

The application is production-ready and deployed at: https://flag-football-web.netlify.app
