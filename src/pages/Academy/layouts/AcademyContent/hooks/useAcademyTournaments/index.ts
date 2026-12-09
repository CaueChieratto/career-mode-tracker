import { useState, useCallback, useEffect, useMemo } from "react";
import { AcademyService } from "../../services/AcademyService";
import { AcademyTournaments } from "../../../../../../common/interfaces/AcademyData";
import { Career } from "../../../../../../common/interfaces/Career";

export const useAcademyTournaments = (
  career: Career,
  seasonId: string,
  isGeral?: boolean,
) => {
  const [tournamentsAcademy, setTournamentsAcademy] = useState<
    AcademyTournaments[]
  >([]);
  const [allTournamentsAcademy, setAllTournamentsAcademy] = useState<
    AcademyTournaments[]
  >([]);
  const [isLoadingTournaments, setIsLoadingTournaments] = useState(true);
  const [hasLoadedAllTournaments, setHasLoadedAllTournaments] = useState(false);

  const careerId = career.id;
  const seasonIdsKey = useMemo(
    () => (career.clubData || []).map((s) => s.id).join(","),
    [career.clubData],
  );

  const fetchTournaments = useCallback(
    async (isSilentUpdate = false) => {
      if (!isSilentUpdate) {
        setIsLoadingTournaments(true);
      }
      setHasLoadedAllTournaments(false);
      try {
        const seasonIds = seasonIdsKey ? seasonIdsKey.split(",") : [];
        const results = await Promise.all(
          seasonIds.map(async (sId) => ({
            seasonId: sId,
            tournaments: await AcademyService.getTournamentsAcademy(
              careerId,
              sId,
            ),
          })),
        );
        const allTournaments = results.flatMap((result) => result.tournaments);
        setAllTournamentsAcademy(allTournaments);
        setHasLoadedAllTournaments(true);
        setTournamentsAcademy(
          isGeral
            ? allTournaments
            : results.find((result) => result.seasonId === seasonId)
                ?.tournaments || [],
        );
      } catch (error) {
        console.error("Erro ao carregar torneios da academia:", error);
      } finally {
        setIsLoadingTournaments(false);
      }
    },
    [careerId, seasonIdsKey, seasonId, isGeral],
  );

  useEffect(() => {
    fetchTournaments();
  }, [fetchTournaments]);

  return {
    tournamentsAcademy,
    allTournamentsAcademy,
    hasLoadedAllTournaments,
    isLoadingTournaments,
    setTournamentsAcademy,
    refetchTournaments: fetchTournaments,
  };
};
