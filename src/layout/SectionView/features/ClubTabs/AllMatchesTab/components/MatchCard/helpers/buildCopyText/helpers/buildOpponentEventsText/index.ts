import { Match } from "../../../../../../../../../../../common/interfaces/Match";
import { normalizeOpponentEvents } from "../../../../../../../../../../../common/services/ServiceOpponentPlayers/helpers/opponentCards";
import { formatMatchMinuteDisplay } from "../../../../../../../../../../../common/utils/matchMinute";

export const buildOpponentEventsText = (
  match: Match,
  isOpponentMvpOverall: boolean,
): string => {
  const events = normalizeOpponentEvents(match.opponentEvents);

  const parts: string[] = [];

  if (events?.goals?.length) {
    parts.push(
      `Gols: ${events.goals
        .map((goal) => {
          const minDisplay = formatMatchMinuteDisplay(goal.minute);
          const assist = events.assists?.find(
            (a) =>
              a.goalReference === `${goal.player} - ${goal.minute}'` ||
              a.goalReference === `${goal.player} - ${minDisplay}`,
          );

          return assist
            ? `${goal.player} (${minDisplay}, ast: ${assist.player})`
            : `${goal.player} (${minDisplay})`;
        })
        .join(", ")}`,
    );
  }

  if (events?.ownGoals?.length) {
    parts.push(
      `GC: ${events.ownGoals
        .map(
          (goal) =>
            `${goal.player} (${formatMatchMinuteDisplay(goal.minute)})`,
        )
        .join(", ")}`,
    );
  }

  if (
    isOpponentMvpOverall &&
    match.opponentMvpName &&
    match.opponentMvpRating
  ) {
    parts.push(`⭐MVP: ${match.opponentMvpName} (${match.opponentMvpRating})`);
  }

  const expulsions = (events?.cards || [])
    .filter((card) => card.red || card.secondYellow)
    .map((card) => {
      if (card.secondYellow) {
        const mins = [card.yellowMinute, card.secondYellowMinute]
          .filter((m) => Boolean(m && String(m).trim()))
          .map((m) => formatMatchMinuteDisplay(m));
        return mins.length > 0
          ? `${card.player} (${mins.join(", ")})`
          : card.player;
      }

      const min =
        card.redMinute && String(card.redMinute).trim()
          ? formatMatchMinuteDisplay(card.redMinute)
          : "";
      return min ? `${card.player} (${min})` : card.player;
    });

  if (expulsions.length > 0) {
    parts.push(`Expulsões: ${expulsions.join(", ")}`);
  }

  return parts.join(" | ");
};
