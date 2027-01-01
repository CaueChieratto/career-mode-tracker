import { ServiceMatches } from "../../services/ServiceMatches";
import { PlayersCrudService } from "../../services/ServicePlayers/PlayersCrudService";
import { ServiceTable } from "../../services/ServiceTable";
import { collection, onSnapshot, doc, getDoc, getDocs } from "firebase/firestore";
import { db } from "../../services/Firebase";
import { Career } from "../../interfaces/Career";
import { ClubData } from "../../interfaces/club/clubData";
import { mergeModernAndLegacy } from "../mergeModernAndLegacy";
import { AcademyPlayers } from "../../interfaces/AcademyData";

const getAcademyPlayersBySeason = async (
  uid: string,
  careerId: string,
  seasonId: string,
): Promise<AcademyPlayers[]> => {
  const snapshot = await getDocs(
    collection(
      db,
      `users/${uid}/careers/${careerId}/seasons/${seasonId}/academyPlayers`,
    ),
  );
  return snapshot.docs.map((academyDoc) => academyDoc.data() as AcademyPlayers);
};

interface CachedCareerEntry {
  uid?: string;
  updatedAt: number | string;
  career: Career;
}

interface CachedSeasonEntry {
  uid: string;
  careerUpdatedAt?: number | string;
  includeAcademy: boolean;
  season: ClubData;
}

const listCareersCache = new Map<string, CachedCareerEntry>();
const hydratedCareerIds = new Set<string>();
const seasonHydrationCache = new Map<string, CachedSeasonEntry>();
const inFlightSeasonPromises = new Map<string, Promise<ClubData>>();
const seasonInvalidationEpochs = new Map<string, number>();
let globalCacheEpoch = 0;
let lastCacheUid: string | null = null;

const getSeasonCacheKey = (uid: string, careerId: string, seasonId: string) =>
  `${uid}:${careerId}:${seasonId}`;

const getEffectiveSeasonEpoch = (careerId: string, seasonId: string): number =>
  globalCacheEpoch +
  (seasonInvalidationEpochs.get(`${careerId}:${seasonId}`) || 0) +
  (seasonInvalidationEpochs.get(`${careerId}:*`) || 0);

const isSeasonObjectHydrated = (
  season: ClubData,
  includeAcademy: boolean,
): boolean => {
  const baseHydrated =
    Array.isArray(season.matches) && Array.isArray(season.players);
  if (!baseHydrated) return false;
  if (includeAcademy) {
    return Array.isArray(season.academyPlayers);
  }
  return true;
};

export const clearGettersCache = (): void => {
  globalCacheEpoch += 1;
  listCareersCache.clear();
  hydratedCareerIds.clear();
  seasonHydrationCache.clear();
  inFlightSeasonPromises.clear();
  lastCacheUid = null;
};

export const invalidateSeasonCache = (
  careerId: string,
  seasonId?: string,
): void => {
  listCareersCache.delete(careerId);
  hydratedCareerIds.delete(careerId);
  if (seasonId) {
    const epochKey = `${careerId}:${seasonId}`;
    seasonInvalidationEpochs.set(
      epochKey,
      (seasonInvalidationEpochs.get(epochKey) || 0) + 1,
    );
  } else {
    const careerEpochKey = `${careerId}:*`;
    seasonInvalidationEpochs.set(
      careerEpochKey,
      (seasonInvalidationEpochs.get(careerEpochKey) || 0) + 1,
    );
  }

  for (const key of Array.from(seasonHydrationCache.keys())) {
    if (seasonId) {
      if (key.endsWith(`:${careerId}:${seasonId}`)) {
        seasonHydrationCache.delete(key);
      }
    } else if (key.includes(`:${careerId}:`)) {
      seasonHydrationCache.delete(key);
    }
  }

  for (const flightKey of Array.from(inFlightSeasonPromises.keys())) {
    if (seasonId) {
      if (flightKey.includes(`:${careerId}:${seasonId}:`)) {
        inFlightSeasonPromises.delete(flightKey);
      }
    } else if (flightKey.includes(`:${careerId}:`)) {
      inFlightSeasonPromises.delete(flightKey);
    }
  }
};

export const updateCachedCareer = (career: Career): void => {
  if (career.updatedAt) {
    const existing = listCareersCache.get(career.id);
    const uid = existing?.uid ?? lastCacheUid ?? undefined;
    listCareersCache.set(career.id, {
      uid,
      updatedAt: career.updatedAt,
      career,
    });
    const allSeasonsHydrated =
      !career.clubData ||
      career.clubData.every(
        (s) => Boolean(s?.id) && isSeasonObjectHydrated(s, false),
      );
    if (!allSeasonsHydrated) {
      hydratedCareerIds.delete(career.id);
    }
    if (uid && Array.isArray(career.clubData)) {
      for (const s of career.clubData) {
        if (s?.id && isSeasonObjectHydrated(s, false)) {
          seasonHydrationCache.set(getSeasonCacheKey(uid, career.id, s.id), {
            uid,
            careerUpdatedAt: career.updatedAt,
            includeAcademy: Array.isArray(s.academyPlayers),
            season: s,
          });
        }
      }
    }
  }
};

