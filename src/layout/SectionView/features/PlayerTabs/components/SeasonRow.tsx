import { Players } from "../../../../../common/interfaces/playersInfo/players";
import CalculatedStatistics from "../../../../../components/Statistics/CalculatedStatistics";
import StatisticsTable_Title from "../../../../../components/Statistics/StatisticsTable_Title";
import Styles from "../PlayerTabs.module.css";
import { BsCopy } from "react-icons/bs";

type SeasonRowProps = {
  seasonString: string;
  player?: Players;
  onClickCopy?: () => void;
  teamBadge?: string;
  isOpponentView?: boolean;
};

const SeasonRow = ({
  seasonString,
  player,
  onClickCopy,
  teamBadge,
  isOpponentView = false,
}: SeasonRowProps) => {
  const isGoalkeeper = player?.position === "GOL";

  return (
    <section className={Styles.section}>
      <button
        type="button"
        className={Styles.copy}
        onClick={onClickCopy}
        aria-label={`Copiar estatísticas de ${seasonString}`}
        title={`Copiar estatísticas de ${seasonString}`}
      >
        <BsCopy size={25} aria-hidden="true" />
      </button>
      {isOpponentView && teamBadge ? (
        <div className={Styles.opponentCell}>
          <div className={Styles.opponentBadgeBox}>
            <img
              src={teamBadge}
              alt={seasonString}
              className={Styles.opponentBadgeImg}
            />
          </div>
          <span className={Styles.opponentName}>{seasonString}</span>
        </div>
      ) : (
        <StatisticsTable_Title
          isPlayer
          type="info"
          playerName={seasonString}
          teamBadge={teamBadge}
        />
      )}
      <CalculatedStatistics
        info
        total
        isPlayer
        player={player}
        isGoalkeeper={isGoalkeeper}
      />
    </section>
  );
};

export default SeasonRow;
