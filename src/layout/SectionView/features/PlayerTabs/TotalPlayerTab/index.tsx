import { useState } from "react";
import { Career } from "../../../../../common/interfaces/Career";
import { ClubData } from "../../../../../common/interfaces/club/clubData";
import { Players } from "../../../../../common/interfaces/playersInfo/players";
import NoStatsMessage from "../../../../../components/NoStatsMessage";
import Card from "../../../../../ui/Card";
import OpponentStatsRow from "../components/OpponentStatsRow";
import SeasonRow from "../components/SeasonRow";
import SeasonTotalStats from "../components/SeasonTotalStats";
import StatsViewModeSelect, {
  PlayerStatsViewMode,
} from "../components/StatsViewModeSelect";
import { PlayerSeasonSkeleton } from "../ui/PlayerSeasonSkeleton";
import LeagueStatsRowTotal from "./components/LeagueStatsRowTotal";
import { useTotalPlayerData } from "./hooks/useTotalPlayerData";
import Styles from "../PlayerTabs.module.css";

type TotalPlayerTabProps = {
  player?: Players;
  career: Career;
  season?: ClubData;
};

const TotalPlayerTab = ({
  player: propPlayer,
  career,
  season,
}: TotalPlayerTabProps) => {
  const [viewMode, setViewMode] = useState<PlayerStatsViewMode>("Por Ligas");

  const {
    isLoadingGroup,
    isLoadingTotal,
    isNotSeason,
    player,
    playerForTotalCalc,
    playerWithAcademyTotal,
    displayTrophies,
    displayTrophiesWithBase,
    hasAcademyStats,
    opponentStats,
    expand,
    toggleExpand,
    handleCopyTotalLeague,
    handleCopyTotalOpponent,
    handleCopyTotal,
    handleCopyTotalBase,
  } = useTotalPlayerData({ career, propPlayer, season });

  if (isLoadingGroup || isLoadingTotal) {
    return <PlayerSeasonSkeleton count={isNotSeason ? 2 : 1} />;
  }

  if (!player || !playerForTotalCalc) return null;

  if (viewMode === "Por Ligas" && player.statsLeagues.length === 0 && !hasAcademyStats) {
    return (
      <>
        <StatsViewModeSelect value={viewMode} onChange={setViewMode} />
        <NoStatsMessage
          textOne="Nenhuma estatística encontrada"
          textTwo="Este jogador não possui nenhuma estatística registrada ou temporada válida para ser exibida."
        />
      </>
    );
  }

  if (viewMode === "Por Oponentes" && opponentStats.length === 0) {
    return (
      <>
        <StatsViewModeSelect value={viewMode} onChange={setViewMode} />
        <NoStatsMessage
          textOne="Nenhuma estatística encontrada"
          textTwo="Este jogador não possui partidas finalizadas contra nenhum clube para exibir."
        />
      </>
    );
  }

  return (
    <>
      <StatsViewModeSelect value={viewMode} onChange={setViewMode} />

      {viewMode === "Por Ligas" && isNotSeason && player.statsLeagues.length > 0 && (
        <Card className={Styles.card}>
          <SeasonRow
            seasonString="Total por Liga"
            player={player}
            onClickCopy={handleCopyTotalLeague}
          />
          {player.statsLeagues.map((league) => {
            const trophy = displayTrophies.find(
              (t) => t.leagueName === league.leagueName,
            );
            return (
              <LeagueStatsRowTotal
                key={league.leagueName}
                leagueStats={league}
                isExpanded={!!expand[league.leagueName]}
                toggleExpand={toggleExpand}
                trophy={trophy}
                player={player}
              />
            );
          })}
        </Card>
      )}

      {viewMode === "Por Oponentes" && opponentStats.length > 0 && (
        <Card className={Styles.card}>
          <SeasonRow
            seasonString="Total por Oponente"
            player={playerForTotalCalc}
            onClickCopy={handleCopyTotalOpponent}
          />
          {opponentStats.map((opponent) => (
            <OpponentStatsRow
              key={opponent.leagueName}
              opponentStats={opponent}
              player={playerForTotalCalc}
            />
          ))}
        </Card>
      )}

      {viewMode === "Por Ligas" && (
        <>
          <Card className={Styles.card}>
            <SeasonRow
              seasonString="Total"
              player={playerForTotalCalc}
              onClickCopy={handleCopyTotal}
            />
            <SeasonTotalStats
              isTotal={isNotSeason}
              playerInSeason={playerForTotalCalc}
              trophiesWonInSeason={displayTrophies}
            />
          </Card>

          {hasAcademyStats && playerWithAcademyTotal && (
            <Card className={Styles.card}>
              <SeasonRow
                seasonString="Total (com a base)"
                player={playerWithAcademyTotal}
                onClickCopy={handleCopyTotalBase}
              />
              <SeasonTotalStats
                isTotal={isNotSeason}
                playerInSeason={playerWithAcademyTotal}
                trophiesWonInSeason={displayTrophiesWithBase}
              />
            </Card>
          )}
        </>
      )}
    </>
  );
};

export default TotalPlayerTab;
