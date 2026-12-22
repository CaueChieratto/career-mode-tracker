import { Career } from "../../../../../../common/interfaces/Career";
import { ClubData } from "../../../../../../common/interfaces/club/clubData";
import { Contract } from "../../../../../../common/interfaces/playersInfo/contract";
import { Players } from "../../../../../../common/interfaces/playersInfo/players";
import { TransferBonus } from "../../../../../../common/interfaces/playersInfo/transferTerms";
import { parseValue } from "../../../../../../common/utils/FormatValue";
import { calculatePlayerSeasonStats } from "../../../../../../common/services/ServiceFinance/clauseAutoEvaluator";
import {
  calculatePerOccurrenceBonusTotal,
  getEffectivePerformanceMetric,
  getPerformanceMetricProgress,
  isPerOccurrencePerformanceBonus,
} from "../../../../../../common/helpers/performanceBonusHelper";

export type FinancialProjectionResult = {
  weeklySalary: number;
  marketValue: number;
  sellValue: number;
  averagePerSeason: number;
  totalGuaranteed: number;
  totalPotential: number;
};

const getBonusEffectiveAmount = (
  b: TransferBonus,
  playerId: string,
  season?: ClubData,
  clubName?: string,
  sinceDate?: Contract["dataArrival"],
): number => {
  if (!isPerOccurrencePerformanceBonus(b)) {
    return Number(b.value) || 0;
  }
  if (b.paidAmount !== undefined) {
    return Number(b.paidAmount) || 0;
  }
  const metric = getEffectivePerformanceMetric(b);
  if (!metric) return Number(b.value) || 0;
  const stats = calculatePlayerSeasonStats(
    playerId,
    season?.matches || [],
    clubName,
    sinceDate,
  );
  const progress =
    b.currentMetricProgress ?? getPerformanceMetricProgress(metric, stats);
  if (progress > 0) {
    return calculatePerOccurrenceBonusTotal(b, progress);
  }
  if (
    b.paid ||
    b.status === "paid" ||
    (b.status as string) === "Liquidado" ||
    (b.status as string) === "Liquidada"
  ) {
    return Number(b.value) || 0;
  }
  return 0;
};

const getPaidBonusesForSeason = (
  bonuses: TransferBonus[] | undefined,
  playerId: string,
  season?: ClubData,
  clubName?: string,
  sinceDate?: Contract["dataArrival"],
): number => {
  if (!bonuses?.length) return 0;
  const seenBonusIds = new Set<string>();

  return bonuses.reduce((acc, b) => {
    const isPerOcc = isPerOccurrencePerformanceBonus(b);
    const isPaid =
      b.status === "paid" ||
      (b.status as string) === "Liquidado" ||
      (b.status as string) === "Liquidada" ||
      Boolean(b.paid);

    if (!isPaid && !isPerOcc) return acc;

    const bonusKey = b.id || `${b.name}_${b.value}`;
    if (seenBonusIds.has(bonusKey)) return acc;
    seenBonusIds.add(bonusKey);

    if (season) {
      if (b.paidSeasonId && b.paidSeasonId !== season.id) {
        return acc;
      }
      if (
        b.paidSeasonNumber !== undefined &&
        season.seasonNumber !== undefined &&
        b.paidSeasonNumber !== season.seasonNumber
      ) {
        return acc;
      }
    }

    return acc + getBonusEffectiveAmount(b, playerId, season, clubName, sinceDate);
  }, 0);
};

export const calculateFinancialProjection = (
  player: Players,
  career?: Career,
  season?: ClubData,
): FinancialProjectionResult => {
  const contracts: Contract[] =
    player.fullContractHistory?.length
      ? player.fullContractHistory
      : player.contract || [];

  const latestContract =
    contracts[contracts.length - 1] || contracts[0] || undefined;

  const activeSeason =
    season ||
    (career?.clubData?.length
      ? career.clubData[career.clubData.length - 1]
      : undefined);

  const rawSalary =
    player.salary ??
    latestContract?.salary ??
    latestContract?.contractDetails?.weeklyWage ??
    0;
  const weeklySalary =
    typeof rawSalary === "number"
      ? rawSalary
      : parseValue(String(rawSalary)) || 0;

  const marketValue = Number(player.playerValue) || 0;

  const rawDuration =
    player.contractTime ??
    latestContract?.contractTime ??
    latestContract?.contractDetails?.durationYears ??
    1;
  const contractYears = Math.max(1, Number(rawDuration) || 1);

  const rawSigningBonus =
    latestContract?.signingBonus ??
    player.contractDetails?.signingBonus ??
    latestContract?.contractDetails?.signingBonus ??
    0;
  const signingBonusValue =
    typeof rawSigningBonus === "number"
      ? rawSigningBonus
      : parseValue(String(rawSigningBonus)) || 0;

  const bonuses: TransferBonus[] =
    latestContract?.bonuses ||
    player.contractDetails?.performanceBonuses ||
    [];

  const renewalSinceDate =
    latestContract?.isRenewal || latestContract?.contractDetails?.isRenewal
      ? latestContract.dataArrival
      : undefined;

  const bonusTotal = bonuses.reduce(
    (sum, b) =>
      sum +
      getBonusEffectiveAmount(
        b,
        player.id,
        activeSeason,
        career?.clubName,
        renewalSinceDate,
      ),
    0,
  );
  const currentSeasonPaidBonuses = getPaidBonusesForSeason(
    bonuses,
    player.id,
    activeSeason,
    career?.clubName,
    renewalSinceDate,
  );

  const guaranteedWages = weeklySalary * 52 * contractYears;
  const totalGuaranteed = guaranteedWages + signingBonusValue;
  const totalPotential = totalGuaranteed + bonusTotal;
  const annualFixedSalary = weeklySalary * 52;
  const averagePerSeason = Math.round(
    annualFixedSalary + currentSeasonPaidBonuses,
  );

  const soldContract = [...contracts]
    .reverse()
    .find((c) => Number(c.sellValue) > 0);
  const sellValue = soldContract ? Number(soldContract.sellValue) || 0 : 0;

  return {
    weeklySalary,
    marketValue,
    sellValue,
    averagePerSeason,
    totalGuaranteed,
    totalPotential,
  };
};
