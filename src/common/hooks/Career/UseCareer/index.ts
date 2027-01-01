import { onAuthStateChanged } from "firebase/auth";
import { ReactNode, useCallback, useEffect, useState } from "react";
import { Career } from "../../../interfaces/Career";
import { ClubData } from "../../../interfaces/club/clubData";
import { auth } from "../../../services/Firebase";
import { ServiceCareer } from "../../../services/ServiceCareer";
import {
  clearGettersCache,
  hydrateCareerOnDemand,
  hydrateSeasonOnDemand,
  invalidateSeasonCache,
} from "../../../helpers/Getters";

export type SeasonHydrationStatus =
  | "unhydrated"
  | "hydrating"
  | "hydrated"
  | "error";

type CareerUpdater = (prevCareers: Career[]) => Career[];

interface CareersStoreState {
  careers: Career[];
  loading: boolean;
  error: Error | null;
  activeUid: string | null;
  hydrationByCareer: Record<string, Record<string, SeasonHydrationStatus>>;
}

let storeState: CareersStoreState = {
  careers: [],
  loading: true,
  error: null,
  activeUid: null,
  hydrationByCareer: {},
};

const listeners = new Set<(state: CareersStoreState) => void>();
let activeConsumers = 0;
let unsubscribeAuth: (() => void) | undefined;
let unsubscribeCareers: (() => void) | undefined;
let subscriptionStarted = false;
let storeHydrationEpoch = 0;

function isSeasonHydratedInMemory(
  season: ClubData,
  includeAcademy = false,
): boolean {
  const baseHydrated =
    Array.isArray(season.matches) && Array.isArray(season.players);
  if (!baseHydrated) return false;
  if (includeAcademy) return Array.isArray(season.academyPlayers);
  return true;
}

function buildHydrationMap(
  careers: Career[],
): Record<string, Record<string, SeasonHydrationStatus>> {
  const map: Record<string, Record<string, SeasonHydrationStatus>> = {};
  for (const career of careers) {
    const seasonMap: Record<string, SeasonHydrationStatus> = {};
    for (const s of career.clubData || []) {
      const prevStatus = storeState.hydrationByCareer[career.id]?.[s.id];
      if (prevStatus === "hydrating") {
        seasonMap[s.id] = "hydrating";
      } else {
        seasonMap[s.id] = isSeasonHydratedInMemory(s)
          ? "hydrated"
          : "unhydrated";
      }
    }
    map[career.id] = seasonMap;
  }
  return map;
}

function setStoreState(next: Partial<CareersStoreState>): void {
  storeState = { ...storeState, ...next };
  listeners.forEach((listener) => listener(storeState));
}

function stopSharedSubscription(): void {
  storeHydrationEpoch += 1;
  unsubscribeAuth?.();
  unsubscribeAuth = undefined;
  if (unsubscribeCareers) {
    unsubscribeCareers();
    unsubscribeCareers = undefined;
  }
  subscriptionStarted = false;
  storeState = {
    careers: [],
    loading: true,
    error: null,
    activeUid: null,
    hydrationByCareer: {},
  };
}

