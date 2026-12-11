import React from "react";
import {
  formatDisplayValue,
  getCurrencySymbol,
} from "../../../../../../common/utils/FormatValue";
import {
  ContractTimelineEvent,
  ContractTimelineEventType,
} from "../hooks/useContractHistory";
import Styles from "../ContractPlayerTab.module.css";

type TransferTimelineCardProps = {
  events: ContractTimelineEvent[];
  currency?: string;
};

const getDotClass = (type: ContractTimelineEventType): string => {
  switch (type) {
    case "renewal":
      return Styles.dotRenewal;
    case "exit":
      return Styles.dotExit;
    case "loan_in":
    case "loan_out":
    case "loan_return":
      return Styles.dotLoan;
    case "retirement":
    case "contract_end":
      return Styles.dotNeutral;
    case "arrival":
    case "promotion":
    case "free_arrival":
    default:
      return Styles.dotArrival;
  }
};

const TransferTimelineCard: React.FC<TransferTimelineCardProps> = ({
  events,
  currency,
}) => {
  const symbol = getCurrencySymbol(currency);

  return (
    <section className={Styles.card} data-testid="transfer-timeline-card">
      <div className={Styles.sectionHeader}>
        <h3 className={Styles.sectionTitle}>Histórico Completo</h3>
        <span className={Styles.badgeCount}>{events.length}</span>
      </div>

      {events.length === 0 ? (
        <div className={Styles.emptyState}>
          Nenhum registro de transferência ou renovação encontrado para este
          jogador.
        </div>
      ) : (
        <div className={Styles.timeline}>
          {events.map((event, index) => {
            const dotClass = getDotClass(event.type);
            const isLast = index === events.length - 1;

            const primaryParts: string[] = [];
            const extraParts: string[] = [];

            if (event.type === "renewal") {
              if (event.newSalary !== undefined) {
                const salaryStr = event.previousSalary
                  ? `${formatDisplayValue(event.previousSalary, symbol)} → ${formatDisplayValue(event.newSalary, symbol)}`
                  : formatDisplayValue(event.newSalary, symbol);
                primaryParts.push(salaryStr);
              }
              if (
                event.newContractUntil ||
                event.newContractTime !== undefined
              ) {
                const contractStr = event.newContractUntil
                  ? event.previousContractUntil
                    ? `${event.previousContractUntil} → ${event.newContractUntil}`
                    : event.newContractUntil
                  : event.previousContractTime
                    ? `${event.previousContractTime} → ${event.newContractTime} anos`
                    : `${event.newContractTime} ${event.newContractTime === 1 ? "ano" : "anos"}`;
                primaryParts.push(contractStr);
              }
              if (event.signingBonus !== undefined) {
                extraParts.push(
                  `Luvas: ${formatDisplayValue(event.signingBonus, symbol)}`,
                );
              }
              if (event.releaseClause !== undefined) {
                extraParts.push(
                  `Multa: ${formatDisplayValue(event.releaseClause, symbol)}`,
                );
              }
              if (event.age !== undefined) {
                extraParts.push(`${event.age} anos`);
              }
            } else {
              if (event.club) {
                primaryParts.push(event.club);
              }
              if (event.valueDisplay !== undefined) {
                const valStr =
                  typeof event.valueDisplay === "number"
                    ? formatDisplayValue(event.valueDisplay, symbol)
                    : event.valueDisplay;
                primaryParts.push(valStr);
              }
              if (event.age !== undefined) {
                extraParts.push(`${event.age} anos`);
              }
              if (event.loanDuration !== undefined && event.loanDuration > 0) {
                extraParts.push(
                  `Duração: ${event.loanDuration} ${event.loanDuration === 1 ? "ano" : "anos"}`,
                );
              }
              if (
                event.buyOptionValue !== undefined &&
                event.buyOptionValue > 0
              ) {
                extraParts.push(
                  `Opção de compra: ${formatDisplayValue(event.buyOptionValue, symbol)}`,
                );
              }
            }

            return (
              <div key={event.id} className={Styles.timelineItem}>
                <div className={Styles.timelineMarkerCol}>
                  <div className={`${Styles.timelineDot} ${dotClass}`} />
                  {!isLast && <div className={Styles.timelineLine} />}
                </div>

                <div className={Styles.timelineContent}>
                  <div className={Styles.eventHeader}>
                    <h4 className={Styles.eventTitle}>{event.title}</h4>
                    <span className={Styles.eventDate}>
                      {event.dateFormatted}
                    </span>
                  </div>

                  {primaryParts.length > 0 && (
                    <div className={Styles.eventPrimaryLine}>
                      {primaryParts.join(" • ")}
                    </div>
                  )}

                  {extraParts.length > 0 && (
                    <div className={Styles.eventExtraLine}>
                      {extraParts.join(" • ")}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};

export default TransferTimelineCard;
