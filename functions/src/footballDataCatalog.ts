import * as functions from "firebase-functions/v1";

export interface FootballDataTeamDTO {
  id: number;
  name: string;
  shortName: string | null;
  tla: string | null;
  crest: string | null;
}

export interface FootballDataCatalogResult {
  teams: FootballDataTeamDTO[];
}

export interface UpstreamResponseLike {
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}

export type UpstreamFetcher = (
  url: string,
  init: {
    method: "GET";
    headers: Record<string, string>;
    signal: AbortSignal;
  },
) => Promise<UpstreamResponseLike>;

export const FOOTBALL_DATA_TEAMS_URL =
  "https://api.football-data.org/v4/teams?limit=500";

export const FOOTBALL_DATA_CACHE_TTL_MS = 30 * 60 * 1000;
export const FOOTBALL_DATA_UPSTREAM_TIMEOUT_MS = 10_000;

let cachedTeams: FootballDataTeamDTO[] | null = null;
let cachedAt = 0;
let inFlightCatalogRequest: Promise<FootballDataTeamDTO[]> | null = null;

export function resetFootballDataCatalogCacheForTest(): void {
  cachedTeams = null;
  cachedAt = 0;
  inFlightCatalogRequest = null;
}

function resolveUpstreamUrl(): string {
  if (
    process.env.FUNCTIONS_EMULATOR === "true" &&
    process.env.FOOTBALL_DATA_UPSTREAM_URL
  ) {
    const candidate = process.env.FOOTBALL_DATA_UPSTREAM_URL.trim();
    if (
      candidate.startsWith("http://127.0.0.1:") ||
      candidate.startsWith("http://localhost:")
    ) {
      return candidate;
    }
  }
  return FOOTBALL_DATA_TEAMS_URL;
}

function normalizeTeamList(payload: unknown): FootballDataTeamDTO[] | null {
  if (!payload || typeof payload !== "object") {
    return null;
  }

  const rawTeams = (payload as { teams?: unknown }).teams;
  if (!Array.isArray(rawTeams) || rawTeams.length === 0) {
    return null;
  }

  const normalized: FootballDataTeamDTO[] = [];
  for (const item of rawTeams) {
    if (!item || typeof item !== "object") {
      return null;
    }
    const candidate = item as Record<string, unknown>;
    if (
      typeof candidate.id !== "number" ||
      !Number.isFinite(candidate.id) ||
      typeof candidate.name !== "string" ||
      candidate.name.trim() === ""
    ) {
      return null;
    }
    const crest =
      typeof candidate.crest === "string" &&
      /^https?:\/\//i.test(candidate.crest.trim())
        ? candidate.crest.trim()
        : null;
    normalized.push({
      id: candidate.id,
      name: candidate.name,
      shortName:
        typeof candidate.shortName === "string" ? candidate.shortName : null,
      tla: typeof candidate.tla === "string" ? candidate.tla : null,
      crest,
    });
  }

  return normalized;
}

export async function fetchFootballDataTeamsCatalog(options: {
  apiToken: string;
  fetcher?: UpstreamFetcher;
  now?: () => number;
  timeoutMs?: number;
}): Promise<FootballDataCatalogResult> {
  const now = options.now ?? Date.now;
  const currentTime = now();

  if (
    cachedTeams &&
    cachedTeams.length > 0 &&
    currentTime - cachedAt < FOOTBALL_DATA_CACHE_TTL_MS
  ) {
    return { teams: cachedTeams };
  }

  if (inFlightCatalogRequest) {
    const teams = await inFlightCatalogRequest;
    return { teams };
  }

  const trimmedToken = options.apiToken.trim();
  if (!trimmedToken) {
    functions.logger.error("Missing API token for football data catalog", {
      operation: "getFootballDataTeamsCatalog",
    });
    throw new functions.https.HttpsError(
      "unavailable",
      "Serviço de dados de clubes temporariamente indisponível.",
    );
  }

  const upstreamUrl = resolveUpstreamUrl();
  const fetcher: UpstreamFetcher =
    options.fetcher ??
    ((url, init) => fetch(url, init) as Promise<UpstreamResponseLike>);
  const timeoutMs = options.timeoutMs ?? FOOTBALL_DATA_UPSTREAM_TIMEOUT_MS;

  inFlightCatalogRequest = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetcher(upstreamUrl, {
        method: "GET",
        headers: {
          "X-Auth-Token": trimmedToken,
        },
        signal: controller.signal,
      });

      if (response.status === 429) {
        functions.logger.warn("Upstream football-data rate limit reached", {
          operation: "getFootballDataTeamsCatalog",
          status: 429,
        });
        throw new functions.https.HttpsError(
          "resource-exhausted",
          "Limite de requisições atingido. Tente novamente mais tarde.",
        );
      }

      if (!response.ok) {
        functions.logger.error("Upstream football-data request failed", {
          operation: "getFootballDataTeamsCatalog",
          status: response.status,
        });
        throw new functions.https.HttpsError(
          "unavailable",
          "Serviço de dados de clubes temporariamente indisponível.",
        );
      }

      let json: unknown;
      try {
        json = await response.json();
      } catch {
        functions.logger.error("Invalid JSON from football-data upstream", {
          operation: "getFootballDataTeamsCatalog",
        });
        throw new functions.https.HttpsError(
          "unavailable",
          "Serviço de dados de clubes temporariamente indisponível.",
        );
      }

      const teams = normalizeTeamList(json);
      if (!teams) {
        functions.logger.error("Invalid payload schema from football-data upstream", {
          operation: "getFootballDataTeamsCatalog",
        });
        throw new functions.https.HttpsError(
          "unavailable",
          "Serviço de dados de clubes temporariamente indisponível.",
        );
      }

      cachedTeams = teams;
      cachedAt = now();
      functions.logger.info("Refreshed football-data catalog cache", {
        operation: "getFootballDataTeamsCatalog",
        teamsCount: teams.length,
      });
      return teams;
    } catch (error) {
      if (error instanceof functions.https.HttpsError) {
        throw error;
      }
      functions.logger.error("Unexpected upstream error in football-data catalog", {
        operation: "getFootballDataTeamsCatalog",
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
      throw new functions.https.HttpsError(
        "unavailable",
        "Serviço de dados de clubes temporariamente indisponível.",
      );
    } finally {
      clearTimeout(timer);
      inFlightCatalogRequest = null;
    }
  })();

  const teams = await inFlightCatalogRequest;
  return { teams };
}

export async function handleGetFootballDataTeamsCatalogRequest(options: {
  auth?: { uid?: string } | null;
  specialUserId: string;
  apiToken: string;
  fetcher?: UpstreamFetcher;
  now?: () => number;
  timeoutMs?: number;
}): Promise<FootballDataCatalogResult> {
  const callerUid = options.auth?.uid?.trim();
  if (!callerUid) {
    throw new functions.https.HttpsError(
      "unauthenticated",
      "The function must be called while authenticated.",
    );
  }

  const expectedUid = options.specialUserId.trim();
  if (!expectedUid) {
    throw new functions.https.HttpsError(
      "failed-precondition",
      "Serviço de dados de clubes não configurado.",
    );
  }

  if (callerUid !== expectedUid) {
    throw new functions.https.HttpsError(
      "permission-denied",
      "Acesso não autorizado ao catálogo externo.",
    );
  }

  return fetchFootballDataTeamsCatalog({
    apiToken: options.apiToken,
    fetcher: options.fetcher,
    now: options.now,
    timeoutMs: options.timeoutMs,
  });
}
