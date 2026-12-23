import SeasonRow from "../../components/SeasonRow";
import TrophyRow from "./TrophyRow";
import SeasonTotalStats from "../../components/SeasonTotalStats";
import Styles from "../../PlayerTabs.module.css";
import { ClubData } from "../../../../../../common/interfaces/club/clubData";
import { Trophy } from "../../../../../../common/interfaces/club/trophy";
import { Players } from "../../../../../../common/interfaces/playersInfo/players";
import { sortLeaguesByLevel } from "../../../../../../common/utils/Sorts";
import Card from "../../../../../../ui/Card";
import { Copy } from "../../../../../../common/utils/Copy";
import { buildPlayerTabCopyText } from "../../helpers/buildPlayerTabCopyText";
import { findPlayerInList } from "../../../../../../common/utils/playerIdentity";
import { LeagueStats } from "../../../../../../common/interfaces/playersStats/leagueStats";
import OpponentStatsRow from "../../components/OpponentStatsRow";
import { PlayerStatsViewMode } from "../../components/StatsViewModeSelect";

type PlayerSeasonProps = {
  season: ClubData;
  player?: Players;
  seasonString: string;
  trophiesWonInSeason: Trophy[];
  isExpanded: (key: string) => boolean;
  toggleExpand: (key: string) => void;
  teamBadge?: string;
  viewMode?: PlayerStatsViewMode;
  opponentStats?: LeagueStats[];
};

const PlayerSeason = ({
  season,
  player,
  seasonString,
  trophiesWonInSeason,
  isExpanded,
  toggleExpand,
  teamBadge,
  viewMode = "Por Ligas",
  opponentStats = [],
}: PlayerSeasonProps) => {
  const playerInSeason = findPlayerInList(season.players, player);

  if (!playerInSeason) return null;

  const sortedLeagues = sortLeaguesByLevel(playerInSeason.statsLeagues || []);

  const copySeason = async () => {
    if (!playerInSeason) return;
    const text = buildPlayerTabCopyText(
      "SEASON",
      playerInSeason,
      trophiesWonInSeason,
      seasonString,
      viewMode === "Por Oponentes" ? opponentStats : undefined,
    );
    await Copy(text, "Estatísticas da temporada copiadas com sucesso!");
  };

  return (
    <Card className={Styles.card} key={season.id}>
      <SeasonRow
        seasonString={seasonString}
        player={player}
        onClickCopy={copySeason}
        teamBadge={teamBadge}
        isOpponentView={viewMode === "Por Oponentes"}
      />
      {viewMode === "Por Oponentes"
        ? opponentStats.map((opponent) => (
            <OpponentStatsRow
              key={`${season.id}-${opponent.leagueName}`}
              opponentStats={opponent}
              player={playerInSeason}
            />
          ))
        : sortedLeagues.map((leagueStats) => {
            const trophy = trophiesWonInSeason.find(
              (t) => t.leagueName === leagueStats.leagueName,
            );
            const leagueKey = `${season.id}-${leagueStats.leagueName}`;

            return (
              <div key={leagueKey}>
                <TrophyRow
                  trophy={trophy}
                  playerInSeason={playerInSeason}
                  seasonId={season.id}
                  isExpanded={isExpanded(leagueKey)}
                  toggleExpand={toggleExpand}
                  leagueStats={leagueStats}
                />
              </div>
            );
          })}

      {viewMode === "Por Ligas" && (
        <SeasonTotalStats
          playerInSeason={playerInSeason}
          trophiesWonInSeason={trophiesWonInSeason}
        />
      )}
    </Card>
  );
};

export default PlayerSeason;
