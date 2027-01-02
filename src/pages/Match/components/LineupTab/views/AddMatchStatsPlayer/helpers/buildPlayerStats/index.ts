import { PlayerMatchStat } from "../../../../../../../../common/interfaces/PlayerMatchStat";
import { serializeMatchMinuteValue } from "../../../../../../../../common/utils/matchMinute";

export const buildPlayerStats = (
  playerId: string,
  formValues: Record<string, string>,
  booleanValues: Record<string, boolean>,
): PlayerMatchStat => {
  const matchGoals = Number(formValues.matchGoals) || 0;
  const ownGoals = Number(formValues.ownGoals) || 0;
  const assists = Number(formValues.assists) || 0;

  const goalMinutes = Array.from({ length: matchGoals })
    .map((_, i) => serializeMatchMinuteValue(formValues[`goalMinute_${i}`]))
    .filter((val): val is number | string => val !== undefined);

  const ownGoalMinutes = Array.from({ length: ownGoals })
    .map((_, i) => serializeMatchMinuteValue(formValues[`ownGoalMinute_${i}`]))
    .filter((val): val is number | string => val !== undefined);

  const assistTargets = Array.from({ length: assists })
    .map((_, i) => formValues[`assistToGoal_${i}`])
    .filter((val) => val && val !== "Nenhum gol disponível");

  const stats: PlayerMatchStat = {
    playerId,
    minutesPlayed: Number(formValues.minutesPlayed) || 0,
    goals: matchGoals,
    ownGoals: ownGoals,
    assists: assists,
    defenses: Number(formValues.cleanSheets) || 0,
    distanceKm: Number(formValues.distanceKm) || 0,
    totalPasses: Number(formValues.totalPasses) || 0,
    passPrecision: Number(formValues.passPrecision) || 0,
    passesMissed: Number(formValues.passesMissed) || 0,
    keyPasses: Number(formValues.keyPasses) || 0,
    totalFinishings: Number(formValues.totalFinishings) || 0,
    finishingPrecision: Number(formValues.finishingPrecision) || 0,
    finishingsMissed: Number(formValues.finishingsMissed) || 0,
    totalDribbles: Number(formValues.totalDribbles) || 0,
    dribblePrecision: Number(formValues.dribblePrecision) || 0,
    dribblesMissed: Number(formValues.dribblesMissed) || 0,
    totalTackles: Number(formValues.totalTackles) || 0,
    tacklePrecision: Number(formValues.tacklePrecision) || 0,
    tacklesMissed: Number(formValues.tacklesMissed) || 0,
    offsides: Number(formValues.offsides) || 0,
    foulsCommitted: Number(formValues.foulsCommitted) || 0,
    foulsSuffered: Number(formValues.foulsSuffered) || 0,
    penaltiesWon: Number(formValues.penaltiesWon) || 0,
    xG: Number(formValues.xG) || 0,
    xA: Number(formValues.xA) || 0,
    preAssists: Number(formValues.preAssists) || 0,
    penaltiesCommitted: Number(formValues.penaltiesCommitted) || 0,
    penaltiesSaved: Number(formValues.penaltiesSaved) || 0,
    ballsRecovered: Number(formValues.ballsRecovered) || 0,
    ballsLost: Number(formValues.ballsLost) || 0,
    rating: Number(formValues.rating) || 0,
    yellowCard: booleanValues.yellowCard || false,
    secondYellowCard: booleanValues.secondYellowCard || false,
    redCard: booleanValues.redCard || false,
    goalMinutes,
    ownGoalMinutes,
    assistTargets,
  };

  if (booleanValues.yellowCard && formValues.yellowCardMinute) {
    const serialized = serializeMatchMinuteValue(formValues.yellowCardMinute);
    if (serialized !== undefined) {
      stats.yellowCardMinute = serialized;
    }
  }

  if (booleanValues.secondYellowCard && formValues.secondYellowCardMinute) {
    const serialized = serializeMatchMinuteValue(
      formValues.secondYellowCardMinute,
    );
    if (serialized !== undefined) {
      stats.secondYellowCardMinute = serialized;
    }
  }

  if (booleanValues.redCard && formValues.redCardMinute) {
    const serialized = serializeMatchMinuteValue(formValues.redCardMinute);
    if (serialized !== undefined) {
      stats.redCardMinute = serialized;
    }
  }

  if (formValues.substituteIn && formValues.substituteIn !== "Nenhum") {
    stats.substituteIn = formValues.substituteIn;
  }

  const rawPenaltyGoal = formValues.penaltyGoal?.trim();
  if (matchGoals > 0 && rawPenaltyGoal && rawPenaltyGoal !== "Nenhum") {
    const cleanPenaltyMinute = rawPenaltyGoal.replace(/'/g, "").trim();
    if (cleanPenaltyMinute) {
      const asNum = Number(cleanPenaltyMinute);
      stats.penaltyGoalMinutes = [
        !isNaN(asNum) && /^\d+$/.test(cleanPenaltyMinute)
          ? asNum
          : cleanPenaltyMinute,
      ];
    }
  } else {
    stats.penaltyGoalMinutes = [];
  }

  return stats as PlayerMatchStat;
};