function mergeIncomingCareersWithHydratedState(
  incomingCareers: Career[],
  previousCareers: Career[],
): {
  mergedCareers: Career[];
  seasonsToRefresh: Array<{
    careerId: string;
    seasonId: string;
    includeAcademy: boolean;
  }>;
} {
  const seasonsToRefresh: Array<{
    careerId: string;
    seasonId: string;
    includeAcademy: boolean;
  }> = [];

  const mergedCareers = incomingCareers.map((incomingCareer) => {
    const prevCareer = previousCareers.find((c) => c.id === incomingCareer.id);
    if (!prevCareer || !Array.isArray(incomingCareer.clubData)) {
      return incomingCareer;
    }

    const mergedClubData = incomingCareer.clubData.map((incomingSeason) => {
      const prevSeason = prevCareer.clubData?.find(
        (s) => s.id === incomingSeason.id,
      );
      if (!prevSeason) {
        return incomingSeason;
      }

      const incomingBaseHydrated = isSeasonHydratedInMemory(
        incomingSeason,
        false,
      );
      const prevBaseHydrated = isSeasonHydratedInMemory(prevSeason, false);
      const prevHadAcademy = Array.isArray(prevSeason.academyPlayers);
      const incomingHasAcademy = Array.isArray(incomingSeason.academyPlayers);

      if (!incomingBaseHydrated && prevBaseHydrated) {
        seasonsToRefresh.push({
          careerId: incomingCareer.id,
          seasonId: incomingSeason.id,
          includeAcademy: prevHadAcademy,
        });
        return {
          ...incomingSeason,
          players: prevSeason.players,
          matches: prevSeason.matches,
          table: incomingSeason.table ?? prevSeason.table,
          teams: incomingSeason.teams ?? prevSeason.teams,
          financialReport:
            incomingSeason.financialReport ?? prevSeason.financialReport,
          ...(prevHadAcademy && !incomingHasAcademy
            ? { academyPlayers: prevSeason.academyPlayers }
            : {}),
        };
      }

      if (prevHadAcademy && !incomingHasAcademy) {
        seasonsToRefresh.push({
          careerId: incomingCareer.id,
          seasonId: incomingSeason.id,
          includeAcademy: true,
        });
        return {
          ...incomingSeason,
          academyPlayers: prevSeason.academyPlayers,
        };
      }

      return incomingSeason;
    });

    return {
      ...incomingCareer,
      clubData: mergedClubData,
    };
  });

  return { mergedCareers, seasonsToRefresh };
}

function startSharedSubscription(): void {
  if (subscriptionStarted) return;
  subscriptionStarted = true;

  const subscribeUserCareers = (uid: string) => {
    setStoreState({ loading: true, error: null, activeUid: uid });
    try {
      unsubscribeCareers = ServiceCareer.getAll(
        (data) => {
          const { mergedCareers, seasonsToRefresh } =
            mergeIncomingCareersWithHydratedState(data, storeState.careers);
          setStoreState({
            careers: mergedCareers,
            loading: false,
            error: null,
            hydrationByCareer: buildHydrationMap(mergedCareers),
          });
          for (const item of seasonsToRefresh) {
            void ensureSeasonHydrated(item.careerId, item.seasonId, {
              force: true,
              includeAcademy: item.includeAcademy,
              silent: true,
            }).catch(() => {});
          }
        },
        (error) => {
          setStoreState({
            loading: false,
            error,
          });
        },
      );
    } catch (error) {
      setStoreState({
        loading: false,
        error: error instanceof Error ? error : new Error(String(error)),
      });
    }
  };

  try {
    unsubscribeAuth = onAuthStateChanged(auth, (user) => {
      if (unsubscribeCareers) {
        unsubscribeCareers();
        unsubscribeCareers = undefined;
      }

      const nextUid = user?.uid ?? null;
      if (storeState.activeUid !== null && storeState.activeUid !== nextUid) {
        storeHydrationEpoch += 1;
        clearGettersCache();
      }

      if (user) {
        subscribeUserCareers(user.uid);
      } else {
        storeHydrationEpoch += 1;
        clearGettersCache();
        setStoreState({
          careers: [],
          loading: false,
          error: null,
          activeUid: null,
          hydrationByCareer: {},
        });
      }
    });
  } catch {
    const user = auth.currentUser;
    if (user) {
      subscribeUserCareers(user.uid);
    } else {
      clearGettersCache();
      setStoreState({
        careers: [],
        loading: false,
        error: null,
        activeUid: null,
        hydrationByCareer: {},
      });
    }
  }
}

export const notifyCareersUpdated = (updater: CareerUpdater): void => {
  const nextCareers = updater(storeState.careers);
  setStoreState({
    careers: nextCareers,
    hydrationByCareer: buildHydrationMap(nextCareers),
  });
};

