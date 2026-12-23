import { useEffect, useMemo, useState } from "react";
import {
  AcademyPlayers,
  AcademyTournaments,
} from "../../../../../../../common/interfaces/AcademyData";
import { Career } from "../../../../../../../common/interfaces/Career";
import { ClubData } from "../../../../../../../common/interfaces/club/clubData";
import { Players } from "../../../../../../../common/interfaces/playersInfo/players";
import { PlayersCrudService } from "../../../../../../../common/services/ServicePlayers/PlayersCrudService";
import { getValidDate } from "../../../../../../../common/utils/Date";
import { getContinentByCountry } from "../../../../../../../common/utils/league";
import { compareAcademyDates } from "../../../../../../../pages/Academy/layouts/AcademyContent/components/FeedItem/helpers/extractDateInfo";
import { AcademyService } from "../../../../../../../pages/Academy/layouts/AcademyContent/services/AcademyService";

export interface PromotedAcademyPlayerItem
  extends Omit<AcademyPlayers, "shirtNumber"> {
  seasonNumber: number;
  shirtNumber: number | string;
}

export interface AcademyTournamentItem extends AcademyTournaments {
  seasonNumber: number;
}

interface UseAcademyTabDataParams {
  career: Career;
  season: ClubData;
  isGeral: boolean;
  isActive?: boolean;
}

function normalizeDateForCompare(dateStr?: string): string {
  if (!dateStr) return "";
  const isoMatch = dateStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    return `${isoMatch[3]}/${isoMatch[2]}/${isoMatch[1]}`;
  }
  return dateStr.trim();
}

function hasValidShirtNumber(
  shirtNumber?: number | string | null,
): shirtNumber is number | string {
  if (shirtNumber === undefined || shirtNumber === null) return false;
  return String(shirtNumber).trim() !== "";
}

function findMainSquadPlayer(
  academyPlayer: AcademyPlayers,
  mainPlayers: Players[],
): Players | undefined {
  const byAcademyId = mainPlayers.find(
    (p) =>
      p.academyData?.id === academyPlayer.id ||
      p.id === `academy-${academyPlayer.id}`,
  );
  if (byAcademyId) return byAcademyId;

  const targetName = academyPlayer.name.trim().toLowerCase();
  if (!targetName) return undefined;

  return mainPlayers.find(
    (p) => p.name.trim().toLowerCase() === targetName,
  );
}

export function useAcademyTabData({
  career,
  season,
  isGeral,
  isActive = true,
}: UseAcademyTabDataParams) {
  const [promotedPlayers, setPromotedPlayers] = useState<
    PromotedAcademyPlayerItem[]
  >([]);
  const [allAcademyPlayers, setAllAcademyPlayers] = useState<AcademyPlayers[]>(
    [],
  );
  const [tournaments, setTournaments] = useState<AcademyTournamentItem[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  const isEurope = useMemo(
    () => getContinentByCountry(career?.nation) === "Europa",
    [career?.nation],
  );

  const careerStartYear = useMemo(
    () => getValidDate(career?.createdAt)?.getFullYear() ?? new Date().getFullYear(),
    [career?.createdAt],
  );

  const seasonsToLoad = useMemo(() => {
    if (!isGeral) {
      return season?.id ? [season] : [];
    }
    return [...(career?.clubData || [])].sort(
      (a, b) => b.seasonNumber - a.seasonNumber,
    );
  }, [career?.clubData, isGeral, season]);

  useEffect(() => {
    if (!isActive || !career?.id || seasonsToLoad.length === 0) {
      setIsLoading(false);
      return;
    }

    let cancelled = false;

    const loadData = async () => {
      setIsLoading(true);
      try {
        const results = await Promise.all(
          seasonsToLoad.map(async (s) => {
            const [players, tourns, mainSquad] = await Promise.all([
              Array.isArray(s.academyPlayers)
                ? Promise.resolve(s.academyPlayers)
                : AcademyService.getPlayersAcademy(career.id, s.id),
              AcademyService.getTournamentsAcademy(career.id, s.id),
              Array.isArray(s.players)
                ? Promise.resolve(s.players)
                : Promise.resolve(
                    PlayersCrudService.getPlayersBySeason(career.id, s.id),
                  ).catch(() => [] as Players[]),
            ]);

            const fallbackPlayers =
              players.length > 0 ? players : s.academyPlayers || [];
            const effectiveMainSquad =
              mainSquad.length > 0 ? mainSquad : s.players || [];

            const promotedWithNumber = fallbackPlayers
              .filter((p) => p.status === "promoted")
              .reduce<PromotedAcademyPlayerItem[]>((acc, academyPlayer) => {
                const mainPlayer = findMainSquadPlayer(
                  academyPlayer,
                  effectiveMainSquad,
                );
                if (!mainPlayer || !hasValidShirtNumber(mainPlayer.shirtNumber)) {
                  return acc;
                }
                acc.push({
                  ...academyPlayer,
                  seasonNumber: s.seasonNumber,
                  shirtNumber: mainPlayer.shirtNumber,
                });
                return acc;
              }, []);

            return {
              seasonNumber: s.seasonNumber,
              allPlayers: fallbackPlayers,
              players: promotedWithNumber,
              tournaments: tourns.map((t) => ({
                ...t,
                seasonNumber: s.seasonNumber,
              })),
            };
          }),
        );

        if (cancelled) return;

        const allPromoted = results
          .flatMap((r) => r.players)
          .sort((a, b) => {
            const dateA = normalizeDateForCompare(a.exitDate || a.arrivalDate);
            const dateB = normalizeDateForCompare(b.exitDate || b.arrivalDate);
            if (dateA && dateB) {
              const fallbackYear =
                careerStartYear + Math.max(a.seasonNumber, b.seasonNumber) - 1;
              const diff = compareAcademyDates(
                dateB,
                dateA,
                isEurope,
                fallbackYear,
              );
              if (diff !== 0) return diff;
            }
            return b.seasonNumber - a.seasonNumber;
          });

        const allTournaments = results
          .flatMap((r) => r.tournaments)
          .sort((a, b) => {
            const dateA = normalizeDateForCompare(a.date);
            const dateB = normalizeDateForCompare(b.date);
            if (dateA && dateB) {
              const fallbackYear =
                careerStartYear + Math.max(a.seasonNumber, b.seasonNumber) - 1;
              const diff = compareAcademyDates(
                dateB,
                dateA,
                isEurope,
                fallbackYear,
              );
              if (diff !== 0) return diff;
            }
            return b.seasonNumber - a.seasonNumber;
          });

        setAllAcademyPlayers(results.flatMap((r) => r.allPlayers));
        setPromotedPlayers(allPromoted);
        setTournaments(allTournaments);
      } catch {
        if (!cancelled) {
          setAllAcademyPlayers([]);
          setPromotedPlayers([]);
          setTournaments([]);
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    };

    loadData();

    return () => {
      cancelled = true;
    };
  }, [career?.id, careerStartYear, isActive, isEurope, seasonsToLoad]);

  const titlesCount = useMemo(
    () => tournaments.filter((t) => t.isChampion).length,
    [tournaments],
  );

  return {
    promotedPlayers,
    allAcademyPlayers,
    tournaments,
    titlesCount,
    isLoading,
  };
}
