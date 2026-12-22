import { HiPencilSquare } from "react-icons/hi2";
import Styles from "./StatsLeagues_Form.module.css";
import classNames from "classnames";
import { LeagueStats } from "../../../../../../../../../common/interfaces/playersStats/leagueStats";
import RatingBadge from "../../../../../../../../../components/RatingBadge";

type StatsLeagues_FormProps = {
  leagues: LeagueStats[];
  clubColor: string;
  isGoalkeeper?: boolean;
  onLeagueClick?: (league: LeagueStats) => void;
  originalLeagueNameToEdit?: string | null;
};

const StatsLeagues_Form = ({
  leagues,
  isGoalkeeper,
  onLeagueClick,
  originalLeagueNameToEdit,
}: StatsLeagues_FormProps) => {
  const visibleLeagues = leagues.filter(
    (league) => league.leagueName !== originalLeagueNameToEdit,
  );

  if (visibleLeagues.length === 0) return null;

  return (
    <div className={Styles.container}>
      <h2 className={Styles.group_title}>Ligas Adicionadas</h2>
      <div className={Styles.grouped_card}>
        {leagues.map((league, index) => (
          <div
            key={`${league.leagueName}-${index}`}
            className={classNames(Styles.league_row, {
              [Styles.hidden]: league.leagueName === originalLeagueNameToEdit,
            })}
            onClick={() => onLeagueClick?.(league)}
          >
            <div className={Styles.league_left}>
              <img
                src={league.leagueImage}
                alt={league.leagueName}
                className={Styles.img}
              />
              <div className={Styles.league_meta}>
                <div className={Styles.league_name_row}>
                  <span className={Styles.league_name}>{league.leagueName}</span>
                  <HiPencilSquare className={Styles.edit_icon} />
                </div>
                <div className={Styles.league_summary}>
                  {league.stats.games}J •{" "}
                  {isGoalkeeper
                    ? `${league.stats.cleanSheets} JSG`
                    : `${league.stats.goals}G`}{" "}
                  • {league.stats.assists}A
                </div>
              </div>
            </div>
            <RatingBadge rating={league.stats.rating} variant="compact" />
          </div>
        ))}
      </div>
    </div>
  );
};

export default StatsLeagues_Form;
