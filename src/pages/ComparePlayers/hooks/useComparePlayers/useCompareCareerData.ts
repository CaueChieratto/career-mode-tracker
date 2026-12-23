import { useEffect, useMemo, useState } from "react";
import { AugmentedCareer } from "../../../../common/interfaces/ComparePlayers";
import { useCareers } from "../../../../common/hooks/Career/UseCareer";
import { augmentCareerWithMatchStats } from "../../../../common/stats/helpers/mergeMatchStats";

export const useCompareCareerData = (careerId?: string) => {
  const { careers, loading, ensureCareerHydrated } = useCareers();
  const [hydrating, setHydrating] = useState(false);

  const career = useMemo(
    () => careers.find((c) => c.id === careerId),
    [careers, careerId],
  );

  const needsHydration = useMemo(() => {
    if (!career?.clubData?.length) return false;
    return career.clubData.some(
      (s) => !Array.isArray(s.matches) || !Array.isArray(s.players),
    );
  }, [career]);

  useEffect(() => {
    if (!career?.id || !needsHydration) return;
    let active = true;
    setHydrating(true);
    Promise.resolve(ensureCareerHydrated?.(career.id))
      .catch((err) => {
        console.error("Erro ao hidratar carreira para comparador:", err);
      })
      .finally(() => {
        if (active) setHydrating(false);
      });
    return () => {
      active = false;
    };
  }, [career?.id, needsHydration, ensureCareerHydrated]);

  const augmentedCareer = useMemo(
    () =>
      (career
        ? augmentCareerWithMatchStats(career)
        : null) as AugmentedCareer | null,
    [career],
  );

  const latestSeasonPlayerIds = useMemo(() => {
    if (!augmentedCareer?.clubData || augmentedCareer.clubData.length === 0) {
      return new Set<string>();
    }

    const latestSeason = augmentedCareer.clubData.reduce(
      (max, s) => (s.seasonNumber > max.seasonNumber ? s : max),
      augmentedCareer.clubData[0],
    );

    const ids = new Set<string>();
    latestSeason.players.forEach((p) => {
      if (p.sell === false) {
        ids.add(String(p.id));
      }
    });
    return ids;
  }, [augmentedCareer]);

  return {
    careers,
    career,
    augmentedCareer,
    latestSeasonPlayerIds,
    isLoading: loading || hydrating || needsHydration,
  };
};

