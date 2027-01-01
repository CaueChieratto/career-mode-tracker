import { Career } from "../interfaces/Career";
import { ClubData } from "../interfaces/club/clubData";
import { Match } from "../interfaces/Match";
import { getSeasonDateRange } from "./GetSeasonDateRange";
import { resolveSeasonDate } from "../services/ServicePlayers/helpers/resolveSeasonDate";
import { getValidDate, parseFullBrasilDate } from "./Date";

/**
 * Calcula a idade de um atleta com base em sua data de nascimento (DD/MM/AAAA)
 * e no marco temporal da carreira/temporada:
 * - Requer uma data de carreira válida (não utiliza o relógio do computador).
 * - A temporada inicia em 01/07 para calendários europeus ou 01/01 para os demais
 *   (respeitando a data de início da carreira quando posterior dentro da Temporada 1).
 * - Conforme partidas finalizadas são registradas, a data de corte avança até a data
 *   da última partida finalizada, permitindo que o atleta faça aniversário durante a temporada.
 */
export const calculatePlayerAge = (
  birthDate?: string | null,
  careerCreatedAt?: unknown,
  seasonNumber: number = 1,
  careerNation?: string | null,
  matches?: Match[] | null,
): number => {
  if (!birthDate || typeof birthDate !== "string") {
    return 0;
  }

  const trimmedBirthDate = birthDate.trim();
  const fullDateMatch = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(trimmedBirthDate);
  if (!fullDateMatch) return 0;

  const parsedBirthDate = parseFullBrasilDate(trimmedBirthDate);
  if (!parsedBirthDate) return 0;

  const day = Number(fullDateMatch[1]);
  const month = Number(fullDateMatch[2]);
  const birthYear = Number(fullDateMatch[3]);

  if (birthYear < 1900 || birthYear > 2100) {
    return 0;
  }

  const careerStartDate = getValidDate(careerCreatedAt);
  if (careerStartDate.getTime() === 0 || isNaN(careerStartDate.getTime())) {
    return 0;
  }

  const safeSeasonNumber =
    Number.isFinite(seasonNumber) && seasonNumber >= 1
      ? Math.floor(seasonNumber)
      : 1;

  const { startDate, endDate } = getSeasonDateRange(
    safeSeasonNumber,
    careerStartDate,
    careerNation || "ESP",
  );

  let referenceDate = new Date(startDate);
  if (
    safeSeasonNumber === 1 &&
    careerStartDate > referenceDate &&
    careerStartDate <= endDate
  ) {
    referenceDate = new Date(careerStartDate);
  }

  if (matches && matches.length > 0) {
    const finishedMatches = matches.filter(
      (m) =>
        m.status === "FINISHED" ||
        m.result === "V" ||
        m.result === "E" ||
        m.result === "D",
    );

    for (const match of finishedMatches) {
      if (!match.date) continue;
      const fullDateStr = resolveSeasonDate(match.date, startDate, endDate);
      const parsedMatchDate = parseFullBrasilDate(fullDateStr);
      if (parsedMatchDate && parsedMatchDate > referenceDate) {
        referenceDate = parsedMatchDate;
      }
    }
  }

  let age = referenceDate.getFullYear() - birthYear;
  const refMonth = referenceDate.getMonth(); // 0-11
  const refDay = referenceDate.getDate();

  const birthMonthZeroIndexed = month - 1; // 0-11
  if (
    refMonth < birthMonthZeroIndexed ||
    (refMonth === birthMonthZeroIndexed && refDay < day)
  ) {
    age--;
  }

  return Math.max(0, age);
};

export const resolvePlayerAge = (
  player?: { birthDate?: string | null; age?: number | null } | null,
  career?: Pick<Career, "createdAt" | "nation"> | null,
  season?: Pick<ClubData, "seasonNumber" | "matches"> | null,
): number => {
  const dynamicAge = player?.birthDate
    ? calculatePlayerAge(
        player.birthDate,
        career?.createdAt,
        season?.seasonNumber ?? 1,
        career?.nation,
        season?.matches,
      )
    : 0;

  if (dynamicAge > 0) return dynamicAge;
  const fallbackAge = Number(player?.age);
  return Number.isFinite(fallbackAge) && fallbackAge > 0 ? fallbackAge : 0;
};
