import { useCallback, useEffect, useRef, useState } from "react";
import { FaMoneyBillTransfer } from "react-icons/fa6";
import Styles from "./TransferPlayerScreen.module.css";
import { buildTransferSections } from "../../constants/buildTransfersFormSections";
import { buildLoanSections } from "../../constants/buildLoadFormSections";
import { useTransferPlayerContext } from "../../contexts/context";
import { Form } from "react-router-dom";
import FormSection from "../../../../../../../../../components/FormSection";
import HeaderSeason from "../../../../../../../../../components/HeaderSeason";
import Load from "../../../../../../../../../components/Load";
import Navbar from "../../../../../../../../../ui/Navbar";
import Modal from "../../../../../../../../../components/Modal";
import DeleteConfirmModal from "../../../../../../../../../ui/modals/DeleteConfirmModal";
import { ModalType } from "../../../../../../../../../common/types/enums/ModalType";
import {
  findClubBadgeInDatabase,
  isClubNameMatch,
  normalizeClubName,
} from "../../../../../FinanceTab/views/ManageClauses/helpers/findClubBadgeInDatabase";
import { usePartnerClubBadges } from "../../../../../FinanceTab/views/ManageClauses/hooks/usePartnerClubBadges";
import { ServiceClubBadges } from "../../../../../../../../../common/services/ServiceClubBadges";

