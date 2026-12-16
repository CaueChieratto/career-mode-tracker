import React, { useContext, useMemo } from "react";
import { useLocation } from "react-router-dom";
import { Career } from "../../../../../common/interfaces/Career";
import { ClubData } from "../../../../../common/interfaces/club/clubData";
import { toSingular } from "../../../../../common/utils/toSingular";
import NoStatsMessage from "../../../../../components/NoStatsMessage";
import { SeasonThemeContext } from "../../../../../contexts/SeasonThemeContext";
import { AcademySummaryCard } from "./components/AcademySummaryCard";
import { AcademyTournamentsCard } from "./components/AcademyTournamentsCard";
import { PromotedPlayerCard } from "./components/PromotedPlayerCard";
import {
  PromotedAcademyPlayerItem,
  useAcademyTabData,
} from "./hooks/useAcademyTabData";
import Styles from "./AcademyTab.module.css";

type AcademyTabProps = {
  season: ClubData;
  career: Career;
  notSeason?: boolean;
  isActive?: boolean;
};

export const AcademyTab: React.FC<AcademyTabProps> = ({
  season,
  career,
  notSeason,
  isActive = true,
}) => {
  const location = useLocation();
  const isGeral = Boolean(notSeason) || location.pathname.includes("/Geral");
  const theme = useContext(SeasonThemeContext);

  const clubColor = theme?.clubColor || "#004d98";
  const darkClubColor = theme?.darkClubColor || "#003063";
  const academyNickname = toSingular(
    career.academy?.nickname?.trim() ||
      career.academy?.name?.trim() ||
      "Base",
  );

  const {
    promotedPlayers,
    allAcademyPlayers,
    tournaments,
    titlesCount,
    isLoading,
  } = useAcademyTabData({
      career,
      season,
      isGeral,
      isActive,
    });

  const playersBySeason = useMemo(() => {
    const groups = new Map<number, PromotedAcademyPlayerItem[]>();
    for (const player of promotedPlayers) {
      const list = groups.get(player.seasonNumber) || [];
      list.push(player);
      groups.set(player.seasonNumber, list);
    }
    return Array.from(groups.entries()).sort((a, b) => b[0] - a[0]);
  }, [promotedPlayers]);

  if (isLoading) {
    return (
      <div className={Styles.container}>
        <div className={Styles.skeletonCard}>Carregando dados da base...</div>
      </div>
    );
  }

  const hasContent = promotedPlayers.length > 0 || tournaments.length > 0;

  if (!hasContent) {
    return (
      <div className={Styles.container}>
        <NoStatsMessage
          textOne="Sem registros da Base"
          textTwo={
            isGeral
              ? "Nenhum jogador promovido ou torneio da base registrado nesta carreira."
              : "Nenhum jogador promovido ou torneio da base registrado nesta temporada."
          }
        />
      </div>
    );
  }

  return (
    <div className={Styles.container} data-testid="club-academy-tab">
      <AcademySummaryCard
        promotedCount={promotedPlayers.length}
        tournamentsCount={tournaments.length}
        titlesCount={titlesCount}
        isGeral={isGeral}
        seasonNumber={season.seasonNumber}
      />

      {promotedPlayers.length > 0 &&
        (isGeral ? (
          <div className={Styles.listStack}>
            {playersBySeason.map(([seasonNum, group]) => (
              <div key={`season-players-${seasonNum}`} className={Styles.seasonGroup}>
                <div className={Styles.sectionHeaderRow}>
                  <h3 className={Styles.sectionKicker}>Temporada {seasonNum}</h3>
                  <span className={Styles.sectionCount}>
                    {group.length} {group.length === 1 ? "atleta" : "atletas"}
                  </span>
                </div>

                {group.map((player) => (
                  <PromotedPlayerCard
                    key={`${player.seasonNumber}-${player.id}`}
                    player={player}
                    academyNickname={academyNickname}
                    career={career}
                    tournaments={tournaments}
                    isGeral={isGeral}
                    clubColor={clubColor}
                    darkClubColor={darkClubColor}
                  />
                ))}
              </div>
            ))}
          </div>
        ) : (
          <div className={Styles.listStack}>
            <div className={Styles.sectionHeaderRow}>
              <h3 className={Styles.sectionKicker}>Promovidos</h3>
              <span className={Styles.sectionCount}>
                {promotedPlayers.length}{" "}
                {promotedPlayers.length === 1 ? "atleta" : "atletas"}
              </span>
            </div>

            {promotedPlayers.map((player) => (
              <PromotedPlayerCard
                key={`${player.seasonNumber}-${player.id}`}
                player={player}
                academyNickname={academyNickname}
                career={career}
                tournaments={tournaments}
                isGeral={isGeral}
                clubColor={clubColor}
                darkClubColor={darkClubColor}
              />
            ))}
          </div>
        ))}

      {tournaments.length > 0 && (
        <AcademyTournamentsCard
          tournaments={tournaments}
          career={career}
          allAcademyPlayers={allAcademyPlayers}
          clubColor={clubColor}
          darkClubColor={darkClubColor}
          isGeral={isGeral}
        />
      )}
    </div>
  );
};

export default AcademyTab;
