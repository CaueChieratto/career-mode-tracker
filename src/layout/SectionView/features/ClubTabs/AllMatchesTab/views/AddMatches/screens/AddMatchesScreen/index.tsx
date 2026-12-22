import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Form from "../../../../../../../../../components/Form";
import FormSection from "../../../../../../../../../components/FormSection";
import Load from "../../../../../../../../../components/Load";
import Styles from "./AddMatchesScreen.module.css";
import HeaderSeason from "../../../../../../../../../components/HeaderSeason";
import Navbar from "../../../../../../../../../ui/Navbar";
import { useMatchActions } from "../../hooks/useMatchActions";
import { useMatchForm } from "../../hooks/useMatchForm";
import { useAddMatchesContext } from "../../contexts/context";
import { usePartnerClubBadges } from "../../../../../FinanceTab/views/ManageClauses/hooks/usePartnerClubBadges";
import { ServiceClubBadges } from "../../../../../../../../../common/services/ServiceClubBadges";
import {
  isClubNameMatch,
  normalizeClubName,
} from "../../../../../FinanceTab/views/ManageClauses/helpers/findClubBadgeInDatabase";

export const AddMatchesScreen = () => {
  const formRef = useRef<HTMLFormElement>(null);

  const {
    career,
    season,
    matchesId,
    onClose,
    formValues,
    handleInputChange,
    handleKeyDown,
    handleKeyUp,
    handleBooleanChange,
  } = useAddMatchesContext();

  const { formFields, activePlaceholderValues } = useMatchForm();
  const { isSaving, saveMatch, deleteMatch } = useMatchActions();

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

  const getOpponentBadgeUrl = useCallback(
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

  const enhancedFields = useMemo(
    () =>
      formFields.map((section) => ({
        ...section,
        fields: section.fields.map((row) =>
          row.map((field) =>
            field.id === "opponentTeam"
              ? { ...field, getOptionBadge: getOpponentBadgeUrl }
              : field,
          ),
        ),
      })),
    [formFields, getOpponentBadgeUrl],
  );

  const handleActionClick = useCallback(
    (action: string) => {
      if (action === "DELETE_MATCH") deleteMatch();
    },
    [deleteMatch],
  );

  if (isSaving) {
    return <Load />;
  }

  return (
    <>
      <HeaderSeason
        careerId={career.id}
        career={career}
        collapsible={true}
        titleText={matchesId ? "Editar Partida" : "Nova Partida"}
        backSeasons={onClose}
      />
      <Navbar
        save={saveMatch}
        options={["", "Salvar", ""]}
        activeOption={1}
        onOptionClick={() => {}}
        stickyTop={56}
      />
      <div className={Styles.container}>
        <Form className={Styles.form} ref={formRef}>
          {enhancedFields.map((section, index) => (
            <FormSection
              key={index}
              variant="grouped"
              title={section.title}
              rows={section.fields}
              formValues={formValues}
              activePlaceholderValues={activePlaceholderValues}
              isEditing={!!matchesId}
              onActionClick={handleActionClick}
              onInputChange={handleInputChange}
              onBooleanChange={handleBooleanChange}
              onKeyDown={handleKeyDown}
              onKeyUp={handleKeyUp}
            />
          ))}
        </Form>
      </div>
    </>
  );
};
