import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation } from "react-router-dom";
import classNames from "classnames";
import Styles from "./CareersPage.module.css";
import Button from "../../components/Button";
import PrimaryHeader from "../../ui/PrimaryHeader";
import EmptyCareers from "../../ui/EmptyCareers";
import ModalManager from "../../common/constants/ModalManager";
import { ModalType } from "../../common/types/enums/ModalType";
import { Career } from "../../common/interfaces/Career";
import { useModalManager } from "../../common/hooks/Modal/UseModalManager";
import { useSaveClick } from "../../common/hooks/UseSaveClick";
import Load from "../../components/Load";
import CareerCard from "./components/CareerCard";
import { useCareers } from "../../common/hooks/Career/UseCareer";
import { getCareerCardButtons } from "./constants/CareerCardButtons";
import BottomMenu from "../../ui/BottomMenu";
import { useDragAndDrop } from "./hooks/DragAndDrop/useDragAndDrop";
import { DragGhost } from "./ui/DragGhost";
import { useCareerBoard } from "./hooks/CareerBoard/useCareerBoard";
import { CareerGroupCard } from "./components/CareerGroupCard";
import { ConfirmModal } from "./ui/ConfirmModal";
import { CareerPageContext } from "./contexts/CareerPageContext";
import { useOptionalAuth } from "../../common/contexts/AuthContext";
import { auth } from "../../common/services/Firebase";
import { isSpecialUserUid } from "../../common/services/Auth/specialUser";
import type { CareersPageScreen } from "./config/screens";
import AddSeasons from "./views/AddSeasons";

