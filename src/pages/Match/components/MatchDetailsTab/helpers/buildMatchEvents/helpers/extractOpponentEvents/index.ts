import { Match } from "../../../../../../../../common/interfaces/Match";
import {
  GoalListItem,
  MatchEvent,
  OpponentAssist,
  OpponentCard,
  OpponentGoal,
} from "../../../../types";
import { getEventDetails } from "../timeUtils";
import { normalizeOpponentEvents } from "../../../../../../../../common/services/ServiceOpponentPlayers/helpers/opponentCards";

export const extractOpponentEvents = (match: Match) => {
  const events: MatchEvent[] = [];
  const goals: GoalListItem[] = [];
  const ownGoals: GoalListItem[] = [];

  const oppEv = normalizeOpponentEvents(match.opponentEvents);

  if (!oppEv) return { events, goals, ownGoals };

  if (oppEv.goals) {
    oppEv.goals.forEach((g: OpponentGoal, i: number) => {
      if (!g.player || !g.minute) return;
      const { period, displayTime, sortTime, isStoppage, numericTime } =
        getEventDetails(g.minute, match);

      let assistText: string | undefined = undefined;
      if (oppEv.assists) {
        const targetRaw = `${g.player} - ${g.minute}'`;
        const targetRef = `${g.player} - ${numericTime}'`;
        const assist = oppEv.assists.find(
          (a: OpponentAssist) =>
            a.goalReference === targetRaw || a.goalReference === targetRef,
        );
        if (assist && assist.player) {
          assistText = assist.player;
        }
      }

      events.push({
        id: `opp-goal-${i}`,
        type: "goal",
        time: numericTime,
        displayTime,
        sortTime,
        period,
        mainPlayer: g.player,
        secondaryPlayer: assistText,
        isOpponent: true,
        isStoppage,
      });

      goals.push({
        playerName: g.player,
        time: numericTime,
        displayTime,
        sortTime,
      });
    });
  }

  if (oppEv.ownGoals) {
    oppEv.ownGoals.forEach((g: OpponentGoal, i: number) => {
      if (!g.player || !g.minute) return;
      const { period, displayTime, sortTime, isStoppage, numericTime } =
        getEventDetails(g.minute, match);

      events.push({
        id: `opp-own-goal-${i}`,
        type: "own_goal",
        time: numericTime,
        displayTime,
        sortTime,
        period,
        mainPlayer: g.player,
        isStoppage,
      });

      ownGoals.push({
        playerName: g.player,
        time: numericTime,
        displayTime,
        sortTime,
        isOwnGoal: true,
      });
    });
  }

  if (oppEv.cards) {
    oppEv.cards.forEach((c: OpponentCard, i: number) => {
      if (!c.player) return;

      if (c.yellow && c.yellowMinute) {
        const { period, displayTime, sortTime, isStoppage, numericTime } =
          getEventDetails(c.yellowMinute, match);
        events.push({
          id: `opp-y-${i}`,
          type: "yellow_card",
          time: numericTime,
          displayTime,
          sortTime,
          period,
          mainPlayer: c.player,
          isOpponent: true,
          isStoppage,
        });
      }

      if (c.secondYellow && c.secondYellowMinute) {
        const { period, displayTime, sortTime, isStoppage, numericTime } =
          getEventDetails(c.secondYellowMinute, match);
        events.push({
          id: `opp-sy-${i}`,
          type: "second_yellow",
          time: numericTime,
          displayTime,
          sortTime,
          period,
          mainPlayer: c.player,
          isOpponent: true,
          isStoppage,
        });
      }

      if (c.red && c.redMinute) {
        const { period, displayTime, sortTime, isStoppage, numericTime } =
          getEventDetails(c.redMinute, match);
        events.push({
          id: `opp-r-${i}`,
          type: "red_card",
          time: numericTime,
          displayTime,
          sortTime,
          period,
          mainPlayer: c.player,
          isOpponent: true,
          isStoppage,
        });
      }
    });
  }

  return { events, goals, ownGoals };
};
