import { useState, useEffect, useMemo } from "react";
import { useParams, useLocation } from "react-router-dom";
import { CareerGroup } from "../../common/interfaces/CareerGroup";
import Load from "../../components/Load";
import NotFoundDisplay from "../../components/NotFoundDisplay";
import SectionView from "../../layout/SectionView";
import { getGroupTabsConfig } from "./config/groupTabsConfig";
import { useGroupSeasonView } from "./hooks/useGroupSeasonView";
import { ServiceCareerGroup } from "./services/ServiceCareerGroup";
import { GroupCareerContext } from "./contexts/GroupCareerContext";
import { auth } from "../../common/services/Firebase";
import { getValidDate } from "../../common/utils/Date";
import BottomMenu from "../../ui/BottomMenu";
import type { GroupHeaderData } from "../../components/HeaderSeason/components/GroupCollapsibleHeader";

export const GroupCareerPage = () => {
  const { groupId } = useParams<{ groupId: string }>();
  const location = useLocation();
  const stateSave = location.state?.save as CareerGroup | undefined;

  const [save, setSave] = useState<CareerGroup | undefined>(stateSave);
  const [fetching, setFetching] = useState(!stateSave);
  const [hasOpenScreen, setHasOpenScreen] = useState(false);

  const tabsConfig = useMemo(() => getGroupTabsConfig(), []);

  useEffect(() => {
    if (!groupId) return;

    let active = true;
    const unsubscribe = auth.onAuthStateChanged((user) => {
      if (!active) return;
      if (user) {
        if (!stateSave) {
          setFetching(true);
          ServiceCareerGroup.getById(groupId)
            .then((data) => {
              if (active) setSave(data ?? undefined);
            })
            .catch((error) => {
              console.error("Erro ao buscar grupo:", error);
            })
            .finally(() => {
              if (active) setFetching(false);
            });
        } else {
          ServiceCareerGroup.revalidateIfStale(groupId, stateSave)
            .then((fresh) => {
              if (active && fresh && fresh !== stateSave) {
                setSave(fresh);
              }
            })
            .catch((error) => {
              console.error("Erro ao revalidar grupo:", error);
            });
        }
      } else {
        setFetching(false);
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [groupId, stateSave]);

  const { loading, groupPlayers, seasonsByCareer, groupCareer } =
    useGroupSeasonView(
      save ?? {
        id: "",
        managerName: "",
        careers: [],
        careerIds: [],
        createdAt: new Date(),
      },
    );

  const groupHeaderData = useMemo<GroupHeaderData | undefined>(() => {
    if (!save) return undefined;

    const sortedCareers = [...(save.careers ?? [])].sort(
      (a, b) =>
        getValidDate(a.createdAt).getTime() -
        getValidDate(b.createdAt).getTime(),
    );

    const trophiesCount = sortedCareers.reduce(
      (sum, careerItem) => sum + (careerItem.trophies?.length ?? 0),
      0,
    );

    let wins = 0;
    let draws = 0;
    let totalPlayed = 0;
    let seasonsWithMatches = 0;

    for (const entry of seasonsByCareer ?? []) {
      const clubName = entry.clubName;
      let seasonPlayed = 0;

      for (const match of entry.season?.matches ?? []) {
        const res = String(match.result ?? "").toUpperCase();
        if (res === "V" || res === "WIN") {
          wins += 1;
          totalPlayed += 1;
          seasonPlayed += 1;
        } else if (res === "E" || res === "DRAW") {
          draws += 1;
          totalPlayed += 1;
          seasonPlayed += 1;
        } else if (res === "D" || res === "LOSS") {
          totalPlayed += 1;
          seasonPlayed += 1;
        } else if (
          match.status === "FINISHED" &&
          match.homeScore !== undefined &&
          match.awayScore !== undefined
        ) {
          const isHome = match.homeTeam === clubName;
          const userGoals = isHome ? match.homeScore : match.awayScore;
          const oppGoals = isHome ? match.awayScore : match.homeScore;
          if (userGoals > oppGoals) wins += 1;
          else if (userGoals === oppGoals) draws += 1;
          totalPlayed += 1;
          seasonPlayed += 1;
        }
      }

      if (seasonPlayed > 0) {
        seasonsWithMatches += 1;
      }
    }

    const totalSeasonsCount = seasonsByCareer?.length ?? 0;
    const hasEnoughMatchesCoverage =
      totalSeasonsCount > 0 &&
      totalPlayed > 0 &&
      seasonsWithMatches / totalSeasonsCount >= 0.5;

    const winRatePercentage = hasEnoughMatchesCoverage
      ? Math.round(((wins * 3 + draws) / (totalPlayed * 3)) * 100)
      : null;

    return {
      managerName: save.managerName,
      clubs: sortedCareers.map((c) => ({
        id: c.id,
        name: c.clubName,
        badge: c.teamBadge,
      })),
      totalSeasons: seasonsByCareer.length || 1,
      trophiesCount,
      winRatePercentage,
    };
  }, [save, seasonsByCareer]);

  if (fetching || (save && loading)) return <Load />;
  if (!save || !groupCareer || !seasonsByCareer[0]?.season)
    return <NotFoundDisplay />;

  return (
    <GroupCareerContext.Provider
      value={{ save, seasonsByCareer, groupPlayers }}
    >
      <SectionView
        notSeason
        title={save.managerName}
        career={groupCareer}
        season={seasonsByCareer[0].season}
        tabsConfig={tabsConfig}
        onScreenChange={setHasOpenScreen}
        tabStorageKey={`group-tab-${save.id}`}
        groupHeaderData={groupHeaderData}
      />

      {!hasOpenScreen && <BottomMenu />}
    </GroupCareerContext.Provider>
  );
};
