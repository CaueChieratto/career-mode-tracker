import { useEffect, useMemo, useRef, useState } from "react";
import { ClubData } from "../../../interfaces/club/clubData";
import { useCareers } from "../../Career/UseCareer";

export const useSeasonData = (careerId?: string, seasonId?: string) => {
  const { careers, loading, ensureSeasonHydrated, hydrationByCareer } =
    useCareers();

  const career = useMemo(
    () => (!loading ? careers.find((c) => c.id === careerId) : undefined),
    [careers, careerId, loading],
  );

  const season = useMemo(
    () => career?.clubData?.find((s) => s.id === seasonId),
    [career, seasonId],
  );

  const contextKey = `${careerId ?? ""}:${seasonId ?? ""}`;
  const lastHydratedRef = useRef<{ key: string; season: ClubData } | null>(
    null,
  );
  const [hydrationFailedKey, setHydrationFailedKey] = useState<string | null>(
    null,
  );

  if (lastHydratedRef.current && lastHydratedRef.current.key !== contextKey) {
    lastHydratedRef.current = null;
  }

  const isRawSeasonHydrated = Boolean(
    season && Array.isArray(season.matches) && Array.isArray(season.players),
  );

  if (isRawSeasonHydrated && season && careerId && seasonId) {
    lastHydratedRef.current = { key: contextKey, season };
  } else if (!loading && (!career || !season)) {
    lastHydratedRef.current = null;
  }

  const needsHydration = Boolean(
    career && season && !isRawSeasonHydrated && ensureSeasonHydrated,
  );

  const [hydrating, setHydrating] = useState(false);

  useEffect(() => {
    setHydrationFailedKey((prev) => (prev === contextKey ? prev : null));
  }, [contextKey]);

  useEffect(() => {
    if (!career?.id || !seasonId || !needsHydration || !ensureSeasonHydrated) {
      setHydrating(false);
      return;
    }

    let active = true;
    setHydrating(true);
    setHydrationFailedKey((prev) => (prev === contextKey ? null : prev));

    Promise.resolve(ensureSeasonHydrated(career.id, seasonId))
      .then((hydrated) => {
        if (active && hydrated) {
          setHydrationFailedKey(null);
        }
      })
      .catch((error) => {
        console.error("Erro ao hidratar dados da temporada:", error);
        if (active) {
          lastHydratedRef.current = null;
          setHydrationFailedKey(contextKey);
        }
      })
      .finally(() => {
        if (active) setHydrating(false);
      });

    return () => {
      active = false;
    };
  }, [career?.id, seasonId, contextKey, needsHydration, ensureSeasonHydrated]);

  const storeHydrationStatus =
    careerId && seasonId
      ? hydrationByCareer?.[careerId]?.[seasonId]
      : undefined;

  const hasHydrationError =
    storeHydrationStatus === "error" || hydrationFailedKey === contextKey;

  if (hasHydrationError) {
    lastHydratedRef.current = null;
  }

  const isHydrating =
    Boolean(ensureSeasonHydrated) &&
    (hydrating ||
      storeHydrationStatus === "hydrating" ||
      (needsHydration && !hasHydrationError));

  const preservedSeason =
    !isRawSeasonHydrated &&
    season &&
    isHydrating &&
    !hasHydrationError &&
    lastHydratedRef.current?.key === contextKey
      ? lastHydratedRef.current.season
      : undefined;

  const effectiveSeason = preservedSeason ?? season;
  const effectiveIsSeasonHydrated = Boolean(
    effectiveSeason &&
      Array.isArray(effectiveSeason.matches) &&
      Array.isArray(effectiveSeason.players),
  );

  return {
    career,
    season: effectiveSeason,
    loading: loading || (isHydrating && !preservedSeason),
    hydrating: isHydrating,
    isSeasonHydrated: effectiveIsSeasonHydrated,
  };
};
