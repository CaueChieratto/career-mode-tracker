import { useState, useCallback, useEffect, useRef } from "react";
import { useParams, useNavigate, useLocation } from "react-router-dom";
import { useSeasonData } from "../../../../common/hooks/Seasons/UseSeasonData";
import { Match } from "../../../../common/interfaces/Match";
import { PlayerMatchStat } from "../../../../common/interfaces/PlayerMatchStat";
import { ServiceMatches } from "../../../../common/services/ServiceMatches";

export const useMatchData = () => {
  const { careerId, seasonId, matchesId } = useParams<{
    careerId: string;
    seasonId: string;
    matchesId: string;
  }>();

  const navigate = useNavigate();
  const location = useLocation();
  const isFromGeral = location.search.includes("fromGeral=true");

  const {
    career,
    season,
    loading: seasonLoading,
    isSeasonHydrated,
  } = useSeasonData(careerId, seasonId);
  const effectiveIsSeasonHydrated =
    isSeasonHydrated ??
    Boolean(
      season && Array.isArray(season.matches) && Array.isArray(season.players),
    );
  const initialMatch = season?.matches?.find((m) => m.matchesId === matchesId);

  const [match, setMatch] = useState<Match | undefined>(initialMatch);
  const [loading, setLoading] = useState(true);

  const requestIdRef = useRef(0);
  const isMountedRef = useRef(true);

  const localOverridesRef = useRef<Partial<Match>>({});
  const activeContextKey = `${careerId ?? ""}:${seasonId ?? ""}:${matchesId ?? ""}`;
  const lastContextKeyRef = useRef(activeContextKey);

  if (lastContextKeyRef.current !== activeContextKey) {
    lastContextKeyRef.current = activeContextKey;
    localOverridesRef.current = {};
  }

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const fetchSubcollectionStats = useCallback(async () => {
    if (seasonLoading) return;

    // Enquanto a temporada estiver temporariamente desidratada (ex.: erro de
    // hidratação ou mock sem ensureSeasonHydrated), preserva a partida já
    // carregada em memória sem marcá-la como inexistente.
    if (season && !effectiveIsSeasonHydrated) {
      if (isMountedRef.current) {
        setLoading(false);
      }
      return;
    }

    const currentRequestId = ++requestIdRef.current;

    if (!initialMatch || !careerId || !seasonId || !matchesId) {
      if (currentRequestId === requestIdRef.current && isMountedRef.current) {
        setMatch(initialMatch);
        setLoading(false);
      }
      return;
    }

    try {
      const subcollectionStats = await ServiceMatches.getMatchPlayerStats(
        careerId,
        seasonId,
        matchesId,
      );

      if (currentRequestId !== requestIdRef.current || !isMountedRef.current) return;

      const overrides = localOverridesRef.current;

      if (subcollectionStats.length === 0) {
        setMatch((prev) => ({
          ...(prev ?? initialMatch),
          ...initialMatch,
          ...overrides,
        }));
      } else {
        const statsMap = new Map<string, PlayerMatchStat>();

        if (initialMatch.playerStats) {
          initialMatch.playerStats.forEach((stat) =>
            statsMap.set(stat.playerId, stat),
          );
        }

        subcollectionStats.forEach((stat) => statsMap.set(stat.playerId, stat));

        setMatch((prev) => ({
          ...(prev ?? initialMatch),
          ...initialMatch,
          playerStats: Array.from(statsMap.values()),
          ...overrides,
        }));
      }
    } catch (error) {
      if (currentRequestId === requestIdRef.current && isMountedRef.current) {
        console.error("Erro ao buscar as estatísticas da subcoleção:", error);
        setMatch((prev) => ({
          ...(prev ?? initialMatch),
          ...initialMatch,
          ...localOverridesRef.current,
        }));
      }
    } finally {
      if (isMountedRef.current) {
        setLoading(false);
      }
    }
  }, [
    initialMatch,
    careerId,
    seasonId,
    matchesId,
    seasonLoading,
    season,
    effectiveIsSeasonHydrated,
  ]);

  useEffect(() => {
    fetchSubcollectionStats();
  }, [fetchSubcollectionStats]);

  const goBack = () => {
    if (isFromGeral) {
      navigate(`/Career/${careerId}/Geral`);
    } else {
      navigate(`/Career/${careerId}/Season/${seasonId}`);
    }
  };

  const updateLocalMatch = useCallback((updatedFields: Partial<Match>) => {
    requestIdRef.current++;
    localOverridesRef.current = {
      ...localOverridesRef.current,
      ...updatedFields,
    };
    setMatch((prev) => (prev ? { ...prev, ...updatedFields } : prev));
  }, []);

  const effectiveLoading =
    (seasonLoading && !match) || (!match && loading);

  return {
    careerId,
    matchesId,
    career,
    season,
    match,
    loading: effectiveLoading,
    goBack,
    isFromGeral,
    updateLocalMatch,
  };
};
