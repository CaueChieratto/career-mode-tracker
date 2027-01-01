import { useState } from "react";
import { v4 as uuidv4 } from "uuid";
import { useAcademyContext } from "../../../../../../../../../contexts/AcademyContext/hooks/useAcademyContext";
import { AcademyMatches } from "../../../../../../../../../../../../common/interfaces/AcademyData";
import { getSeasonStartYear } from "../../../../../../../../utils/getSeasonStartYear";
import { MatchDataPayload } from "../../../../forms/types/MatchDataPayload";
import { isEuropeanSeason } from "../../../../../../../../utils/isEuropeanSeason";
import { toast } from "../../../../../../../../../../../../common/services/ToastService";

export const useAcademyMatchMutations = (
  initialData?: Partial<AcademyMatches>,
  onMatchAdded?: () => void,
) => {
  const {
    career,
    seasonId,
    selectedTournament,
    onAddTournamentMatch,
    onUpdateTournamentMatch,
    onDeleteTournamentMatch,
  } = useAcademyContext();
  const [formKey, setFormKey] = useState(0);

  const handleSubmitMatch = async (data: MatchDataPayload) => {
    if (
      !selectedTournament ||
      !onAddTournamentMatch ||
      !onUpdateTournamentMatch
    )
      return;
    if (!data.opponentTeam || data.opponentTeam.trim() === "") {
      toast.warning("Por favor, selecione um adversário.");
      return;
    }

    try {
      const [day, month] = data.date.split("/");
      let year = getSeasonStartYear(career, seasonId);
      const isEurope = isEuropeanSeason(career);

      if (isEurope && Number(month) < 7) {
        year += 1;
      }

      const finalDate = `${day}/${month}/${year}`;
      const existingMatch = initialData?.id
        ? selectedTournament.matches?.find((m) => m.id === initialData.id)
        : undefined;

      const matchToSave: AcademyMatches = existingMatch
        ? {
            ...existingMatch,
            date: finalDate,
            opponentTeam: data.opponentTeam,
            status: data.status,
          }
        : {
            id: uuidv4(),
            date: finalDate,
            opponentTeam: data.opponentTeam,
            status: data.status,
            userGoals: 0,
            opponentGoals: 0,
            lineup: [],
            result: "SCHEDULED",
          };

      if (existingMatch) {
        await onUpdateTournamentMatch(
          selectedTournament.id,
          matchToSave,
          true,
        );
      } else {
        await onAddTournamentMatch(selectedTournament.id, matchToSave, true);
      }
      toast.success("Partida da base salva com sucesso!");
      setFormKey((prev) => prev + 1);
      if (onMatchAdded) onMatchAdded();
    } catch (error) {
      console.error("Erro ao salvar partida:", error);
      toast.error("Falha ao salvar a partida. Tente novamente.");
    }
  };

  const handleDeleteMatch = async () => {
    if (!selectedTournament || !onDeleteTournamentMatch || !initialData?.id)
      return;

    try {
      await onDeleteTournamentMatch(selectedTournament.id, initialData.id, true);
      toast.success("Partida da base excluída com sucesso!");
      if (onMatchAdded) onMatchAdded();
    } catch (error) {
      console.error("Erro ao deletar partida:", error);
      toast.error("Falha ao deletar a partida. Tente novamente.");
      throw error;
    }
  };

  return { formKey, handleSubmitMatch, handleDeleteMatch };
};
