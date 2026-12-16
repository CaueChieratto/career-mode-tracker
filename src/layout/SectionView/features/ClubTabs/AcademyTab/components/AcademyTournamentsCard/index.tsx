import React, { useMemo, useState } from "react";
import {
  FaChevronDown,
  FaChevronUp,
  FaRegCopy,
  FaShieldAlt,
  FaTrophy,
} from "react-icons/fa";
import { IoFootballOutline } from "react-icons/io5";
import {
  AcademyMatches,
  AcademyPlayers,
} from "../../../../../../../common/interfaces/AcademyData";
import { Career } from "../../../../../../../common/interfaces/Career";
import { Copy } from "../../../../../../../common/utils/Copy";
import { OverflowText } from "../../../../../../../components/OverflowText";
import { getOpponentBadge } from "../../../../../../../pages/Academy/layouts/AcademyContent/components/Tournament/features/Match/components/TournamentMatchList/helpers/getOpponentBadge";
import { buildTournamentCopyText } from "../../../../../../../pages/Academy/layouts/AcademyContent/components/Tournament/views/TournamentWorkspace/helpers/buildTournamentCopyText";
import { AcademyTournamentItem } from "../../hooks/useAcademyTabData";
import Styles from "./AcademyTournamentsCard.module.css";

interface AcademyTournamentsCardProps {
  tournaments: AcademyTournamentItem[];
  career: Career;
  allAcademyPlayers: AcademyPlayers[];
  clubColor: string;
  darkClubColor: string;
  isGeral: boolean;
}

function formatMatchScore(match: AcademyMatches): string {
  if (match.userGoals === undefined || match.opponentGoals === undefined) {
    return "Agendado";
  }
  const base = `${match.userGoals} - ${match.opponentGoals}`;
  if (
    match.userPenalties !== undefined &&
    match.opponentPenalties !== undefined
  ) {
    return `${base} (${match.userPenalties}-${match.opponentPenalties})`;
  }
  return base;
}

function getTournamentPlayers(matches: AcademyMatches[]): string[] {
  const seen = new Set<string>();
  const names: string[] = [];

  for (const match of matches || []) {
    for (const player of match.lineup || []) {
      const name = player.playerName?.trim();
      if (!name || seen.has(name)) continue;
      seen.add(name);
      names.push(name);
    }
  }

  return names;
}

function getMatchGoalScorers(match: AcademyMatches): string[] {
  const scorers: string[] = [];
  for (const player of match.lineup || []) {
    const goals = Number(player.goals) || 0;
    const name = player.playerName?.trim();
    if (goals > 0 && name) {
      scorers.push(goals > 1 ? `${name} (${goals})` : name);
    }
  }
  return scorers;
}

