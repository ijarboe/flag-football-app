import { Document, Page, Text, View, StyleSheet, PDFViewer, Image } from '@react-pdf/renderer';
import { FanGame, type FanEvent } from '../lib/fan';

// Helper function to get the correct logo path
function getTeamLogoPath(teamId: string): string {
  const teamLogoMap: Record<string, string> = {
    Bears: '/Chicago_bears_logo.png',
    Colts: '/Indianapolis_Colts_logo.png',
    Vikings: '/Minnesota_Vikings_logo.png'
  };
  
  // Get the correct path that works both locally and on Netlify
  const logoPath = teamLogoMap[teamId];
  if (!logoPath) return '';
  
  // Handle both development and production environments
  if (process.env.NODE_ENV === 'production') {
    // In production (Netlify), use relative paths
    return logoPath.startsWith('/') ? logoPath.slice(1) : logoPath;
  } else {
    // In development, use the full URL
    const baseUrl = window.location.origin;
    return `${baseUrl}${logoPath}`;
  }
}

// Define an augmented event type that includes both direct properties and payload
type ExtendedEvent = FanEvent & {
  playerName?: string;
  playerNumber?: string;
};

const styles = StyleSheet.create({
  page: {
    flexDirection: 'column',
    backgroundColor: '#ffffff',
    padding: 20, // Reduced padding
  },
  scoreHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10, // Reduced margin
  },
  teamScoreContainer: {
    flexDirection: 'column',
    alignItems: 'center',
    width: '30%',
  },
  teamLogo: {
    width: 60, // Smaller logos
    height: 60,
    marginBottom: 5, // Less margin
  },
  scoreText: {
    fontSize: 18, // Smaller font
    fontWeight: 'bold',
    textAlign: 'center',
  },
  scoreVs: {
    fontSize: 16, // Smaller font
    fontWeight: 'bold',
  },
  vsContainer: {
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    flex: 1,
  },
  organizationTitle: {
    fontSize: 22, // Smaller font
    marginBottom: 2, // Less margin
    textAlign: 'center',
    fontWeight: 'bold',
  },
  title: {
    fontSize: 18, // Smaller font
    marginBottom: 10, // Less margin
    textAlign: 'center',
  },
  gameHeader: {
    fontSize: 14, // Smaller font
    marginBottom: 8, // Less margin
    textAlign: 'center',
  },
  sectionTitle: {
    fontSize: 14, // Smaller font
    marginTop: 10, // Less margin
    marginBottom: 5, // Less margin
    fontWeight: 'bold',
  },
  table: {
    display: 'flex' as const,
    width: 'auto',
    marginBottom: 10, // Less margin
    borderStyle: 'solid',
    borderColor: '#000',
    borderWidth: 1,
  },
  tableRow: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: '#000',
  },
  tableHeader: {
    backgroundColor: '#f0f0f0',
  },
  tableCell: {
    padding: 3, // Less padding
    fontSize: 10, // Smaller font
    borderRightWidth: 1,
    borderRightColor: '#000',
  },
  // Team summary table - more compact widths
  widthTeam: { width: '20%' },
  widthScore: { width: '12%' },
  widthTD: { width: '12%' },
  widthCarries: { width: '18%' },
  widthFlags: { width: '18%' },
  widthTimeouts: { width: '20%' },
  // Player stats table - optimized for data density
  widthPlayerName: { width: '28%' },
  widthPlayerCarries: { width: '10%' },
  widthPlayerFlags: { width: '10%' },
  widthPlayerTotalKicks: { width: '12%' },
  widthPlayerKickoff: { width: '12%' },
  widthPlayerFieldGoal: { width: '16%' },
  widthPlayerXP: { width: '12%' },
  widthPlayerTD: { width: '16%' },
});

interface GameSummaryProps {
  game: FanGame;
  events: FanEvent[];
  teamsMap: Map<string, string>;
}

