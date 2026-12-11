import React, { useMemo, useState } from "react";
import { GiSoccerBall } from "react-icons/gi";
import { MdSportsHandball } from "react-icons/md";
import { Career } from "../../../../../../common/interfaces/Career";
import { ClubData } from "../../../../../../common/interfaces/club/clubData";
import { Players } from "../../../../../../common/interfaces/playersInfo/players";
import { UseMatchRatingColor } from "../../../../../../common/hooks/Colors/GetOverallColor";
import { useSeasonTheme } from "../../../../../../common/hooks/Seasons/UseSeasonTheme";
import CustomSelect from "../../../../../../components/CustomSelect";
import { Boot } from "../../../../../../ui/IconsSVG/Boot";
import {
  buildPlayerMonthlyHeatmap,
  getHeatmapMetricOptions,
  HeatmapMatchCell,
  HeatmapMetric,
} from "../helpers/buildPlayerMonthlyHeatmap";
import Styles from "../InfoPlayerTab.module.css";

type PlayerMonthlyHeatmapCardProps = {
  player: Players;
  career: Career;
  activeSeason?: ClubData;
  isGeral: boolean;
};

const BenchIcon = () => (
  <svg
    width="15"
    height="15"
    viewBox="0 0 24 24"
    fill="currentColor"
    aria-hidden="true"
  >
    <rect x="3" y="7" width="18" height="4" rx="1" />
    <rect x="2" y="13" width="20" height="2.5" rx="0.8" />
    <rect x="5" y="15.5" width="2.2" height="4" rx="0.5" />
    <rect x="16.8" y="15.5" width="2.2" height="4" rx="0.5" />
  </svg>
);

