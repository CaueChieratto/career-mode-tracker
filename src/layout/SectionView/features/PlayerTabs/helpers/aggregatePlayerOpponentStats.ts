import { Career } from "../../../../../common/interfaces/Career";
import { ClubData } from "../../../../../common/interfaces/club/clubData";
import { Players } from "../../../../../common/interfaces/playersInfo/players";
import { LeagueStats } from "../../../../../common/interfaces/playersStats/leagueStats";
import { Match } from "../../../../../common/interfaces/Match";
import { getResilientMatchKey } from "../../../../../common/stats/helpers/getResilientMatchKey";
import {
  findPlayerInList,
  isSamePlayerId,
} from "../../../../../common/utils/playerIdentity";

export type SeasonCareerInput = {
  season: ClubData;
  career: Career;
};

const resolveOpponentBadge = (
  opponentName: string,
  currentSeason: ClubData,
  specificCareer: Career,
  allSeasonsData: SeasonCareerInput[],
): string => {
  const fromCurrentSeason = currentSeason.teams?.find(
    (t) => t.name === opponentName && t.badge,
  )?.badge;
  if (fromCurrentSeason) return fromCurrentSeason;

  const fromCareerSeasons = specificCareer.clubData
    ?.flatMap((s) => s.teams || [])
    .find((t) => t.name === opponentName && t.badge)?.badge;
  if (fromCareerSeasons) return fromCareerSeasons;

  const fromAllData = allSeasonsData
    .flatMap((d) => d.season.teams || [])
    .find((t) => t.name === opponentName && t.badge)?.badge;

  return fromAllData || "";
};

export const aggregatePlayerOpponentStats = (
  seasonsData: SeasonCareerInput[],
  player?: Players,
): LeagueStats[] => {
  if (!player || seasonsData.length === 0) return [];

  const opponentMap: Record<
    string,
    LeagueStats & { ratingSum: number }
  > = {};

  seasonsData.forEach(({ season, career }) => {
    const seasonPlayer = findPlayerInList(season.players, player) || player;
    const uniqueMatchesMap = new Map<string, Match>();

    (season.matches || []).forEach((m, idx) => {
      uniqueMatchesMap.set(getResilientMatchKey(m, idx), m);
    });

    uniqueMatchesMap.forEach((match) => {
      if (match.status !== "FINISHED") return;

      const pStat = match.playerStats?.find(
        (p) =>
          isSamePlayerId(p.playerId, seasonPlayer) ||
          isSamePlayerId(p.playerId, player),
      );
      if (!pStat) return;

      const isHome = match.homeTeam === career.clubName;
      const opponentName = isHome ? match.awayTeam : match.homeTeam;
      if (!opponentName) return;

      if (!opponentMap[opponentName]) {
        opponentMap[opponentName] = {
          leagueName: opponentName,
          leagueImage: resolveOpponentBadge(
            opponentName,
            season,
            career,
            seasonsData,
          ),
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
      } else if (!opponentMap[opponentName].leagueImage) {
        opponentMap[opponentName].leagueImage = resolveOpponentBadge(
          opponentName,
          season,
          career,
          seasonsData,
        );
      }

      const concededGoals = isHome
        ? match.awayScore || 0
        : match.homeScore || 0;
      const earnedCleanSheet = concededGoals === 0 ? 1 : 0;

      const acc = opponentMap[opponentName];
      acc.stats.games += 1;
      acc.stats.goals += pStat.goals || 0;
      acc.stats.assists += pStat.assists || 0;
      acc.stats.cleanSheets += earnedCleanSheet;
      acc.stats.minutesPlayed =
        (acc.stats.minutesPlayed || 0) + (pStat.minutesPlayed || 0);
      acc.stats.defenses = (acc.stats.defenses || 0) + (pStat.defenses || 0);
      acc.ratingSum += pStat.rating || 0;
    });
  });

  return Object.values(opponentMap)
    .map(({ ratingSum, stats, leagueName, leagueImage }) => ({
      leagueName,
      leagueImage,
      stats: {
        ...stats,
        rating:
          stats.games > 0 ? Number((ratingSum / stats.games).toFixed(2)) : 0,
      },
    }))
    .sort((a, b) => {
      if (b.stats.games !== a.stats.games) {
        return b.stats.games - a.stats.games;
      }
      const contribB = (b.stats.goals || 0) + (b.stats.assists || 0);
      const contribA = (a.stats.goals || 0) + (a.stats.assists || 0);
      if (contribB !== contribA) {
        return contribB - contribA;
      }
      return a.leagueName.localeCompare(b.leagueName);
    });
};
