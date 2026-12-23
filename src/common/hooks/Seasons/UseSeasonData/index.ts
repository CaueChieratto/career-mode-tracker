import { useEffect, useMemo, useState } from "react";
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

  const isSeasonHydrated = Boolean(
    season && Array.isArray(season.matches) && Array.isArray(season.players),
  );

  const needsHydration = Boolean(
    career && season && !isSeasonHydrated && ensureSeasonHydrated,
  );

  const [hydrating, setHydrating] = useState(false);

  useEffect(() => {
    if (!career?.id || !seasonId || !needsHydration || !ensureSeasonHydrated) {
      setHydrating(false);
      return;
    }

    let active = true;
    setHydrating(true);

    Promise.resolve(ensureSeasonHydrated(career.id, seasonId))
      .catch((error) => {
        console.error("Erro ao hidratar dados da temporada:", error);
      })
      .finally(() => {
        if (active) setHydrating(false);
      });

    return () => {
      active = false;
    };
  }, [career?.id, seasonId, needsHydration, ensureSeasonHydrated]);

  const storeHydrationStatus =
    careerId && seasonId
      ? hydrationByCareer?.[careerId]?.[seasonId]
      : undefined;

  const isHydrating =
    Boolean(ensureSeasonHydrated) &&
    (hydrating ||
      storeHydrationStatus === "hydrating" ||
      (needsHydration && storeHydrationStatus !== "error"));

  return {
    career,
    season,
    loading: loading || isHydrating,
    hydrating: isHydrating,
    isSeasonHydrated,
  };
};