export const ensureSeasonHydrated = async (
  careerId: string,
  seasonId: string,
  options?: { includeAcademy?: boolean; force?: boolean; silent?: boolean },
): Promise<ClubData | undefined> => {
  const uid = storeState.activeUid ?? auth.currentUser?.uid;
  const targetCareer = storeState.careers.find((c) => c.id === careerId);
  const targetSeason = targetCareer?.clubData?.find((s) => s.id === seasonId);
  if (!uid || !targetCareer || !targetSeason) return targetSeason;

  const includeAcademy = Boolean(options?.includeAcademy);
  if (
    !options?.force &&
    isSeasonHydratedInMemory(targetSeason, includeAcademy)
  ) {
    return targetSeason;
  }

  const startEpoch = storeHydrationEpoch;
  if (!options?.silent) {
    setStoreState({
      hydrationByCareer: {
        ...storeState.hydrationByCareer,
        [careerId]: {
          ...(storeState.hydrationByCareer[careerId] || {}),
          [seasonId]: "hydrating",
        },
      },
    });
  }

  try {
    const hydratedSeason = await hydrateSeasonOnDemand(
      uid,
      careerId,
      targetSeason,
      {
        includeAcademy,
        force: options?.force,
        careerUpdatedAt: targetCareer.updatedAt,
      },
    );

    if (
      startEpoch !== storeHydrationEpoch ||
      (storeState.activeUid !== null && storeState.activeUid !== uid)
    ) {
      return hydratedSeason;
    }

    const nextCareers = storeState.careers.map((c) => {
      if (c.id !== careerId) return c;
      return {
        ...c,
        clubData: c.clubData.map((s) =>
          s.id === seasonId ? hydratedSeason : s,
        ),
      };
    });

    setStoreState({
      careers: nextCareers,
      hydrationByCareer: {
        ...storeState.hydrationByCareer,
        [careerId]: {
          ...(storeState.hydrationByCareer[careerId] || {}),
          [seasonId]: "hydrated",
        },
      },
    });
    return hydratedSeason;
  } catch (error) {
    if (!options?.silent) {
      setStoreState({
        error: error instanceof Error ? error : new Error(String(error)),
        hydrationByCareer: {
          ...storeState.hydrationByCareer,
          [careerId]: {
            ...(storeState.hydrationByCareer[careerId] || {}),
            [seasonId]: "error",
          },
        },
      });
    }
    throw error;
  }
};

export const ensureCareerHydrated = async (
  careerId: string,
  options?: { includeAcademy?: boolean; force?: boolean; silent?: boolean },
): Promise<Career | undefined> => {
  const uid = storeState.activeUid ?? auth.currentUser?.uid;
  const targetCareer = storeState.careers.find((c) => c.id === careerId);
  if (!uid || !targetCareer) return targetCareer;

  const includeAcademy = Boolean(options?.includeAcademy);
  const allHydrated = (targetCareer.clubData || []).every((s) =>
    isSeasonHydratedInMemory(s, includeAcademy),
  );
  if (!options?.force && allHydrated) {
    return targetCareer;
  }

  const startEpoch = storeHydrationEpoch;
  if (!options?.silent) {
    const hydratingMap: Record<string, SeasonHydrationStatus> = {
      ...(storeState.hydrationByCareer[careerId] || {}),
    };
    for (const s of targetCareer.clubData || []) {
      if (options?.force || !isSeasonHydratedInMemory(s, includeAcademy)) {
        hydratingMap[s.id] = "hydrating";
      }
    }
    setStoreState({
      hydrationByCareer: {
        ...storeState.hydrationByCareer,
        [careerId]: hydratingMap,
      },
    });
  }

  try {
    const hydratedCareer = await hydrateCareerOnDemand(uid, targetCareer, {
      includeAcademy,
      force: options?.force,
    });

    if (
      startEpoch !== storeHydrationEpoch ||
      (storeState.activeUid !== null && storeState.activeUid !== uid)
    ) {
      return hydratedCareer;
    }

    const nextCareers = storeState.careers.map((c) =>
      c.id === careerId ? hydratedCareer : c,
    );
    const doneMap: Record<string, SeasonHydrationStatus> = {};
    for (const s of hydratedCareer.clubData || []) {
      doneMap[s.id] = "hydrated";
    }

    setStoreState({
      careers: nextCareers,
      hydrationByCareer: {
        ...storeState.hydrationByCareer,
        [careerId]: doneMap,
      },
    });
    return hydratedCareer;
  } catch (error) {
    if (!options?.silent) {
      const errMap: Record<string, SeasonHydrationStatus> = {
        ...(storeState.hydrationByCareer[careerId] || {}),
      };
      for (const s of targetCareer.clubData || []) {
        if (errMap[s.id] === "hydrating") errMap[s.id] = "error";
      }
      setStoreState({
        error: error instanceof Error ? error : new Error(String(error)),
        hydrationByCareer: {
          ...storeState.hydrationByCareer,
          [careerId]: errMap,
        },
      });
    }
    throw error;
  }
};

