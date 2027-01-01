import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ClubData } from "../../../interfaces/club/clubData";
import { useCareers } from "../../Career/UseCareer";
import { useOpenTransfersModal } from "../../Modal/UseOpenTransfersModal";
import { useAggregatedPlayers } from "../../Players/UseAggregatedPlayers";
import { getSeasonTabsConfig } from "../../../config/seasonTabsConfig";
import { aggregateFinancialReports } from "../../../services/ServiceFinance/aggregation";

export const useSeasonView = (isGeralPage: boolean, isPlayer?: boolean) => {
  const { careerId, seasonId } = useParams<{
    careerId: string;
    seasonId?: string;
  }>();
  const navigate = useNavigate();
  const { careers, loading, ensureSeasonHydrated, ensureCareerHydrated } =
    useCareers();

  const career = useMemo(
    () => careers.find((c) => c.id === careerId),
    [careers, careerId],
  );

  const [hydrating, setHydrating] = useState(false);

  const needsHydration = useMemo(() => {
    if (!career || !career.clubData || career.clubData.length === 0) {
      return false;
    }
    if (isGeralPage) {
      return career.clubData.some(
        (s) => !Array.isArray(s.matches) || !Array.isArray(s.players),
      );
    }
    const target = career.clubData.find((s) => s.id === seasonId);
    if (!target) return false;
    return !Array.isArray(target.matches) || !Array.isArray(target.players);
  }, [career, isGeralPage, seasonId]);

  useEffect(() => {
    if (!career?.id || !needsHydration) return;
    let active = true;
    setHydrating(true);
    const task = isGeralPage
      ? ensureCareerHydrated?.(career.id)
      : seasonId
        ? ensureSeasonHydrated?.(career.id, seasonId)
        : Promise.resolve(undefined);

    Promise.resolve(task)
      .catch((error) => {
        console.error("Erro ao hidratar dados da temporada:", error);
      })
      .finally(() => {
        if (active) setHydrating(false);
      });

    return () => {
      active = false;
    };
  }, [
    career?.id,
    needsHydration,
    isGeralPage,
    seasonId,
    ensureCareerHydrated,
    ensureSeasonHydrated,
  ]);

  const aggregatedPlayers = useAggregatedPlayers(
    isGeralPage ? career : undefined,
  );

  const latestSeason = useMemo(() => {
    if (!career || !career.clubData || career.clubData.length === 0) {
      return undefined;
    }
    return career.clubData.reduce((latest: ClubData, current: ClubData) => {
      return current.seasonNumber > latest.seasonNumber ? current : latest;
    });
  }, [career]);

  const seasonData = useMemo(() => {
    if (isGeralPage) {
      if (!latestSeason) return undefined;
      return {
        ...latestSeason,
        players: aggregatedPlayers,
        financialReport: career ? aggregateFinancialReports(career) : undefined,
      };
    }
    return career?.clubData.find((s) => s.id === seasonId);
  }, [isGeralPage, career, seasonId, latestSeason, aggregatedPlayers]);

  const tabsConfig = useMemo(() => {
    if (!career) return [];

    if (isGeralPage) {
      if (!latestSeason) return [];
      return getSeasonTabsConfig(career, latestSeason.id, navigate, !!isPlayer, true);
    }
    if (!seasonId) return [];
    return getSeasonTabsConfig(career, seasonId, navigate, !!isPlayer, false);
  }, [career, seasonId, navigate, isGeralPage, latestSeason, isPlayer]);

  const {
    isModalOpen,
    transferType,
    playersToShow,
    handleOpenTransfers,
    handleCloseModal,
    proposals,
    proposalsArrivals,
    proposalsExits,
    proposalsRenewals,
  } = useOpenTransfersModal(
    career,
    isGeralPage ? (latestSeason ?? undefined) : seasonData,
  );

  return {
    loading: loading || hydrating || needsHydration,
    career,
    careers,
    season: seasonData,
    tabsConfig,
    isModalOpen,
    transferType,
    playersToShow,
    handleOpenTransfers,
    handleCloseModal,
    proposals,
    proposalsArrivals,
    proposalsExits,
    proposalsRenewals,
  };
};
