import { useMemo } from "react";
import { useSeasons } from "../../hooks/useSeasons";
import { ClubData } from "../../../../../../common/interfaces/club/clubData";
import Styles from "./SeasonList.module.css";
import { sortSeasonsByNumber } from "../../../../../../common/utils/Sorts";
import { useModalManager } from "../../../../../../common/hooks/Modal/UseModalManager";
import { ModalType } from "../../../../../../common/types/enums/ModalType";
import ModalManager from "../../../../../../common/constants/ModalManager";
import { Career } from "../../../../../../common/interfaces/Career";
import SeasonCard from "../../ui/SeasonCard";
import {
  getSeasonStartYear,
  isEuropeanSeason,
} from "../../../../../../common/utils/Date";

type SeasonListProps = {
  clubData: ClubData[];
  careerId: string;
  career: Career;
  clubColor?: string;
  manageMode?: boolean;
};

const formatSeasonTitle = (
  createdAt: unknown,
  nation: string | undefined,
  seasonNumber: number,
): string => {
  const startYear = getSeasonStartYear(createdAt, seasonNumber);
  if (isEuropeanSeason(nation)) {
    const endShort = String(startYear + 1).slice(-2);
    return `Temporada ${startYear}/${endShort}`;
  }
  return `Temporada ${startYear}`;
};

const SeasonList = ({
  clubData,
  careerId,
  career,
  clubColor = "#0a389e",
  manageMode = false,
}: SeasonListProps) => {
  const {
    handleNavigateToSeason,
    handleDeleteSeason,
    deletingSeasonId,
  } = useSeasons(careerId);

  const {
    activeModal,
    openModal,
    closeModal,
    selectedSeason,
    selectedCareer,
    setSelectedCareer,
  } = useModalManager();

  const sortedClubData = useMemo(() => {
    const seen = new Set<string>();
    const uniqueSeasons: ClubData[] = [];
    for (const season of clubData || []) {
      const key = season.id || `season-${season.seasonNumber}`;
      if (!seen.has(key)) {
        seen.add(key);
        uniqueSeasons.push(season);
      }
    }
    return sortSeasonsByNumber(uniqueSeasons);
  }, [clubData]);

  return (
    <section className={Styles.groupedList}>
      {sortedClubData.map((season) => (
        <div key={season.id} className={Styles.listItem}>
          <SeasonCard
            season={season}
            title={formatSeasonTitle(
              career.createdAt,
              career.nation,
              season.seasonNumber,
            )}
            clubColor={clubColor}
            isLoading={deletingSeasonId === season.id}
            onClick={() => {
              if (deletingSeasonId) return;
              openModal(ModalType.SEASON_CONFIGS, career, season);
            }}
            onDelete={
              manageMode
                ? () => handleDeleteSeason(season.id, season.seasonNumber)
                : undefined
            }
          />
        </div>
      ))}

      {activeModal !== ModalType.NONE && (
        <ModalManager
          activeModal={activeModal}
          selectedCareer={selectedCareer?.id ? selectedCareer : career}
          setSelectedCareer={setSelectedCareer}
          selectedSeason={selectedSeason}
          onClose={closeModal}
          onNavigateSeason={handleNavigateToSeason}
          career={selectedCareer?.id ? selectedCareer : career}
        />
      )}

      <div className={Styles.listItem}>
        <SeasonCard
          title="Geral"
          isGeneral
          clubColor={clubColor}
          onClick={() => {
            if (deletingSeasonId) return;
            openModal(ModalType.SEASON_CONFIGS, career, {
              id: "geral",
              seasonNumber: 0,
            } as unknown as ClubData);
          }}
        />
      </div>
    </section>
  );
};

export default SeasonList;
