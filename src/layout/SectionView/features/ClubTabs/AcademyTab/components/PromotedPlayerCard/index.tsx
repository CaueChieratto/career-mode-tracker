import React, { useMemo, useState } from "react";
import {
  FaChevronDown,
  FaChevronUp,
  FaGraduationCap,
  FaRegCopy,
  FaTrophy,
} from "react-icons/fa";
import { AcademyPlayers } from "../../../../../../../common/interfaces/AcademyData";
import { Career } from "../../../../../../../common/interfaces/Career";
import { Copy } from "../../../../../../../common/utils/Copy";
import { resolveHeaderFlagCode } from "../../../../../../../components/HeaderSeason/helpers/resolveHeaderFlagCode";
import LazyFlag from "../../../../../../../components/LazyFlag";
import { PlayerCircle } from "../../../../../../../components/PlayerCircle";
import { calculatePlayerStats } from "../../../../../../../pages/Academy/layouts/AcademyContent/components/Player/components/PlayerPerformance/helpers/calculatePlayerStats";
import {
  extractAnnotationPlainText,
  sanitizeAnnotationHtml,
} from "../../helpers/sanitizeAnnotationHtml";
import {
  AcademyTournamentItem,
  PromotedAcademyPlayerItem,
} from "../../hooks/useAcademyTabData";
import Styles from "./PromotedPlayerCard.module.css";

interface PromotedPlayerCardProps {
  player: PromotedAcademyPlayerItem;
  academyNickname: string;
  career: Career;
  tournaments: AcademyTournamentItem[];
  isGeral: boolean;
  clubColor: string;
  darkClubColor: string;
}

function getPotentialProgress(overall: number, potential: string): number {
  const numbers = potential.match(/\d+/g)?.map(Number) || [];
  const maxPot = numbers.length > 0 ? Math.max(...numbers) : overall;
  if (maxPot <= 0) return 0;
  return Math.max(15, Math.min(100, Math.round((overall / maxPot) * 100)));
}

