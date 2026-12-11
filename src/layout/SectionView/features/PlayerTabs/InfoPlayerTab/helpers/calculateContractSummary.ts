import { Career } from "../../../../../../common/interfaces/Career";
import { ClubData } from "../../../../../../common/interfaces/club/clubData";
import { Contract } from "../../../../../../common/interfaces/playersInfo/contract";
import { Players } from "../../../../../../common/interfaces/playersInfo/players";
import {
  getSeasonStartYear,
  getValidDate,
  isEuropeanSeason,
  parseFullBrasilDate,
} from "../../../../../../common/utils/Date";
import {
  formatDisplayValue,
  getCurrencySymbol,
} from "../../../../../../common/utils/FormatValue";
import { getSeasonDateRange } from "../../../../../../common/utils/GetSeasonDateRange";
import { getContractInMonths } from "../../../ClubTabs/SquadTab/elements/SquadElements/Section/components/FooterSection_Player/utils/FormatContract";
import { getLatestFinishedMatch } from "../../../ClubTabs/SquadTab/elements/SquadElements/Section/components/FooterSection_Player/utils/getLatestFinishedMatch";

export type ContractCardSummary = {
  clubName: string;
  rightLabel: string;
  rightValue: string;
  joinedLabel: string;
  endsLabel: string;
  progressPct: number;
};

const SHORT_MONTHS_PT = [
  "jan.",
  "fev.",
  "mar.",
  "abr.",
  "mai.",
  "jun.",
  "jul.",
  "ago.",
  "set.",
  "out.",
  "nov.",
  "dez.",
];

const parseFlexibleDate = (value: unknown): Date | null => {
  if (!value) return null;
  if (typeof value === "string" && value.includes("/")) {
    const parsed = parseFullBrasilDate(value);
    return parsed && !Number.isNaN(parsed.getTime()) ? parsed : null;
  }
  const valid = getValidDate(value);
  return valid.getTime() === 0 || Number.isNaN(valid.getTime()) ? null : valid;
};

const formatMonthYear = (date: Date): string =>
  `${SHORT_MONTHS_PT[date.getMonth()]} ${date.getFullYear()}`;

const resolveEndDate = (
  player: Players,
  career: Career,
  referenceSeason: ClubData | undefined,
  joinedDate: Date,
  isEurope: boolean,
  isLoan: boolean,
  loanDuration?: number,
): Date => {
  const endMonthIndex = isEurope ? 5 : 11; // jun. or dez.

  if (isLoan && loanDuration && loanDuration > 0) {
    return new Date(
      joinedDate.getFullYear() + loanDuration,
      endMonthIndex,
      30,
    );
  }

  if (player.contractUntil) {
    const trimmed = player.contractUntil.trim();
    const parsedFull = parseFlexibleDate(trimmed);
    if (parsedFull) return parsedFull;

    const yearMatch = trimmed.match(/\b(20\d{2}|19\d{2})\b/);
    if (yearMatch) {
      return new Date(Number(yearMatch[1]), endMonthIndex, 30);
    }
  }

  const baseYear = referenceSeason
    ? getSeasonStartYear(career.createdAt, referenceSeason.seasonNumber) +
      (isEurope ? 1 : 0)
    : joinedDate.getFullYear();

  const totalContractMonths = getContractInMonths(
    Number(player.contractTime) || 1,
  );
  const durationYears = Math.max(1, Math.round(totalContractMonths / 12));
  return new Date(baseYear + Math.max(0, durationYears - 1), endMonthIndex, 30);
};

