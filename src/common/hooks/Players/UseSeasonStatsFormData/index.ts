import { useMemo } from "react";
import { ClubData } from "../../../interfaces/club/clubData";
import { Players } from "../../../interfaces/playersInfo/players";
import { LeagueStats } from "../../../interfaces/playersStats/leagueStats";
import { sortPlayersByPosition } from "../../../utils/Sorts";
import { seasonsFormFields } from "../../../constants/SeasonsFormFields";

type UseSeasonStatsFormDataProps = {
  season: ClubData;
  player?: Players;
  leagues: LeagueStats[];
  originalLeagueNameToEdit: string | null;
  selectedPlayerName?: string;
};

export const useSeasonStatsFormData = ({
  season,
  player,
  leagues,
  originalLeagueNameToEdit,
  selectedPlayerName,
}: UseSeasonStatsFormDataProps) => {
  const isEditing = !!player;

  const leagueNames = useMemo(() => {
    return season?.leagues?.map((l) => l.name) || [];
  }, [season?.leagues]);

  const playerNames = useMemo(() => {
    const players = season?.players ?? [];

    if (isEditing && player) {
      return [player.name];
    }

    const availablePlayers = players.filter((p) => {
      const manualLeagues = p.manualStatsLeagues ?? p.statsLeagues ?? [];
      return !p.sell && Boolean(p.shirtNumber) && manualLeagues.length === 0;
    });

    const sorted = sortPlayersByPosition(availablePlayers);
    return sorted.map((p) => p.name);
  }, [isEditing, player, season?.players]);

  const filteredLeagueNames = useMemo(() => {
    const existingLeagueNames = leagues.map((l) => l.leagueName);

    return leagueNames.filter(
      (name) =>
        !existingLeagueNames.includes(name) ||
        name === originalLeagueNameToEdit,
    );
  }, [leagueNames, leagues, originalLeagueNameToEdit]);

  const isPlayerLocked = isEditing || leagues.length > 0;

  const existingBallonDorWinner = useMemo(() => {
    return (season?.players ?? []).find(
      (p) =>
        (p.ballonDor || 0) > 0 &&
        p.id !== player?.id &&
        p.name !== selectedPlayerName,
    );
  }, [season?.players, player?.id, selectedPlayerName]);

  const finalFormItems = useMemo(() => {
    const items = seasonsFormFields(
      filteredLeagueNames,
      playerNames as readonly string[],
    );

    return items.map((section) => {
      if (section.title === "Selecione o Jogador") {
        const flat = section.fields
          .flat()
          .filter(
            (field) =>
              !(field.id === "ballonDor" && Boolean(existingBallonDorWinner)),
          )
          .map((field) => {
            if (field.id === "playerName") {
              return isPlayerLocked ? { ...field, disabled: true } : field;
            }
            if (field.id === "ballonDor") {
              return {
                ...field,
                compactRow: true,
                showIcon: true,
              };
            }
            return field;
          });

        return {
          ...section,
          fields: flat.map((f) => [f]),
        };
      }

      return {
        ...section,
        fields: section.fields.map((row) => row.map((field) => field)),
      };
    });
  }, [
    filteredLeagueNames,
    playerNames,
    isPlayerLocked,
    existingBallonDorWinner,
  ]);

  return { finalFormItems };
};