async function hydrateSeasonSubcollections(
  uid: string,
  careerId: string,
  clubData: ClubData[],
  failOnHydrationError = false,
  includeAcademy = false,
  onSeasonHydrationError?: () => void,
): Promise<ClubData[]> {
  return Promise.all(
    clubData.map(async (season) => {
      try {
        const [
          subcollectionMatches,
          subcollectionPlayers,
          table,
          academyPlayers,
        ] = await Promise.all([
          ServiceMatches.getMatchesBySeason(careerId, season.id),
          PlayersCrudService.getPlayersBySeason(careerId, season.id),
          ServiceTable.getTableBySeason(careerId, season.id),
          includeAcademy
            ? getAcademyPlayersBySeason(uid, careerId, season.id).catch((error) => {
                console.error("Erro ao carregar jogadores da base: ", error);
                return undefined;
              })
            : Promise.resolve(undefined),
        ]);

        const oldMatches = season.matches || [];
        const combinedMatches = mergeModernAndLegacy(
          subcollectionMatches,
          oldMatches,
          (m) => m.matchesId,
        );

        const oldPlayers = season.players || [];
        const combinedPlayers = mergeModernAndLegacy(
          subcollectionPlayers,
          oldPlayers,
          (p) => p.id,
        );

        return {
          ...season,
          matches: combinedMatches,
          players: combinedPlayers,
          table: table as unknown as ClubData["table"],
          ...(academyPlayers !== undefined ? { academyPlayers } : {}),
        };
      } catch (error) {
        if (failOnHydrationError) throw error;
        onSeasonHydrationError?.();
        console.error("Erro: ", error);
        return {
          ...season,
          matches: season.matches || [],
          players: season.players || [],
        };
      }
    }),
  );
}

export const hydrateSeasonOnDemand = async (
  uid: string,
  careerId: string,
  season: ClubData,
  options?: {
    includeAcademy?: boolean;
    force?: boolean;
    careerUpdatedAt?: number | string;
    failOnHydrationError?: boolean;
  },
): Promise<ClubData> => {
  const includeAcademy = Boolean(options?.includeAcademy);
  const force = Boolean(options?.force);
  const cacheKey = getSeasonCacheKey(uid, careerId, season.id);

  if (!force) {
    const cached = seasonHydrationCache.get(cacheKey);
    const updatedAtMatches =
      options?.careerUpdatedAt === undefined ||
      cached?.careerUpdatedAt === options.careerUpdatedAt;
    if (
      cached &&
      updatedAtMatches &&
      (!includeAcademy || cached.includeAcademy)
    ) {
      return cached.season;
    }

    if (
      options?.careerUpdatedAt === undefined &&
      isSeasonObjectHydrated(season, includeAcademy)
    ) {
      return season;
    }
  }

  const flightKey = `${cacheKey}:${includeAcademy ? 1 : 0}`;
  const existingFlight = inFlightSeasonPromises.get(flightKey);
  if (existingFlight && !force) {
    return existingFlight;
  }

  const startEpoch = getEffectiveSeasonEpoch(careerId, season.id);
  const promise = (async () => {
    const [hydrated] = await hydrateSeasonSubcollections(
      uid,
      careerId,
      [season],
      options?.failOnHydrationError ?? true,
      includeAcademy,
    );
    if (startEpoch === getEffectiveSeasonEpoch(careerId, season.id)) {
      seasonHydrationCache.set(cacheKey, {
        uid,
        careerUpdatedAt: options?.careerUpdatedAt,
        includeAcademy,
        season: hydrated,
      });
    }
    return hydrated;
  })().finally(() => {
    if (inFlightSeasonPromises.get(flightKey) === promise) {
      inFlightSeasonPromises.delete(flightKey);
    }
  });

  inFlightSeasonPromises.set(flightKey, promise);
  return promise;
};

export const hydrateCareerOnDemand = async (
  uid: string,
  career: Career,
  options?: {
    includeAcademy?: boolean;
    force?: boolean;
    failOnHydrationError?: boolean;
  },
): Promise<Career> => {
  if (!career.clubData || career.clubData.length === 0) {
    return career;
  }

  const seenSeasons = new Set<string>();
  const uniqueClubData = career.clubData.filter((s) => {
    const key = s.id || `season-${s.seasonNumber}`;
    if (seenSeasons.has(key)) return false;
    seenSeasons.add(key);
    return true;
  });

  const hydratedClubData = await Promise.all(
    uniqueClubData.map((s) =>
      hydrateSeasonOnDemand(uid, career.id, s, {
        includeAcademy: options?.includeAcademy,
        force: options?.force,
        careerUpdatedAt: career.updatedAt,
        failOnHydrationError: options?.failOnHydrationError,
      }),
    ),
  );

  return {
    ...career,
    clubData: hydratedClubData,
  };
};

