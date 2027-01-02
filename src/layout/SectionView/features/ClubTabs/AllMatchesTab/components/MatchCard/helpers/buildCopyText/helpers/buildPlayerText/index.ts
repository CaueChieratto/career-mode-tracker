import { Match } from "../../../../../../../../../../../common/interfaces/Match";
import { buildHighlightText } from "../buildHighlightText";
import { SubstitutionEntry } from "../buildSubstitutionsMap";

type PlayerStat = NonNullable<Match["playerStats"]>[number];

type BuildPlayerTextParams = {
  playerName: string;
  rating: number;
  stat?: PlayerStat;
  isMvp: boolean;
  isOurMvpOverall: boolean;
  mvpPlayerId?: string;
  substitutions: Map<string, SubstitutionEntry>;
};

export const buildPlayerText = ({
  playerName,
  rating,
  stat,
  isMvp,
  isOurMvpOverall,
  mvpPlayerId,
  substitutions,
}: BuildPlayerTextParams): string => {
  let text = `${playerName} (${rating})`;

  const highlight = buildHighlightText(stat);

  if (highlight) {
    text += ` [${highlight}]`;
  }

  if (isMvp) {
    text += " ⭐MVP";
  }

  let currentName = playerName;
  let currentStat: PlayerStat | undefined = stat;
  let cumulativeMinutes = stat?.minutesPlayed || 0;
  const visited = new Set<string>([playerName]);

  while (currentStat) {
    const substitute = substitutions.get(currentName);
    if (!substitute || visited.has(substitute.playerName)) {
      break;
    }
    visited.add(substitute.playerName);

    const substituteHighlight = buildHighlightText(substitute.stat);

    text += ` -> ${substitute.playerName} (${substitute.rating}) aos ${cumulativeMinutes}'`;

    if (substituteHighlight) {
      text += ` [${substituteHighlight}]`;
    }

    if (isOurMvpOverall && substitute.stat.playerId === mvpPlayerId) {
      text += " ⭐MVP";
    }

    currentName = substitute.playerName;
    currentStat = substitute.stat;
    cumulativeMinutes += substitute.stat.minutesPlayed || 0;
  }

  return text;
};