export const calculateContractSummary = (
  player: Players,
  career: Career,
  activeSeason?: ClubData,
): ContractCardSummary => {
  const symbol = getCurrencySymbol(career.currency);
  const isEurope = isEuropeanSeason(career.nation);

  const contracts: Contract[] =
    player.fullContractHistory?.length
      ? player.fullContractHistory
      : player.contract || [];

  const arrivalContract = contracts.find(
    (c) => !c.isRenewal && !c.contractDetails?.isRenewal && c.fromClub,
  );
  const latestContract = contracts[contracts.length - 1] || arrivalContract;

  const isLoan = Boolean(
    player.incomingLoan ||
      player.loan ||
      (arrivalContract?.isLoan && !arrivalContract?.fromLoanBuyOption),
  );

  const buyValue = Number(arrivalContract?.buyValue) || 0;

  let rightLabel = "Valor de mercado";
  let rightValue =
    player.playerValue && player.playerValue > 0
      ? formatDisplayValue(player.playerValue, symbol)
      : "—";

  if (isLoan) {
    rightLabel = "Valor pago";
    rightValue = "Empréstimo";
  } else if (buyValue > 0) {
    rightLabel = "Valor pago";
    rightValue = formatDisplayValue(buyValue, symbol);
  }

  const referenceSeason =
    activeSeason ||
    (career.clubData?.length
      ? career.clubData[career.clubData.length - 1]
      : undefined);

  const joinedDate =
    parseFlexibleDate(arrivalContract?.dataArrival) ||
    parseFlexibleDate(career.createdAt) ||
    new Date();

  const endsDate = resolveEndDate(
    player,
    career,
    referenceSeason,
    joinedDate,
    isEurope,
    isLoan,
    arrivalContract?.loanDuration ?? latestContract?.loanDuration,
  );

  let currentYear = joinedDate.getFullYear();
  let currentMonth = joinedDate.getMonth() + 1;

  const latestMatch = referenceSeason?.matches
    ? getLatestFinishedMatch(referenceSeason.matches)
    : null;

  if (latestMatch?.date && latestMatch.date.includes("/")) {
    const [, m, rawY] = latestMatch.date.split("/").map(Number);
    if (!Number.isNaN(m) && !Number.isNaN(rawY)) {
      currentMonth = m;
      currentYear = rawY < 100 ? 2000 + rawY : rawY;
    }
  } else if (referenceSeason) {
    const { startDate } = getSeasonDateRange(
      referenceSeason.seasonNumber,
      career.createdAt,
      career.nation,
    );
    currentYear = startDate.getFullYear();
    currentMonth = startDate.getMonth() + 1;
  }

  const seasonBaseMonth = isEurope ? 7 : 1;
  const seasonStartYear = referenceSeason
    ? getSeasonStartYear(career.createdAt, referenceSeason.seasonNumber)
    : currentYear;
  const seasonBaseIndex = seasonStartYear * 12 + seasonBaseMonth;

  const joinedIndex =
    joinedDate.getFullYear() * 12 + (joinedDate.getMonth() + 1);
  const currentIndex = currentYear * 12 + currentMonth;
  const endsIndex = endsDate.getFullYear() * 12 + (endsDate.getMonth() + 1);

  const seasonContractMonths = getContractInMonths(
    Number(
      isLoan
        ? (arrivalContract?.loanDuration ??
            latestContract?.loanDuration ??
            player.contractTime ??
            1)
        : (player.contractTime ?? 1),
    ),
  );

  const diffInSeason = Math.max(
    0,
    currentIndex - Math.max(seasonBaseIndex, joinedIndex),
  );
  const remainingMonths = Math.max(0, seasonContractMonths - diffInSeason);
  const totalMonths = Math.max(
    seasonContractMonths,
    endsIndex - joinedIndex,
    1,
  );
  const elapsedMonths = Math.max(0, totalMonths - remainingMonths);

  let progressPct = Math.max(
    0,
    Math.min(100, Math.round((elapsedMonths / totalMonths) * 100)),
  );
  if (elapsedMonths > 0 && progressPct < 4) {
    progressPct = 4;
  }

  return {
    clubName: career.clubName || "Clube",
    rightLabel,
    rightValue,
    joinedLabel: formatMonthYear(joinedDate),
    endsLabel: formatMonthYear(endsDate),
    progressPct,
  };
};
