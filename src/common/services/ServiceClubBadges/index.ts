import { collection, getDocs } from "firebase/firestore";
import { Career } from "../../interfaces/Career";
import { Teams } from "../../interfaces/Teams";
import { auth, db } from "../Firebase";
import { invokeVercelApi } from "../VercelApiClient";
import { isSpecialUserUid } from "../Auth/specialUser";
import { FootballDataService } from "../FootballDataService";
import { isClubNameMatch } from "../../helpers/clubMatching";

export interface ClubCatalogItem {
  name: string;
  badge?: string;
  colors?: string[];
}

export function normalizeClubKey(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

function isValidColorsArray(colors: unknown): colors is string[] {
  return (
    Array.isArray(colors) &&
    colors.length >= 2 &&
    colors.every((c) => Boolean(c && typeof c === "string"))
  );
}

export function extractTeamFromCareers(
  careers: Career[],
  clubName: string,
): Teams | null {
  const target = normalizeClubKey(clubName);
  if (!target) return null;

  let bestMatch: Teams | null = null;

  for (const careerData of careers) {
    // 1. Verifica se o clube da própria carreira é o clube buscado
    if (
      careerData.clubName &&
      normalizeClubKey(careerData.clubName) === target
    ) {
      const colors = isValidColorsArray(careerData.colorsTeams)
        ? careerData.colorsTeams
        : undefined;

      const team: Teams = {
        name: careerData.clubName,
        badge: careerData.teamBadge || "",
        colors,
      };

      // Se possui badge e colors válidas, é o registro autoritativo da carreira do clube!
      if (team.badge && team.colors) {
        return team;
      }
      if (!bestMatch || (!bestMatch.colors && team.colors)) {
        bestMatch = team;
      }
    }

    // 2. Verifica season.teams
    if (careerData.clubData) {
      for (const season of careerData.clubData) {
        if (season.teams) {
          for (const t of season.teams) {
            if (t.name && normalizeClubKey(t.name) === target) {
              const colors = isValidColorsArray(t.colors) ? t.colors : undefined;
              const team: Teams = {
                name: t.name,
                badge: t.badge || "",
                colors,
                leagueName: t.leagueName,
              };

              if (team.badge && team.colors) {
                if (!bestMatch || !bestMatch.colors) {
                  bestMatch = team;
                }
              } else if (!bestMatch && (team.badge || team.colors)) {
                bestMatch = team;
              }
            }
          }
        }
      }
    }

    // 3. Verifica season.table (fallback apenas de badge caso não tenha achado ainda)
    if (!bestMatch && careerData.clubData) {
      for (const season of careerData.clubData) {
        if (season.table) {
          for (const row of season.table) {
            if (row.name && normalizeClubKey(row.name) === target && row.badge) {
              bestMatch = {
                name: row.name,
                badge: row.badge,
              };
              break;
            }
          }
        }
      }
    }
  }

  // 4. Se não encontrou por chave normalizada estrita, busca por correspondência flexível (ex: "Arsenal FC" vs "Arsenal")
  if (!bestMatch) {
    for (const careerData of careers) {
      if (
        careerData.clubName &&
        isClubNameMatch(careerData.clubName, clubName)
      ) {
        const colors = isValidColorsArray(careerData.colorsTeams)
          ? careerData.colorsTeams
          : undefined;
        const team: Teams = {
          name: careerData.clubName,
          badge: careerData.teamBadge || "",
          colors,
        };
        if (team.badge && team.colors) {
          return team;
        }
        if (!bestMatch || (!bestMatch.colors && team.colors)) {
          bestMatch = team;
        }
      }

      if (careerData.clubData) {
        for (const season of careerData.clubData) {
          if (season.teams) {
            for (const t of season.teams) {
              if (t.name && isClubNameMatch(t.name, clubName)) {
                const colors = isValidColorsArray(t.colors) ? t.colors : undefined;
                const team: Teams = {
                  name: t.name,
                  badge: t.badge || "",
                  colors,
                  leagueName: t.leagueName,
                };
                if (team.badge && team.colors) {
                  if (!bestMatch || !bestMatch.colors) {
                    bestMatch = team;
                  }
                } else if (!bestMatch && (team.badge || team.colors)) {
                  bestMatch = team;
                }
              }
            }
          }
        }
      }

      if (!bestMatch && careerData.clubData) {
        for (const season of careerData.clubData) {
          if (season.table) {
            for (const row of season.table) {
              if (row.name && isClubNameMatch(row.name, clubName) && row.badge) {
                bestMatch = {
                  name: row.name,
                  badge: row.badge,
                };
                break;
              }
            }
          }
        }
      }
    }
  }

  return bestMatch;
}

function collectClubsCatalogFromCareers(
  careers: Career[],
  catalogMap: Map<string, ClubCatalogItem>,
  isPriority = false,
): void {
  for (const careerData of careers) {
    if (careerData.clubName) {
      const key = normalizeClubKey(careerData.clubName);
      const existing = catalogMap.get(key);
      const colors = isValidColorsArray(careerData.colorsTeams)
        ? careerData.colorsTeams
        : undefined;
      const badge = careerData.teamBadge?.trim() || "";

      if (isPriority || !existing) {
        catalogMap.set(key, {
          name: careerData.clubName.trim(),
          badge: badge || existing?.badge || "",
          colors: colors || existing?.colors,
        });
      } else {
        if (!existing.badge && badge) existing.badge = badge;
        if (!existing.colors && colors) existing.colors = colors;
      }
    }

    if (careerData.clubData) {
      for (const season of careerData.clubData) {
        if (season.teams) {
          for (const t of season.teams) {
            if (t.name) {
              const key = normalizeClubKey(t.name);
              const existing = catalogMap.get(key);
              const colors = isValidColorsArray(t.colors) ? t.colors : undefined;
              const badge = t.badge?.trim() || "";

              if (isPriority || !existing) {
                catalogMap.set(key, {
                  name: t.name.trim(),
                  badge: badge || existing?.badge || "",
                  colors: colors || existing?.colors,
                });
              } else {
                if (!existing.badge && badge) existing.badge = badge;
                if (!existing.colors && colors) existing.colors = colors;
              }
            }
          }
        }
        if (season.table) {
          for (const row of season.table) {
            if (row.name && Boolean(row.badge?.trim())) {
              const key = normalizeClubKey(row.name);
              const existing = catalogMap.get(key);
              if (!existing) {
                catalogMap.set(key, {
                  name: row.name.trim(),
                  badge: row.badge.trim(),
                });
              } else if (!existing.badge) {
                existing.badge = row.badge.trim();
              }
            }
          }
        }
      }
    }
  }
}

export const ServiceClubBadges = (() => {
  const CACHE_TTL_MS = 5 * 60 * 1000;
  const userCareersCache = new Map<
    string,
    { careers: Career[]; cachedAt: number }
  >();
  const inFlightUserCareers = new Map<string, Promise<Career[]>>();
  let sharedCatalogCache: {
    clubs: Record<string, ClubCatalogItem>;
    cachedAt: number;
  } | null = null;
  let inFlightSharedCatalog: Promise<Record<string, ClubCatalogItem>> | null =
    null;
  let userCacheEpoch = 0;
  let specialCacheEpoch = 0;

  const findTeamInCatalog = (
    catalog: Record<string, ClubCatalogItem>,
    teamName: string,
  ): Teams | null => {
    const target = normalizeClubKey(teamName);
    if (!target) return null;

    const exact = catalog[target];
    if (exact) {
      return {
        name: exact.name,
        badge: exact.badge || "",
        colors: exact.colors,
      };
    }

    for (const item of Object.values(catalog)) {
      if (item.name && isClubNameMatch(item.name, teamName)) {
        return {
          name: item.name,
          badge: item.badge || "",
          colors: item.colors,
        };
      }
    }

    return null;
  };

  const fetchSharedCatalog = async (): Promise<
    Record<string, ClubCatalogItem>
  > => {
    if (
      sharedCatalogCache &&
      Date.now() - sharedCatalogCache.cachedAt < CACHE_TTL_MS
    ) {
      return sharedCatalogCache.clubs;
    }

    if (inFlightSharedCatalog) return inFlightSharedCatalog;

    const startEpoch = specialCacheEpoch;
    const promise = (async () => {
      const data = await invokeVercelApi<{
        clubs?: Record<string, ClubCatalogItem>;
      }>("/api/shared-club-catalog", {});
      const clubs = data?.clubs;
      if (!clubs || typeof clubs !== "object") {
        throw new Error("Resposta inválida do catálogo compartilhado");
      }
      if (startEpoch === specialCacheEpoch) {
        sharedCatalogCache = { clubs, cachedAt: Date.now() };
      }
      return clubs;
    })().finally(() => {
      if (inFlightSharedCatalog === promise) {
        inFlightSharedCatalog = null;
      }
    });

    inFlightSharedCatalog = promise;
    return promise;
  };

  const fetchCareersList = async (
    uid: string,
    cache: Map<string, { careers: Career[]; cachedAt: number }>,
    inFlight: Map<string, Promise<Career[]>>,
    getEpoch: () => number,
  ): Promise<Career[]> => {
    const cached = cache.get(uid);
    if (cached && Date.now() - cached.cachedAt < CACHE_TTL_MS) {
      return cached.careers;
    }

    const existingFlight = inFlight.get(uid);
    if (existingFlight) return existingFlight;

    const startEpoch = getEpoch();
    const promise = (async () => {
      const careersRef = collection(db, `users/${uid}/careers`);
      const snapshot = await getDocs(careersRef);
      const careers = snapshot.docs.map((d) => d.data() as Career);
      if (startEpoch === getEpoch()) {
        cache.set(uid, { careers, cachedAt: Date.now() });
      }
      return careers;
    })().finally(() => {
      if (inFlight.get(uid) === promise) {
        inFlight.delete(uid);
      }
    });

    inFlight.set(uid, promise);
    return promise;
  };

  return {
  invalidateUserCache: (uid?: string): void => {
    userCacheEpoch += 1;
    if (uid) {
      specialCacheEpoch += 1;
      userCareersCache.delete(uid);
      inFlightUserCareers.delete(uid);
      sharedCatalogCache = null;
      inFlightSharedCatalog = null;
    } else {
      userCareersCache.clear();
      inFlightUserCareers.clear();
    }
  },

  clearCache: (): void => {
    userCacheEpoch += 1;
    specialCacheEpoch += 1;
    userCareersCache.clear();
    inFlightUserCareers.clear();
    sharedCatalogCache = null;
    inFlightSharedCatalog = null;
  },

  findTeamAcrossUserCareers: async (
    teamName: string,
  ): Promise<Teams | null> => {
    const user = auth.currentUser;
    if (!user) throw new Error("Usuário não autenticado");

    const careers = await fetchCareersList(
      user.uid,
      userCareersCache,
      inFlightUserCareers,
      () => userCacheEpoch,
    );

    return extractTeamFromCareers(careers, teamName);
  },

  findTeamInSpecialUserCareers: async (
    _specialUserId: string,
    teamName: string,
  ): Promise<Teams | null> => {
    if (!teamName || !teamName.trim()) {
      return null;
    }

    const catalog = await fetchSharedCatalog();
    return findTeamInCatalog(catalog, teamName);
  },

  getAvailableClubsCatalog: async (): Promise<
    Record<string, ClubCatalogItem>
  > => {
    const catalogMap = new Map<string, ClubCatalogItem>();

    const currentUser = auth.currentUser;
    const isSpecialUser = isSpecialUserUid(currentUser?.uid);

    // 1. Carrega o catálogo compartilhado via Cloud Function (define a cor "Real" de referência e badges)
    if (currentUser && !isSpecialUser) {
      try {
        const sharedCatalog = await fetchSharedCatalog();
        for (const [key, item] of Object.entries(sharedCatalog)) {
          catalogMap.set(key, {
            name: item.name,
            badge: item.badge || "",
            colors: item.colors,
          });
        }
      } catch (err) {
        console.warn("Erro ao buscar catálogo compartilhado:", err);
      }
    }

    // 2. Carrega as carreiras do usuário atual (cores customizadas do usuário têm prioridade para ele)
    if (currentUser) {
      try {
        const careers = await fetchCareersList(
          currentUser.uid,
          userCareersCache,
          inFlightUserCareers,
          () => userCacheEpoch,
        );
        collectClubsCatalogFromCareers(careers, catalogMap, true);
      } catch (err) {
        console.warn("Erro ao buscar clubes do usuário:", err);
      }
    }

    const result: Record<string, ClubCatalogItem> = {};
    for (const [key, item] of catalogMap.entries()) {
      result[key] = item;
    }
    return result;
  },

  getAvailableClubsWithBadges: async (): Promise<string[]> => {
    const catalog = await ServiceClubBadges.getAvailableClubsCatalog();
    return Object.values(catalog)
      .filter((c) => Boolean(c.badge?.trim() || c.colors?.length))
      .map((c) => c.name)
      .sort((a, b) => a.localeCompare(b, "pt-BR"));
  },

  resolveClubBadge: async (clubName: string): Promise<string> => {
    if (!clubName || !clubName.trim()) {
      return "";
    }

    const currentUser = auth.currentUser;
    if (currentUser) {
      try {
        const fromUser =
          await ServiceClubBadges.findTeamAcrossUserCareers(clubName);
        if (fromUser && fromUser.badge && fromUser.badge.trim()) {
          return fromUser.badge;
        }
      } catch (err) {
        console.warn("Erro ao buscar escudo no histórico do usuário:", err);
      }
    }

    const isSpecialUser = isSpecialUserUid(currentUser?.uid);

    if (isSpecialUser) {
      const apiTeam = await FootballDataService.fetchTeamByClubName(clubName);
      return apiTeam?.badge || "";
    }

    if (currentUser) {
      try {
        const fromShared = await ServiceClubBadges.findTeamInSpecialUserCareers(
          "",
          clubName,
        );
        return fromShared?.badge || "";
      } catch (err) {
        console.warn("Erro ao buscar escudo no catálogo compartilhado:", err);
      }
    }

    return "";
  },

  resolveClubColors: async (clubName: string): Promise<string[] | null> => {
    if (!clubName || !clubName.trim()) {
      return null;
    }

    const currentUser = auth.currentUser;
    const isSpecialUser = isSpecialUserUid(currentUser?.uid);

    // 1. Busca no histórico do usuário atual
    let userTeam: Teams | null = null;
    if (currentUser) {
      try {
        userTeam = await ServiceClubBadges.findTeamAcrossUserCareers(clubName);
      } catch (err) {
        console.warn("Erro ao buscar clube no histórico do usuário:", err);
      }
    }

    // 2. Busca no catálogo compartilhado via Cloud Function (que define a cor "Real")
    let specialTeam: Teams | null = null;
    if (currentUser && !isSpecialUser) {
      try {
        specialTeam = await ServiceClubBadges.findTeamInSpecialUserCareers(
          "",
          clubName,
        );
      } catch (err) {
        console.warn("Erro ao buscar clube no catálogo compartilhado:", err);
      }
    }

    const specialColors =
      specialTeam?.colors && specialTeam.colors.length >= 2
        ? specialTeam.colors
        : null;

    const userColors =
      userTeam?.colors && userTeam.colors.length >= 2 ? userTeam.colors : null;

    // Se o usuário atual for o usuário especial:
    if (isSpecialUser) {
      return userColors;
    }

    // Se o usuário atual escolheu uma cor customizada para esse clube em suas carreiras:
    // "e se outros users escolherem outras cores fiquem apenas para o user especifico"
    if (userColors) {
      return userColors;
    }

    // Se não tiver cor customizada do usuário, usa a cor "Real" definida pelo usuário especial:
    if (specialColors) {
      return specialColors;
    }

    // Se o usuário especial ainda não definiu a cor "Real", mas foi a primeira seleção de cor do clube:
    return userColors || null;
  },
  };
})();