const PlayerMonthlyHeatmapCard: React.FC<PlayerMonthlyHeatmapCardProps> = ({
  player,
  career,
  activeSeason,
  isGeral,
}) => {
  const { clubColor } = useSeasonTheme();
  const isGoalkeeper =
    player.position === "GOL" || player.sector === "Goleiro";
  const metricOptions = useMemo(
    () => getHeatmapMetricOptions(isGoalkeeper),
    [isGoalkeeper],
  );
  const [selectedMetric, setSelectedMetric] =
    useState<HeatmapMetric>("Nota");

  const effectiveMetric = metricOptions.includes(selectedMetric)
    ? selectedMetric
    : "Nota";

  const heatmap = useMemo(
    () => buildPlayerMonthlyHeatmap(player, career, activeSeason, isGeral),
    [player, career, activeSeason, isGeral],
  );

  if (heatmap.rows.length === 0) {
    return null;
  }

  const headerTitle = isGeral
    ? "Últimos 12 meses"
    : `Temporada ${activeSeason?.seasonNumber ?? ""}`.trim();

  const renderSummaryRow = () => {
    if (effectiveMetric === "Nota") {
      const avgColor = UseMatchRatingColor(heatmap.averageRating);
      return (
        <div className={Styles.heatmapSummaryRow}>
          <span className={Styles.heatmapSummaryLabel}>Nota média</span>
          <div className={Styles.heatmapRatingSummary}>
            <span
              className={Styles.heatmapRatingSwatch}
              style={{ backgroundColor: avgColor }}
            />
            <span className={Styles.heatmapSummaryValue}>
              {heatmap.averageRating > 0
                ? heatmap.averageRating.toFixed(2)
                : "—"}
            </span>
          </div>
        </div>
      );
    }

    const totalValue =
      effectiveMetric === "Gols"
        ? heatmap.totalGoals
        : effectiveMetric === "Defesas"
          ? heatmap.totalDefenses
          : effectiveMetric === "Assistências"
            ? heatmap.totalAssists
            : heatmap.totalMinutes;

    return (
      <div className={Styles.heatmapSummaryRow}>
        <span className={Styles.heatmapSummaryLabel}>Total</span>
        <span className={Styles.heatmapSummaryValue}>{totalValue}</span>
      </div>
    );
  };

  const renderCell = (cell: HeatmapMatchCell) => {
    if (cell.isBench) {
      return (
        <div
          key={cell.matchId}
          className={`${Styles.heatmapCell} ${Styles.heatmapCellBench}`}
          title="No banco"
          data-testid="heatmap-bench-cell"
        >
          <BenchIcon />
        </div>
      );
    }

    if (effectiveMetric === "Nota") {
      const bg = UseMatchRatingColor(cell.rating);
      return (
        <div
          key={cell.matchId}
          className={`${Styles.heatmapCell} ${Styles.heatmapCellRating}`}
          style={{ backgroundColor: bg }}
        >
          {cell.rating > 0 ? cell.rating.toFixed(1) : "—"}
        </div>
      );
    }

    if (effectiveMetric === "Gols") {
      if (cell.goals > 0) {
        return (
          <div
            key={cell.matchId}
            className={`${Styles.heatmapCell} ${Styles.heatmapCellGoal}`}
            style={clubColor ? { backgroundColor: clubColor } : undefined}
          >
            <GiSoccerBall size={14} />
            {cell.goals > 1 && (
              <span className={Styles.heatmapMulti}>{cell.goals}</span>
            )}
          </div>
        );
      }
      return (
        <div
          key={cell.matchId}
          className={`${Styles.heatmapCell} ${Styles.heatmapCellZero}`}
        >
          0
        </div>
      );
    }

    if (effectiveMetric === "Defesas") {
      if (cell.defenses > 0) {
        return (
          <div
            key={cell.matchId}
            className={`${Styles.heatmapCell} ${Styles.heatmapCellGoal}`}
            style={clubColor ? { backgroundColor: clubColor } : undefined}
          >
            <MdSportsHandball size={15} />
            {cell.defenses > 1 && (
              <span className={Styles.heatmapMulti}>{cell.defenses}</span>
            )}
          </div>
        );
      }
      return (
        <div
          key={cell.matchId}
          className={`${Styles.heatmapCell} ${Styles.heatmapCellZero}`}
        >
          0
        </div>
      );
    }

    if (effectiveMetric === "Assistências") {
      if (cell.assists > 0) {
        return (
          <div
            key={cell.matchId}
            className={`${Styles.heatmapCell} ${Styles.heatmapCellAssist}`}
          >
            <Boot isWhite />
            {cell.assists > 1 && (
              <span className={Styles.heatmapMulti}>{cell.assists}</span>
            )}
          </div>
        );
      }
      return (
        <div
          key={cell.matchId}
          className={`${Styles.heatmapCell} ${Styles.heatmapCellZero}`}
        >
          0
        </div>
      );
    }

    return (
      <div
        key={cell.matchId}
        className={`${Styles.heatmapCell} ${Styles.heatmapCellMinutes}`}
      >
        {cell.minutesPlayed}&apos;
      </div>
    );
  };

  return (
    <section className={Styles.card} data-testid="player-monthly-heatmap">
      <div className={Styles.heatmapHeader}>
        <h3 className={Styles.heatmapTitle}>{headerTitle}</h3>
        <div className={`${Styles.heatmapSelectWrap} swiper-no-swiping`}>
          <CustomSelect
            name="heatmapMetric"
            options={metricOptions}
            value={effectiveMetric}
            containerClassName={Styles.compactSelectTrigger}
            onChange={(e) =>
              setSelectedMetric(e.target.value as HeatmapMetric)
            }
          />
        </div>
      </div>

      {renderSummaryRow()}

      <div className={Styles.heatmapRows}>
        {heatmap.rows.map((row, index) => (
          <div key={row.key} className={Styles.heatmapRow}>
            <span
              className={`${Styles.heatmapMonthLabel} ${
                index === 0 ? Styles.heatmapMonthLabelCurrent : ""
              }`}
            >
              {row.label}
            </span>
            <div className={Styles.heatmapTrack}>
              <div className={Styles.heatmapCells}>
                {row.cells.map(renderCell)}
              </div>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
};

export default PlayerMonthlyHeatmapCard;
