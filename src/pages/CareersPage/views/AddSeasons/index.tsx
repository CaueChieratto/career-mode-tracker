import { useEffect, useRef, useState } from "react";
import { FiChevronLeft, FiPlus, FiShield } from "react-icons/fi";
import Styles from "./AddSeasons.module.css";
import Load from "../../../../components/Load";
import EmptySeason from "../../../../ui/EmptySeason";
import NotFoundDisplay from "../../../../components/NotFoundDisplay";
import { useAddSeasons } from "./hooks/useAddSeasons";
import SeasonList from "./components/SeasonList";
import { ModalType } from "../../../../common/types/enums/ModalType";
import BottomMenu from "../../../../ui/BottomMenu";
import { useModalManager } from "../../../../common/hooks/Modal/UseModalManager";
import { Career } from "../../../../common/interfaces/Career";
import { toast } from "../../../../common/services/ToastService";
import { OverflowText } from "../../../../components/OverflowText";
import { AcademyService } from "../../../Academy/layouts/AcademyContent/services/AcademyService";
import { ColorsService } from "../../../../common/services/ColorsService";
import { buildClubHeaderGradient } from "../../../../components/HeaderSeason/helpers/buildClubGradient";

export type AddSeasonsProps = {
  careerId?: string;
  careers?: Career[];
  loadingCareers?: boolean;
  onClose?: () => void;
};

const AddSeasons = ({
  careerId,
  careers,
  loadingCareers,
  onClose,
}: AddSeasonsProps = {}) => {
  const {
    loading,
    career,
    clubColor,
    darkClubColor,
    handleAddSeason,
    goBack,
    ensureSeasonHydrated,
    ensureCareerHydrated,
  } = useAddSeasons({ careerId, careers, loadingCareers, onClose });

  const { activeModal } = useModalManager();
  const hasNotifiedMissingCareerRef = useRef(false);
  const [manageMode, setManageMode] = useState(false);
  const [badgeError, setBadgeError] = useState(false);

  useEffect(() => {
    setBadgeError(false);
  }, [career?.id, career?.teamBadge]);

  useEffect(() => {
    if (!career?.id) return;

    // Enquanto o usuário visualiza e escolhe a temporada em AddSeasons,
    // aquece os chunks e pré-hidrata silenciosamente as temporadas + Base da carreira.
    void import("../../../../ui/modals/SeasonConfigs").catch(() => {});
    void import("../../../Academy").catch(() => {});
    void import("../../../Match").catch(() => {});

    const seasons = career.clubData || [];
    if (seasons.length > 0) {
      const latestSeason = seasons.reduce((latest, current) =>
        current.seasonNumber > latest.seasonNumber ? current : latest,
      );
      if (latestSeason?.id && typeof ensureSeasonHydrated === "function") {
        void ensureSeasonHydrated(career.id, latestSeason.id, {
          silent: true,
        }).catch(() => {});
      }
      if (typeof ensureCareerHydrated === "function") {
        void ensureCareerHydrated(career.id, {
          includeAcademy: false,
          silent: true,
        }).catch(() => {});
      }
      void AcademyService.preloadAcademy(
        career.id,
        seasons.map((s) => s.id).filter(Boolean),
      ).catch(() => {});
    }
  }, [career?.id, career?.clubData, ensureSeasonHydrated, ensureCareerHydrated]);

  useEffect(() => {
    if (!loading && !career && !hasNotifiedMissingCareerRef.current) {
      hasNotifiedMissingCareerRef.current = true;
      toast.error("Carreira não encontrada!");
      onClose?.();
    } else if (career) {
      hasNotifiedMissingCareerRef.current = false;
    }
  }, [loading, career, onClose]);

  if (loading) return <Load />;

  if (!career) {
    return <NotFoundDisplay />;
  }

  const clubData = career.clubData || [];
  const seasonCount = clubData.length;
  const seasonsLabel = seasonCount === 1 ? "temporada" : "temporadas";
  const heroSubtitle = career.managerName
    ? `${career.managerName} · ${seasonCount} ${seasonsLabel}`
    : `${seasonCount} ${seasonsLabel}`;

  const selectedColor =
    ColorsService.getColorSaved(career.id) || career.colorsTeams?.[0];
  const heroBackground = buildClubHeaderGradient(
    career.colorsTeams,
    clubColor,
    darkClubColor,
    selectedColor,
  );

  return (
    <>
      <div className={Styles.container}>
        <header className={Styles.topBar}>
          <button
            type="button"
            className={Styles.backBtn}
            onClick={goBack}
            aria-label="Voltar"
          >
            <FiChevronLeft size={19} /> Voltar
          </button>

          <div className={Styles.topBarCenter}>
            <span className={Styles.topBarClub}>
              <OverflowText text={career.clubName} />
            </span>
            <h1 className={Styles.topBarTitle}>Selecionar temporadas</h1>
          </div>

          <div className={Styles.topBarRight}>
            {seasonCount > 0 && (
              <button
                type="button"
                className={Styles.manageBtn}
                data-active={manageMode ? "true" : "false"}
                onClick={() => setManageMode((prev) => !prev)}
              >
                {manageMode ? "Concluir" : "Gerenciar"}
              </button>
            )}
          </div>
        </header>

        <main className={Styles.content}>
          <section className={Styles.heroCard} style={heroBackground}>
            <div className={Styles.heroClubRow}>
              <div
                className={Styles.heroBadgeBox}
                style={{ backgroundColor: clubColor }}
              >
                {career.teamBadge && !badgeError ? (
                  <img
                    src={career.teamBadge}
                    alt={`Badge do ${career.clubName}`}
                    className={Styles.heroBadgeImg}
                    onError={() => setBadgeError(true)}
                  />
                ) : (
                  <FiShield size={22} color="#ffffff" />
                )}
              </div>

              <div className={Styles.heroClubInfo}>
                <h2 className={Styles.heroClubName}>
                  <OverflowText text={career.clubName} />
                </h2>
                <p className={Styles.heroClubMeta}>{heroSubtitle}</p>
              </div>
            </div>

            <button
              type="button"
              className={Styles.heroAddBtn}
              onClick={() => handleAddSeason(career)}
              style={{
                backgroundColor: clubColor,
                borderColor: darkClubColor,
              }}
            >
              <FiPlus size={17} />
              <span>Adicionar Temporada</span>
            </button>
          </section>

          {clubData && clubData.length > 0 ? (
            <SeasonList
              clubData={clubData}
              careerId={career.id}
              career={career}
              clubColor={clubColor}
              manageMode={manageMode}
            />
          ) : (
            <EmptySeason />
          )}
        </main>
      </div>
      {activeModal === ModalType.NONE && <BottomMenu noHavePlayers />}
    </>
  );
};

export default AddSeasons;
