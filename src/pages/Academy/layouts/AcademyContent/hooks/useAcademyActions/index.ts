import { Dispatch, SetStateAction } from "react";
import {
  AcademyMatches,
  AcademyPlayers,
  AcademyTournaments,
} from "../../../../../../common/interfaces/AcademyData";
import { AcademyService } from "../../services/AcademyService";
import {
  markErrorAsNotified,
  toast,
} from "../../../../../../common/services/ToastService";

type UseAcademyActionsProps = {
  careerId: string;
  seasonId: string;
  selectedPlayerId: string | null;
  selectedTournamentId: string | null;
  refetchPlayers: (isSilentUpdate?: boolean) => void;
  refetchTournaments?: (isSilentUpdate?: boolean) => void;
  playerClick: (id: string, forceOpen?: boolean) => void;
  tournamentClick: (id: string, forceOpen?: boolean) => void;
  setPlayersAcademy: Dispatch<SetStateAction<AcademyPlayers[]>>;
  setTournamentsAcademy: Dispatch<SetStateAction<AcademyTournaments[]>>;
  back: () => void;
};

export const useAcademyActions = ({
  careerId,
  seasonId,
  selectedTournamentId,
  refetchPlayers,
  refetchTournaments,
  tournamentClick,
  playerClick,
  setPlayersAcademy,
  setTournamentsAcademy,
  back,
}: UseAcademyActionsProps) => {
  const handleTournamentClick = (id: string, forceOpen?: boolean) => {
    tournamentClick(id, forceOpen);
    if (selectedTournamentId === id && !forceOpen) {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  const handlePlayerClick = (id: string, forceOpen?: boolean) => {
    playerClick(id, forceOpen);
  };

  const updatePlayer = async (
    updatedPlayer: AcademyPlayers,
    isSilent?: boolean,
  ) => {
    setPlayersAcademy((prev) =>
      prev.map((p) => (p.id === updatedPlayer.id ? updatedPlayer : p)),
    );
    try {
      const targetSeasonId = updatedPlayer.seasonId || seasonId;

      if (!targetSeasonId || targetSeasonId === "geral") {
        throw new Error("Season ID não encontrado para atualização.");
      }

      await AcademyService.updatePlayerAcademy(
        careerId,
        targetSeasonId,
        updatedPlayer,
      );
      refetchPlayers(true);

      if (!isSilent) {
        toast.success("Jogador atualizado com sucesso!");
        back();
      }
    } catch (error) {
      refetchPlayers();
      console.error("Erro ao atualizar jogador:", error);
      toast.error("Falha ao atualizar o jogador. Tente novamente.");
    }
  };

  const releasePlayer = async (player: AcademyPlayers, releaseDate: string) => {
    setPlayersAcademy((prev) => prev.filter((p) => p.id !== player.id));

    try {
      await AcademyService.releasePlayerAcademy(
        careerId,
        seasonId,
        player,
        releaseDate,
      );
      refetchPlayers(true);
      toast.success("Jogador dispensado da base com sucesso!");
      back();
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (error) {
      refetchPlayers();
      console.error("Erro ao dispensar jogador:", error);
      toast.error("Falha ao dispensar o jogador. Tente novamente.");
    }
  };

  const deletePlayer = async (playerId: string) => {
    setPlayersAcademy((prev) => prev.filter((p) => p.id !== playerId));

    try {
      await AcademyService.deletePlayerAcademy(careerId, seasonId, playerId);
      refetchPlayers(true);
      toast.success("Jogador excluído da base com sucesso!");
      back();
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (error) {
      refetchPlayers();
      console.error("Erro ao deletar jogador:", error);
      toast.error("Falha ao deletar o jogador. Tente novamente.");
    }
  };

  const updateTournamentMetadata = async (
    tournamentId: string,
    metadata: Partial<Pick<AcademyTournaments, "name" | "date">>,
    isSilent?: boolean,
  ) => {
    try {
      const persisted = await AcademyService.updateTournamentMetadataAcademy(
        careerId,
        seasonId,
        tournamentId,
        metadata,
      );
      setTournamentsAcademy((prev) =>
        prev.map((t) => (t.id === tournamentId ? persisted : t)),
      );
      if (refetchTournaments) refetchTournaments(true);

      if (!isSilent) {
        toast.success("Torneio da base atualizado!");
        back();
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    } catch (error) {
      if (refetchTournaments) refetchTournaments();
      console.error("Erro ao atualizar torneio:", error);
      toast.error("Falha ao atualizar o torneio da base.");
      markErrorAsNotified(error);
      throw error;
    }
  };

  const addTournamentMatch = async (
    tournamentId: string,
    match: AcademyMatches,
    isSilent?: boolean,
  ) => {
    try {
      const persisted = await AcademyService.addTournamentMatchAcademy(
        careerId,
        seasonId,
        tournamentId,
        match,
      );
      setTournamentsAcademy((prev) =>
        prev.map((t) => (t.id === tournamentId ? persisted : t)),
      );
      if (refetchTournaments) refetchTournaments(true);

      if (!isSilent) {
        toast.success("Torneio da base atualizado!");
        back();
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    } catch (error) {
      if (refetchTournaments) refetchTournaments();
      console.error("Erro ao adicionar partida do torneio:", error);
      toast.error("Falha ao adicionar a partida do torneio da base.");
      throw error;
    }
  };

  const updateTournamentMatch = async (
    tournamentId: string,
    match: AcademyMatches,
    isSilent?: boolean,
  ) => {
    try {
      const persisted = await AcademyService.updateTournamentMatchAcademy(
        careerId,
        seasonId,
        tournamentId,
        match,
      );
      setTournamentsAcademy((prev) =>
        prev.map((t) => (t.id === tournamentId ? persisted : t)),
      );
      if (refetchTournaments) refetchTournaments(true);

      if (!isSilent) {
        toast.success("Torneio da base atualizado!");
        back();
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    } catch (error) {
      if (refetchTournaments) refetchTournaments();
      console.error("Erro ao salvar partida do torneio:", error);
      toast.error("Falha ao salvar a partida do torneio da base.");
      throw error;
    }
  };

  const deleteTournamentMatch = async (
    tournamentId: string,
    matchId: string,
    isSilent?: boolean,
  ) => {
    try {
      const persisted = await AcademyService.deleteTournamentMatchAcademy(
        careerId,
        seasonId,
        tournamentId,
        matchId,
      );
      setTournamentsAcademy((prev) =>
        prev.map((t) => (t.id === tournamentId ? persisted : t)),
      );
      if (refetchTournaments) refetchTournaments(true);

      if (!isSilent) {
        toast.success("Torneio da base atualizado!");
        back();
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    } catch (error) {
      if (refetchTournaments) refetchTournaments();
      console.error("Erro ao excluir partida do torneio:", error);
      toast.error("Falha ao excluir a partida do torneio da base.");
      throw error;
    }
  };

  const deleteTournament = async (tournamentId: string) => {
    setTournamentsAcademy((prev) => prev.filter((t) => t.id !== tournamentId));

    try {
      await AcademyService.deleteTournamentAcademy(
        careerId,
        seasonId,
        tournamentId,
      );
      if (refetchTournaments) refetchTournaments(true);

      toast.success("Torneio excluído com sucesso!");
      back();
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (error) {
      if (refetchTournaments) refetchTournaments();
      console.error("Erro ao deletar torneio:", error);
      toast.error("Falha ao deletar o torneio. Tente novamente.");
    }
  };

  return {
    handlePlayerClick,
    handleTournamentClick,
    updatePlayer,
    releasePlayer,
    deletePlayer,
    updateTournamentMetadata,
    addTournamentMatch,
    updateTournamentMatch,
    deleteTournamentMatch,
    deleteTournament,
  };
};
