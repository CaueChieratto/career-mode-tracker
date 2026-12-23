import { ClubData } from "../../../../../../../../../common/interfaces/club/clubData";
import { countPlayerMatchCards } from "../../../../../../../../../common/stats/engine/playerStatsAggregator";

type Match = NonNullable<ClubData["matches"]>[number];

export interface AggregatedStats {
  totalRating: number;
  ratingCount: number;
  goalsScored: number;
  goalsConceded: number;
  totalXG: number;
  totalAssists: number;
  totalFinishings: number;
  totalFinishingsOnTarget: number;
  totalPossession: number;
  totalPasses: number;
  totalPassesCompleted: number;
  cleanSheets: number;
  totalDefenses: number;
  totalYellowCards: number;
  totalRedCards: number;
  totalBallRecoveryTime: number;
  totalBallsRecovered: number;
  totalBallsLost: number;
  totalKeyPasses: number;
  totalPreAssists?: number;
  totalTackles?: number;
  totalTacklesCompleted?: number;
  totalOffsides?: number;
  totalFoulsCommitted?: number;
  totalFoulsSuffered?: number;
  totalPenaltiesWon?: number;
  totalPenaltiesCommitted?: number;
  wins: number;
  draws: number;
  losses: number;
}

const getValue = (isHome: boolean, home?: number, away?: number): number =>
  (isHome ? home : away) ?? 0;

export const calculateMatchStats = (
  matches: Match[],
  teamName: string,
): AggregatedStats => {
  const stats: AggregatedStats = {
    totalRating: 0,
    ratingCount: 0,
    goalsScored: 0,
    goalsConceded: 0,
    totalXG: 0,
    totalAssists: 0,
    totalFinishings: 0,
    totalFinishingsOnTarget: 0,
    totalPossession: 0,
    totalPasses: 0,
    totalPassesCompleted: 0,
    cleanSheets: 0,
    totalDefenses: 0,
    totalYellowCards: 0,
    totalRedCards: 0,
    totalBallRecoveryTime: 0,
    totalBallsRecovered: 0,
    totalBallsLost: 0,
    totalKeyPasses: 0,
    totalPreAssists: 0,
    totalTackles: 0,
    totalTacklesCompleted: 0,
    totalOffsides: 0,
    totalFoulsCommitted: 0,
    totalFoulsSuffered: 0,
    totalPenaltiesWon: 0,
    totalPenaltiesCommitted: 0,
    wins: 0,
    draws: 0,
    losses: 0,
  };

  matches.forEach((match) => {
    if (match.result === "V") stats.wins++;
    else if (match.result === "E") stats.draws++;
    else if (match.result === "D") stats.losses++;

    const isHome = match.homeTeam === teamName;

    const scored = getValue(isHome, match.homeScore, match.awayScore);
    const conceded = getValue(isHome, match.awayScore, match.homeScore);

    stats.goalsScored += scored;
    stats.goalsConceded += conceded;

    if (conceded === 0) stats.cleanSheets++;

    stats.totalFinishings += getValue(
      isHome,
      match.homeFinishings,
      match.awayFinishings,
    );

    stats.totalFinishingsOnTarget += getValue(
      isHome,
      match.homeFinishingsOnTarget,
      match.awayFinishingsOnTarget,
    );

    stats.totalXG += getValue(isHome, match.homeXG, match.awayXG);

    stats.totalPossession += getValue(
      isHome,
      match.homePossession,
      match.awayPossession,
    );

    stats.totalPasses += getValue(isHome, match.homePasses, match.awayPasses);

    stats.totalPassesCompleted += getValue(
      isHome,
      match.homePassesCompleted,
      match.awayPassesCompleted,
    );

    stats.totalDefenses += getValue(
      isHome,
      match.homeDefenses,
      match.awayDefenses,
    );

    const playerCards = (match.playerStats || []).reduce(
      (acc, p) => {
        const { yellowCards, redCards } = countPlayerMatchCards(p);
        return {
          yellowCards: acc.yellowCards + yellowCards,
          redCards: acc.redCards + redCards,
        };
      },
      { yellowCards: 0, redCards: 0 },
    );

    const rawYellows = getValue(
      isHome,
      match.homeYellowCards,
      match.awayYellowCards,
    );
    const rawReds = getValue(isHome, match.homeRedCards, match.awayRedCards);

    stats.totalYellowCards +=
      rawYellows > 0 ? rawYellows : playerCards.yellowCards;

    stats.totalRedCards += rawReds > 0 ? rawReds : playerCards.redCards;

    stats.totalBallRecoveryTime += getValue(
      isHome,
      match.homeBallRecovery,
      match.awayBallRecovery,
    );

    if (match.playerStats) {
      match.playerStats.forEach((p) => {
        stats.totalAssists += p.assists ?? 0;
        stats.totalKeyPasses += p.keyPasses ?? 0;
        stats.totalPreAssists = (stats.totalPreAssists ?? 0) + (p.preAssists ?? 0);
        const tackles = p.totalTackles ?? 0;
        const tacklesMissed = p.tacklesMissed ?? 0;
        stats.totalTackles = (stats.totalTackles ?? 0) + tackles;
        stats.totalTacklesCompleted =
          (stats.totalTacklesCompleted ?? 0) + Math.max(0, tackles - tacklesMissed);
        stats.totalOffsides = (stats.totalOffsides ?? 0) + (p.offsides ?? 0);
        stats.totalFoulsCommitted =
          (stats.totalFoulsCommitted ?? 0) + (p.foulsCommitted ?? 0);
        stats.totalFoulsSuffered =
          (stats.totalFoulsSuffered ?? 0) + (p.foulsSuffered ?? 0);
        stats.totalPenaltiesWon =
          (stats.totalPenaltiesWon ?? 0) + (p.penaltiesWon ?? 0);
        stats.totalPenaltiesCommitted =
          (stats.totalPenaltiesCommitted ?? 0) + (p.penaltiesCommitted ?? 0);
        stats.totalBallsRecovered += p.ballsRecovered ?? 0;
        stats.totalBallsLost += p.ballsLost ?? 0;

        if (p.rating) {
          stats.totalRating += p.rating;
          stats.ratingCount++;
        }
      });
    }
  });

  return stats;
};
