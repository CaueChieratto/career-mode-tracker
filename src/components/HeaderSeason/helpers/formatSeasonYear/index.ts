import { ClubData } from "../../../../common/interfaces/club/clubData";
import { getSeasonStartYear, isEuropeanSeason } from "../../../../common/utils/Date";

const formatFullSeasonYear = (
  createdAt: unknown,
  nation: string | undefined,
  seasonNumber: number,
): string => {
  const startYear = getSeasonStartYear(createdAt, seasonNumber);
  if (isEuropeanSeason(nation)) {
    const endYear = String(startYear + 1).slice(-2);
    return `${startYear}/${endYear}`;
  }
  return `${startYear}`;
};

/**
 * Formata o ano da temporada (ex.: "2026/27") ou o período completo da carreira/grupo
 * (ex.: "2023/24 – 2026/27") para exibição no HeaderSeason da Visão do Clube.
 */
export const formatSeasonHeaderYear = (
  createdAt: unknown,
  nation: string | undefined,
  seasonNumber?: number,
  clubData?: ClubData[],
): string => {
  if (seasonNumber !== undefined) {
    return formatFullSeasonYear(createdAt, nation, seasonNumber);
  }

  const seasonNumbers = (clubData ?? [])
    .map((s) => s.seasonNumber)
    .filter((n): n is number => typeof n === "number" && Number.isFinite(n))
    .sort((a, b) => a - b);

  if (seasonNumbers.length === 0) {
    return formatFullSeasonYear(createdAt, nation, 1);
  }

  const first = formatFullSeasonYear(createdAt, nation, seasonNumbers[0]);
  const last = formatFullSeasonYear(
    createdAt,
    nation,
    seasonNumbers[seasonNumbers.length - 1],
  );

  return first === last ? first : `${first} – ${last}`;
};
