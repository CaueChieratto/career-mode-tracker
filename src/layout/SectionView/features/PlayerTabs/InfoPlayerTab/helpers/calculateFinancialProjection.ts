import { Career } from "../../../../../../common/interfaces/Career";
import { ClubData } from "../../../../../../common/interfaces/club/clubData";
import { Contract } from "../../../../../../common/interfaces/playersInfo/contract";
import { Players } from "../../../../../../common/interfaces/playersInfo/players";
import { TransferBonus } from "../../../../../../common/interfaces/playersInfo/transferTerms";
import { parseValue } from "../../../../../../common/utils/FormatValue";

export type FinancialProjectionResult = {
  weeklySalary: number;
  marketValue: number;
  sellValue: number;
  averagePerSeason: number;
  totalGuaranteed: number;
  totalPotential: number;
};

const getPaidBonusesForSeason = (
  bonuses: TransferBonus[] | undefined,
  season?: ClubData,
): number => {
  if (!bonuses?.length) return 0;
  const seenBonusIds = new Set<string>();

  return bonuses.reduce((acc, b) => {
    const isPaid =
      b.status === "paid" ||
      (b.status as string) === "Liquidado" ||
      (b.status as string) === "Liquidada" ||
      Boolean(b.paid);

    if (!isPaid) return acc;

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

    return acc + (b.value || 0);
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

  const bonusTotal = bonuses.reduce((sum, b) => sum + (Number(b.value) || 0), 0);
  const currentSeasonPaidBonuses = getPaidBonusesForSeason(
    bonuses,
    activeSeason,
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
