import { useMemo } from "react";
import { Career } from "../../../../../../common/interfaces/Career";
import { Players } from "../../../../../../common/interfaces/playersInfo/players";
import { Contract } from "../../../../../../common/interfaces/playersInfo/contract";
import {
  brasilDatePlaceholder,
  getSeasonStartYear,
  getValidDate,
  isEuropeanSeason,
  parseFullBrasilDate,
} from "../../../../../../common/utils/Date";
import { calculatePlayerAge } from "../../../../../../common/utils/calculatePlayerAge";
import { findPlayerInList } from "../../../../../../common/utils/playerIdentity";

export type ContractTimelineEventType =
  | "arrival"
  | "loan_in"
  | "loan_return"
  | "promotion"
  | "free_arrival"
  | "renewal"
  | "exit"
  | "loan_out"
  | "retirement"
  | "contract_end";

export type ContractTimelineEvent = {
  id: string;
  type: ContractTimelineEventType;
  title: string;
  club?: string;
  clubLabel?: string;
  valueDisplay?: string | number;
  valueLabel?: string;
  numericValue?: number;
  dateTimestamp: number;
  dateFormatted: string;
  age?: number;
  isPositive?: boolean;
  isNeutral?: boolean;
  previousSalary?: number;
  newSalary?: number;
  previousContractTime?: number;
  newContractTime?: number;
  previousContractUntil?: string;
  newContractUntil?: string;
  signingBonus?: number;
  releaseClause?: number;
  squadRole?: string;
  loanDuration?: number;
  buyOptionValue?: number;
};

const parseEventDate = (dateValue: unknown): Date | null => {
  if (!dateValue) return null;
  if (typeof dateValue === "string" && dateValue.includes("/")) {
    const parsed = parseFullBrasilDate(dateValue);
    return parsed && !Number.isNaN(parsed.getTime()) ? parsed : null;
  }
  const valid = getValidDate(dateValue);
  return valid.getTime() === 0 || Number.isNaN(valid.getTime()) ? null : valid;
};

const getSeasonYear = (date: Date, isEurope: boolean): number => {
  const year = date.getFullYear();
  const month = date.getMonth();
  return isEurope && month <= 5 ? year - 1 : year;
};

const buildContractFingerprint = (c: Contract): string => {
  const arrivalDate = parseEventDate(c.dataArrival)?.getTime() || 0;
  const exitDate = parseEventDate(c.dataExit)?.getTime() || 0;
  const isRenewal = Boolean(c.isRenewal || c.contractDetails?.isRenewal);
  return [
    isRenewal ? "R" : "T",
    c.fromClub || "",
    c.leftClub || "",
    c.buyValue ?? "",
    c.sellValue ?? "",
    arrivalDate,
    exitDate,
    c.salary ?? "",
    c.contractTime ?? "",
    c.isLoan ? "L" : "",
  ].join("|");
};

