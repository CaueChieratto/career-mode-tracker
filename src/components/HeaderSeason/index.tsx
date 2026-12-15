import { Career } from "../../common/interfaces/Career";
import { ClubData } from "../../common/interfaces/club/clubData";
import { Players } from "../../common/interfaces/playersInfo/players";
import { Match } from "../../common/interfaces/Match";
import { useSeasonTheme } from "../../common/hooks/Seasons/UseSeasonTheme";
import Button from "../Button";
import { PlayerHeaderInfo } from "./components/PlayerHeaderInfo";
import { ClubHeaderInfo } from "./components/ClubHeaderInfo";
import { ClubCollapsibleHeader } from "./components/ClubCollapsibleHeader";
import { PlayerCollapsibleHeader } from "./components/PlayerCollapsibleHeader";
import { MatchCollapsibleHeader } from "./components/MatchCollapsibleHeader";
import {
  TableTeamCollapsibleHeader,
  TableTeamHeaderPreview,
} from "./components/TableTeamCollapsibleHeader";
import {
  GroupCollapsibleHeader,
  GroupHeaderData,
} from "./components/GroupCollapsibleHeader";
import { useHeaderNavigation } from "./hooks/useHeaderNavigation";
import Styles from "./HeaderSeason.module.css";

type HeaderPartnerClub = {
  name?: string;
  badge?: string;
  isExit?: boolean;
};

type HeaderSeasonProps = {
  career: Career;
  careerId: string;
  season?: number;
  seasonData?: ClubData;
  titleText?: string;
  titleTextMatch?: string;
  backSeasons?: () => void;
  isPlayer?: boolean;
  collapsible?: boolean;
  match?: Match;
  player?: Players;
  partnerClub?: HeaderPartnerClub;
  tableTeamPreview?: TableTeamHeaderPreview;
  groupData?: GroupHeaderData;
};

const HeaderSeason = ({
  career,
  season,
  seasonData,
  careerId,
  titleText,
  titleTextMatch,
  backSeasons,
  player,
  isPlayer,
  collapsible,
  match,
  partnerClub,
  tableTeamPreview,
  groupData,
}: HeaderSeasonProps) => {
  const { clubColor, darkClubColor } = useSeasonTheme();
  const { handleGoBack } = useHeaderNavigation({
    careerId,
    backSeasons,
    isPlayer,
  });

  if (collapsible && tableTeamPreview) {
    return (
      <TableTeamCollapsibleHeader
        career={career}
        preview={tableTeamPreview}
        titleText={titleText}
        clubColor={clubColor}
        darkClubColor={darkClubColor}
        onGoBack={handleGoBack}
      />
    );
  }

  if (collapsible && groupData && !isPlayer && !match) {
    return (
      <GroupCollapsibleHeader
        career={career}
        groupData={groupData}
        clubColor={clubColor}
        darkClubColor={darkClubColor}
        onGoBack={handleGoBack}
      />
    );
  }

  if (collapsible && match && !isPlayer) {
    return (
      <MatchCollapsibleHeader
        career={career}
        match={match}
        seasonData={seasonData}
        titleText={titleText}
        clubColor={clubColor}
        darkClubColor={darkClubColor}
        onGoBack={handleGoBack}
      />
    );
  }

  if (collapsible && !match) {
    if (isPlayer) {
      return (
        <PlayerCollapsibleHeader
          career={career}
          player={player}
          season={season}
          titleText={titleText}
          clubColor={clubColor}
          darkClubColor={darkClubColor}
          partnerClub={partnerClub}
          onGoBack={handleGoBack}
        />
      );
    }

    return (
      <ClubCollapsibleHeader
        career={career}
        season={season}
        titleText={titleText}
        clubColor={clubColor}
        darkClubColor={darkClubColor}
        onGoBack={handleGoBack}
      />
    );
  }

  return (
    <header
      className={Styles.header}
      style={{
        background: `linear-gradient(to right, ${darkClubColor}, ${clubColor})`,
      }}
    >
      <div className={Styles.container_club}>
        {isPlayer ? (
          <PlayerHeaderInfo
            player={player}
            match={match}
            titleText={titleText}
          />
        ) : (
          <ClubHeaderInfo
            career={career}
            match={match}
            season={season}
            titleText={titleText}
            titleTextMatch={titleTextMatch}
          />
        )}
      </div>
      <Button onClick={handleGoBack} className={Styles.button}>
        Voltar
      </Button>
    </header>
  );
};

export default HeaderSeason;
