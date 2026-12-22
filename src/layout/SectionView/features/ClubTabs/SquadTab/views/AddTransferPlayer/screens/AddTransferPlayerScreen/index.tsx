import { useEffect, useState, useRef } from "react";
import { Form } from "react-router-dom";
import { Career } from "../../../../../../../../../common/interfaces/Career";
import { ClubData } from "../../../../../../../../../common/interfaces/club/clubData";
import { Players } from "../../../../../../../../../common/interfaces/playersInfo/players";
import { TransferProposal } from "../../../../../../../../../common/interfaces/proposals/transferProposal";
import HeaderSeason from "../../../../../../../../../components/HeaderSeason";
import Navbar from "../../../../../../../../../ui/Navbar";
import Load from "../../../../../../../../../components/Load";
import FormSection, { Field } from "../../../../../../../../../components/FormSection";
import Modal from "../../../../../../../../../components/Modal";
import DeleteConfirmModal from "../../../../../../../../../ui/modals/DeleteConfirmModal";
import { ModalType } from "../../../../../../../../../common/types/enums/ModalType";
import { findClubBadgeInDatabase } from "../../../../../FinanceTab/views/ManageClauses/helpers/findClubBadgeInDatabase";
import Styles from "../../AddTransferPlayer.module.css";

interface AddTransferPlayerSectionType {
  title: string;
  fields: Field[][];
}

export interface AddTransferPlayerScreenProps {
  career: Career;
  season?: ClubData;
  onClose: () => void;
  proposalId?: string;
  initialProposal?: TransferProposal;
  editTransfer?: {
    player: Players;
    contract: NonNullable<Players["contract"]>[number];
    contractIndex: number;
  };
  handleSaveTransfer?: () => void;
  handleRevertTransfer?: () => void;
  handleProceedToStep2?: () => void;
  handleSaveProposal?: () => void;
  handleSendProposal?: () => void;
  sections: AddTransferPlayerSectionType[];
  mergedFormValues: Record<string, string>;
  activePlaceholderValues?: Record<string, string>;
  booleanValues: Record<string, boolean>;
  formValues: Record<string, string>;
  handleInputChange: (
    e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>,
    field: Field,
  ) => void;
  handleBooleanChange: (id: string, value: boolean) => void;
  isLoading: boolean;
}

const formatGroupedTransferSections = (
  sections: AddTransferPlayerSectionType[],
): AddTransferPlayerSectionType[] => {
  const searchPastSection = sections.find(
    (s) => s.title === "Buscar Jogador",
  );

  return sections
    .filter((s) => s.title !== "Buscar Jogador")
    .map((section) => {
      if (section.title === "Informações do Jogador") {
        const ordered = section.fields.flat();
        const byId = new Map(ordered.map((f) => [f.id, f]));
        const nextFields: Field[][] = [];

        const playerName = byId.get("playerName");
        if (playerName) nextFields.push([{ ...playerName, colSpan: 12 }]);

        const row2 = [
          byId.get("nation"),
          byId.get("sector"),
          byId.get("position"),
        ]
          .filter((f): f is Field => Boolean(f))
          .map((f) => ({ ...f, colSpan: 4 }));
        if (row2.length > 0) nextFields.push(row2);

        return { ...section, fields: nextFields };
      }

      if (section.title === "Status" && searchPastSection) {
        const nextFields: Field[][] = [];
        section.fields.forEach((row) => {
          nextFields.push(row);
          if (row.some((f) => f.id === "isKnownPlayer")) {
            nextFields.push(...searchPastSection.fields);
          }
        });
        return { ...section, fields: nextFields };
      }

      return section;
    });
};

