import { Career } from "../../../interfaces/Career";
import { ClubData } from "../../../interfaces/club/clubData";
import { Players } from "../../../interfaces/playersInfo/players";
import { LeagueStats } from "../../../interfaces/playersStats/leagueStats";
import { League } from "../../../interfaces/League";
import { Match } from "../../../interfaces/Match";
import { PlayerMatchStat } from "../../../interfaces/PlayerMatchStat";
import {
  getPlayerIdentityKey,
  isSamePlayerId,
} from "../../../utils/playerIdentity";
import { getResilientMatchKey } from "../getResilientMatchKey";

const cleanAcademyPrefix = (id: string): string =>
  id.startsWith("academy-") ? id.slice(8) : id;

interface SeasonMatchStatEntry {
  matchIndex: number;
  match: Match;
  pStat: PlayerMatchStat;
}

interface SeasonMatchIndex {
  statsByCleanId: Map<string, SeasonMatchStatEntry[]>;
  leagueImageMap: Map<string, string>;
}

const buildSeasonMatchIndex = (
  matches: Match[],
  seasonLeagues: League[],
): SeasonMatchIndex => {
  const uniqueMatchesMap = new Map<string, Match>();
  (matches || []).forEach((m, idx) => {
    const key = getResilientMatchKey(m, idx);
    uniqueMatchesMap.set(key, m);
  });

  const leagueImageMap = new Map<string, string>();
  for (const l of seasonLeagues || []) {
    if (l.name && !leagueImageMap.has(l.name)) {
      leagueImageMap.set(l.name, l.logo || "");
    }
  }

  const statsByCleanId = new Map<string, SeasonMatchStatEntry[]>();
  let matchIndex = 0;

  for (const match of uniqueMatchesMap.values()) {
    if (match.status !== "FINISHED" || !match.playerStats) {
      matchIndex++;
      continue;
    }
    for (const pStat of match.playerStats) {
      if (!pStat?.playerId) continue;
      const cleanId = cleanAcademyPrefix(String(pStat.playerId));
      let list = statsByCleanId.get(cleanId);
      if (!list) {
        list = [];
        statsByCleanId.set(cleanId, list);
      }
      list.push({ matchIndex, match, pStat });
    }
    matchIndex++;
  }

  return { statsByCleanId, leagueImageMap };
};

const getUnifiedPlayerLeagueStatsFromIndex = (
  player: Players,
  index: SeasonMatchIndex,
  clubName: string,
): LeagueStats[] => {
  const manualStats = player.statsLeagues || [];
  const matchStatsMap: Record<string, LeagueStats & { ratingSum: number }> = {};

  const candidateIds = new Set<string>();
  if (player.id) candidateIds.add(cleanAcademyPrefix(player.id));
  if (player.playedWithUs) {
    candidateIds.add(cleanAcademyPrefix(player.playedWithUs));
  }
  if (player.academyData?.id) {
    candidateIds.add(cleanAcademyPrefix(player.academyData.id));
  }

  const matchedEntries: SeasonMatchStatEntry[] = [];
  const seenMatches = new Set<number>();

  for (const cid of candidateIds) {
    const entries = index.statsByCleanId.get(cid);
    if (!entries) continue;
    for (const entry of entries) {
      if (
        !seenMatches.has(entry.matchIndex) &&
        isSamePlayerId(entry.pStat.playerId, player)
      ) {
        seenMatches.add(entry.matchIndex);
        matchedEntries.push(entry);
      }
    }
  }

  if (matchedEntries.length > 1) {
    matchedEntries.sort((a, b) => a.matchIndex - b.matchIndex);
  }

  for (const { match, pStat } of matchedEntries) {
    const leagueName = match.league;
    if (!matchStatsMap[leagueName]) {
      const leagueImage = index.leagueImageMap.get(leagueName) || "";
      matchStatsMap[leagueName] = {
        leagueName,
        leagueImage,
        stats: {
          games: 0,
          goals: 0,
          assists: 0,
          cleanSheets: 0,
          rating: 0,
          minutesPlayed: 0,
          defenses: 0,
        },
        ratingSum: 0,
      };
    }

    const isHome = match.homeTeam === clubName;
    const concededGoals = isHome ? match.awayScore || 0 : match.homeScore || 0;
    const earnedCleanSheet = concededGoals === 0 ? 1 : 0;

    const ms = matchStatsMap[leagueName];
    ms.stats.games += 1;
    ms.stats.goals += pStat.goals || 0;
    ms.stats.assists += pStat.assists || 0;
    ms.stats.cleanSheets += earnedCleanSheet;
    ms.stats.minutesPlayed =
      (ms.stats.minutesPlayed || 0) + (pStat.minutesPlayed || 0);
    ms.stats.defenses = (ms.stats.defenses || 0) + (pStat.defenses || 0);
    ms.ratingSum += pStat.rating || 0;
  }

  const mergedMap: Record<string, LeagueStats & { ratingSum: number }> = {};

  manualStats.forEach((m) => {
    mergedMap[m.leagueName] = {
      ...m,
      ratingSum: m.stats.rating * m.stats.games,
      stats: {
        ...m.stats,
        minutesPlayed: m.stats.minutesPlayed || 0,
        defenses: m.stats.defenses || 0,
      },
    };
  });

  Object.values(matchStatsMap).forEach((m) => {
    if (mergedMap[m.leagueName]) {
      const s = mergedMap[m.leagueName].stats;
      s.games += m.stats.games;
      s.goals += m.stats.goals;
      s.assists += m.stats.assists;
      s.cleanSheets += m.stats.cleanSheets;
      s.minutesPlayed = (s.minutesPlayed || 0) + (m.stats.minutesPlayed || 0);
      s.defenses = (s.defenses || 0) + (m.stats.defenses || 0);
      mergedMap[m.leagueName].ratingSum += m.ratingSum;
    } else {
      mergedMap[m.leagueName] = m;
    }
  });

  return Object.values(mergedMap).map((item) => {
    const games = item.stats.games;
    item.stats.rating =
      games > 0 ? Number((item.ratingSum / games).toFixed(2)) : 0;
    const { ...cleanItem } = item;
    return cleanItem as LeagueStats;
  });
};