const CareersPage = () => {
  const location = useLocation();
  const locationState = location.state as {
    addSeasonsCareerId?: string;
  } | null;
  const initialCareerId = locationState?.addSeasonsCareerId;

  const [activeScreen, setActiveScreen] = useState<CareersPageScreen | null>(
    () =>
      initialCareerId
        ? { key: "addSeasons", careerId: initialCareerId }
        : null,
  );

  useEffect(() => {
    if (locationState?.addSeasonsCareerId) {
      setActiveScreen({
        key: "addSeasons",
        careerId: locationState.addSeasonsCareerId,
      });
    }
  }, [locationState?.addSeasonsCareerId]);

  const handleOpenAddSeasons = useCallback((career: Career) => {
    setActiveScreen({ key: "addSeasons", careerId: career.id });
  }, []);

  const handleCloseAddSeasons = useCallback(() => {
    setActiveScreen(null);
  }, []);

  useEffect(() => {
    const currentState = window.history.state || {};
    const currentUsr = currentState.usr || {};
    const targetCareerId =
      activeScreen?.key === "addSeasons" ? activeScreen.careerId : null;

    if (currentUsr.addSeasonsCareerId !== targetCareerId) {
      window.history.replaceState(
        {
          ...currentState,
          usr: {
            ...currentUsr,
            addSeasonsCareerId: targetCareerId,
          },
        },
        "",
      );
    }
  }, [activeScreen]);

  const buttons = useMemo(
    () => getCareerCardButtons(handleOpenAddSeasons),
    [handleOpenAddSeasons],
  );
  const { careers, loading, ensureSeasonHydrated } = useCareers();
  const authState = useOptionalAuth();

  useEffect(() => {
    if (loading || careers.length === 0) return;

    // Pré-aquece chunks principais e hidrata silenciosamente a temporada ativa
    // da primeira carreira em background para devolver navegação imediata sem
    // bloquear a renderização de /CareersPage.
    void import("../../ui/modals/SeasonConfigs").catch(() => {});
    void import("../Academy").catch(() => {});
    void import("../Match").catch(() => {});

    const primaryCareer = careers[0];
    const latestSeason = primaryCareer?.clubData?.reduce(
      (latest, current) =>
        !latest || current.seasonNumber > latest.seasonNumber ? current : latest,
      primaryCareer.clubData[0],
    );

    if (
      primaryCareer?.id &&
      latestSeason?.id &&
      typeof ensureSeasonHydrated === "function"
    ) {
      void ensureSeasonHydrated(primaryCareer.id, latestSeason.id, {
        silent: true,
      }).catch(() => {});
    }
  }, [loading, careers, ensureSeasonHydrated]);

  const currentUserId = authState?.user?.uid ?? auth.currentUser?.uid;
  const isSpecialUser = isSpecialUserUid(currentUserId);

  const {
    activeModal,
    closeModal,
    openModal,
    selectedCareer,
    setSelectedCareer,
  } = useModalManager();

  const { saveClick, setSaveClick } = useSaveClick();

  const {
    boardItems,
    requestMerge,
    pendingMerge,
    confirmMerge,
    cancelMerge,
    requestRemoval,
    pendingRemoval,
    confirmRemoval,
    cancelRemoval,
    isProcessing,
  } = useCareerBoard(careers);

  const { dragId, dragSource, dragPos, overId, dragInfoRef, handleDragStart } =
    useDragAndDrop((sourceId, targetId) => {
      requestMerge(sourceId, targetId);
    });

  const onOpenModal = useCallback(
    (modalType: ModalType, career?: Career) => {
      setSaveClick(window.scrollY);
      if (career) setSelectedCareer(career);
      openModal(modalType);
    },
    [openModal, setSaveClick, setSelectedCareer],
  );

  const contextValue = useMemo(
    () => ({
      onOpenModal,
      setSelectedCareer,
      onDragStart: handleDragStart,
      buttons,
      requestRemoval,
    }),
    [onOpenModal, setSelectedCareer, handleDragStart, buttons, requestRemoval],
  );

  const hidden =
    activeModal !== ModalType.NONE &&
    activeModal !== ModalType.SLIDE_UP_PANEL &&
    Styles.hidden;

  if (loading || isProcessing) return <Load />;

  if (activeScreen?.key === "addSeasons") {
    return (
      <AddSeasons
        careerId={activeScreen.careerId}
        careers={careers}
        loadingCareers={loading}
        onClose={handleCloseAddSeasons}
      />
    );
  }

  return (
    <CareerPageContext.Provider value={contextValue}>
      {careers.length > 0 ? (
        <div className={classNames(Styles.container, hidden)}>
          <PrimaryHeader text="Minhas Carreiras">
            <div className={Styles.wrapperBtns}>
              <Button
                isActive
                fontSize="large"
                fontWeight="bold"
                onClick={() => onOpenModal(ModalType.NEW_CAREER)}
              >
                Nova Carreira
              </Button>
              {isSpecialUser && (
                <Button
                  isActive
                  fontSize="large"
                  fontWeight="bold"
                  onClick={() => onOpenModal(ModalType.EDIT_TEAMS)}
                  style={{ width: "100%" }}
                >
                  Editar Times
                </Button>
              )}
            </div>
          </PrimaryHeader>

          <main className={Styles.main}>
            {boardItems.map((item) => (
              <div
                key={item.id}
                data-drop-id={item.id}
                className={classNames(
                  Styles.cardWrapper,
                  dragId === item.id && Styles.isDragging,
                  overId === item.id && Styles.isOver,
                )}
              >
                {item.type === "single" ? (
                  <CareerCard career={item.data} />
                ) : (
                  <CareerGroupCard save={item.data} />
                )}
              </div>
            ))}
          </main>
        </div>
      ) : (
        <EmptyCareers onOpenModal={onOpenModal} />
      )}

      {dragSource && dragPos && (
        <DragGhost
          dragSource={dragSource}
          dragPos={dragPos}
          offsetX={dragInfoRef.current?.offsetX ?? 20}
          offsetY={dragInfoRef.current?.offsetY ?? 20}
        />
      )}

      {pendingMerge && (
        <ConfirmModal
          title="Agrupar carreiras?"
          description={`"${pendingMerge.sourceLabel}" será movido para "${pendingMerge.targetLabel}".`}
          confirmText="Agrupar"
          onCancel={cancelMerge}
          onConfirm={confirmMerge}
        />
      )}

      {pendingRemoval && (
        <ConfirmModal
          title="Remover da save?"
          description={`"${pendingRemoval.clubName}" voltará a ser uma carreira separada, fora da save de ${pendingRemoval.managerName}.`}
          confirmText="Remover"
          onCancel={cancelRemoval}
          onConfirm={confirmRemoval}
        />
      )}

      {activeModal === ModalType.NONE && <BottomMenu noHavePlayers />}

      <ModalManager
        saveClick={saveClick}
        setSelectedCareer={setSelectedCareer}
        selectedCareer={selectedCareer}
        activeModal={activeModal}
        onClose={closeModal}
      />
    </CareerPageContext.Provider>
  );
};

export default CareersPage;
