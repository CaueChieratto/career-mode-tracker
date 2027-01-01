import * as functions from "firebase-functions/v1";
import { getFirestore } from "firebase-admin/firestore";

export interface SharedClubCatalogItem {
  name: string;
  badge?: string;
  colors?: string[];
}

export interface SharedClubCatalogResult {
  clubs: Record<string, SharedClubCatalogItem>;
}

export const SHARED_CATALOG_CACHE_TTL_MS = 5 * 60 * 1000;

let cachedCatalog: Record<string, SharedClubCatalogItem> | null = null;
let cachedAt = 0;
let inFlightCatalogRequest: Promise<
  Record<string, SharedClubCatalogItem>
> | null = null;

export function resetSharedClubCatalogCacheForTest(): void {
  cachedCatalog = null;
  cachedAt = 0;
  inFlightCatalogRequest = null;
}

export function normalizeSharedClubKey(name: string): string {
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
    colors.every((c) => typeof c === "string" && c.trim().length > 0)
  );
}

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

export function sanitizeSafeBadgeUrl(rawBadge: unknown): string {
  if (typeof rawBadge !== "string") return "";
  const trimmed = rawBadge.trim();
  if (!trimmed || hasControlChars(trimmed)) return "";
  if (trimmed.startsWith("//")) return "";

  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(trimmed);
  if (!schemeMatch) {
    // Rejeita caminhos com ":" antes da primeira "/", query ou fragmento (ex.: esquemas mascarados)
    const firstSegment = trimmed.split(/[/?#]/)[0] || "";
    return firstSegment.includes(":") ? "" : trimmed;
  }

  const scheme = schemeMatch[1].toLowerCase();
  if (scheme !== "https" && scheme !== "http") {
    return "";
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.username || parsed.password) {
      return "";
    }
    return trimmed;
  } catch {
    return "";
  }
}

function buildSanitizedItem(
  name: string,
  badge: string,
  colors?: string[],
): SharedClubCatalogItem {
  const item: SharedClubCatalogItem = {
    name: name.trim(),
  };
  const safeBadge = sanitizeSafeBadgeUrl(badge);
  item.badge = safeBadge;
  if (colors) {
    item.colors = colors.map((c) => c.trim());
  }
  return item;
}

export function extractSharedClubCatalogFromCareers(
  careers: unknown[],
): Record<string, SharedClubCatalogItem> {
  const catalogMap = new Map<string, SharedClubCatalogItem>();

  for (const rawCareer of careers) {
    if (!rawCareer || typeof rawCareer !== "object") continue;
    const careerData = rawCareer as Record<string, unknown>;

    if (typeof careerData.clubName === "string" && careerData.clubName.trim()) {
      const key = normalizeSharedClubKey(careerData.clubName);
      const existing = catalogMap.get(key);
      const colors = isValidColorsArray(careerData.colorsTeams)
        ? careerData.colorsTeams
        : undefined;
      const badge =
        typeof careerData.teamBadge === "string"
          ? careerData.teamBadge.trim()
          : "";

      catalogMap.set(
        key,
        buildSanitizedItem(
          careerData.clubName,
          badge || existing?.badge || "",
          colors || existing?.colors,
        ),
      );
    }

    if (Array.isArray(careerData.clubData)) {
      for (const rawSeason of careerData.clubData) {
        if (!rawSeason || typeof rawSeason !== "object") continue;
        const season = rawSeason as Record<string, unknown>;

        if (Array.isArray(season.teams)) {
          for (const rawTeam of season.teams) {
            if (!rawTeam || typeof rawTeam !== "object") continue;
            const team = rawTeam as Record<string, unknown>;
            if (typeof team.name === "string" && team.name.trim()) {
              const key = normalizeSharedClubKey(team.name);
              const existing = catalogMap.get(key);
              const colors = isValidColorsArray(team.colors)
                ? team.colors
                : undefined;
              const badge =
                typeof team.badge === "string" ? team.badge.trim() : "";

              catalogMap.set(
                key,
                buildSanitizedItem(
                  team.name,
                  badge || existing?.badge || "",
                  colors || existing?.colors,
                ),
              );
            }
          }
        }

        if (Array.isArray(season.table)) {
          for (const rawRow of season.table) {
            if (!rawRow || typeof rawRow !== "object") continue;
            const row = rawRow as Record<string, unknown>;
            const safeBadge = sanitizeSafeBadgeUrl(row.badge);
            if (typeof row.name === "string" && row.name.trim() && safeBadge) {
              const key = normalizeSharedClubKey(row.name);
              const existing = catalogMap.get(key);
              if (!existing) {
                catalogMap.set(key, buildSanitizedItem(row.name, safeBadge));
              } else if (!existing.badge) {
                existing.badge = safeBadge;
              }
            }
          }
        }
      }
    }
  }

  const result: Record<string, SharedClubCatalogItem> = {};
  for (const [key, item] of catalogMap.entries()) {
    result[key] = item;
  }
  return result;
}

async function defaultLoadCareers(uid: string): Promise<unknown[]> {
  const snapshot = await getFirestore()
    .collection("users")
    .doc(uid)
    .collection("careers")
    .get();
  return snapshot.docs.map((d) => d.data());
}

export async function fetchSharedClubCatalog(options: {
  specialUserId: string;
  loadCareers?: (uid: string) => Promise<unknown[]>;
  now?: () => number;
}): Promise<SharedClubCatalogResult> {
  const specialUserId = options.specialUserId.trim();
  if (!specialUserId) {
    functions.logger.error("Shared club catalog UID is not configured", {
      operation: "getSharedClubCatalog",
    });
    throw new functions.https.HttpsError(
      "failed-precondition",
      "Catálogo compartilhado não configurado.",
    );
  }

  const now = options.now ?? Date.now;
  const currentTime = now();

  if (
    cachedCatalog &&
    currentTime - cachedAt < SHARED_CATALOG_CACHE_TTL_MS
  ) {
    return { clubs: cachedCatalog };
  }

  if (inFlightCatalogRequest) {
    const clubs = await inFlightCatalogRequest;
    return { clubs };
  }

  const loader = options.loadCareers ?? defaultLoadCareers;

  inFlightCatalogRequest = (async () => {
    try {
      const careers = await loader(specialUserId);
      if (!Array.isArray(careers)) {
        functions.logger.error("Invalid careers payload in shared catalog", {
          operation: "getSharedClubCatalog",
        });
        throw new functions.https.HttpsError(
          "unavailable",
          "Catálogo compartilhado temporariamente indisponível.",
        );
      }

      const catalog = extractSharedClubCatalogFromCareers(careers);
      cachedCatalog = catalog;
      cachedAt = now();
      functions.logger.info("Refreshed shared club catalog cache", {
        operation: "getSharedClubCatalog",
        clubsCount: Object.keys(catalog).length,
      });
      return catalog;
    } catch (error) {
      if (error instanceof functions.https.HttpsError) {
        throw error;
      }
      functions.logger.error("Failed to load shared club catalog", {
        operation: "getSharedClubCatalog",
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
      throw new functions.https.HttpsError(
        "unavailable",
        "Catálogo compartilhado temporariamente indisponível.",
      );
    } finally {
      inFlightCatalogRequest = null;
    }
  })();

  const clubs = await inFlightCatalogRequest;
  return { clubs };
}