export const useContractHistory = (player?: Players, career?: Career) => {
  return useMemo(() => {
    if (!player) {
      return {
        events: [] as ContractTimelineEvent[],
        totalSpent: 0,
        totalReceived: 0,
        renewalCount: 0,
      };
    }

    const isEurope = career ? isEuropeanSeason(career.nation) : true;

    const getAgeAtDate = (date: Date | null): number | undefined => {
      if (!date || !career) return player.age;
      const txYear = getSeasonYear(date, isEurope);
      const season = career.clubData?.find(
        (s) => getSeasonStartYear(career.createdAt, s.seasonNumber) === txYear,
      );
      if (season) {
        const playerInSeason = findPlayerInList(season.players, player);
        const target = playerInSeason || player;
        if (target?.birthDate) {
          const dynamicAge = calculatePlayerAge(
            target.birthDate,
            career.createdAt,
            season.seasonNumber,
            career.nation,
            season.matches,
          );
          if (dynamicAge > 0) return dynamicAge;
        }
        return playerInSeason ? playerInSeason.age : player.age;
      }
      return player.age;
    };

    const collectedContracts: Contract[] = [];
    const seenFingerprints = new Set<string>();

    const addContract = (c: Contract) => {
      const fp = buildContractFingerprint(c);
      if (!seenFingerprints.has(fp)) {
        seenFingerprints.add(fp);
        collectedContracts.push(c);
      }
    };

    (player.fullContractHistory || []).forEach(addContract);
    (player.contract || []).forEach(addContract);

    if (career?.clubData?.length) {
      career.clubData.forEach((s) => {
        const match = findPlayerInList(s.players || [], player);
        if (match) {
          (match.fullContractHistory || []).forEach(addContract);
          (match.contract || []).forEach(addContract);
        }
      });
    }

    const events: ContractTimelineEvent[] = [];
    let totalSpent = 0;
    let totalReceived = 0;
    let renewalCount = 0;

    collectedContracts.forEach((c, idx) => {
      const isRenewal = Boolean(c.isRenewal || c.contractDetails?.isRenewal);

      if (isRenewal) {
        renewalCount += 1;
        const parsedDate = parseEventDate(c.dataArrival);
        const newSalary = Number(c.salary ?? c.contractDetails?.weeklyWage) || 0;
        const prevSalary = Number(c.previousSalary) || 0;
        const newDuration =
          c.contractTime ?? c.contractDetails?.durationYears ?? undefined;
        const prevDuration = c.previousContractTime;
        const signingBonus =
          Number(c.signingBonus ?? c.contractDetails?.signingBonus) || 0;
        const releaseClause =
          Number(
            c.releaseClause ??
              c.contractDetails?.releaseClause ??
              c.contractClauses?.releaseClause,
          ) || 0;

        events.push({
          id: `renewal-${idx}-${parsedDate?.getTime() || idx}`,
          type: "renewal",
          title: "Renovação de Contrato",
          club: c.fromClub || career?.clubName || undefined,
          clubLabel: "Clube",
          dateTimestamp: parsedDate?.getTime() || 0,
          dateFormatted: parsedDate ? brasilDatePlaceholder(parsedDate) : "—",
          age: getAgeAtDate(parsedDate),
          isNeutral: true,
          previousSalary: prevSalary > 0 ? prevSalary : undefined,
          newSalary: newSalary > 0 ? newSalary : undefined,
          previousContractTime: prevDuration,
          newContractTime: newDuration,
          previousContractUntil: c.previousContractUntil,
          newContractUntil: c.contractUntil,
          signingBonus: signingBonus > 0 ? signingBonus : undefined,
          releaseClause: releaseClause > 0 ? releaseClause : undefined,
          squadRole: c.contractDetails?.squadRole,
        });
        return;
      }

      if (c.fromClub) {
        const parsedArrival = parseEventDate(c.dataArrival);
        const numericBuy = Number(c.buyValue) || 0;
        if (numericBuy > 0) totalSpent += numericBuy;

        let type: ContractTimelineEventType = "arrival";
        let title = "Contratação";
        let valueLabel = "Valor da compra";
        let valueDisplay: string | number = numericBuy;

        if (numericBuy > 0) {
          type = c.fromLoanBuyOption ? "arrival" : "arrival";
          title = c.fromLoanBuyOption
            ? "Compra Definitiva (Opção)"
            : "Compra do Jogador";
          valueLabel = "Valor pago";
          valueDisplay = numericBuy;
        } else if (c.isLoan) {
          type = "loan_in";
          title = "Empréstimo (Chegada)";
          valueLabel = "Modalidade";
          valueDisplay = "Empréstimo";
        } else if (c.fromClub === "Passes Livres") {
          type = "free_arrival";
          title = "Chegada sem Custos";
          valueLabel = "Modalidade";
          valueDisplay = "Passe Livre";
        } else if (c.fromClub === "Base") {
          type = "promotion";
          title = "Promovido da Base";
          valueLabel = "Origem";
          valueDisplay = "Categorias de Base";
        } else {
          type = "loan_return";
          title = "Retorno de Empréstimo";
          valueLabel = "Modalidade";
          valueDisplay = "Fim do Empréstimo";
        }

        events.push({
          id: `arrival-${idx}-${parsedArrival?.getTime() || idx}`,
          type,
          title,
          club: c.fromClub,
          clubLabel: "Origem",
          valueDisplay,
          valueLabel,
          numericValue: numericBuy,
          dateTimestamp: parsedArrival?.getTime() || 0,
          dateFormatted: parsedArrival
            ? brasilDatePlaceholder(parsedArrival)
            : "—",
          age: getAgeAtDate(parsedArrival),
          isPositive: false,
          loanDuration: c.loanDuration,
          buyOptionValue: c.buyOptionValue,
          squadRole: c.contractDetails?.squadRole,
        });
      }

      if (c.leftClub) {
        const parsedExit = parseEventDate(c.dataExit);
        const numericSell = Number(c.sellValue) || 0;
        if (numericSell > 0) totalReceived += numericSell;

        let type: ContractTimelineEventType = "exit";
        let title = "Saída do Clube";
        let valueLabel = "Valor da venda";
        let valueDisplay: string | number = numericSell;

        if (numericSell > 0) {
          type = "exit";
          title = "Venda do Jogador";
          valueLabel = "Valor recebido";
          valueDisplay = numericSell;
        } else if (c.isLoan) {
          type = "loan_out";
          title = c.fromClub ? "Fim do Empréstimo" : "Empréstimo (Saída)";
          valueLabel = "Modalidade";
          valueDisplay = c.fromClub ? "Fim do Empréstimo" : "Empréstimo";
        } else if (
          c.leftClub === "Aposentou" ||
          c.leftClub === "Aposentadoria"
        ) {
          type = "retirement";
          title = "Aposentadoria";
          valueLabel = "Situação";
          valueDisplay = "Aposentou-se";
        } else if (
          c.leftClub === "Passes Livres" ||
          c.leftClub === "Fim de Contrato"
        ) {
          type = "contract_end";
          title = "Fim de Contrato";
          valueLabel = "Modalidade";
          valueDisplay = "Sem Custos";
        } else {
          type = "exit";
          title = "Saída sem Custos";
          valueLabel = "Modalidade";
          valueDisplay = "Custo Zero";
        }

        events.push({
          id: `exit-${idx}-${parsedExit?.getTime() || idx}`,
          type,
          title,
          club: c.leftClub,
          clubLabel: "Destino",
          valueDisplay,
          valueLabel,
          numericValue: numericSell,
          dateTimestamp: parsedExit?.getTime() || 0,
          dateFormatted: parsedExit ? brasilDatePlaceholder(parsedExit) : "—",
          age: getAgeAtDate(parsedExit),
          isPositive: numericSell > 0,
          loanDuration: c.loanDuration,
          buyOptionValue: c.buyOptionValue,
        });
      }
    });

    events.sort((a, b) => b.dateTimestamp - a.dateTimestamp);

    return {
      events,
      totalSpent,
      totalReceived,
      renewalCount,
    };
  }, [player, career]);
};
