import React from "react";
import Styles from "./AcademySummaryCard.module.css";

interface AcademySummaryCardProps {
  promotedCount: number;
  tournamentsCount: number;
  titlesCount: number;
  isGeral: boolean;
  seasonNumber: number;
}

export const AcademySummaryCard: React.FC<AcademySummaryCardProps> = ({
  promotedCount,
  tournamentsCount,
  titlesCount,
  isGeral,
  seasonNumber,
}) => {
  return (
    <section className={Styles.card} data-testid="academy-summary-card">
      <div className={Styles.header}>
        <h2 className={Styles.kicker}>Panorama da Base</h2>
        <span className={Styles.scopePill}>
          {isGeral ? "Todas as Temporadas" : `Temporada ${seasonNumber}`}
        </span>
      </div>

      <div className={Styles.physicalStrip}>
        <div className={Styles.col}>
          <span className={Styles.value}>{promotedCount}</span>
          <span className={Styles.label}>Promovidos</span>
        </div>
        <div className={`${Styles.col} ${Styles.colBordered}`}>
          <span className={Styles.value}>{tournamentsCount}</span>
          <span className={Styles.label}>Torneios</span>
        </div>
        <div className={Styles.col}>
          <span className={`${Styles.value} ${Styles.titleValue}`}>
            {titlesCount}
          </span>
          <span className={Styles.label}>Títulos</span>
        </div>
      </div>
    </section>
  );
};
