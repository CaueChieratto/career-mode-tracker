import { Dispatch, SetStateAction, useEffect, useState } from "react";
import { Career } from "../../../common/interfaces/Career";
import Button from "../../../components/Button";
import AddTrophies from "./ui/AddTrophies";
import Styles from "./SeasonConfigs.module.css";
import {
  IoOptionsOutline,
  IoPeopleOutline,
  IoBusinessOutline,
} from "react-icons/io5";
import { GiTrophiesShelf } from "react-icons/gi";
import { CardsModal } from "./components/CardsModal";
import { SelectLeagues } from "./ui/SelectLeagues";
import { useSeasonConfigs } from "./hooks/useSeasonConfigs";
import { SEASON_ENTER_LABEL } from "./constants/seasonLabels";
import { ClubData } from "../../../common/interfaces/club/clubData";
import { BsCurrencyExchange } from "react-icons/bs";
import { SelectCurrency } from "./ui/SelectCurrency";
import { AcademyConfigs } from "./ui/AcademyConfigs";
import { useAcademyConfigs } from "./ui/AcademyConfigs/hooks/useAcademyConfigs";
import { useNavigate } from "react-router-dom";
import {
  ensureCareerHydrated,
  ensureSeasonHydrated,
} from "../../../common/hooks/Career/UseCareer";
import { AcademyService } from "../../../pages/Academy/layouts/AcademyContent/services/AcademyService";
import { toast } from "../../../common/services/ToastService";

type SeasonConfigsProps = {
  career: Career;
  setSelectedCareer: Dispatch<SetStateAction<Career>>;
  onNavigate: () => void | Promise<void>;
  onEnteringChange?: (entering: boolean) => void;
  onBeforeNavigate?: () => void;
  seasonName: string;
  season: ClubData;
  isGeral?: boolean;
};

