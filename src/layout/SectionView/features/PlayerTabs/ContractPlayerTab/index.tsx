import React, { useMemo } from "react";
import { useLocation, useParams } from "react-router-dom";
import { Career } from "../../../../../common/interfaces/Career";
import { Players } from "../../../../../common/interfaces/playersInfo/players";
import { ClubData } from "../../../../../common/interfaces/club/clubData";
import { usePlayerGroupStatsContext } from "../../../../../contexts/PlayerGroupStatsContext";
import { ContainerClubContent } from "../../../../../components/ContainerClubContent";
import PlayerNotFound from "../InfoPlayerTab/components/PlayerNotFound";
import ProfitInfoSection from "../InfoPlayerTab/components/ProfitInfoSection";
import CurrentContractCard from "./components/CurrentContractCard";
import TransferTimelineCard from "./components/TransferTimelineCard";
import { useContractHistory } from "./hooks/useContractHistory";
import Styles from "./ContractPlayerTab.module.css";

type ContractPlayerTabProps = {
  player?: Players;
  career: Career;
  season?: ClubData;
  notSeason?: boolean;
};

const ContractPlayerTab: React.FC<ContractPlayerTabProps> = ({
  player: propPlayer,
  career,
  season: propSeason,
  notSeason: propNotSeason,
}) => {
  const location = useLocation();
  const groupStatsCtx = usePlayerGroupStatsContext();
  const { seasonId: paramSeasonId } = useParams<{ seasonId?: string }>();
  const effectiveSeasonId = propSeason?.id ?? paramSeasonId;
  const isNotSeason =
    groupStatsCtx?.isGeralPage ??
    propNotSeason ??
    (location.pathname.includes("/Geral") || !effectiveSeasonId);

  const activeSeason = useMemo(() => {
    if (!effectiveSeasonId || !career?.clubData) return propSeason;
    return (
      career.clubData.find((s) => s.id === effectiveSeasonId) || propSeason
    );
  }, [career, effectiveSeasonId, propSeason]);

  const player = useMemo(() => {
    if (isNotSeason || !activeSeason || !propPlayer) return propPlayer;
    return activeSeason.players.find((p) => p.id === propPlayer.id) || propPlayer;
  }, [propPlayer, activeSeason, isNotSeason]);

  const { events, totalSpent, totalReceived } = useContractHistory(
    player,
    career,
  );

  if (!player) {
    return <PlayerNotFound />;
  }

  return (
    <ContainerClubContent>
      <div className={Styles.container}>
        <CurrentContractCard
          player={player}
          career={career}
          activeSeason={isNotSeason ? undefined : activeSeason}
        />
        {totalReceived > 0 && (
          <ProfitInfoSection
            buyValue={totalSpent}
            sellValue={totalReceived}
            currency={career.currency}
          />
        )}
        <TransferTimelineCard events={events} currency={career.currency} />
      </div>
    </ContainerClubContent>
  );
};

export default ContractPlayerTab;
