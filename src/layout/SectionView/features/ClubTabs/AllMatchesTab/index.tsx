import { useEffect, useState, useMemo, useRef } from "react";
import { useLocation } from "react-router-dom";
import { Career } from "../../../../../common/interfaces/Career";
import { ClubData } from "../../../../../common/interfaces/club/clubData";
import { Players } from "../../../../../common/interfaces/playersInfo/players";
import { ContainerClubContent } from "../../../../../components/ContainerClubContent";
import NoStatsMessage from "../../../../../components/NoStatsMessage";
import { ButtonsSwitch } from "../../../../../components/ButtonsSwitch";
import Button from "../../../../../components/Button";
import { MatchCard } from "./components/MatchCard";
import { MatchStatus } from "../../../../../common/interfaces/MatchStatus";
import { MONTH_OPTIONS, MONTH_TO_NUM } from "./constants/MONTH_OPTIONS";
import { getSeasonDateRange } from "../../../../../common/utils/GetSeasonDateRange";
import { processMatches } from "./helpers/processMatches";
import { SectionScreen } from "../../../config/screens";
import { MatchesContext } from "./contexts/MatchesContext";
import {
  findPlayerInList,
  isSamePlayerId,
} from "../../../../../common/utils/playerIdentity";
import { NavigationSessionStore } from "../../../../../common/services/NavigationSessionStore";
import { useScrollAnchorRestore } from "../../../../../common/hooks/useScrollAnchorRestore";

type AllMatchesTabProps = {
  season: ClubData;
  career: Career;
  onAddBadge?: (teamName: string) => void;
  player?: Players;
  onOpenScreen?: (screen: SectionScreen) => void;
};

const PAGE_SIZE = 30;