export const invalidateCareerHydration = (
  careerId: string,
  seasonId?: string,
): void => {
  storeHydrationEpoch += 1;
  invalidateSeasonCache(careerId, seasonId);
  const nextCareers = storeState.careers.map((c) => {
    if (c.id !== careerId) return c;
    return {
      ...c,
      clubData: c.clubData.map((s) => {
        if (seasonId && s.id !== seasonId) return s;
        const copy: Record<string, unknown> = { ...s };
        delete copy.matches;
        delete copy.players;
        delete copy.table;
        delete copy.academyPlayers;
        return copy as unknown as ClubData;
      }),
    };
  });
  setStoreState({
    careers: nextCareers,
    hydrationByCareer: buildHydrationMap(nextCareers),
  });
};

export const resetCareersStoreForTests = (): void => {
  activeConsumers = 0;
  stopSharedSubscription();
  listeners.clear();
};

export const CareersProvider = ({ children }: { children: ReactNode }) => {
  useCareers(true);
  return children;
};

export const getCareersStoreSnapshot = () => storeState;

export const useCareers = (
  enabled: boolean = true,
): {
  careers: Career[];
  loading: boolean;
  error?: Error | null;
  hydrationByCareer?: Record<string, Record<string, SeasonHydrationStatus>>;
  ensureSeasonHydrated?: typeof ensureSeasonHydrated;
  ensureCareerHydrated?: typeof ensureCareerHydrated;
} => {
  const [state, setState] = useState<CareersStoreState>(() =>
    enabled
      ? storeState
      : {
          careers: [],
          loading: false,
          error: null,
          activeUid: null,
          hydrationByCareer: {},
        },
  );

  useEffect(() => {
    if (!enabled) {
      setState((prev) =>
        prev.loading || prev.careers.length > 0
          ? {
              careers: [],
              loading: false,
              error: null,
              activeUid: null,
              hydrationByCareer: {},
            }
          : prev,
      );
      return;
    }

    activeConsumers += 1;
    listeners.add(setState);
    startSharedSubscription();
    setState(storeState);

    return () => {
      listeners.delete(setState);
      activeConsumers = Math.max(0, activeConsumers - 1);
      if (activeConsumers === 0) {
        stopSharedSubscription();
      }
    };
  }, [enabled]);

  const ensureSeason = useCallback(
    (careerId: string, seasonId: string, opts?: { includeAcademy?: boolean; force?: boolean }) =>
      ensureSeasonHydrated(careerId, seasonId, opts),
    [],
  );

  const ensureCareer = useCallback(
    (careerId: string, opts?: { includeAcademy?: boolean; force?: boolean }) =>
      ensureCareerHydrated(careerId, opts),
    [],
  );

  return {
    careers: state.careers,
    loading: state.loading,
    error: state.error,
    hydrationByCareer: state.hydrationByCareer,
    ensureSeasonHydrated: ensureSeason,
    ensureCareerHydrated: ensureCareer,
  };
};
