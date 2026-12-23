import { useSeasonsPlayerTab } from "./hooks/useSeasonsPlayerTab";
import PlayerSeason from "./components/PlayerSeason";
import { useRenderableSeasons } from "./hooks/useRenderableSeasons";
import { Career } from "../../../../../common/interfaces/Career";
import { Players } from "../../../../../common/interfaces/playersInfo/players";
import NoStatsMessage from "../../../../../components/NoStatsMessage";
import { useLocation } from "react-router-dom";
import { ClubData } from "../../../../../common/interfaces/club/clubData";
import { useMemo, useState } from "react";
import { useGroupAggregatedPlayers } from "../../../../../common/hooks/Players/useGroupAggregatedPlayers";
import { usePlayerGroupStatsContext } from "../../../../../contexts/PlayerGroupStatsContext";
import { PlayerSeasonSkeleton } from "../ui/PlayerSeasonSkeleton";
import { findPlayerInList } from "../../../../../common/utils/playerIdentity";
import StatsViewModeSelect, {
  PlayerStatsViewMode,
} from "../components/StatsViewModeSelect";
import { aggregatePlayerOpponentStats } from "../helpers/aggregatePlayerOpponentStats";

type SeasonsPlayerTabProps = {
  career: Career;
  player?: Players;
  season?: ClubData;
};

const SeasonsPlayerTab = ({
  player: propPlayer,
  career,
  season,
}: SeasonsPlayerTabProps) => {
  const location = useLocation();
  const searchParams = new URLSearchParams(location.search);
  const groupStatsCtx = usePlayerGroupStatsContext();
  const isFromGroup =
    groupStatsCtx?.isFromGroup ??
    (searchParams.get("fromGroup") === "true" ||
      location.pathname.includes("/CareerGroup"));
  const isNotSeason =
    groupStatsCtx?.isGeralPage ?? location.pathname.includes("/Geral");

  const { groupPlayers, isLoadingGroup } = useGroupAggregatedPlayers(
    career,
    isNotSeason && isFromGroup,
  );

  const player = useMemo(() => {
    if (!isNotSeason || !isFromGroup || !propPlayer) return propPlayer;
    return findPlayerInList(groupPlayers, propPlayer) || propPlayer;
  }, [isNotSeason, isFromGroup, propPlayer, groupPlayers]);

  const {
    expand,
    toggleExpand,
    seasonsPlayerPlayed,
    getSeasonString,
    getTrophiesWonInSeason,
    isLoadingSeasons,
  } = useSeasonsPlayerTab(career, player, isNotSeason, isFromGroup);

  const [viewMode, setViewMode] = useState<PlayerStatsViewMode>("Por Ligas");

  let renderableSeasons = useRenderableSeasons(seasonsPlayerPlayed, player);

  if (!isNotSeason && season) {
    renderableSeasons = renderableSeasons.filter(
      (s) => s.season.id === season.id,
    );
  }

  const opponentStatsBySeason = useMemo(() => {
    const map = new Map<string, ReturnType<typeof aggregatePlayerOpponentStats>>();
    if (viewMode !== "Por Oponentes") return map;

    renderableSeasons.forEach((rs) => {
      const key = `${rs.career.id}-${rs.season.id}`;
      map.set(
        key,
        aggregatePlayerOpponentStats(
          [{ season: rs.season, career: rs.career }],
          player,
        ),
      );
    });
    return map;
  }, [viewMode, renderableSeasons, player]);

  const displayedSeasons = useMemo(() => {
    if (viewMode === "Por Ligas") return renderableSeasons;
    return renderableSeasons.filter((rs) => {
      const key = `${rs.career.id}-${rs.season.id}`;
      return (opponentStatsBySeason.get(key)?.length ?? 0) > 0;
    });
  }, [viewMode, renderableSeasons, opponentStatsBySeason]);

  const uniqueSeasonsCount = useMemo(() => {
    if (!career?.clubData) return 1;
    const ids = new Set(career.clubData.map((c) => c.id));
    return ids.size;
  }, [career]);

  if (isLoadingGroup || isLoadingSeasons) {
    return <PlayerSeasonSkeleton count={uniqueSeasonsCount} />;
  }

  if (displayedSeasons.length === 0) {
    return (
      <>
        <StatsViewModeSelect value={viewMode} onChange={setViewMode} />
        <NoStatsMessage
          textOne="Nenhuma estatística encontrada"
          textTwo={
            viewMode === "Por Oponentes"
              ? "Este jogador não possui partidas finalizadas contra nenhum clube para exibir."
              : "Este jogador não possui nenhuma estatística registrada ou temporada válida para ser exibida."
          }
        />
      </>
    );
  }

  return (
    <>
      <StatsViewModeSelect value={viewMode} onChange={setViewMode} />
      {displayedSeasons.map((renderableSeason) => {
        const key = `${renderableSeason.career.id}-${renderableSeason.season.id}`;
        const seasonString = getSeasonString(
          renderableSeason.season.seasonNumber,
          renderableSeason.career,
        );
        const trophiesWonInSeason = getTrophiesWonInSeason(
          seasonString,
          renderableSeason.career,
        );

        return (
          <PlayerSeason
            key={key}
            season={renderableSeason.season}
            player={player}
            seasonString={seasonString}
            trophiesWonInSeason={trophiesWonInSeason}
            isExpanded={(expandKey) => !!expand[expandKey]}
            teamBadge={renderableSeason.career.teamBadge}
            toggleExpand={toggleExpand}
            viewMode={viewMode}
            opponentStats={opponentStatsBySeason.get(key)}
          />
        );
      })}
    </>
  );
};

export default SeasonsPlayerTab;