export function GameSummaryPDF({ game, events, teamsMap }: GameSummaryProps) {
  // Debug logs
  console.log("GameSummaryPDF rendering with:", { 
    game,
    eventsCount: events.length,
    sampleEvent: events.length > 0 ? events[0] : null,
    teamsMapSize: teamsMap.size
  });
  
  // Calculate stats
  const stats = {
    home: {
      score: 0,
      touchdowns: 0,
      carries: 0,
      flags: 0,
      timeouts: 0,
    },
    away: {
      score: 0,
      touchdowns: 0,
      carries: 0,
      flags: 0,
      timeouts: 0,
    }
  };

  // Process events
  events.forEach(ev => {
    const team = ev.team === game.home_team ? 'home' : 'away';
    if (!team) return;

    // Get points from the event (prefer top level, then payload, then default)
    const points = (ev as any).points || (ev.payload as any)?.points;
    
    console.log("Processing event for scoring:", { 
      kind: ev.kind, 
      team, 
      points: points,
      eventPoints: (ev as any).points,
      payloadPoints: (ev.payload as any)?.points
    });

    if (ev.kind === 'score_td') {
      stats[team].touchdowns++;
      stats[team].score += points || 6;
    } else if (ev.kind === 'score_xp_kick') {
      // In the game it's worth 2 points
      stats[team].score += points || 2;
    } else if (ev.kind === 'score_xp_runpass') {
      // In the game it's worth 1 point
      stats[team].score += points || 1;
    } else if (ev.kind === 'carry') {
      stats[team].carries++;
    } else if (ev.kind === 'flag_pull') {
      stats[team].flags++;
    } else if (ev.kind === 'timeout') {
      stats[team].timeouts++;
    }
  });

  // Log final stats
  console.log("Calculated stats:", stats);

  // Ensure we have proper team names
  const homeName = teamsMap.get(game.home_team) || game.home_team || 'Home';
  const awayName = teamsMap.get(game.away_team) || game.away_team || 'Away';
  
  console.log("Team names:", { 
    home: homeName, 
    away: awayName, 
    homeId: game.home_team, 
    awayId: game.away_team,
    teamsMapEntries: Array.from(teamsMap.entries()) 
  });

  const gameDate = new Date(game.start_time).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  });

  // Calculate player statistics
  const playerStats = new Map<string, { 
    name: string;
    number?: string;
    team: string;
    carries: number;
    flags: number;
    touchdowns: number;
    kickoffs: number;
    fieldGoals: number;
    fieldGoalAttempts: number;
    xpKicks: number;
    xpKickAttempts: number;
    xpRunPass: number;
  }>();

  events.forEach(ev => {
    const processPlayerStats = (eventData: FanEvent) => {
      // Try to get player info from either top level or payload
      const playerName = eventData.playerName || eventData.payload?.playerName || eventData.payload?.player_name;
      const playerId = (eventData as any).playerId || (eventData.payload as any)?.playerId;
      const playerNumber = eventData.playerNumber || eventData.payload?.playerNumber || eventData.payload?.player_number;
      
      // Debug player info extraction
      console.log("Processing player from event:", { 
        kind: eventData.kind,
        playerName, 
        playerNumber, 
        playerId,
        team: eventData.team,
        fullPayload: eventData.payload 
      });
      
      // Don't require both name and number, either is enough to create a record
      if (!playerName && !playerNumber) {
        console.warn("Missing player info for event:", eventData);
        return null;
      }

      // Use consistent key generation - ALWAYS use team-name-number to prevent duplicates
      // This avoids issues where the same player has events with and without playerId
      const key = (playerName && playerNumber) ? 
        `${eventData.team}-${playerName}-${playerNumber}` : 
        playerId ? 
          `${eventData.team}-${playerId}` : 
          `${eventData.team}-${playerName || ""}-${playerNumber || ""}`;
      
      console.log(`🔑 Player key generated: "${key}" for player: ${playerName} #${playerNumber} (team: ${eventData.team}, playerId: ${playerId})`);
      
      if (!playerStats.has(key)) {
        console.log(`👤 Creating new player stats for key: "${key}"`);
        playerStats.set(key, {
          name: playerName,
          number: playerNumber || '',  // Ensure empty string if no number
          team: teamsMap.get(eventData.team || '') || eventData.team || '',
          carries: 0,
          flags: 0,
          touchdowns: 0,
          kickoffs: 0,
          fieldGoals: 0,
          fieldGoalAttempts: 0,
          xpKicks: 0,
          xpKickAttempts: 0,
          xpRunPass: 0
        });
      } else {
        console.log(`🔄 Using existing player stats for key: "${key}"`);
      }
      
      return playerStats.get(key)!;
    };

    // Process carries
    if (ev.kind === 'carry') {
      const stats = processPlayerStats(ev);
      if (stats) stats.carries++;
    }

    // Process flag pulls
    if (ev.kind === 'flag_pull') {
      const stats = processPlayerStats(ev);
      if (stats) stats.flags++;
    }

    // Process touchdowns
    if (ev.kind === 'score_td') {
      const stats = processPlayerStats(ev);
      if (stats) stats.touchdowns++;
    }

    // Process kickoffs
    if (ev.kind === 'kickoff') {
      const stats = processPlayerStats(ev);
      if (stats) stats.kickoffs++;
    }

    // Process kick attempts (both successful and failed)
    if (ev.kind === 'kick_attempt') {
      console.log("🔥 FOUND KICK ATTEMPT EVENT:", ev);
      console.log("🔍 FULL EVENT PROPERTIES:", Object.keys(ev));
      console.log("🔍 EVENT VALUES:", JSON.stringify(ev, null, 2));
      
      const stats = processPlayerStats(ev);
      if (stats) {
        // Access kickType - try multiple possible locations
        const directKickType = (ev as any).kickType;
        const payloadKickType = (ev as any).payload?.kickType;
        const nestedKickType = (ev as any).event_data?.kickType;
        const eventKickType = (ev as any).data?.kickType;
        const kickType = directKickType || payloadKickType || nestedKickType || eventKickType;
        
        console.log('🏈 PDF Kick attempt processing:', {
          eventId: ev.id,
          directKickType,
          payloadKickType,
          nestedKickType,
          eventKickType,
          finalKickType: kickType,
          playerName: stats.name,
          beforeAttempts: stats.xpKickAttempts
        });
        
        if (kickType === 'xp') {
          stats.xpKickAttempts++;
          console.log(`✅ Incremented XP attempts for ${stats.name}, now: ${stats.xpKickAttempts}`);
        } else if (kickType === 'fg') {
          stats.fieldGoalAttempts++;
          console.log(`✅ Incremented FG attempts for ${stats.name}, now: ${stats.fieldGoalAttempts}`);
        } else {
          console.log(`❌ Unknown kick type: ${kickType}, checking if we should default to 'xp'`);
          // Default to XP if we can't determine the type since most kicks are XP attempts
          stats.xpKickAttempts++;
          console.log(`✅ Defaulted to XP attempt for ${stats.name}, now: ${stats.xpKickAttempts}`);
        }
      } else {
        console.log("❌ Could not process player stats for kick attempt");
      }
    }

    // Process successful extra point kicks
    if (ev.kind === 'score_xp_kick') {
      console.log("🎯 FOUND SCORE XP KICK EVENT:", ev);
      const stats = processPlayerStats(ev);
      if (stats) {
        const beforeMade = stats.xpKicks;
        stats.xpKicks++;  // Only count successful kicks
        console.log(`✅ Incremented XP made for ${stats.name}, was: ${beforeMade}, now: ${stats.xpKicks}`);
        // Don't increment attempts here - they're counted in kick_attempt events
      } else {
        console.log("❌ Could not process player stats for XP kick");
      }
    }

    if (ev.kind === 'score_xp_runpass') {
      const stats = processPlayerStats(ev);
      if (stats) stats.xpRunPass++;
    }
  });

  // Debug player stats collected before splitting
  console.log("Collected player stats:", {
    statsCount: playerStats.size,
    allPlayerTeams: Array.from(playerStats.values()).map(p => p.team),
    homeTeamName: homeName,
    awayTeamName: awayName,
    samplePlayer: playerStats.size > 0 ? Array.from(playerStats.values())[0] : null
  });

  // Split players by team
  const homePlayers = Array.from(playerStats.values())
    .filter(p => {
      const isHome = p.team === homeName;
      if (!isHome) console.log(`Player ${p.name} (${p.team}) not matching home team: ${homeName}`);
      return isHome;
    })
    .sort((a, b) => {
      if (b.carries !== a.carries) return b.carries - a.carries;
      if (b.flags !== a.flags) return b.flags - a.flags;
      return b.touchdowns - a.touchdowns;
    });

  const awayPlayers = Array.from(playerStats.values())
    .filter(p => {
      const isAway = p.team === awayName;
      if (!isAway) console.log(`Player ${p.name} (${p.team}) not matching away team: ${awayName}`);
      return isAway;
    })
    .sort((a, b) => {
      if (b.carries !== a.carries) return b.carries - a.carries;
      if (b.flags !== a.flags) return b.flags - a.flags;
      return b.touchdowns - a.touchdowns;
    });
    
  // Debug final player lists
  console.log("Player lists:", {
    homePlayersCount: homePlayers.length,
    awayPlayersCount: awayPlayers.length,
    homeTeam: homeName,
    awayTeam: awayName
  });
  
  console.log("📊 HOME TEAM FINAL STATS:");
  homePlayers.forEach((player, index) => {
    console.log(`${index + 1}. ${player.name} #${player.number} - Carries: ${player.carries}, Flags: ${player.flags}, TDs: ${player.touchdowns}, Kicks: ${player.xpKicks}/${player.xpKickAttempts}`);
  });
  
  console.log("📊 AWAY TEAM FINAL STATS:");
  awayPlayers.forEach((player, index) => {
    console.log(`${index + 1}. ${player.name} #${player.number} - Carries: ${player.carries}, Flags: ${player.flags}, TDs: ${player.touchdowns}, Kicks: ${player.xpKicks}/${player.xpKickAttempts}`);
  });

  return (
    <PDFViewer style={{ width: '100%', height: '600px' }}>
      <Document>
        <Page size="A4" style={styles.page}>
          <Text style={styles.organizationTitle}>Tell City</Text>
          <Text style={styles.title}>Flag Football Game Summary</Text>
          <Text style={styles.gameHeader}>{gameDate}</Text>
          
          <View style={styles.scoreHeader}>
            <View style={styles.teamScoreContainer}>
              <Image 
                src={getTeamLogoPath(game.home_team)}
                style={styles.teamLogo}
              />
              <Text style={styles.scoreText}>{homeName}</Text>
              <Text style={styles.scoreText}>{stats.home.score}</Text>
            </View>
            
            <View style={styles.vsContainer}>
              <Text style={styles.scoreVs}>vs</Text>
            </View>

            <View style={styles.teamScoreContainer}>
              <Image 
                src={getTeamLogoPath(game.away_team)}
                style={styles.teamLogo}
              />
              <Text style={styles.scoreText}>{awayName}</Text>
              <Text style={styles.scoreText}>{stats.away.score}</Text>
            </View>
          </View>
          
          <Text style={styles.sectionTitle}>Team Summary</Text>
          <View style={styles.table}>
            {/* Header Row */}
            <View style={[styles.tableRow, styles.tableHeader]}>
              <Text style={[styles.tableCell, styles.widthTeam]}>Team</Text>
              <Text style={[styles.tableCell, styles.widthScore]}>Score</Text>
              <Text style={[styles.tableCell, styles.widthTD]}>TD</Text>
              <Text style={[styles.tableCell, styles.widthCarries]}>Carries</Text>
              <Text style={[styles.tableCell, styles.widthFlags]}>Flag Pulls</Text>
              <Text style={[styles.tableCell, styles.widthTimeouts]}>Timeouts Used</Text>
            </View>
            
            {/* Home Team Row */}
            <View style={styles.tableRow}>
              <Text style={[styles.tableCell, styles.widthTeam]}>{homeName}</Text>
              <Text style={[styles.tableCell, styles.widthScore]}>{stats.home.score}</Text>
              <Text style={[styles.tableCell, styles.widthTD]}>{stats.home.touchdowns}</Text>
              <Text style={[styles.tableCell, styles.widthCarries]}>{stats.home.carries}</Text>
              <Text style={[styles.tableCell, styles.widthFlags]}>{stats.home.flags}</Text>
              <Text style={[styles.tableCell, styles.widthTimeouts]}>{stats.home.timeouts}</Text>
            </View>
            
            {/* Away Team Row */}
            <View style={styles.tableRow}>
              <Text style={[styles.tableCell, styles.widthTeam]}>{awayName}</Text>
              <Text style={[styles.tableCell, styles.widthScore]}>{stats.away.score}</Text>
              <Text style={[styles.tableCell, styles.widthTD]}>{stats.away.touchdowns}</Text>
              <Text style={[styles.tableCell, styles.widthCarries]}>{stats.away.carries}</Text>
              <Text style={[styles.tableCell, styles.widthFlags]}>{stats.away.flags}</Text>
              <Text style={[styles.tableCell, styles.widthTimeouts]}>{stats.away.timeouts}</Text>
            </View>
          </View>

          <Text style={styles.sectionTitle}>{homeName} Player Statistics</Text>
          <View style={styles.table}>
            {/* Header Row */}
            <View style={[styles.tableRow, styles.tableHeader]}>
              <Text style={[styles.tableCell, styles.widthPlayerName]}>Player</Text>
              <Text style={[styles.tableCell, styles.widthPlayerCarries]}>Carries</Text>
              <Text style={[styles.tableCell, styles.widthPlayerFlags]}>Flags</Text>
              <Text style={[styles.tableCell, styles.widthPlayerTotalKicks]}>Total Kicks</Text>
              <Text style={[styles.tableCell, styles.widthPlayerKickoff]}>Kickoff</Text>
              <Text style={[styles.tableCell, styles.widthPlayerFieldGoal]}>Field Goal (Made/Att)</Text>
              <Text style={[styles.tableCell, styles.widthPlayerXP]}>XP (Run)</Text>
              <Text style={[styles.tableCell, styles.widthPlayerTD]}>TD</Text>
            </View>
            
            {/* Home Player Rows */}
            {homePlayers.map((player, i) => (
              <View key={i} style={styles.tableRow}>
                <Text style={[styles.tableCell, styles.widthPlayerName]}>{player.name}</Text>
                <Text style={[styles.tableCell, styles.widthPlayerCarries]}>{player.carries}</Text>
                <Text style={[styles.tableCell, styles.widthPlayerFlags]}>{player.flags}</Text>
                <Text style={[styles.tableCell, styles.widthPlayerTotalKicks]}>{player.kickoffs + player.xpKickAttempts}</Text>
                <Text style={[styles.tableCell, styles.widthPlayerKickoff]}>{player.kickoffs}</Text>
                <Text style={[styles.tableCell, styles.widthPlayerFieldGoal]}>{`${player.xpKicks}/${player.xpKickAttempts}`}</Text>
                <Text style={[styles.tableCell, styles.widthPlayerXP]}>{player.xpRunPass}</Text>
                <Text style={[styles.tableCell, styles.widthPlayerTD]}>{player.touchdowns}</Text>
              </View>
            ))}
          </View>

          <Text style={styles.sectionTitle}>{awayName} Player Statistics</Text>
          <View style={styles.table}>
            {/* Header Row */}
            <View style={[styles.tableRow, styles.tableHeader]}>
              <Text style={[styles.tableCell, styles.widthPlayerName]}>Player</Text>
              <Text style={[styles.tableCell, styles.widthPlayerCarries]}>Carries</Text>
              <Text style={[styles.tableCell, styles.widthPlayerFlags]}>Flags</Text>
              <Text style={[styles.tableCell, styles.widthPlayerTotalKicks]}>Total Kicks</Text>
              <Text style={[styles.tableCell, styles.widthPlayerKickoff]}>Kickoff</Text>
              <Text style={[styles.tableCell, styles.widthPlayerFieldGoal]}>Field Goal (Made/Att)</Text>
              <Text style={[styles.tableCell, styles.widthPlayerXP]}>XP (Run)</Text>
              <Text style={[styles.tableCell, styles.widthPlayerTD]}>TD</Text>
            </View>
            
            {/* Away Player Rows */}
            {awayPlayers.map((player, i) => (
              <View key={i} style={styles.tableRow}>
                <Text style={[styles.tableCell, styles.widthPlayerName]}>{player.name}</Text>
                <Text style={[styles.tableCell, styles.widthPlayerCarries]}>{player.carries}</Text>
                <Text style={[styles.tableCell, styles.widthPlayerFlags]}>{player.flags}</Text>
                <Text style={[styles.tableCell, styles.widthPlayerTotalKicks]}>{player.kickoffs + player.xpKickAttempts}</Text>
                <Text style={[styles.tableCell, styles.widthPlayerKickoff]}>{player.kickoffs}</Text>
                <Text style={[styles.tableCell, styles.widthPlayerFieldGoal]}>{`${player.xpKicks}/${player.xpKickAttempts}`}</Text>
                <Text style={[styles.tableCell, styles.widthPlayerXP]}>{player.xpRunPass}</Text>
                <Text style={[styles.tableCell, styles.widthPlayerTD]}>{player.touchdowns}</Text>
              </View>
            ))}
          </View>
        </Page>
      </Document>
    </PDFViewer>
  );
}