export const AddTransferPlayerScreen = ({
  career,
  season,
  onClose,
  proposalId,
  initialProposal,
  editTransfer,
  handleSaveTransfer,
  handleRevertTransfer,
  handleProceedToStep2,
  handleSaveProposal,
  handleSendProposal,
  sections,
  mergedFormValues,
  activePlaceholderValues,
  booleanValues,
  formValues,
  handleInputChange,
  handleBooleanChange,
  isLoading,
}: AddTransferPlayerScreenProps) => {
  const formRef = useRef<HTMLFormElement>(null);
  const [isConfirmRevertOpen, setIsConfirmRevertOpen] = useState(false);
  const onSend = editTransfer
    ? (handleSaveTransfer || (() => {}))
    : (handleSendProposal || handleSaveProposal || handleSaveTransfer || handleProceedToStep2 || (() => {}));

  const isPlayerArrivalEdit = Boolean(editTransfer || proposalId);
  const showOriginClubInSubtitle = Boolean(proposalId && !editTransfer);
  const partnerClubName = showOriginClubInSubtitle
    ? mergedFormValues.fromClub ||
      mergedFormValues.partnerClub ||
      initialProposal?.clubNegotiation?.partnerClub ||
      undefined
    : undefined;

  const [partnerClubBadge, setPartnerClubBadge] = useState<string | undefined>(
    undefined,
  );

  useEffect(() => {
    let active = true;
    if (!showOriginClubInSubtitle || !partnerClubName || !season) {
      setPartnerClubBadge(undefined);
      return;
    }
    void findClubBadgeInDatabase(partnerClubName, career, season)
      .then((badge) => {
        if (active) setPartnerClubBadge(badge ?? undefined);
      })
      .catch(() => {
        if (active) setPartnerClubBadge(undefined);
      });
    return () => {
      active = false;
    };
  }, [showOriginClubInSubtitle, partnerClubName, career, season]);

  const arrivalPlayerAdapter: Players | undefined = isPlayerArrivalEdit
    ? ({
        ...(editTransfer?.player ?? {}),
        name:
          formValues.playerName ||
          editTransfer?.player?.name ||
          initialProposal?.playerName ||
          "",
        shirtNumber:
          formValues.shirtNumber ||
          editTransfer?.player?.shirtNumber ||
          initialProposal?.shirtNumber ||
          "",
        position:
          formValues.position ||
          editTransfer?.player?.position ||
          initialProposal?.playerPosition ||
          "",
        nation:
          formValues.nation ||
          editTransfer?.player?.nation ||
          initialProposal?.playerNation ||
          "",
      } as Players)
    : undefined;

  return (
    <>
      <HeaderSeason
        careerId={career.id}
        career={career}
        isPlayer={isPlayerArrivalEdit}
        player={arrivalPlayerAdapter}
        partnerClub={
          showOriginClubInSubtitle
            ? {
                name: partnerClubName,
                badge: partnerClubBadge,
                isExit: false,
              }
            : undefined
        }
        collapsible={true}
        backSeasons={onClose}
        titleText={
          editTransfer
            ? "Editar Transferência"
            : proposalId
              ? "Editar Proposta"
              : "Nova Transferência"
        }
      />
      <Navbar
        save={onSend}
        options={["", editTransfer || proposalId ? "Salvar Alterações" : "Enviar Proposta", ""]}
        activeOption={1}
        onOptionClick={(index) => {
          if (index === 1) onSend();
        }}
        stickyTop={56}
      />
      <div className={Styles.container}>
        <div className={Styles.form_container}>
          <Form className={Styles.form} ref={formRef}>
            {booleanValues.isKnownPlayer && formValues.globalId && (
              <input type="hidden" name="globalId" value={formValues.globalId} />
            )}
            <input
              type="hidden"
              name="playedWithUs"
              value={
                booleanValues.isKnownPlayer
                  ? formValues.playedWithUs || ""
                  : ""
              }
            />
            {formatGroupedTransferSections(sections).map((section, index) => (
              <div key={index}>
                <FormSection
                  isMatch
                  variant="grouped"
                  title={section.title}
                  rows={section.fields}
                  formValues={mergedFormValues}
                  activePlaceholderValues={activePlaceholderValues}
                  onInputChange={handleInputChange}
                  onBooleanChange={handleBooleanChange}
                  onActionClick={(action) => {
                    if (
                      action === "REVERT_TRANSFER_CONFIRM" ||
                      action === ModalType.REVERT_TRANSFER_CONFIRM
                    ) {
                      setIsConfirmRevertOpen(true);
                    }
                  }}
                />
              </div>
            ))}
          </Form>
        </div>
      </div>
      {isLoading && <Load isTransfers />}
      <Modal
        isOpen={isConfirmRevertOpen}
        closeModal={() => setIsConfirmRevertOpen(false)}
        animationContainer="grow"
        text="Desfazer Transferência?"
      >
        <DeleteConfirmModal
          onConfirm={() => {
            setIsConfirmRevertOpen(false);
            handleRevertTransfer?.();
          }}
          closeModal={() => setIsConfirmRevertOpen(false)}
        />
      </Modal>
    </>
  );
};

export default AddTransferPlayerScreen;
