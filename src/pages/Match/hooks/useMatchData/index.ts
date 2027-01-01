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
  const hasInitialMatch = Boolean(initialMatch);
  const hasSeason = Boolean(season);

  const [match, setMatch] = useState<Match | undefined>(initialMatch);
  const [loading, setLoading] = useState(true);

  const requestIdRef = useRef(0);
  const isMountedRef = useRef(true);

  const localOverridesRef = useRef<Partial<Match>>({});
  const fetchedStatsKeyRef = useRef<string | null>(null);
  const initialMatchRef = useRef<Match | undefined>(initialMatch);
  initialMatchRef.current = initialMatch;
  const activeContextKey = `${careerId ?? ""}:${seasonId ?? ""}:${matchesId ?? ""}`;
  const lastContextKeyRef = useRef(activeContextKey);

  if (lastContextKeyRef.current !== activeContextKey) {
    lastContextKeyRef.current = activeContextKey;
    localOverridesRef.current = {};
    fetchedStatsKeyRef.current = null;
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
    if (hasSeason && !effectiveIsSeasonHydrated) {
      if (isMountedRef.current) {
        setLoading(false);
      }
      return;
    }

    const currentRequestId = ++requestIdRef.current;

    const currentMatchSnapshot = initialMatchRef.current;

    if (!currentMatchSnapshot || !careerId || !seasonId || !matchesId) {
      if (currentRequestId === requestIdRef.current && isMountedRef.current) {
        setMatch(currentMatchSnapshot);
        setLoading(false);
      }
      return;
    }

    if (fetchedStatsKeyRef.current === activeContextKey) {
      const overrides = localOverridesRef.current;
      if (currentRequestId === requestIdRef.current && isMountedRef.current) {
        setMatch((prev) => ({
          ...(prev ?? currentMatchSnapshot),
          ...currentMatchSnapshot,
          ...overrides,
        }));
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

      fetchedStatsKeyRef.current = activeContextKey;
      const latestMatchSnapshot = initialMatchRef.current ?? currentMatchSnapshot;
      const overrides = localOverridesRef.current;

      if (subcollectionStats.length === 0) {
        setMatch((prev) => ({
          ...(prev ?? latestMatchSnapshot),
          ...latestMatchSnapshot,
          ...overrides,
        }));
      } else {
        const statsMap = new Map<string, PlayerMatchStat>();

        if (latestMatchSnapshot.playerStats) {
          latestMatchSnapshot.playerStats.forEach((stat) =>
            statsMap.set(stat.playerId, stat),
          );
        }

        subcollectionStats.forEach((stat) => statsMap.set(stat.playerId, stat));

        setMatch((prev) => ({
          ...(prev ?? latestMatchSnapshot),
          ...latestMatchSnapshot,
          playerStats: Array.from(statsMap.values()),
          ...overrides,
        }));
      }
    } catch (error) {
      if (currentRequestId === requestIdRef.current && isMountedRef.current) {
        console.error("Erro ao buscar as estatísticas da subcoleção:", error);
        const latestMatchSnapshot = initialMatchRef.current ?? currentMatchSnapshot;
        setMatch((prev) => ({
          ...(prev ?? latestMatchSnapshot),
          ...latestMatchSnapshot,
          ...localOverridesRef.current,
        }));
      }
    } finally {
      if (isMountedRef.current) {
        setLoading(false);
      }
    }
  }, [
    hasInitialMatch,
    activeContextKey,
    careerId,
    seasonId,
    matchesId,
    seasonLoading,
    hasSeason,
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