export const SeasonConfigs = ({
  career,
  setSelectedCareer,
  onNavigate,
  onEnteringChange,
  onBeforeNavigate,
  seasonName,
  season,
  isGeral,
}: SeasonConfigsProps) => {
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [isEntering, setIsEntering] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    return () => {
      localStorage.removeItem(`@academy_viewState_${career.id}`);
    };
  }, [career.id]);

  const {
    view,
    setView,
    currentSeasonId,
    country,
    selectedLeagues,
    setSelectedLeagues,
    clubColor,
    darkClubColor,
    canProceed,
  } = useSeasonConfigs({ career, season, setSelectedCareer });

  const updatedSeason =
    career.clubData.find((s) => s.id === (season?.id || currentSeasonId)) || season;

  useEffect(() => {
    if (!career?.id) return;

    if (!isGeral && canProceed) {
      if (currentSeasonId) {
        void ensureSeasonHydrated(career.id, currentSeasonId, {
          silent: true,
        }).catch(() => {});
        void AcademyService.preloadAcademy(career.id, [currentSeasonId]).catch(
          () => {},
        );
      }
      return;
    }

    if (isGeral) {
      void import("../../../pages/Academy").catch(() => {});
      void ensureCareerHydrated(career.id, {
        includeAcademy: false,
        silent: true,
      }).catch(() => {});
      const seasonIds = (career.clubData || []).map((s) => s.id);
      if (seasonIds.length > 0) {
        void AcademyService.preloadAcademy(career.id, seasonIds).catch(() => {});
      }
    }
  }, [career?.id, career?.clubData, isGeral, canProceed, currentSeasonId]);

  useEffect(() => {
    if (!isGeral || !selectedPath) return;
    if (selectedPath.endsWith("/Academy")) {
      void import("../../../pages/Academy").catch(() => {});
    }
  }, [isGeral, selectedPath]);

  const seasonForTrophies: ClubData = {
    ...updatedSeason,
    leagues: selectedLeagues,
  };

  const { isSaving: isSavingAcademy, handleSaveAcademy } = useAcademyConfigs({
    career,
    setSelectedCareer,
  });

  const updateEnteringState = (next: boolean) => {
    setIsEntering(next);
    onEnteringChange?.(next);
  };

  const handleEnterSeason = async () => {
    if (isEntering) return;
    updateEnteringState(true);
    try {
      // Dispara a hidratação sem bloquear a navegação: a rota de destino
      // reutiliza a mesma promise em voo se ainda não tiver terminado.
      if (career?.id && currentSeasonId) {
        void ensureSeasonHydrated(career.id, currentSeasonId, {
          silent: true,
        }).catch(() => {});
      }
      document.body.classList.remove("modal-open");
      await Promise.resolve(onNavigate());
    } catch (error) {
      console.error("Erro ao carregar temporada:", error);
      toast.error("Não foi possível carregar os dados da temporada. Tente novamente.");
      updateEnteringState(false);
    }
  };

  const handleEnterGeralTarget = async () => {
    if (!selectedPath || isEntering) return;
    const isAcademyTarget = selectedPath.endsWith("/Academy");
    updateEnteringState(true);
    try {
      if (isAcademyTarget) {
        try {
          localStorage.removeItem(`@academy_viewState_${career.id}`);
        } catch {
          // Ignore storage unavailability
        }
        const seasonIds = (career.clubData || []).map((s) => s.id);
        void import("../../../pages/Academy").catch(() => {});
        void AcademyService.preloadAcademy(career.id, seasonIds).catch(() => {});
      } else {
        void ensureCareerHydrated(career.id, {
          includeAcademy: false,
          silent: true,
        }).catch(() => {});
      }
      document.body.classList.remove("modal-open");
      onBeforeNavigate?.();
      const returnTo =
        typeof window !== "undefined"
          ? `${window.location.pathname}${window.location.search}`
          : undefined;
      if (
        typeof window === "undefined" ||
        window.location.pathname !== selectedPath
      ) {
        navigate(selectedPath, { state: { career, returnTo } });
      }
    } catch (error) {
      console.error("Erro ao carregar visão geral:", error);
      toast.error("Não foi possível carregar os dados. Tente novamente.");
      updateEnteringState(false);
    }
  };

  if (isGeral) {
    return (
      <div className={Styles.container}>
        <div className={Styles.grid}>
          <CardsModal
            icon={<IoPeopleOutline className={Styles.icon} />}
            label="Visualizar"
            title="Clube"
            onClick={() => {
              if (!isEntering) setSelectedPath(`/Career/${career.id}/Geral`);
            }}
            clubColor={clubColor}
            darkClubColor={darkClubColor}
            className={
              selectedPath === `/Career/${career.id}/Geral`
                ? Styles.selected_card
                : ""
            }
          />
          <CardsModal
            icon={<IoBusinessOutline className={Styles.icon} />}
            label="Visualizar"
            title="Base"
            onClick={() => {
              if (!isEntering) setSelectedPath(`/Career/${career.id}/Academy`);
            }}
            clubColor={clubColor}
            darkClubColor={darkClubColor}
            className={
              selectedPath === `/Career/${career.id}/Academy`
                ? Styles.selected_card
                : ""
            }
          />
        </div>

        {selectedPath && (
          <Button
            className={Styles.button}
            disabled={isEntering}
            onClick={handleEnterGeralTarget}
            style={{
              backgroundColor: clubColor,
              border: `1px solid ${darkClubColor}`,
            }}
          >
            {isEntering
              ? "Entrando..."
              : `Entrar ${selectedPath.endsWith("/Academy") ? "na Base" : "no Clube"}`}
          </Button>
        )}
      </div>
    );
  }

  return (
    <>
      {view === "menu" && (
        <div className={Styles.container}>
          <div className={Styles.grid}>
            <CardsModal
              icon={<IoOptionsOutline className={Styles.icon} />}
              label="Selecionar"
              title="Ligas"
              onClick={() => {
                if (!isEntering) setView("selecting");
              }}
              clubColor={clubColor}
              darkClubColor={darkClubColor}
            />
            {canProceed && (
              <CardsModal
                icon={<GiTrophiesShelf className={Styles.icon} />}
                label="Adicionar"
                title="Títulos"
                onClick={() => {
                  if (!isEntering) setView("add");
                }}
                clubColor={clubColor}
                darkClubColor={darkClubColor}
              />
            )}
            <CardsModal
              icon={<BsCurrencyExchange className={Styles.icon} />}
              label="Alterar"
              title="Moeda"
              onClick={() => {
                if (!isEntering) setView("currency");
              }}
              clubColor={clubColor}
              darkClubColor={darkClubColor}
            />
            {canProceed && (
              <CardsModal
                icon={<IoPeopleOutline className={Styles.icon} />}
                label="Configurar"
                title="Base"
                onClick={() => {
                  if (!isEntering) setView("base");
                }}
                clubColor={clubColor}
                darkClubColor={darkClubColor}
              />
            )}
          </div>
          {canProceed && (
            <Button
              className={Styles.button}
              disabled={isEntering}
              onClick={handleEnterSeason}
              style={{
                backgroundColor: clubColor,
                border: `1px solid ${darkClubColor}`,
              }}
            >
              {isEntering ? "Entrando..." : SEASON_ENTER_LABEL}
            </Button>
          )}
        </div>
      )}
      {view === "selecting" && (
        <SelectLeagues
          careerId={career.id}
          nation={country}
          selectedLeagues={selectedLeagues}
          setSelectedLeagues={setSelectedLeagues}
          onClose={() => setView("menu")}
          clubColor={clubColor}
          seasonId={currentSeasonId}
          career={career}
          setSelectedCareer={setSelectedCareer}
        />
      )}
      {view === "add" && (
        <div className={Styles.container_add_trophies}>
          <AddTrophies
            season={seasonForTrophies}
            careerId={career.id}
            setView={() => setView("menu")}
            selectedCareer={career}
            setSelectedCareer={setSelectedCareer}
            seasonName={seasonName}
          />
        </div>
      )}
      {view === "currency" && (
        <SelectCurrency
          careerId={career.id}
          clubColor={clubColor}
          career={career}
          setSelectedCareer={setSelectedCareer}
          onClose={() => setView("menu")}
        />
      )}
      {view === "base" && (
        <AcademyConfigs
          clubColor={clubColor}
          onClose={() => setView("menu")}
          onSave={handleSaveAcademy}
          isSaving={isSavingAcademy}
          initialData={career.academy}
        />
      )}
    </>
  );
};
