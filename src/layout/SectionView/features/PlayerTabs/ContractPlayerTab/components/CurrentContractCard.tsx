import React from "react";
import { Career } from "../../../../../../common/interfaces/Career";
import { ClubData } from "../../../../../../common/interfaces/club/clubData";
import { Contract } from "../../../../../../common/interfaces/playersInfo/contract";
import { Players } from "../../../../../../common/interfaces/playersInfo/players";
import { TransferBonus } from "../../../../../../common/interfaces/playersInfo/transferTerms";
import {
  formatDisplayValue,
  getCurrencySymbol,
  parseValue,
} from "../../../../../../common/utils/FormatValue";
import { calculateFinancialProjection } from "../../InfoPlayerTab/helpers/calculateFinancialProjection";
import {
  formatPerOccurrenceUnitLabel,
  isPerOccurrencePerformanceBonus,
} from "../../../../../../common/helpers/performanceBonusHelper";
import Styles from "../ContractPlayerTab.module.css";

type CurrentContractCardProps = {
  player: Players;
  career: Career;
  activeSeason?: ClubData;
};

const CurrentContractCard: React.FC<CurrentContractCardProps> = ({
  player,
  career,
  activeSeason,
}) => {
  const symbol = getCurrencySymbol(career.currency);
  const contracts: Contract[] = player.fullContractHistory?.length
    ? player.fullContractHistory
    : player.contract || [];

  const latestContract = contracts[contracts.length - 1] || contracts[0];
  const contractDetails =
    player.contractDetails || latestContract?.contractDetails;

  const projection = calculateFinancialProjection(player, career, activeSeason);

  const rawDuration =
    player.contractTime ??
    latestContract?.contractTime ??
    contractDetails?.durationYears ??
    1;
  const contractYears = Math.max(1, Number(rawDuration) || 1);

  const rawSigningBonus =
    latestContract?.signingBonus ??
    contractDetails?.signingBonus ??
    0;
  const signingBonus =
    typeof rawSigningBonus === "number"
      ? rawSigningBonus
      : parseValue(String(rawSigningBonus)) || 0;

  const agentFee = contractDetails?.agentFee || 0;
  const releaseClause =
    Number(
      latestContract?.releaseClause ??
        contractDetails?.releaseClause ??
        latestContract?.contractClauses?.releaseClause,
    ) || 0;
  const wageAdjustment =
    contractDetails?.wageAdjustment ||
    latestContract?.contractClauses?.wageAdjustment;

  const bonuses: TransferBonus[] =
    latestContract?.bonuses || contractDetails?.performanceBonuses || [];
  const bonusTotal = bonuses.reduce(
    (sum, b) => sum + (Number(b.value) || 0),
    0,
  );

  const annualFixed = projection.weeklySalary * 52;
  const totalFixedWages = annualFixed * contractYears;
  const paidSeasonBonuses = Math.max(
    0,
    projection.averagePerSeason - Math.round(annualFixed),
  );

  const totalPotential = Math.max(projection.totalPotential, 1);
  const pctSalary = Math.round((totalFixedWages / totalPotential) * 100);
  const pctSigning = Math.round((signingBonus / totalPotential) * 100);
  const pctBonus = Math.max(0, 100 - pctSalary - pctSigning);

  const durationBadge = player.contractUntil
    ? `${contractYears} ${contractYears === 1 ? "ano" : "anos"} (${player.contractUntil})`
    : `${contractYears} ${contractYears === 1 ? "ano" : "anos"}`;

  const salaryDisplay =
    projection.weeklySalary > 0
      ? formatDisplayValue(projection.weeklySalary, symbol)
      : "—";

  const valueDisplay =
    projection.marketValue > 0
      ? formatDisplayValue(projection.marketValue, symbol)
      : "—";

  const isRenewalContract = Boolean(
    latestContract?.isRenewal || contractDetails?.isRenewal,
  );
  const athleteBonuses: TransferBonus[] =
    contractDetails?.performanceBonuses?.length
      ? contractDetails.performanceBonuses
      : (latestContract?.bonuses || []).filter(
          (b) =>
            b.bonusOrigin === "player" ||
            isRenewalContract ||
            !b.bonusOrigin,
        );

  const adaptiveClauses: { label: string; value: string }[] = [];
  if (releaseClause > 0) {
    adaptiveClauses.push({
      label: "Multa",
      value: formatDisplayValue(releaseClause, symbol),
    });
  }
  if (signingBonus > 0) {
    adaptiveClauses.push({
      label: "Luvas",
      value: formatDisplayValue(signingBonus, symbol),
    });
  }
  if (agentFee > 0) {
    adaptiveClauses.push({
      label: "Agência",
      value: formatDisplayValue(agentFee, symbol),
    });
  }

  const isWageDown = wageAdjustment?.direction === "Diminuir";
  const wageSign = isWageDown ? "-" : "+";
  const wageTargetText = [
    wageAdjustment?.targetObjective,
    wageAdjustment?.targetLeague,
  ]
    .filter(Boolean)
    .join(" • ");

  return (
    <section className={Styles.card} data-testid="current-contract-card">
      <div className={Styles.sectionHeader}>
        <h3 className={Styles.sectionTitle}>Projeção & Extrato do Vínculo</h3>
        <span className={Styles.badgeCount}>{durationBadge}</span>
      </div>

      {/* Barra de Composição do Potencial */}
      {projection.totalPotential > 0 && (
        <div
          className={Styles.compositionBox}
          data-testid="contract-composition-bar"
        >
          <span className={Styles.compositionTitle}>
            Composição do Potencial (
            {formatDisplayValue(projection.totalPotential, symbol)})
          </span>

          <div className={Styles.compositionBar}>
            {pctSalary > 0 && (
              <div
                className={Styles.barSalary}
                style={{ width: `${pctSalary}%` }}
                title="Salários"
              />
            )}
            {pctSigning > 0 && (
              <div
                className={Styles.barSigning}
                style={{ width: `${pctSigning}%` }}
                title="Luvas"
              />
            )}
            {pctBonus > 0 && (
              <div
                className={Styles.barBonus}
                style={{ width: `${pctBonus}%` }}
                title="Bônus"
              />
            )}
          </div>

          <div className={Styles.legendRow}>
            <span className={Styles.legendItem}>
              <span className={`${Styles.dot} ${Styles.dotBlue}`} />
              <span>Salários ({pctSalary}%)</span>
            </span>
            {signingBonus > 0 && (
              <span className={Styles.legendItem}>
                <span className={`${Styles.dot} ${Styles.dotGreen}`} />
                <span>Luvas ({pctSigning}%)</span>
              </span>
            )}
            {bonusTotal > 0 && (
              <span className={Styles.legendItem}>
                <span className={`${Styles.dot} ${Styles.dotAmber}`} />
                <span>Bônus ({pctBonus}%)</span>
              </span>
            )}
          </div>
        </div>
      )}

      {/* Projeção Financeira Detalhada e Explicada */}
      <div
        className={Styles.projectionList}
        data-testid="contract-detailed-projection"
      >
        <div className={Styles.projectionItem}>
          <div className={Styles.projectionTop}>
            <span className={Styles.projectionName}>
              <span className={`${Styles.dot} ${Styles.dotBlue}`} />
              <span>Média Anual</span>
            </span>
            <span className={Styles.projectionVal}>
              {formatDisplayValue(projection.averagePerSeason, symbol)}
            </span>
          </div>
          <span className={Styles.projectionDesc}>
            Salário anual ({formatDisplayValue(annualFixed, symbol)})
            {paidSeasonBonuses > 0
              ? ` + ${formatDisplayValue(paidSeasonBonuses, symbol)} de bônus liquidados na temporada`
              : " sem bônus liquidados na temporada"}
          </span>
        </div>

        <div className={Styles.projectionItem}>
          <div className={Styles.projectionTop}>
            <span className={Styles.projectionName}>
              <span className={`${Styles.dot} ${Styles.dotGreen}`} />
              <span>Garantido</span>
            </span>
            <span className={Styles.projectionVal}>
              {formatDisplayValue(projection.totalGuaranteed, symbol)}
            </span>
          </div>
          <span className={Styles.projectionDesc}>
            {contractYears} {contractYears === 1 ? "ano" : "anos"} de salários
            fixos ({formatDisplayValue(totalFixedWages, symbol)})
            {signingBonus > 0
              ? ` + ${formatDisplayValue(signingBonus, symbol)} de luvas`
              : ""}
          </span>
        </div>

        <div className={Styles.projectionItem}>
          <div className={Styles.projectionTop}>
            <span className={Styles.projectionName}>
              <span className={`${Styles.dot} ${Styles.dotAmber}`} />
              <span>Potencial Máximo</span>
            </span>
            <span className={Styles.projectionVal}>
              {formatDisplayValue(projection.totalPotential, symbol)}
            </span>
          </div>
          <span className={Styles.projectionDesc}>
            Garantido ({formatDisplayValue(projection.totalGuaranteed, symbol)})
            {bonusTotal > 0
              ? ` + ${formatDisplayValue(bonusTotal, symbol)} em metas de desempenho`
              : " (sem bônus adicionais registrados)"}
          </span>
        </div>
      </div>

      {/* Termos do Atleta: Salário/Valor + Cláusulas Adaptativas + Ajuste + Bônus por Metas */}
      <div className={Styles.clausesSection}>
        <div className={Styles.clausesTopGrid}>
          <div className={Styles.clauseTile}>
            <span className={Styles.clauseLabel}>Salário semanal</span>
            <span className={Styles.clauseValue}>{salaryDisplay}</span>
          </div>

          <div className={Styles.clauseTile}>
            <span className={Styles.clauseLabel}>Valor de mercado</span>
            <span className={Styles.clauseValue}>{valueDisplay}</span>
          </div>
        </div>

        {adaptiveClauses.length > 0 && (
          <div
            className={Styles.clausesAdaptiveGrid}
            style={{
              gridTemplateColumns: `repeat(${adaptiveClauses.length}, 1fr)`,
            }}
          >
            {adaptiveClauses.map((clause) => (
              <div key={clause.label} className={Styles.clauseTile}>
                <span className={Styles.clauseLabel}>{clause.label}</span>
                <span className={Styles.clauseValue}>{clause.value}</span>
              </div>
            ))}
          </div>
        )}

        {wageAdjustment?.enabled && (
          <div
            className={Styles.wageAdjustmentCard}
            data-testid="contract-wage-adjustment"
          >
            <div className={Styles.wageAdjustmentInfo}>
              <span className={Styles.wageAdjustmentHeader}>
                Ajuste salarial •{" "}
                <span className={Styles.wageAdjustmentStatus}>
                  {wageAdjustment.applied ? "Aplicado" : "Pendente"}
                </span>
              </span>
              {wageTargetText && (
                <span className={Styles.wageAdjustmentTarget}>
                  {wageTargetText}
                </span>
              )}
            </div>
            <span
              className={`${Styles.wageBadge} ${
                isWageDown ? Styles.wageBadgeDown : Styles.wageBadgeUp
              }`}
            >
              {wageSign}
              {wageAdjustment.percentage}%
            </span>
          </div>
        )}

        {athleteBonuses.length > 0 && (
          <div
            className={Styles.bonusesCard}
            data-testid="contract-athlete-bonuses"
          >
            <div className={Styles.bonusesHeader}>
              <span className={Styles.bonusesTitle}>Bônus por Metas</span>
              <span className={Styles.bonusesCount}>
                {athleteBonuses.length}{" "}
                {athleteBonuses.length === 1 ? "meta" : "metas"}
              </span>
            </div>
            <div className={Styles.bonusesList}>
              {athleteBonuses.map((bonus, idx) => {
                const isPaid =
                  bonus.status === "paid" ||
                  (bonus.status as string) === "Liquidado" ||
                  (bonus.status as string) === "Liquidada" ||
                  Boolean(bonus.paid);

                return (
                  <div
                    key={bonus.id || `${bonus.name}-${idx}`}
                    className={Styles.bonusRow}
                  >
                    <span className={Styles.bonusName}>{bonus.name}</span>
                    <div className={Styles.bonusRight}>
                      <span className={Styles.bonusValue}>
                        {formatDisplayValue(bonus.value || 0, symbol)}
                        {isPerOccurrencePerformanceBonus(bonus)
                          ? ` ${formatPerOccurrenceUnitLabel(bonus)}`
                          : ""}
                      </span>
                      <span
                        className={`${Styles.bonusStatusBadge} ${
                          isPerOccurrencePerformanceBonus(bonus) || isPaid
                            ? Styles.bonusPaid
                            : Styles.bonusPending
                        }`}
                      >
                        {isPerOccurrencePerformanceBonus(bonus)
                          ? "Ativo"
                          : isPaid
                            ? "Liquidado"
                            : "Pendente"}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </section>
  );
};

export default CurrentContractCard;
