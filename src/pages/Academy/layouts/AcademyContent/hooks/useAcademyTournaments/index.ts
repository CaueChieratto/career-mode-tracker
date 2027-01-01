import { useState, useCallback, useEffect, useMemo, useRef } from "react";
import { AcademyService } from "../../services/AcademyService";
import { AcademyTournaments } from "../../../../../../common/interfaces/AcademyData";
import { Career } from "../../../../../../common/interfaces/Career";

function resolveInitialSyncTournaments(
  career: Career,
  seasonId: string,
  isGeral?: boolean,
):
  | {
      tournaments: AcademyTournaments[];
      allTournaments: AcademyTournaments[];
      hasLoadedAll: boolean;
    }
  | undefined {
  const peekFn = AcademyService.peekCachedTournamentsAcademy;
  if (!peekFn) return undefined;

  if (!isGeral && seasonId && seasonId !== "geral") {
    const peeked = peekFn(career.id, seasonId);
    if (!Array.isArray(peeked)) return undefined;
    return {
      tournaments: peeked,
      allTournaments: peeked,
      hasLoadedAll: false,
    };
  }

  const seasons = career.clubData || [];
  if (seasons.length === 0) {
    return { tournaments: [], allTournaments: [], hasLoadedAll: true };
  }

  const results: Array<{ seasonId: string; tournaments: AcademyTournaments[] }> =
    [];
  for (const s of seasons) {
    const peeked = peekFn(career.id, s.id);
    if (!Array.isArray(peeked)) return undefined;
    results.push({ seasonId: s.id, tournaments: peeked });
  }
  const allTournaments = results.flatMap((r) => r.tournaments);
  return {
    tournaments: isGeral
      ? allTournaments
      : results.find((r) => r.seasonId === seasonId)?.tournaments || [],
    allTournaments,
    hasLoadedAll: true,
  };
}

export const useAcademyTournaments = (
  career: Career,
  seasonId: string,
  isGeral?: boolean,
) => {
  const initialSync = resolveInitialSyncTournaments(career, seasonId, isGeral);
  const [tournamentsAcademy, setTournamentsAcademy] = useState<
    AcademyTournaments[]
  >(() => initialSync?.tournaments ?? []);
  const [allTournamentsAcademy, setAllTournamentsAcademy] = useState<
    AcademyTournaments[]
  >(() => initialSync?.allTournaments ?? []);
  const [isLoadingTournaments, setIsLoadingTournaments] = useState(
    () => !initialSync,
  );
  const [hasLoadedAllTournaments, setHasLoadedAllTournaments] = useState(
    () => initialSync?.hasLoadedAll ?? false,
  );
  const fetchSeqRef = useRef(0);
  const careerRef = useRef(career);
  careerRef.current = career;

  const careerId = career.id;
  const seasonIdsKey = useMemo(
    () => (career.clubData || []).map((s) => s.id).join(","),
    [career.clubData],
  );

  const fetchTournaments = useCallback(
    async (isSilentUpdate = false) => {
      const requestSeq = ++fetchSeqRef.current;
      const forceRefresh = Boolean(isSilentUpdate);

      if (!forceRefresh) {
        const syncHit = resolveInitialSyncTournaments(
          careerRef.current,
          seasonId,
          isGeral,
        );
        if (syncHit) {
          setTournamentsAcademy(syncHit.tournaments);
          setAllTournamentsAcademy(syncHit.allTournaments);
          setHasLoadedAllTournaments(syncHit.hasLoadedAll);
          setIsLoadingTournaments(false);
          return;
        }
      }

      if (!isSilentUpdate) {
        setIsLoadingTournaments(true);
        setHasLoadedAllTournaments(false);
      }

      if (forceRefresh) {
        AcademyService.invalidateSeasonCache(
          careerId,
          isGeral ? undefined : seasonId,
        );
      }

      try {
        if (!isGeral && seasonId && seasonId !== "geral") {
          const currentSeasonTournaments =
            await AcademyService.getCachedTournamentsAcademy(
              careerId,
              seasonId,
              { force: forceRefresh },
            );
          if (requestSeq !== fetchSeqRef.current) return;
          setTournamentsAcademy(currentSeasonTournaments);
          setAllTournamentsAcademy(currentSeasonTournaments);
          setHasLoadedAllTournaments(false);
          return;
        }

        const seasonIds = seasonIdsKey ? seasonIdsKey.split(",") : [];
        const results = await Promise.all(
          seasonIds.map(async (sId) => ({
            seasonId: sId,
            tournaments: await AcademyService.getCachedTournamentsAcademy(
              careerId,
              sId,
              { force: forceRefresh },
            ),
          })),
        );
        if (requestSeq !== fetchSeqRef.current) return;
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
        if (requestSeq === fetchSeqRef.current) {
          setIsLoadingTournaments(false);
        }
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
