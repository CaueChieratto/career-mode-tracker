export interface FootballDataClubResult {
  id: string;
  name: string;
  shortName: string | null;
  badge: string | null;
}

interface FootballDataTeam {
  id: number;
  name: string;
  shortName?: string | null;
  tla?: string | null;
  crest?: string | null;
}

interface FootballDataResponse {
  count: number;
  teams: FootballDataTeam[];
}

const TEAMS_CACHE_STORAGE_KEY = "football_data_teams_cache_v1";
const TEAMS_CACHE_TTL_MS = 1000 * 60 * 30; // 30 minutos

let cachedTeamsList: FootballDataTeam[] | null = null;
let cachedTeamsAt = 0;
let inFlightTeamsRequest: Promise<FootballDataTeam[] | null> | null = null;

export function clearFootballDataCache(): void {
  cachedTeamsList = null;
  cachedTeamsAt = 0;
  inFlightTeamsRequest = null;
  try {
    if (typeof sessionStorage !== "undefined") {
      sessionStorage.removeItem(TEAMS_CACHE_STORAGE_KEY);
    }
  } catch {
    // Ignora falha de acesso ao sessionStorage
  }
}

function readCachedTeamsFromSession(): FootballDataTeam[] | null {
  try {
    if (typeof sessionStorage === "undefined") return null;
    const raw = sessionStorage.getItem(TEAMS_CACHE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      timestamp?: number;
      teams?: FootballDataTeam[];
    };
    if (
      parsed &&
      Array.isArray(parsed.teams) &&
      typeof parsed.timestamp === "number" &&
      Date.now() - parsed.timestamp < TEAMS_CACHE_TTL_MS
    ) {
      return parsed.teams;
    }
  } catch {
    // Ignora JSON inválido ou bloqueio de storage
  }
  return null;
}

function saveCachedTeamsToSession(teams: FootballDataTeam[]): void {
  try {
    if (typeof sessionStorage === "undefined") return;
    sessionStorage.setItem(
      TEAMS_CACHE_STORAGE_KEY,
      JSON.stringify({ timestamp: Date.now(), teams }),
    );
  } catch {
    // Ignora cota excedida ou bloqueio de storage
  }
}

async function getTeamsCatalog(apiToken: string): Promise<FootballDataTeam[] | null> {
  if (
    cachedTeamsList &&
    cachedTeamsList.length > 0 &&
    Date.now() - cachedTeamsAt < TEAMS_CACHE_TTL_MS
  ) {
    return cachedTeamsList;
  }

  const fromSession = readCachedTeamsFromSession();
  if (fromSession && fromSession.length > 0) {
    cachedTeamsList = fromSession;
    cachedTeamsAt = Date.now();
    return fromSession;
  }

  if (inFlightTeamsRequest) {
    return inFlightTeamsRequest;
  }

  const url = `/api/football-data/teams?limit=500`;

  inFlightTeamsRequest = (async () => {
    try {
      const res = await fetch(url, {
        method: "GET",
        headers: {
          "X-Auth-Token": apiToken,
        },
      });

      if (res.status === 429) {
        console.warn("Limite da API football-data atingido (429)");
        return null;
      }

      if (!res.ok) {
        console.warn(`Erro na API football-data (Status: ${res.status})`);
        return null;
      }

      const json = (await res.json()) as FootballDataResponse;
      const teams: FootballDataTeam[] = json.teams;

      if (!teams || teams.length === 0) return null;

      cachedTeamsList = teams;
      cachedTeamsAt = Date.now();
      saveCachedTeamsToSession(teams);
      return teams;
    } finally {
      inFlightTeamsRequest = null;
    }
  })();

  return inFlightTeamsRequest;
}

function normalizeText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

function sanitizeTeamName(name: string): string {
  return normalizeText(name)
    .replace(/^(fc|ac|sc|cd|ca|cf|club)\s+/, "")
    .trim();
}

export async function fetchTeamByClubName(
  club: string,
): Promise<FootballDataClubResult | null> {
  if (!club || !club.trim()) return null;

  const apiToken = import.meta.env.VITE_FOOTBALL_DATA_API_TOKEN;
  if (!apiToken) {
    console.warn("VITE_FOOTBALL_DATA_API_TOKEN não definido no .env");
    return null;
  }

  try {
    const teams = await getTeamsCatalog(apiToken);

    if (!teams || teams.length === 0) return null;

    const clubNormalized = sanitizeTeamName(club);

    const scoredTeams = teams.map((t) => {
      const teamName = sanitizeTeamName(t.name || "");
      const shortName = sanitizeTeamName(t.shortName || "");
      const tla = sanitizeTeamName(t.tla || "");

      let score = 0;

      if (teamName === clubNormalized) {
        score = 100;
      } else if (teamName.startsWith(clubNormalized)) {
        score = 90;
      } else if (shortName === clubNormalized) {
        score = 70;
      } else if (tla === clubNormalized) {
        score = 60;
      } else if (teamName.includes(clubNormalized)) {
        score = 50;
      } else if (shortName.includes(clubNormalized)) {
        score = 30;
      }

      return {
        team: t,
        score,
      };
    });

    const bestMatch = [...scoredTeams].sort((a, b) => {
      if (b.score !== a.score) {
        return b.score - a.score;
      }

      return (a.team.name || "").length - (b.team.name || "").length;
    })[0];

    if (!bestMatch || bestMatch.score <= 0) {
      return null;
    }

    return {
      id: String(bestMatch.team.id),
      name: bestMatch.team.name,
      shortName: bestMatch.team.shortName || bestMatch.team.tla || null,
      badge: bestMatch.team.crest || null,
    };
  } catch (error) {
    console.error("Erro na busca do time:", error);
    return null;
  }
}

export const FootballDataService = {
  fetchTeamByClubName,
  clearCache: clearFootballDataCache,
};

