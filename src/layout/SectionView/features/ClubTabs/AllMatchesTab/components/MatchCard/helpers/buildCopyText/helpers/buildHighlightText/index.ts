import { Match } from "../../../../../../../../../../../common/interfaces/Match";
import { formatMatchMinuteDisplay } from "../../../../../../../../../../../common/utils/matchMinute";

type PlayerStat = NonNullable<Match["playerStats"]>[number];

export const buildHighlightText = (stat?: PlayerStat): string => {
  if (!stat) return "";

  const parts: string[] = [];

  if (stat.goals > 0) {
    const penaltySet = new Set(
      (stat.penaltyGoalMinutes || []).map((m) =>
        String(m).replace(/'/g, "").trim(),
      ),
    );
    const formattedGoals = (stat.goalMinutes || []).map((min) => {
      const displayMin = formatMatchMinuteDisplay(min);
      const cleanMin = String(min).replace(/'/g, "").trim();
      return penaltySet.has(cleanMin) ? `${displayMin}, PEN` : displayMin;
    });

    parts.push(
      `${stat.goals} gol(s)${formattedGoals.length ? ` (${formattedGoals.join(", ")})` : ""}`,
    );
  }

  if (stat.assists > 0) {
    const minutes = stat.assistTargets
      ?.map((target) => {
        const rawMin = target.split(" - ")[1]?.replace(/'/g, "").trim();
        return rawMin ? formatMatchMinuteDisplay(rawMin) : "";
      })
      .filter(Boolean);

    parts.push(
      `${stat.assists} ast.${minutes?.length ? ` (${minutes.join(", ")})` : ""}`,
    );
  }

  if (stat.defenses && stat.defenses > 0) {
    parts.push(`${stat.defenses} def.`);
  }

  if (stat.penaltiesWon && stat.penaltiesWon > 0) {
    parts.push(`${stat.penaltiesWon} pênalti(s) sofrido(s)`);
  }

  if (stat.ownGoals && stat.ownGoals > 0) {
    const formattedOwnGoals = (stat.ownGoalMinutes || []).map((min) =>
      formatMatchMinuteDisplay(min),
    );
    parts.push(
      `${stat.ownGoals} gol(s) contra (${formattedOwnGoals.join(", ")})`,
    );
  }

  if (stat.secondYellowCard) {
    const mins = [stat.yellowCardMinute, stat.secondYellowCardMinute]
      .filter((m) => m !== undefined && m !== null && String(m).trim() !== "")
      .map((m) => formatMatchMinuteDisplay(m));
    parts.push(mins.length > 0 ? `Expulso (${mins.join(", ")})` : "Expulso");
  } else if (stat.redCard) {
    const min =
      stat.redCardMinute !== undefined &&
      stat.redCardMinute !== null &&
      String(stat.redCardMinute).trim() !== ""
        ? formatMatchMinuteDisplay(stat.redCardMinute)
        : "";
    parts.push(min ? `Expulso (${min})` : "Expulso");
  }

  return parts.join(" | ");
};