export const TransferPlayerScreen = () => {
  const formRef = useRef<HTMLFormElement>(null);
  const [isConfirmRevertOpen, setIsConfirmRevertOpen] = useState(false);

  const {
    career,
    season,
    player,
    onClose,
    activeTab,
    isLoading,
    formValues,
    booleanValues,
    mergedFormValues,
    navText,
    handleSave,
    handleSaveProposal,
    handleRevertTransfer,
    proposalId,
    editTransfer,
    handleCustomInputChange,
    handleBooleanChangeWrapper,
    filteredTeamOptions,
    isSellValueLocked,
    isToClubLocked,
    isTransferTypeLocked,
  } = useTransferPlayerContext();

  const typeSection = {
    title: "Tipo de Transferência",
    fields: [
      [
        {
          id: "transferType",
          name: "Qual o tipo da transferência?",
          icon: <FaMoneyBillTransfer />,
          inputType: "segmented" as const,
          options: ["Venda", "Emprestar"] as const,
          disabled: isTransferTypeLocked,
        },
      ],
    ],
  };

  const currentSections =
    activeTab === 1
      ? buildTransferSections(
          booleanValues,
          filteredTeamOptions,
          formValues,
          isSellValueLocked,
          isToClubLocked,
          isTransferTypeLocked,
          Boolean(editTransfer),
        )
      : buildLoanSections(
          booleanValues,
          player,
          filteredTeamOptions,
          Boolean(proposalId),
          Boolean(editTransfer),
        );

  const { getClubBadgeUrl: getLocalBadgeUrl } = usePartnerClubBadges(
    career ?? ({} as never),
    season ?? ({} as never),
    [],
  );
  const [catalogBadges, setCatalogBadges] = useState<
    Record<string, { name: string; badge?: string }>
  >({});

  useEffect(() => {
    let active = true;
    void ServiceClubBadges.getAvailableClubsCatalog()
      .then((catalog) => {
        if (active && catalog) setCatalogBadges(catalog);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const getToClubBadgeUrl = useCallback(
    (clubName?: string): string | undefined => {
      if (!clubName || !clubName.trim()) return undefined;
      const fromLocal = getLocalBadgeUrl(clubName);
      if (fromLocal) return fromLocal;

      const clean = normalizeClubName(clubName);
      const exact = catalogBadges[clean];
      if (exact?.badge) return exact.badge;

      for (const item of Object.values(catalogBadges)) {
        if (item.name && isClubNameMatch(item.name, clubName) && item.badge) {
          return item.badge;
        }
      }
      return undefined;
    },
    [getLocalBadgeUrl, catalogBadges],
  );

  const sections = [typeSection, ...currentSections].map((section) => ({
    ...section,
    fields: section.fields.map((row) =>
      row.map((field) =>
        field.id === "toClub"
          ? { ...field, getOptionBadge: getToClubBadgeUrl }
          : field,
      ),
    ),
  }));

  const isDirectExit =
    Boolean(editTransfer) ||
    (!proposalId &&
      ((activeTab === 1 &&
        (booleanValues.isRetirement ||
          booleanValues.isEndContract ||
          booleanValues.isContractTermination)) ||
        (activeTab === 2 && (booleanValues.isReturnLoan || Boolean(player.loan)))));

  const isSpecialSaleExit =
    activeTab === 1 &&
    (booleanValues.isRetirement ||
      booleanValues.isEndContract ||
      booleanValues.isContractTermination);

  const exitBannerContent = booleanValues.isRetirement
    ? {
        title: "Aposentadoria",
        description:
          "O jogador encerrará a carreira ao confirmar. Não há clube de destino.",
      }
    : booleanValues.isContractTermination
      ? {
          title: "Rescisão de Contrato",
          description:
            "O contrato será rescindido imediatamente e o jogador ficará livre sem clube de destino (Passes Livres).",
        }
      : {
          title: "Fim de Contrato",
          description:
            "O jogador deixará o clube ao término do contrato e ficará livre no mercado (Passes Livres).",
      };

  const onConfirmAction = isDirectExit
    ? handleSave
    : () => void handleSaveProposal(true);

  const isExitTransferEdit = Boolean(editTransfer);
  const partnerClubName = isExitTransferEdit
    ? mergedFormValues.toClub ||
      mergedFormValues.partnerClub ||
      editTransfer?.contract?.leftClub ||
      undefined
    : undefined;

  const [partnerClubBadge, setPartnerClubBadge] = useState<string | undefined>(
    undefined,
  );

  useEffect(() => {
    let active = true;
    if (!isExitTransferEdit || !partnerClubName || !season) {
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
  }, [isExitTransferEdit, partnerClubName, career, season]);

  return (
    <>
      <HeaderSeason
        careerId={career.id}
        career={career}
        isPlayer={true}
        collapsible={true}
        player={player}
        partnerClub={
          isExitTransferEdit
            ? {
                name: partnerClubName,
                badge: partnerClubBadge,
                isExit: false,
              }
            : undefined
        }
        titleText={
          editTransfer
            ? (player.name || "Editar Transferência")
            : proposalId
              ? "Editar Proposta"
              : activeTab === 1
                ? "Venda de Jogador"
                : "Empréstimo de Jogador"
        }
        backSeasons={onClose}
      />
      <Navbar
        save={onConfirmAction}
        options={["", navText, ""]}
        activeOption={1}
        onOptionClick={(index) => {
          if (index === 1) onConfirmAction();
        }}
        stickyTop={56}
      />
      <div className={Styles.container}>
        <Form
          className={Styles.form}
          ref={formRef}
          onSubmit={(e) => {
            e.preventDefault();
            onConfirmAction();
          }}
        >
          {sections.map((section, index) => (
            <div key={index}>
              <FormSection
                isMatch
                variant="grouped"
                title={section.title}
                rows={section.fields}
                formValues={mergedFormValues}
                onInputChange={handleCustomInputChange}
                onBooleanChange={handleBooleanChangeWrapper}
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
          {isSpecialSaleExit && (
            <div className={Styles.exit_banner}>
              <h3 className={Styles.exit_banner_title}>
                {exitBannerContent.title}
              </h3>
              <p className={Styles.exit_banner_desc}>
                {exitBannerContent.description}
              </p>
            </div>
          )}
        </Form>
      </div>

      {isLoading && <Load isTransfers />}
      <Modal
        isOpen={isConfirmRevertOpen}
        closeModal={() => setIsConfirmRevertOpen(false)}
        animationContainer="grow"
        text="Reverter Transferência?"
      >
        <DeleteConfirmModal
          onConfirm={handleRevertTransfer}
          closeModal={() => setIsConfirmRevertOpen(false)}
        />
      </Modal>
    </>
  );
};
