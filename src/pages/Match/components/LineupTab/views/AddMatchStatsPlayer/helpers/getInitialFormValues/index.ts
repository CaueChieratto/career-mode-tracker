import { Match } from "../../../../../../../../common/interfaces/Match";

export const getInitialFormValues = (match: Match, playerId: string) => {
  const stats = match.playerStats?.find((s) => s.playerId === playerId);

  const maxMatchMinutes = match.hasExtraTime
    ? 120 +
      (match.stoppage1T || 0) +
      (match.stoppage2T || 0) +
      (match.stoppageET1 || 0) +
      (match.stoppageET2 || 0)
    : 90 + (match.stoppage1T || 0) + (match.stoppage2T || 0);

  let initialMinutes = stats?.minutesPlayed || 0;

  if (initialMinutes === 0) {
    const isStarter = [
      match.lineup?.goalkeeper?.playerId,
      ...(match.lineup?.lines?.flat().map((s) => s.playerId) || []),
    ].includes(playerId);

    if (
      isStarter &&
      (!stats?.substituteIn || stats?.substituteIn === "Nenhum")
    ) {
      initialMinutes = maxMatchMinutes;
    }
  }

  const formatValue = (value: number | undefined | null) =>
    value ? String(value) : "";

  const values: Record<string, string> = {
    minutesPlayed: initialMinutes ? String(initialMinutes) : "",
    rating: formatValue(stats?.rating),
    matchGoals: formatValue(stats?.goals),
    cleanSheets: formatValue(stats?.defenses),
    assists: formatValue(stats?.assists),
    totalPasses: formatValue(stats?.totalPasses),
    passPrecision: formatValue(stats?.passPrecision),
    passesMissed: formatValue(stats?.passesMissed),
    keyPasses: formatValue(stats?.keyPasses),
    totalFinishings: formatValue(stats?.totalFinishings),
    finishingPrecision: formatValue(stats?.finishingPrecision),
    finishingsMissed: formatValue(stats?.finishingsMissed),
    totalDribbles: formatValue(stats?.totalDribbles),
    dribblePrecision: formatValue(stats?.dribblePrecision),
    dribblesMissed: formatValue(stats?.dribblesMissed),
    totalTackles: formatValue(stats?.totalTackles),
    tacklePrecision: formatValue(stats?.tacklePrecision),
    tacklesMissed: formatValue(stats?.tacklesMissed),
    offsides: formatValue(stats?.offsides),
    foulsCommitted: formatValue(stats?.foulsCommitted),
    foulsSuffered: formatValue(stats?.foulsSuffered),
    penaltiesWon: formatValue(stats?.penaltiesWon),
    xG: formatValue(stats?.xG),
    xA: formatValue(stats?.xA),
    preAssists: formatValue(stats?.preAssists),
    penaltiesCommitted: formatValue(stats?.penaltiesCommitted),
    penaltiesSaved: formatValue(stats?.penaltiesSaved),
    ballsRecovered: formatValue(stats?.ballsRecovered),
    ballsLost: formatValue(stats?.ballsLost),
    ownGoals: formatValue(stats?.ownGoals),
    distanceKm: formatValue(stats?.distanceKm),
    yellowCard: stats?.yellowCard ? "true" : "false",
    yellowCardMinute: stats?.yellowCardMinute
      ? String(stats?.yellowCardMinute)
      : "",
    secondYellowCard: stats?.secondYellowCard ? "true" : "false",
    secondYellowCardMinute: stats?.secondYellowCardMinute
      ? String(stats?.secondYellowCardMinute)
      : "",
    redCard: stats?.redCard ? "true" : "false",
    redCardMinute: stats?.redCardMinute ? String(stats?.redCardMinute) : "",
    substituteIn: stats?.substituteIn || "Nenhum",
    penaltyGoal:
      stats?.penaltyGoalMinutes && stats.penaltyGoalMinutes.length > 0
        ? `${String(stats.penaltyGoalMinutes[0]).replace(/'/g, "")}'`
        : "Nenhum",
  };

  if (stats?.goalMinutes) {
    stats.goalMinutes.forEach((min: number | string, index: number) => {
      values[`goalMinute_${index}`] = String(min);
    });
  }

  if (stats?.ownGoalMinutes) {
    stats.ownGoalMinutes.forEach((min: number | string, index: number) => {
      values[`ownGoalMinute_${index}`] = String(min);
    });
  }

  if (stats?.assistTargets) {
    stats.assistTargets.forEach((target: string, index: number) => {
      values[`assistToGoal_${index}`] = target;
    });
  }

  return {
    values,
    booleans: {
      yellowCard: stats?.yellowCard || false,
      secondYellowCard: stats?.secondYellowCard || false,
      redCard: stats?.redCard || false,
    },
  };
};
