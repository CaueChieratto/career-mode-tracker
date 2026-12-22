import Styles from "../../screens/AddSquad_PlayerScreen/AddSquad_PlayerScreen.module.css";
import { forwardRef, useEffect } from "react";
import { getSquadFormFields } from "../../constants/SquadFormFields";
import { useSquadPlayerForm } from "../../hooks/useSquadPlayerForm";
import {
  filterFormSections,
  SquadFormField,
  SquadFormSection,
} from "../../helpers/filterFormFields";
import { Form } from "react-router-dom";
import { Career } from "../../../../../../../../../common/interfaces/Career";
import { ClubData } from "../../../../../../../../../common/interfaces/club/clubData";
import { Players } from "../../../../../../../../../common/interfaces/playersInfo/players";
import { ModalType } from "../../../../../../../../../common/types/enums/ModalType";
import FormSection, { Field } from "../../../../../../../../../components/FormSection";
import { useGlobalTeamsOptions } from "../../../shared/useGlobalTeamsOptions";

export interface AddSquadPlayerFormProps {
  player?: Players;
  openModal: (modal: ModalType, career?: Career) => void;
  season: ClubData;
  career: Career;
  onDraftChange?: (values: Record<string, string>) => void;
}

const formatGroupedSquadRows = (
  title: string,
  rows: readonly (readonly SquadFormField[])[],
): Field[][] => {
  if (title !== "Informações do Jogador") {
    return rows.map((r) => [...r]);
  }
  const ordered = rows.flat();
  const byId = new Map<string, Field>(ordered.map((f) => [f.id, f]));
  const result: Field[][] = [];

  const playerName = byId.get("playerName");
  if (playerName) result.push([{ ...playerName, colSpan: 12 }]);

  const row2 = [
    byId.get("nation"),
    byId.get("sector"),
    byId.get("position"),
  ]
    .filter((f): f is Field => Boolean(f))
    .map((f) => ({ ...f, colSpan: 4 }));
  if (row2.length > 0) result.push(row2);

  const row3 = [byId.get("overall"), byId.get("potential")].filter(
    (f): f is Field => Boolean(f),
  );
  if (row3.length > 0) result.push(row3);

  const birthDate = byId.get("birthDate");
  const shirtNumber = byId.get("shirtNumber");
  const row4: Field[] = [];
  if (birthDate) row4.push({ ...birthDate, colSpan: 8 });
  if (shirtNumber) row4.push({ ...shirtNumber, colSpan: 4 });
  if (row4.length > 0) result.push(row4);

  const row5 = [byId.get("height"), byId.get("weight")].filter(
    (f): f is Field => Boolean(f),
  );
  if (row5.length > 0) result.push(row5);

  return result;
};

export const AddSquad_Player_Form = forwardRef<
  HTMLFormElement,
  AddSquadPlayerFormProps
>(({ player, season, career, openModal, onDraftChange }, ref) => {
  const {
    formValues,
    mergedFormValues,
    activePlaceholderValues,
    handleBooleanChange,
    handleInputChange,
    handleKeyDown,
    handleKeyUp,
    filteredPastPlayerOptions,
    isEditing,
    isLoaned,
    isIncomingLoanPlayer,
    isKnownPlayer,
    isSigning,
    isIncomingLoan,
    hasInitialPlayedWithUs,
  } = useSquadPlayerForm(player, career, season);

  useEffect(() => {
    if (!onDraftChange) return;
    onDraftChange(formValues as Record<string, string>);
  }, [formValues, onDraftChange]);

  const { filteredTeamOptions } = useGlobalTeamsOptions({
    career,
    season,
    searchQuery: formValues.fromClub || "",
  });

  const dynamicFields = getSquadFormFields(
    formValues.nation || "",
    filteredPastPlayerOptions,
    filteredTeamOptions,
    formValues.sector || "",
  ) as SquadFormSection<SquadFormField>[];

  const activeSections = filterFormSections(dynamicFields, {
    isEditing,
    isLoaned,
    isIncomingLoanPlayer,
    isSigning,
    isIncomingLoan,
    isKnownPlayer,
    hasGroupId: !!career?.groupId,
    hasInitialPlayedWithUs,
  });

  const searchPastSection = activeSections.find(
    (s) => s.title === "Buscar Jogador",
  );
  const groupedSections = activeSections
    .filter((s) => s.title !== "Buscar Jogador")
    .map((section) => {
      if (section.title !== "Status" || !searchPastSection) {
        return section;
      }
      const nextFields: SquadFormField[][] = [];
      section.fields.forEach((row) => {
        nextFields.push(row);
        if (row.some((f) => f.id === "isKnownPlayer")) {
          nextFields.push(...searchPastSection.fields);
        }
      });
      return {
        ...section,
        fields: nextFields,
      };
    });

  return (
    <Form className={Styles.form} ref={ref}>
      {isKnownPlayer && formValues.globalId && (
        <input type="hidden" name="globalId" value={formValues.globalId} />
      )}

      <input
        type="hidden"
        name="playedWithUs"
        value={isKnownPlayer ? formValues.playedWithUs || "" : ""}
      />

      {formValues.academyNickname && (
        <input
          type="hidden"
          name="academyNickname"
          value={formValues.academyNickname}
        />
      )}

      {formValues.isAcademy === "true" && (
        <>
          <input type="hidden" name="isAcademy" value="true" />
          <input
            type="hidden"
            name="academyData"
            value={formValues.academyData}
          />
          <input
            type="hidden"
            name="academyHistory"
            value={formValues.academyHistory}
          />
          <input
            type="hidden"
            name="academyTournaments"
            value={formValues.academyTournaments}
          />
        </>
      )}

      <input
        type="hidden"
        name="contractDuration"
        value={formValues.contractDuration || ""}
      />

      <input
        type="hidden"
        name="contractTime"
        value={formValues.contractTime || ""}
      />

      {groupedSections.map((item, index) => (
        <div key={index}>
          <FormSection
            onActionClick={(modal) => openModal(modal as ModalType)}
            title={item.title}
            rows={formatGroupedSquadRows(item.title, item.fields)}
            formValues={mergedFormValues}
            activePlaceholderValues={activePlaceholderValues}
            variant="grouped"
            isEditing={isEditing}
            onInputChange={handleInputChange}
            onKeyDown={handleKeyDown}
            onKeyUp={handleKeyUp}
            onBooleanChange={handleBooleanChange}
          />
        </div>
      ))}
    </Form>
  );
});

AddSquad_Player_Form.displayName = "AddSquad_Player_Form";

export default AddSquad_Player_Form;