type AugmentedClubData = ClubData & { _isAugmented?: boolean };
type AugmentedPlayer = Players & { _isAugmented?: boolean };
type MaybeAugmentedPlayer = Players & {
  _isAugmented?: boolean;
  manualStatsLeagues?: LeagueStats[];
  aggregatedLeagues?: unknown;
  hasAnyStats?: unknown;
};

export const toRawPlayer = (player: Players): Players => {
  const clean = { ...player } as MaybeAugmentedPlayer;
  clean.statsLeagues = player.manualStatsLeagues ?? player.statsLeagues ?? [];
  delete clean._isAugmented;
  delete clean.manualStatsLeagues;
  delete clean.aggregatedLeagues;
  delete clean.hasAnyStats;
  return clean as Players;
};

export interface FilterSupersededPlayersOptions {
  absorbContracts?: boolean;
  matchByIdentity?: boolean;
}

export const filterSupersededPlayers = <T extends Players>(
  players: T[],
  options: FilterSupersededPlayersOptions = {},
): T[] => {
  const { absorbContracts = false, matchByIdentity = true } = options;

  const byAlias = new Map<string, T[]>();
  const addAlias = (key: string | undefined, item: T) => {
    if (!key) return;
    let list = byAlias.get(key);
    if (!list) {
      list = [];
      byAlias.set(key, list);
    }
    list.push(item);
  };

  for (const other of players) {
    if (matchByIdentity) {
      if (other.id) addAlias(cleanAcademyPrefix(other.id), other);
      if (other.playedWithUs) {
        addAlias(cleanAcademyPrefix(other.playedWithUs), other);
      }
      if (other.academyData?.id) {
        addAlias(cleanAcademyPrefix(other.academyData.id), other);
      }
    } else {
      if (other.playedWithUs) {
        addAlias(other.playedWithUs, other);
      }
    }
  }

  return players.filter((p) => {
    const candidates = new Set<T>();
    if (matchByIdentity) {
      if (p.id) {
        for (const c of byAlias.get(cleanAcademyPrefix(p.id)) || []) {
          candidates.add(c);
        }
      }
      if (p.playedWithUs) {
        for (const c of byAlias.get(cleanAcademyPrefix(p.playedWithUs)) || []) {
          candidates.add(c);
        }
      }
      if (p.academyData?.id) {
        for (const c of byAlias.get(cleanAcademyPrefix(p.academyData.id)) ||
          []) {
          candidates.add(c);
        }
      }
    } else {
      if (p.id) {
        for (const c of byAlias.get(p.id) || []) candidates.add(c);
      }
      if (p.playedWithUs) {
        for (const c of byAlias.get(p.playedWithUs) || []) candidates.add(c);
      }
    }

    let isSuperseded = false;
    for (const other of candidates) {
      if (other.id === p.id) continue;

      const isLinked = matchByIdentity
        ? isSamePlayerId(other, p)
        : other.playedWithUs === p.id ||
          (Boolean(other.playedWithUs) &&
            other.playedWithUs === p.playedWithUs);

      const absorbMissingContracts = () => {
        if (!absorbContracts) return;
        const existingContracts = other.contract || [];
        const missingContracts = (p.contract || []).filter(
          (pc) =>
            !existingContracts.some(
              (ec) =>
                ec.leftClub === pc.leftClub &&
                ec.sellValue === pc.sellValue &&
                ec.dataExit?.toString() === pc.dataExit?.toString(),
            ),
        );
        if (missingContracts.length > 0) {
          other.contract = [...missingContracts, ...existingContracts];
        }
      };

      if (other.playedWithUs === p.id) {
        absorbMissingContracts();
        isSuperseded = true;
        break;
      }

      if (!other.sell && p.sell && isLinked) {
        absorbMissingContracts();
        isSuperseded = true;
        break;
      }

      if (
        Boolean(other.playedWithUs) &&
        isLinked &&
        (!other.sell || (other.overall || 0) >= (p.overall || 0))
      ) {
        absorbMissingContracts();
        isSuperseded = true;
        break;
      }
    }
    return !isSuperseded;
  });
};

