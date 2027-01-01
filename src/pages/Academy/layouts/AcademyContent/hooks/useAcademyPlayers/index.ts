import { useState, useCallback, useEffect, useMemo, useRef, Dispatch, SetStateAction } from "react";
import { AcademyService } from "../../services/AcademyService";
import { AcademyPlayers } from "../../../../../../common/interfaces/AcademyData";
import { Career } from "../../../../../../common/interfaces/Career";

function mergeAcademyPlayersAcrossSeasons(
  seasonResults: AcademyPlayers[][],
): AcademyPlayers[] {
  const allPlayersMap = new Map<string, AcademyPlayers>();

  seasonResults.forEach((data) => {
    data.forEach((player) => {
      if (allPlayersMap.has(player.id)) {
        const existingPlayer = allPlayersMap.get(player.id)!;
        const combinedHistory = [
          ...(existingPlayer.evolutionHistory || []),
          ...(player.evolutionHistory || []),
        ];

        const uniqueHistory = Array.from(
          new Map(combinedHistory.map((item) => [item.id, item])).values(),
        );

        allPlayersMap.set(player.id, {
          ...player,
          evolutionHistory: uniqueHistory,
        });
      } else {
        allPlayersMap.set(player.id, player);
      }
    });
  });

  return Array.from(allPlayersMap.values());
}

function resolveInitialSyncPlayers(
  career: Career,
  seasonId: string,
  isGeral?: boolean,
): AcademyPlayers[] | undefined {
  const peekFn = AcademyService.peekCachedPlayersAcademy;
  if (isGeral) {
    const seasons = career.clubData || [];
    if (seasons.length === 0) return [];
    const results: AcademyPlayers[][] = [];
    for (const season of seasons) {
      const sId = season.id;
      const fromCareer = Array.isArray(season.academyPlayers)
        ? season.academyPlayers
        : peekFn?.(career.id, sId);
      if (!Array.isArray(fromCareer)) return undefined;
      results.push(fromCareer.map((p) => ({ ...p, seasonId: sId })));
    }
    return mergeAcademyPlayersAcrossSeasons(results);
  }

  const targetSeason = career.clubData?.find((s) => s.id === seasonId);
  if (Array.isArray(targetSeason?.academyPlayers)) {
    return targetSeason.academyPlayers;
  }
  const peeked = peekFn?.(career.id, seasonId);
  return Array.isArray(peeked) ? peeked : undefined;
}

export const useAcademyPlayers = (
  career: Career,
  seasonId: string,
  isGeral?: boolean,
) => {
  const initialSyncPlayers = resolveInitialSyncPlayers(
    career,
    seasonId,
    isGeral,
  );
  const [allPlayersAcademy, setAllPlayersAcademy] = useState<AcademyPlayers[]>(
    () => initialSyncPlayers ?? [],
  );
  const [isLoading, setIsLoading] = useState(() => !initialSyncPlayers);
  const careerRef = useRef(career);
  careerRef.current = career;
  const fetchSeqRef = useRef(0);

  const careerId = career.id;
  const seasonIdsKey = useMemo(
    () => (career.clubData || []).map((s) => s.id).join(","),
    [career.clubData],
  );
  const initialContextKey = `${careerId}:${seasonIdsKey}:${seasonId}:${Boolean(isGeral)}`;
  const preseededContextKeyRef = useRef<string | null>(
    initialSyncPlayers ? initialContextKey : null,
  );

  const fetchPlayers = useCallback(
    async (isSilentUpdate = false) => {
      const requestSeq = ++fetchSeqRef.current;
      const forceRefresh = Boolean(isSilentUpdate);

      if (!forceRefresh) {
        const syncHit = resolveInitialSyncPlayers(
          careerRef.current,
          seasonId,
          isGeral,
        );
        if (syncHit) {
          preseededContextKeyRef.current = null;
          setAllPlayersAcademy(syncHit);
          setIsLoading(false);
          return;
        }
      }

      if (!isSilentUpdate) {
        setIsLoading(true);
      }

      if (forceRefresh) {
        AcademyService.invalidateSeasonCache(
          careerId,
          isGeral ? undefined : seasonId,
        );
      }

      try {
        if (isGeral) {
          const seasonsById = new Map(
            (careerRef.current.clubData || []).map((s) => [s.id, s]),
          );
          const seasonIds = seasonIdsKey ? seasonIdsKey.split(",") : [];
          const promises = seasonIds.map(async (sId) => {
            const season = seasonsById.get(sId);
            const players =
              !forceRefresh && Array.isArray(season?.academyPlayers)
                ? season.academyPlayers
                : await AcademyService.getCachedPlayersAcademy(
                    careerId,
                    sId,
                    { force: forceRefresh },
                  );
            return players.map((p) => ({ ...p, seasonId: sId }));
          });

          const results = await Promise.all(promises);
          if (requestSeq !== fetchSeqRef.current) return;

          setAllPlayersAcademy(mergeAcademyPlayersAcrossSeasons(results));
        } else {
          const targetSeason = careerRef.current.clubData?.find(
            (s) => s.id === seasonId,
          );
          const data =
            !forceRefresh && Array.isArray(targetSeason?.academyPlayers)
              ? targetSeason.academyPlayers
              : await AcademyService.getCachedPlayersAcademy(
                  careerId,
                  seasonId,
                  { force: forceRefresh },
                );
          if (requestSeq !== fetchSeqRef.current) return;
          setAllPlayersAcademy(data);
        }
      } catch (error) {
        console.error("Erro ao carregar jogadores da academia:", error);
      } finally {
        if (requestSeq === fetchSeqRef.current) {
          setIsLoading(false);
        }
      }
    },
    [careerId, seasonIdsKey, seasonId, isGeral],
  );

  useEffect(() => {
    fetchPlayers();
  }, [fetchPlayers]);

  const playersAcademy = useMemo(() => {
    return allPlayersAcademy.filter(
      (player) => player.status !== "released" && player.status !== "promoted",
    );
  }, [allPlayersAcademy]);

  const setPlayersAcademy: Dispatch<SetStateAction<AcademyPlayers[]>> =
    useCallback((action) => {
      setAllPlayersAcademy((current) => {
        const next = typeof action === "function" ? action(current) : action;
        return next;
      });
    }, []);

  const applyPromotedPlayer = useCallback((promoted: AcademyPlayers) => {
    setAllPlayersAcademy((current) =>
      current.map((player) =>
        player.id === promoted.id ? promoted : player,
      ),
    );
  }, []);

  return {
    playersAcademy,
    allPlayersAcademy,
    isLoading,
    setPlayersAcademy,
    applyPromotedPlayer,
    refetchPlayers: fetchPlayers,
  };
};