export const getAllCareers = (
  uid: string,
  callback: (careers: Career[]) => void,
  onError?: (error: Error) => void,
) => {
  if (lastCacheUid !== null && lastCacheUid !== uid) {
    listCareersCache.clear();
    hydratedCareerIds.clear();
    seasonHydrationCache.clear();
    inFlightSeasonPromises.clear();
  }
  lastCacheUid = uid;

  const q = collection(db, `users/${uid}/careers`);

  return onSnapshot(
    q,
    (querySnapshot) => {
      const careersData = querySnapshot.docs.map((doc) => {
        const data = doc.data();
        return {
          ...data,
          createdAt: data.createdAt?.toDate
            ? data.createdAt.toDate()
            : new Date(data.createdAt),
        } as Career;
      });

      const preparedCareers = careersData.map((career) => {
        if (!career.clubData || career.clubData.length === 0) {
          return career;
        }

        const rawClubData = career.clubData || [];
        const seenSeasons = new Set<string>();
        const uniqueClubData = rawClubData.filter((s) => {
          const key = s.id || `season-${s.seasonNumber}`;
          if (seenSeasons.has(key)) return false;
          seenSeasons.add(key);
          return true;
        });

        const cachedCareer = listCareersCache.get(career.id);
        const expectedUpdatedAt = career.updatedAt ?? "__no_updated_at__";
        const mergedClubData = uniqueClubData.map((season) => {
          const cachedSeason = seasonHydrationCache.get(
            getSeasonCacheKey(uid, career.id, season.id),
          );
          if (
            cachedSeason &&
            cachedSeason.careerUpdatedAt === expectedUpdatedAt
          ) {
            return cachedSeason.season;
          }
          if (
            cachedCareer &&
            (!cachedCareer.uid || cachedCareer.uid === uid) &&
            cachedCareer.updatedAt === expectedUpdatedAt
          ) {
            const fromCareerCache = cachedCareer.career.clubData?.find(
              (cs) => cs.id === season.id,
            );
            if (fromCareerCache && isSeasonObjectHydrated(fromCareerCache, false)) {
              return fromCareerCache;
            }
          }
          return season;
        });

        return {
          ...career,
          clubData: mergedClubData,
        };
      });

      callback(preparedCareers);
    },
    (error) => {
      console.error("Erro no listener de carreiras:", error);
      onError?.(error);
    },
  );
};

export const getCareerById = async (
  uid: string,
  careerId: string,
  onReadStoredSeasons?: (seasons: ClubData[]) => void,
  failOnHydrationError = false,
): Promise<Career> => {
  const careerRef = doc(db, `users/${uid}/careers/${careerId}`);
  const careerSnap = await getDoc(careerRef);

  if (!careerSnap.exists()) {
    throw Object.assign(new Error("Carreira não encontrada"), {
      code:
        careerSnap.metadata.fromCache || careerSnap.metadata.hasPendingWrites
          ? "career/unavailable"
          : "career/not-found",
    });
  }

  const rawData = careerSnap.data();
  const careerData = {
    ...rawData,
    createdAt: rawData.createdAt?.toDate
      ? rawData.createdAt.toDate()
      : new Date(rawData.createdAt),
  } as Career;

  // Preserve the persisted payload separately from the hydrated view for metadata writes.
  onReadStoredSeasons?.(careerData.clubData || []);

  if (careerData.updatedAt && !failOnHydrationError && hydratedCareerIds.has(careerId)) {
    const cached = listCareersCache.get(careerId);
    if (
      cached &&
      (!cached.uid || cached.uid === uid) &&
      cached.updatedAt === careerData.updatedAt
    ) {
      return cached.career;
    }
  }

  let hadHydrationError = false;
  if (careerData.clubData && careerData.clubData.length > 0) {
    const rawClubData = careerData.clubData || [];
    const seenSeasons = new Set<string>();
    const uniqueClubData = rawClubData.filter((s) => {
      const key = s.id || `season-${s.seasonNumber}`;
      if (seenSeasons.has(key)) return false;
      seenSeasons.add(key);
      return true;
    });

    careerData.clubData = await hydrateSeasonSubcollections(
      uid,
      careerId,
      uniqueClubData,
      failOnHydrationError,
      false,
      () => {
        hadHydrationError = true;
      },
    );
  }

  if (!failOnHydrationError && !hadHydrationError) {
    const cacheStamp = careerData.updatedAt ?? "__no_updated_at__";
    hydratedCareerIds.add(careerId);
    listCareersCache.set(careerId, {
      uid,
      updatedAt: cacheStamp,
      career: careerData,
    });
    for (const hydratedSeason of careerData.clubData || []) {
      if (hydratedSeason?.id && isSeasonObjectHydrated(hydratedSeason, false)) {
        seasonHydrationCache.set(getSeasonCacheKey(uid, careerId, hydratedSeason.id), {
          uid,
          careerUpdatedAt: cacheStamp,
          includeAcademy: Array.isArray(hydratedSeason.academyPlayers),
          season: hydratedSeason,
        });
      }
    }
  }

  return careerData;
};
