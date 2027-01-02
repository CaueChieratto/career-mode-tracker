import { LuPencilLine } from "react-icons/lu";
import { League } from "../../../../../../../../../common/interfaces/League";
import Styles from "./MatchHeader.module.css";
import { Match } from "../../../../../../../../../common/interfaces/Match";
import { CgCopy } from "react-icons/cg";
import { useMatchesContext } from "../../../../contexts/MatchesContext";

type MatchHeaderProps = {
  leagueName: string;
  leagueData?: League;
  onEdit: () => void;
  match: Match;
  onClick: () => void;
};

export const MatchHeader = ({
  leagueName,
  leagueData,
  onEdit,
  match,
  onClick,
}: MatchHeaderProps) => {
  const { isGeralPage } = useMatchesContext();

  return (
    <header className={Styles.header}>
      <div className={Styles.container}>
        {leagueData?.logo && (
          <div className={Styles.background_image}>
            <img
              src={leagueData.logo}
              alt={leagueName}
              className={Styles.league_image}
            />
          </div>
        )}
        <span className={Styles.league_name}>{leagueName}</span>
      </div>

      {!isGeralPage && (
        <div className={Styles.wrapper}>
          {match.status === "FINISHED" && !isGeralPage && (
            <button
              type="button"
              className={Styles.copy}
              onClick={onClick}
              aria-label="Copiar partida"
              title="Copiar partida"
            >
              <CgCopy aria-hidden="true" size={16} />
            </button>
          )}

          <button
            type="button"
            className={Styles.edit}
            onClick={onEdit}
            aria-label="Editar partida"
            title="Editar partida"
          >
            <LuPencilLine size={20} aria-hidden="true" />
          </button>
        </div>
      )}
    </header>
  );
};