export const PromotedPlayerCard: React.FC<PromotedPlayerCardProps> = ({
  player,
  academyNickname,
  career,
  tournaments,
  isGeral,
  clubColor,
  darkClubColor,
}) => {
  const [isNoteOpen, setIsNoteOpen] = useState(false);
  const [isStatsOpen, setIsStatsOpen] = useState(false);

  const progress = getPotentialProgress(player.overall, player.potential || "");
  const flagCode = resolveHeaderFlagCode(player.nationality);

  const sanitizedAnnotations = useMemo(
    () => sanitizeAnnotationHtml(player.annotations),
    [player.annotations],
  );
  const plainAnnotations = useMemo(
    () => extractAnnotationPlainText(player.annotations),
    [player.annotations],
  );
  const hasAnnotations = Boolean(sanitizedAnnotations);

  const academyStats = useMemo(() => {
    const asAcademyPlayer: AcademyPlayers = {
      ...player,
      shirtNumber: Number(player.shirtNumber) || undefined,
    };
    return calculatePlayerStats(
      asAcademyPlayer,
      tournaments,
      career,
      player.seasonNumber,
      isGeral,
    );
  }, [career, isGeral, player, tournaments]);

  const handleCopy = () => {
    const noteBody = plainAnnotations || "Sem anotações registradas na base.";
    void Copy(`${player.name} (\n${noteBody}\n)`);
  };

  const { totalStats, tournamentStats } = academyStats;

  return (
    <article
      className={Styles.card}
      data-testid={`promoted-player-card-${player.id}`}
    >
      <div
        className={Styles.playerHeader}
        style={{
          background: `linear-gradient(90deg, ${clubColor}, ${darkClubColor})`,
        }}
      >
        <PlayerCircle shirtNumber={player.shirtNumber} variant="header">
          {flagCode && (
            <div className={Styles.mainFlagWrap} title={player.nationality}>
              <LazyFlag
                code={flagCode}
                style={{
                  width: "16px",
                  height: "12px",
                  objectFit: "cover",
                  borderRadius: "2px",
                  display: "block",
                }}
                alt={player.nationality}
              />
            </div>
          )}
        </PlayerCircle>

        <div className={Styles.mainInfo}>
          <div className={Styles.mainTextCol}>
            <h4 className={Styles.playerTitle}>{player.name}</h4>
            <p className={Styles.academyLine}>
              <span className={Styles.academyIconWrap} aria-hidden="true">
                <FaGraduationCap />
              </span>
              <span className={Styles.academyName}>{academyNickname}</span>
            </p>
          </div>

          <div className={Styles.headerRightActions}>
            <button
              type="button"
              className={Styles.copyIconButton}
              onClick={handleCopy}
              aria-label={`Copiar anotações de ${player.name}`}
              title="Copiar nome e anotações"
            >
              <FaRegCopy />
            </button>
            {player.position ? (
              <div className={Styles.positionBadge}>{player.position}</div>
            ) : null}
          </div>
        </div>
      </div>

      <div className={Styles.bottomBar}>
        <div className={Styles.potProgressBlock}>
          <div className={Styles.potHeader}>
            <span className={Styles.ovrInline}>OVR {player.overall}</span>
            {player.potential ? (
              <span className={Styles.potValue}>
                POT <strong>{player.potential}</strong>
              </span>
            ) : null}
          </div>
          {player.potential ? (
            <div className={Styles.progressTrack}>
              <div
                className={Styles.progressFill}
                style={{
                  width: `${progress}%`,
                  backgroundColor: clubColor,
                }}
              />
            </div>
          ) : null}
        </div>

        <div className={Styles.actionsRow}>
          <button
            type="button"
            className={Styles.toggleStatsButton}
            onClick={() => setIsStatsOpen((prev) => !prev)}
            aria-expanded={isStatsOpen}
          >
            <span>{isStatsOpen ? "Ocultar stats" : "Ver stats"}</span>
            {isStatsOpen ? <FaChevronUp /> : <FaChevronDown />}
          </button>

          <button
            type="button"
            className={Styles.toggleNoteButton}
            onClick={() => setIsNoteOpen((prev) => !prev)}
            aria-expanded={isNoteOpen}
          >
            <span>{isNoteOpen ? "Ocultar nota" : "Ver nota"}</span>
            {isNoteOpen ? <FaChevronUp /> : <FaChevronDown />}
          </button>
        </div>
      </div>

      {isStatsOpen && (
        <div
          className={Styles.statsDrawer}
          data-testid={`promoted-player-stats-${player.id}`}
        >
          <div className={Styles.annotationHeader}>
            <span className={Styles.annotationKicker}>Desempenho na Base</span>
            {totalStats.tournamentsWon > 0 && (
              <span className={Styles.titlesBadge}>
                <FaTrophy /> {totalStats.tournamentsWon}{" "}
                {totalStats.tournamentsWon === 1 ? "título" : "títulos"}
              </span>
            )}
          </div>

          {totalStats.matchesPlayed === 0 ? (
            <p className={`${Styles.annotationText} ${Styles.noAnnotation}`}>
              Nenhuma estatística registrada na base.
            </p>
          ) : (
            <>
              <div className={Styles.statsGrid}>
                <div className={Styles.statBox}>
                  <span className={Styles.statValue}>
                    {totalStats.matchesPlayed}
                  </span>
                  <span className={Styles.statLabel}>Jogos</span>
                </div>
                <div className={Styles.statBox}>
                  <span className={Styles.statValue}>
                    {totalStats.isGoleiro
                      ? totalStats.totalDefesas
                      : totalStats.totalGoals}
                  </span>
                  <span className={Styles.statLabel}>
                    {totalStats.isGoleiro ? "Defesas" : "Gols"}
                  </span>
                </div>
                <div className={Styles.statBox}>
                  <span className={Styles.statValue}>
                    {totalStats.totalAssists}
                  </span>
                  <span className={Styles.statLabel}>Assist.</span>
                </div>
                <div className={Styles.statBox}>
                  <span className={Styles.statValue}>
                    {totalStats.averageRating}
                  </span>
                  <span className={Styles.statLabel}>Nota</span>
                </div>
              </div>

              {tournamentStats.length > 0 && (
                <div className={Styles.tournamentStatsList}>
                  {tournamentStats.map((tStat) => (
                    <div
                      key={tStat.tournamentId}
                      className={Styles.tournamentStatRow}
                    >
                      <span className={Styles.tournamentStatName}>
                        {tStat.isChampion ? "🏆 " : ""}
                        {tStat.tournamentName}
                      </span>
                      <span className={Styles.tournamentStatMeta}>
                        {tStat.matchesPlayed}J ·{" "}
                        {tStat.isGoleiro
                          ? `${tStat.defesas}D`
                          : `${tStat.goals}G`}{" "}
                        · {tStat.assists}A · {tStat.averageRating}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {isNoteOpen && (
        <div className={Styles.annotationDrawer}>
          <div className={Styles.annotationHeader}>
            <span className={Styles.annotationKicker}>Anotação</span>
            {player.exitDate ? (
              <span className={Styles.annotationDate}>
                Promovido em {player.exitDate}
              </span>
            ) : null}
          </div>
          {hasAnnotations ? (
            <div
              className={Styles.annotationText}
              dangerouslySetInnerHTML={{ __html: sanitizedAnnotations }}
            />
          ) : (
            <p className={`${Styles.annotationText} ${Styles.noAnnotation}`}>
              Sem anotações registradas na base.
            </p>
          )}
        </div>
      )}
    </article>
  );
};