const augmentedSeasonCache = new WeakMap<
  ClubData,
  { clubName: string; result: ClubData }
>();
const augmentedCareerCache = new WeakMap<Career, Career>();

export const augmentSeasonWithMatchStats = (
  season: ClubData,
  clubName: string,
): ClubData => {
  const currentSeason = season as AugmentedClubData;
  if (currentSeason._isAugmented) return season;

  const cached = augmentedSeasonCache.get(season);
  if (cached && cached.clubName === clubName) {
    return cached.result;
  }

  const matchIndex = buildSeasonMatchIndex(
    season.matches || [],
    season.leagues || [],
  );

  const augmentedPlayers = (season.players || []).map((player) => {
    const currentPlayer = player as AugmentedPlayer;
    if (currentPlayer._isAugmented) return player;

    const baseManual = player.manualStatsLeagues ?? player.statsLeagues ?? [];

    return {
      ...player,
      manualStatsLeagues: baseManual,
      statsLeagues: getUnifiedPlayerLeagueStatsFromIndex(
        { ...player, statsLeagues: baseManual },
        matchIndex,
        clubName,
      ),
      _isAugmented: true,
    };
  });

  const activeFilteredPlayers = filterSupersededPlayers(augmentedPlayers, {
    absorbContracts: true,
    matchByIdentity: false,
  });

  const result = {
    ...season,
    players: activeFilteredPlayers,
    _isAugmented: true,
  } as ClubData;
  augmentedSeasonCache.set(season, { clubName, result });
  return result;
};

export const augmentCareerWithMatchStats = (career: Career): Career => {
  const cached = augmentedCareerCache.get(career);
  if (cached) return cached;

  const result: Career = {
    ...career,
    clubData: career.clubData.map((season) =>
      augmentSeasonWithMatchStats(season, career.clubName),
    ),
  };
  augmentedCareerCache.set(career, result);
  return result;
};