export const AllMatchesTab = ({
  season,
  career,
  onAddBadge,
  player,
  onOpenScreen,
}: AllMatchesTabProps) => {
  const location = useLocation();

  const isGeralUrl = location.pathname.includes("/Geral");
  const isGeralPage = isGeralUrl;
  const isPlayerView = Boolean(player);
  const storageKeySuffix = isPlayerView
    ? `player_${player?.id}_${isGeralUrl ? "geral" : season.id}`
    : isGeralUrl
      ? "geral"
      : season.id;
  const filterScopeKey = isPlayerView
    ? `player:${player?.id}`
    : isGeralUrl
      ? "club:geral"
      : `club:${season.id}`;

  const playerMatchingIds = useMemo(() => {
    if (!player) return new Set<string>();
    const ids = new Set<string>();
    ids.add(player.id);
    if (player.playedWithUs) ids.add(player.playedWithUs);

    career.clubData?.forEach((s) => {
      s.players?.forEach((p) => {
        if (findPlayerInList([p], player)) {
          ids.add(p.id);
          if (p.playedWithUs) ids.add(p.playedWithUs);
        }
      });
    });

    return ids;
  }, [career.clubData, player]);

  const savedFilters = useMemo(
    () => NavigationSessionStore.getAllMatchesFilters(filterScopeKey),
    [filterScopeKey],
  );

  const [activeTab, setActiveTab] = useState<MatchStatus | string>(() => {
    const fromLocal = localStorage.getItem(`matchActiveTab_${storageKeySuffix}`);
    return fromLocal || savedFilters?.activeTab || "SCHEDULED";
  });
  const [selectedMonth, setSelectedMonth] = useState<string>(() => {
    const fromLocal = localStorage.getItem(
      `matchSelectedMonth_${storageKeySuffix}`,
    );
    return fromLocal || savedFilters?.selectedMonth || "Tudo";
  });
  const [selectedSeasonLabel, setSelectedSeasonLabel] = useState<string>(() => {
    const fromLocal = localStorage.getItem(
      `matchSelectedSeason_${storageKeySuffix}`,
    );
    return fromLocal || savedFilters?.selectedSeason || "Todas";
  });

  const seasonOptions = useMemo(() => {
    const availableSeasons =
      career.clubData?.filter((s) => {
        if (!player) return true;

        return s.matches?.some((m) =>
          m.playerStats?.some(
            (ps) =>
              (playerMatchingIds.has(ps.playerId) ||
                isSamePlayerId(ps.playerId, player)) &&
              (ps.minutesPlayed ?? 0) > 0,
          ),
        );
      }) || [];

    return [
      "Todas",
      ...availableSeasons.map((s) => `Temporada ${s.seasonNumber}`),
    ];
  }, [career.clubData, player, playerMatchingIds]);

  const effectiveSeasonLabel = seasonOptions.includes(selectedSeasonLabel)
    ? selectedSeasonLabel
    : "Todas";

  const selectedSeasonId =
    effectiveSeasonLabel === "Todas"
      ? undefined
      : career.clubData?.find(
          (s) => `Temporada ${s.seasonNumber}` === effectiveSeasonLabel,
        )?.id;

  const effectiveSeasonId = isGeralPage ? selectedSeasonId : season.id;

  const monthOptions = useMemo(() => {
    const { startDate } = getSeasonDateRange(
      season.seasonNumber,
      career.createdAt,
      career.nation,
    );
    const months = MONTH_OPTIONS.slice(1);
    const startIndex = months.findIndex(
      (month) => MONTH_TO_NUM[month] === startDate.getMonth() + 1,
    );
    const orderedMonths = [
      ...months.slice(startIndex),
      ...months.slice(0, startIndex),
    ];

    if (!player) {
      return [MONTH_OPTIONS[0], ...orderedMonths];
    }

    const playerSeasonMatches = processMatches({
      season,
      career,
      isGeralPage,
      activeTab: "FINISHED",
      selectedMonth: "Tudo",
      selectedSeasonId: effectiveSeasonId,
      playerId: player.id,
      matchingPlayerIds: playerMatchingIds,
      forceFinished: true,
    });

    const playedMonthNumbers = new Set<number>();
    playerSeasonMatches.forEach((m) => {
      const monthNum = Number(m.date?.split("/")[1]);
      if (!Number.isNaN(monthNum) && monthNum > 0) {
        playedMonthNumbers.add(monthNum);
      }
    });

    const exclusiveMonths = orderedMonths.filter((month) =>
      playedMonthNumbers.has(MONTH_TO_NUM[month]),
    );

    return [MONTH_OPTIONS[0], ...exclusiveMonths];
  }, [
    season,
    career,
    isGeralPage,
    effectiveSeasonId,
    player,
    playerMatchingIds,
  ]);

  const effectiveMonth = monthOptions.includes(selectedMonth)
    ? selectedMonth
    : "Tudo";

  const prevStorageKeyRef = useRef(storageKeySuffix);

  useEffect(() => {
    if (prevStorageKeyRef.current !== storageKeySuffix) {
      prevStorageKeyRef.current = storageKeySuffix;
      const nextFilters =
        NavigationSessionStore.getAllMatchesFilters(filterScopeKey);
      const nextTab =
        localStorage.getItem(`matchActiveTab_${storageKeySuffix}`) ||
        nextFilters?.activeTab ||
        "SCHEDULED";
      const nextMonth =
        localStorage.getItem(`matchSelectedMonth_${storageKeySuffix}`) ||
        nextFilters?.selectedMonth ||
        "Tudo";
      const nextSeason =
        localStorage.getItem(`matchSelectedSeason_${storageKeySuffix}`) ||
        nextFilters?.selectedSeason ||
        "Todas";
      setActiveTab(nextTab);
      setSelectedMonth(nextMonth);
      setSelectedSeasonLabel(nextSeason);
      return;
    }

    NavigationSessionStore.setAllMatchesFilters(filterScopeKey, {
      activeTab: String(activeTab),
      selectedMonth,
      selectedSeason: selectedSeasonLabel,
    });
    localStorage.setItem(
      `matchActiveTab_${storageKeySuffix}`,
      String(activeTab),
    );
    localStorage.setItem(
      `matchSelectedMonth_${storageKeySuffix}`,
      selectedMonth,
    );
    localStorage.setItem(
      `matchSelectedSeason_${storageKeySuffix}`,
      selectedSeasonLabel,
    );
  }, [
    activeTab,
    selectedMonth,
    selectedSeasonLabel,
    filterScopeKey,
    storageKeySuffix,
  ]);

  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const handleActiveTabChange = (nextTab: MatchStatus | string) => {
    setActiveTab(nextTab);
    setVisibleCount(PAGE_SIZE);
    localStorage.setItem(`matchActiveTab_${storageKeySuffix}`, String(nextTab));
  };

  const handleMonthChange = (nextMonth: string) => {
    setSelectedMonth(nextMonth);
    setVisibleCount(PAGE_SIZE);
    localStorage.setItem(`matchSelectedMonth_${storageKeySuffix}`, nextMonth);
  };

  const handleSeasonChange = (nextSeason: string) => {
    setSelectedSeasonLabel(nextSeason);
    setVisibleCount(PAGE_SIZE);
    localStorage.setItem(
      `matchSelectedSeason_${storageKeySuffix}`,
      nextSeason,
    );
  };

  useEffect(() => {
    const pending = NavigationSessionStore.peekClickAnchor("all_matches");
    if (!pending?.anchorSelector?.startsWith("#match-card-")) return;

    const targetMatchId = pending.anchorSelector.replace("#match-card-", "");
    const allMatchesList = isGeralPage
      ? career.clubData?.flatMap((s) => s.matches || []) || []
      : season.matches || [];

    const targetMatch = allMatchesList.find(
      (m) => m.matchesId === targetMatchId,
    );
    if (!targetMatch) return;

    const expectedTab =
      targetMatch.status === "FINISHED" ? "FINISHED" : "SCHEDULED";
    if (activeTab !== expectedTab) {
      setActiveTab(expectedTab);
      localStorage.setItem(
        `matchActiveTab_${storageKeySuffix}`,
        String(expectedTab),
      );
    }

    const matchMonthNum = Number(targetMatch.date?.split("/")[1]);
    const isVisibleInSelectedMonth =
      selectedMonth === "Tudo" ||
      (Boolean(MONTH_TO_NUM[selectedMonth]) &&
        matchMonthNum === MONTH_TO_NUM[selectedMonth]);

    if (!isVisibleInSelectedMonth) {
      setSelectedMonth("Tudo");
      localStorage.setItem(`matchSelectedMonth_${storageKeySuffix}`, "Tudo");
    }
  }, [
    career.clubData,
    season.matches,
    isGeralPage,
    activeTab,
    selectedMonth,
    storageKeySuffix,
  ]);

  const matches = useMemo(
    () =>
      processMatches({
        season,
        career,
        isGeralPage,
        activeTab,
        selectedMonth: effectiveMonth,
        selectedSeasonId: effectiveSeasonId,
        playerId: player?.id,
        matchingPlayerIds: playerMatchingIds,
        forceFinished: isPlayerView,
      }),
    [
      season,
      career,
      isGeralPage,
      activeTab,
      effectiveMonth,
      effectiveSeasonId,
      player?.id,
      playerMatchingIds,
      isPlayerView,
    ],
  );

  const matchSeasonMap = useMemo(() => {
    const map = new Map<string | number, ClubData>();
    if (!isGeralPage || !career.clubData) return map;

    for (const s of career.clubData) {
      for (const m of s.matches ?? []) {
        if (m.matchesId !== undefined && !map.has(m.matchesId)) {
          map.set(m.matchesId, s);
        }
      }
    }

    return map;
  }, [isGeralPage, career.clubData]);

  const pendingAnchor = NavigationSessionStore.peekClickAnchor("all_matches");
  let anchorTargetCount = 0;
  if (pendingAnchor?.anchorSelector?.startsWith("#match-card-")) {
    const targetId = pendingAnchor.anchorSelector.slice("#match-card-".length);
    const targetIndex = matches.findIndex(
      (m) => String(m.matchesId ?? "") === targetId,
    );
    if (targetIndex >= 0) {
      anchorTargetCount = Math.ceil((targetIndex + 1) / PAGE_SIZE) * PAGE_SIZE;
    }
  }

  const effectiveVisibleCount = Math.max(visibleCount, anchorTargetCount);
  const visibleMatches = useMemo(
    () => matches.slice(0, effectiveVisibleCount),
    [matches, effectiveVisibleCount],
  );
  const hasMoreMatches = visibleMatches.length < matches.length;

  useScrollAnchorRestore("all_matches", [
    visibleMatches,
    activeTab,
    effectiveMonth,
  ]);

  const matchesContextValue = useMemo(
    () => ({ career, isGeralPage, onAddBadge, onOpenScreen }),
    [career, isGeralPage, onAddBadge, onOpenScreen],
  );

  return (
    <MatchesContext.Provider value={matchesContextValue}>
      <ContainerClubContent isMatch>
        <ButtonsSwitch
          isMatches={!isPlayerView}
          isGeralPage={isGeralPage}
          selectOptions={monthOptions}
          selectValue={effectiveMonth}
          onSelectChange={handleMonthChange}
          activeTab={isPlayerView ? undefined : activeTab}
          setActiveTab={isPlayerView ? undefined : handleActiveTabChange}
          seasonOptions={isGeralPage ? seasonOptions : undefined}
          seasonValue={isGeralPage ? effectiveSeasonLabel : undefined}
          onSeasonChange={isGeralPage ? handleSeasonChange : undefined}
        />
        {!matches.length ? (
          <NoStatsMessage
            textOne="Nenhuma partida encontrada"
            textTwo={
              player
                ? "O jogador ainda não tem partidas com minutos jogados."
                : "Primeiro, adicione as partidas do time."
            }
          />
        ) : (
          <>
            {visibleMatches.map((match) => {
              const matchSeason =
                isGeralPage && match.matchesId
                  ? matchSeasonMap.get(match.matchesId) || season
                  : season;
              const playerStat = player
                ? match.playerStats?.find(
                    (p) =>
                      playerMatchingIds.has(p.playerId) ||
                      isSamePlayerId(p.playerId, player),
                  )
                : undefined;

              return (
                <MatchCard
                  key={
                    match.matchesId ||
                    `${match.date}-${match.homeTeam}-${match.awayTeam}`
                  }
                  match={match}
                  season={matchSeason}
                  playerStat={playerStat}
                />
              );
            })}
            {hasMoreMatches && (
              <Button
                isActive
                fontSize="medium"
                fontWeight="bold"
                onClick={() =>
                  setVisibleCount(
                    (prev) => Math.max(prev, effectiveVisibleCount) + PAGE_SIZE,
                  )
                }
              >
                Mostrar mais partidas ({matches.length - visibleMatches.length})
              </Button>
            )}
          </>
        )}
      </ContainerClubContent>
    </MatchesContext.Provider>
  );
};
