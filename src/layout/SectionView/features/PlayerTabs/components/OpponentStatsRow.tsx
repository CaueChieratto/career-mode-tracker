import { FaShieldAlt } from "react-icons/fa";
import { Players } from "../../../../../common/interfaces/playersInfo/players";
import { LeagueStats } from "../../../../../common/interfaces/playersStats/leagueStats";
import CalculatedStatistics from "../../../../../components/Statistics/CalculatedStatistics";
import Styles from "../PlayerTabs.module.css";

type OpponentStatsRowProps = {
  opponentStats: LeagueStats;
  player?: Players;
};

const OpponentStatsRow = ({ opponentStats, player }: OpponentStatsRowProps) => {
  const isGoalkeeper = player?.position === "GOL";

  return (
    <section className={Styles.section}>
      <div
        className={Styles.opponentCell}
        onTouchMove={(e) => e.stopPropagation()}
      >
        <div className={Styles.opponentBadgeBox}>
          {opponentStats.leagueImage ? (
            <img
              src={opponentStats.leagueImage}
              alt={opponentStats.leagueName}
              className={Styles.opponentBadgeImg}
            />
          ) : (
            <FaShieldAlt
              aria-label={opponentStats.leagueName}
              className={Styles.opponentBadgeFallback}
            />
          )}
        </div>
        <span className={Styles.opponentName}>{opponentStats.leagueName}</span>
      </div>
      <CalculatedStatistics
        league
        isPlayer
        leagueStats={opponentStats}
        isGoalkeeper={isGoalkeeper}
      />
    </section>
  );
};

export default OpponentStatsRow;