export const areLeagueStatsIdentical = (
  leaguesA: LeagueStats[] | undefined,
  leaguesB: LeagueStats[] | undefined,
): boolean => {
  if (!leaguesA || !leaguesB) return false;
  if (leaguesA.length === 0 || leaguesB.length === 0) return false;
  if (leaguesA.length !== leaguesB.length) return false;

  let totalNonZero = 0;
  for (const a of leaguesA) {
    const b = leaguesB.find((item) => item.leagueName === a.leagueName);
    if (!b) return false;
    if (
      (a.stats.games || 0) !== (b.stats.games || 0) ||
      (a.stats.goals || 0) !== (b.stats.goals || 0) ||
      (a.stats.assists || 0) !== (b.stats.assists || 0) ||
      (a.stats.cleanSheets || 0) !== (b.stats.cleanSheets || 0) ||
      (a.stats.rating || 0) !== (b.stats.rating || 0) ||
      (a.stats.minutesPlayed || 0) !== (b.stats.minutesPlayed || 0) ||
      (a.stats.defenses || 0) !== (b.stats.defenses || 0)
    ) {
      return false;
    }
    if (
      (a.stats.games || 0) > 0 ||
      (a.stats.goals || 0) > 0 ||
      (a.stats.assists || 0) > 0
    ) {
      totalNonZero++;
    }
  }

  return totalNonZero > 0;
};

type AggregatedLeague = LeagueStats & { ratingSum: number };
type AggregatedPlayer = Players & {
  _leagueMap: Record<string, AggregatedLeague>;
};

export const getAggregatedPlayersForCareer = (career: Career): Players[] => {
  const playerMap: Record<string, AggregatedPlayer> = {};
  const previousSeasonPlayerStats: Record<string, LeagueStats[]> = {};

  const sortedSeasons = [...(career.clubData || [])].sort(
    (a, b) => (a.seasonNumber || 0) - (b.seasonNumber || 0),
  );

  sortedSeasons.forEach((season) => {
    const seasonClubName =
      (season as unknown as { clubName?: string }).clubName || career.clubName;
    const augmentedSeason = augmentSeasonWithMatchStats(season, seasonClubName);

    augmentedSeason.players.forEach((player) => {
      const key = getPlayerIdentityKey(player, career.id);
      const currentStats = player.statsLeagues || [];

      const prevStats = previousSeasonPlayerStats[key];
      const isClone =
        prevStats !== undefined &&
        areLeagueStatsIdentical(prevStats, currentStats);

      previousSeasonPlayerStats[key] = currentStats;

      if (!playerMap[key]) {
        playerMap[key] = {
          ...player,
          ballonDor: 0,
          statsLeagues: [],
          _leagueMap: {},
        };
      } else {
        const existingLeagueMap = playerMap[key]._leagueMap;
        const existingBallonDor = playerMap[key].ballonDor;
        playerMap[key] = {
          ...player,
          statsLeagues: [],
          _leagueMap: existingLeagueMap,
        };
        playerMap[key].ballonDor = existingBallonDor;
      }

      const targetPlayer = playerMap[key];

      if (isClone) {
        return;
      }

      targetPlayer.ballonDor =
        (targetPlayer.ballonDor || 0) + (player.ballonDor || 0);

      currentStats.forEach((league) => {
        if (!targetPlayer._leagueMap[league.leagueName]) {
          targetPlayer._leagueMap[league.leagueName] = {
            ...league,
            stats: {
              ...league.stats,
              minutesPlayed: league.stats.minutesPlayed || 0,
              defenses: league.stats.defenses || 0,
            },
            ratingSum: (league.stats.rating || 0) * (league.stats.games || 0),
          };
        } else {
          const existing = targetPlayer._leagueMap[league.leagueName];
          existing.stats.games += league.stats.games || 0;
          existing.stats.goals += league.stats.goals || 0;
          existing.stats.assists += league.stats.assists || 0;
          existing.stats.cleanSheets += league.stats.cleanSheets || 0;
          existing.stats.minutesPlayed =
            (existing.stats.minutesPlayed || 0) +
            (league.stats.minutesPlayed || 0);
          existing.stats.defenses =
            (existing.stats.defenses || 0) + (league.stats.defenses || 0);
          existing.ratingSum +=
            (league.stats.rating || 0) * (league.stats.games || 0);
        }
      });
    });
  });

  return Object.values(playerMap).map((p) => {
    const leagues = Object.values(p._leagueMap).map((l) => {
      const games = l.stats.games;
      l.stats.rating = games > 0 ? Number((l.ratingSum / games).toFixed(2)) : 0;

      return {
        leagueName: l.leagueName,
        leagueImage: l.leagueImage,
        stats: l.stats,
      } as LeagueStats;
    });

    const playerData = { ...p };
    delete (playerData as Partial<AggregatedPlayer>)._leagueMap;

    return { ...playerData, statsLeagues: leagues } as Players;
  });
};