export const AcademyTournamentsCard: React.FC<AcademyTournamentsCardProps> = ({
  tournaments,
  career,
  allAcademyPlayers,
  clubColor,
  darkClubColor,
  isGeral,
}) => {
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(
    () => new Set(),
  );

  const tournamentsBySeason = useMemo(() => {
    const groups = new Map<number, AcademyTournamentItem[]>();
    for (const t of tournaments) {
      const list = groups.get(t.seasonNumber) || [];
      list.push(t);
      groups.set(t.seasonNumber, list);
    }
    return Array.from(groups.entries()).sort((a, b) => b[0] - a[0]);
  }, [tournaments]);

  const toggleTournament = (key: string) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleCopyTournament = (tournament: AcademyTournamentItem) => {
    const formatted = buildTournamentCopyText(
      tournament,
      career,
      allAcademyPlayers,
    );
    void Copy(formatted, "Torneio copiado com sucesso!");
  };

  const renderTournamentCard = (t: AcademyTournamentItem) => {
    const tournamentKey = `${t.seasonNumber}-${t.id}`;
    const isOpen = expandedKeys.has(tournamentKey);
    const hasMatches = (t.matches?.length ?? 0) > 0;
    const players = getTournamentPlayers(t.matches);
    const subtitle = t.isChampion
      ? "Campeão"
      : t.tournamentResult || "Torneio da base";

    return (
      <article
        key={`${t.seasonNumber}-${t.id}`}
        className={Styles.card}
        data-testid={`academy-tournament-card-${t.id}`}
      >
        <div
          className={Styles.tournamentHeader}
          style={{
            background: `linear-gradient(90deg, ${clubColor}, ${darkClubColor})`,
          }}
        >
          <div className={Styles.tournamentCircle}>
            {t.isChampion ? (
              <FaTrophy className={Styles.trophyIconChampion} />
            ) : (
              <IoFootballOutline className={Styles.trophyIconRegular} />
            )}
          </div>

          <div className={Styles.mainInfo}>
            <div className={Styles.mainTextCol}>
              <h4 className={Styles.tournamentTitle}>
                <OverflowText text={t.name} />
              </h4>
              <p className={Styles.subtitleLine}>
                <span className={Styles.subtitleText}>{subtitle}</span>
              </p>
            </div>

            <button
              type="button"
              className={Styles.copyIconButton}
              onClick={() => handleCopyTournament(t)}
              aria-label={`Copiar torneio ${t.name}`}
              title="Copiar torneio"
            >
              <FaRegCopy />
            </button>
          </div>
        </div>

        <div className={Styles.bottomBar}>
          <div className={Styles.playersBlock}>
            {players.length > 0 ? (
              <p className={Styles.playersList}>
                <strong>Jogadores:</strong> {players.join(", ")}
              </p>
            ) : (
              <p className={Styles.playersEmpty}>Sem escalação registrada.</p>
            )}
          </div>

          <button
            type="button"
            className={Styles.toggleMatchesButton}
            onClick={() => toggleTournament(tournamentKey)}
            aria-expanded={isOpen}
          >
            <span>{isOpen ? "Ocultar jogos" : "Ver jogos"}</span>
            {isOpen ? <FaChevronUp /> : <FaChevronDown />}
          </button>
        </div>

        {isOpen && (
          <div className={Styles.matchesList}>
            {hasMatches ? (
              t.matches.map((match) => {
                const opponentBadge = getOpponentBadge(
                  [career],
                  match.opponentTeam,
                );
                const scorers = getMatchGoalScorers(match);

                return (
                  <div key={match.id} className={Styles.matchItem}>
                    <div className={Styles.matchRow}>
                      <div className={Styles.opponentCell}>
                        {opponentBadge ? (
                          <img
                            src={opponentBadge}
                            alt={match.opponentTeam}
                            className={Styles.opponentBadge}
                          />
                        ) : (
                          <span
                            className={Styles.opponentBadgeFallback}
                            aria-hidden="true"
                          >
                            <FaShieldAlt />
                          </span>
                        )}
                        <span className={Styles.matchOpponent}>
                          vs {match.opponentTeam}
                        </span>
                      </div>

                      <span className={Styles.matchScore}>
                        {formatMatchScore(match)}
                      </span>
                    </div>

                    {scorers.length > 0 && (
                      <p className={Styles.scorersLine}>
                        <IoFootballOutline className={Styles.scorerIcon} />
                        <span>{scorers.join(", ")}</span>
                      </p>
                    )}
                  </div>
                );
              })
            ) : (
              <span className={Styles.emptyMatches}>
                Nenhuma partida registrada neste torneio.
              </span>
            )}
          </div>
        )}
      </article>
    );
  };

  if (isGeral) {
    return (
      <div className={Styles.listStack} data-testid="academy-tournaments-card">
        {tournamentsBySeason.map(([seasonNum, group]) => (
          <div
            key={`season-tournaments-${seasonNum}`}
            className={Styles.seasonGroup}
          >
            <div className={Styles.sectionHeaderRow}>
              <h3 className={Styles.sectionKicker}>Temporada {seasonNum}</h3>
              <span className={Styles.sectionCount}>
                {group.length} {group.length === 1 ? "torneio" : "torneios"}
              </span>
            </div>

            {group.map(renderTournamentCard)}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className={Styles.listStack} data-testid="academy-tournaments-card">
      <div className={Styles.sectionHeaderRow}>
        <h3 className={Styles.sectionKicker}>Torneios Disputados</h3>
        <span className={Styles.sectionCount}>
          {tournaments.length}{" "}
          {tournaments.length === 1 ? "torneio" : "torneios"}
        </span>
      </div>

      {tournaments.map(renderTournamentCard)}
    </div>
  );
};
