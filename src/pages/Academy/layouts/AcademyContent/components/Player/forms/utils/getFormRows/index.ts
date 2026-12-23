import { FieldConfig } from "../../types/FieldConfig";
import { PlayerFormTexts } from "../../types/PlayerFormTexts";
import { PlayerDataPayload } from "../../types/PlayerDataPayload";
import { getFormattedArrivalDate } from "../getFormattedArrivalDate";
import { FIFA_COUNTRY_CODES } from "../../../../../../../../../common/constants/FIFA_COUNTRY_CODES";
import { FIFA_NATIONALITIES } from "../../../../../../../../../common/constants/FIFA_NATIONALITIES";

type GetFormRowsParams = {
  texts: PlayerFormTexts;
  initialData?: Partial<PlayerDataPayload>;
  sectorsList: string[];
  availablePositions: string[];
  sector: string;
  position: string;
  isEvolution?: boolean;
  setSector: (sector: string) => void;
  setPosition: (position: string) => void;
  nationality: string;
  setNationality: (nationality: string) => void;
  editingAttribute?: string;
  seasonStartYear?: number;
};

export const getFormRows = ({
  texts,
  initialData,
  sectorsList,
  availablePositions,
  sector,
  position,
  isEvolution,
  nationality,
  setSector,
  setPosition,
  setNationality,
  editingAttribute,
  seasonStartYear,
}: GetFormRowsParams): FieldConfig[][] => {
  const isPlaceholderMode = Boolean(
    initialData || isEvolution || editingAttribute,
  );
  const allCountries = Object.keys(FIFA_COUNTRY_CODES);
  const filteredCountries = nationality
    ? allCountries.filter((code) => code.includes(nationality))
    : allCountries;

  const ageField: FieldConfig = {
    name: "age",
    label: texts.ageLabel,
    placeholder:
      isPlaceholderMode && initialData?.age !== undefined
        ? String(initialData.age)
        : texts.agePlaceholder,
    activePlaceholderValue:
      isPlaceholderMode && initialData?.age !== undefined
        ? String(initialData.age)
        : undefined,
    type: "number",
    required: !isPlaceholderMode,
    min: 13,
    max: 99,
    defaultValue: isPlaceholderMode ? undefined : initialData?.age,
    onInput: (e) => (e.currentTarget.value = e.currentTarget.value.slice(0, 2)),
  };

  const birthDateDefault =
    initialData?.birthDate ||
    (initialData?.age && seasonStartYear
      ? `01/01/${seasonStartYear - initialData.age}`
      : "");

  const birthDateField: FieldConfig = {
    name: "birthDate",
    label: texts.birthDateLabel || "Data de Nascimento",
    placeholder:
      isPlaceholderMode && birthDateDefault
        ? birthDateDefault
        : texts.birthDatePlaceholder || "DD/MM/AAAA",
    activePlaceholderValue:
      isPlaceholderMode && birthDateDefault ? birthDateDefault : undefined,
    numberMode: "date-full",
    maxDigits: 8,
    maxLength: 10,
    defaultValue: isPlaceholderMode ? undefined : birthDateDefault,
    hideOnEvolution: true,
  };

  const shirtNumberField: FieldConfig = {
    name: "shirtNumber",
    label: texts.shirtNumberLabel || "Numeração",
    placeholder:
      isPlaceholderMode && initialData?.shirtNumber !== undefined
        ? String(initialData.shirtNumber)
        : texts.shirtNumberPlaceholder || "Ex: 10",
    activePlaceholderValue:
      isPlaceholderMode && initialData?.shirtNumber !== undefined
        ? String(initialData.shirtNumber)
        : undefined,
    type: "number",
    min: 1,
    max: 99,
    defaultValue: isPlaceholderMode ? undefined : initialData?.shirtNumber,
    onInput: (e) => (e.currentTarget.value = e.currentTarget.value.slice(0, 2)),
    hideOnEvolution: true,
  };

  const nameField: FieldConfig = {
    name: "name",
    label: texts.nameLabel,
    placeholder:
      isPlaceholderMode && initialData?.name
        ? initialData.name
        : texts.namePlaceholder,
    activePlaceholderValue:
      isPlaceholderMode && initialData?.name ? initialData.name : undefined,
    type: "text",
    required: !isPlaceholderMode,
    defaultValue: isPlaceholderMode ? undefined : initialData?.name,
    hideOnEvolution: true,
  };

  const nationalityField: FieldConfig = {
    name: "nationality",
    label: FIFA_NATIONALITIES[nationality] || texts.nationalityLabel,
    placeholder: texts.nationalityPlaceholder,
    fieldType: "searchable-select",
    options: filteredCountries,
    value: nationality,
    onChange: (e) => {
      const formattedValue = e.target.value
        .replace(/[^a-zA-Z]/g, "")
        .toUpperCase()
        .slice(0, 3);
      setNationality(formattedValue);
    },
    hideOnEvolution: true,
  };

  const sectorField: FieldConfig = {
    name: "sector",
    fieldType: "select",
    label: texts.sectorLabel,
    placeholder: texts.sectorPlaceholder,
    options: sectorsList,
    value: sector,
    onChange: (e) => setSector(e.target.value),
  };

  const positionField: FieldConfig = {
    name: "position",
    fieldType: "select",
    label: texts.positionLabel,
    placeholder: texts.positionPlaceholder,
    options: availablePositions,
    value: position,
    onChange: (e) => setPosition(e.target.value),
    disabled: !sector || availablePositions.length === 0,
  };

  const overallField: FieldConfig = {
    name: "overall",
    label: texts.overallLabel,
    placeholder:
      isPlaceholderMode && initialData?.overall !== undefined
        ? String(initialData.overall)
        : texts.overallPlaceholder,
    activePlaceholderValue:
      isPlaceholderMode && initialData?.overall !== undefined
        ? String(initialData.overall)
        : undefined,
    type: "number",
    required: !isPlaceholderMode,
    min: 30,
    max: 99,
    defaultValue: isPlaceholderMode ? undefined : initialData?.overall,
    onInput: (e) => (e.currentTarget.value = e.currentTarget.value.slice(0, 2)),
  };

  const potentialField: FieldConfig = {
    name: "potential",
    label: texts.potentialLabel,
    placeholder:
      isPlaceholderMode && initialData?.potential
        ? String(initialData.potential)
        : texts.potentialPlaceholder,
    activePlaceholderValue:
      isPlaceholderMode && initialData?.potential
        ? String(initialData.potential)
        : undefined,
    numberMode: "range-pair",
    maxDigits: 4,
    required: !isPlaceholderMode,
    maxLength: 5,
    pattern: "\\d{2}-\\d{2}",
    defaultValue: isPlaceholderMode ? undefined : initialData?.potential,
  };

  const heightField: FieldConfig = {
    name: "height",
    label: texts.heightLabel,
    placeholder:
      isPlaceholderMode && initialData?.height !== undefined
        ? String(initialData.height)
        : texts.heightPlaceholder,
    activePlaceholderValue:
      isPlaceholderMode && initialData?.height !== undefined
        ? String(initialData.height)
        : undefined,
    type: "number",
    required: !isPlaceholderMode,
    min: 100,
    max: 999,
    defaultValue: isPlaceholderMode ? undefined : initialData?.height,
    onInput: (e) => (e.currentTarget.value = e.currentTarget.value.slice(0, 3)),
  };

  const weightField: FieldConfig = {
    name: "weight",
    label: texts.weightLabel,
    placeholder:
      isPlaceholderMode && initialData?.weight !== undefined
        ? String(initialData.weight)
        : texts.weightPlaceholder,
    activePlaceholderValue:
      isPlaceholderMode && initialData?.weight !== undefined
        ? String(initialData.weight)
        : undefined,
    type: "number",
    required: !isPlaceholderMode,
    min: 1,
    max: 99,
    defaultValue: isPlaceholderMode ? undefined : initialData?.weight,
    onInput: (e) => (e.currentTarget.value = e.currentTarget.value.slice(0, 2)),
  };

  const arrivalDefault = getFormattedArrivalDate(initialData?.arrivalDate);
  const arrivalDateField: FieldConfig = {
    name: "arrivalDate",
    label: texts.arrivalDateLabel,
    placeholder:
      isPlaceholderMode && arrivalDefault
        ? arrivalDefault
        : texts.arrivalDatePlaceholder,
    activePlaceholderValue:
      isPlaceholderMode && arrivalDefault ? arrivalDefault : undefined,
    numberMode: "date-short",
    maxDigits: 4,
    required: !isPlaceholderMode,
    maxLength: 5,
    defaultValue: isPlaceholderMode ? undefined : arrivalDefault,
    hideOnEvolution: true,
  };

  const hasInitialEvolutionDate = Boolean(
    isPlaceholderMode && initialData?.evolutionDate,
  );
  const evolutionDateField: FieldConfig = {
    name: "evolutionDate",
    label: texts.evolutionDateLabel,
    placeholder: hasInitialEvolutionDate
      ? String(initialData?.evolutionDate)
      : texts.evolutionDatePlaceholder,
    activePlaceholderValue: hasInitialEvolutionDate
      ? String(initialData?.evolutionDate)
      : undefined,
    numberMode: "date-short",
    maxDigits: 4,
    required: !hasInitialEvolutionDate,
    maxLength: 5,
    defaultValue: hasInitialEvolutionDate
      ? undefined
      : initialData?.evolutionDate,
  };

  if (editingAttribute) {
    if (editingAttribute === "position") {
      return [[sectorField, positionField], [evolutionDateField]];
    }

    const attributeMap: Record<string, FieldConfig> = {
      overall: overallField,
      potential: potentialField,
      age: ageField,
      height: heightField,
      weight: weightField,
      sector: sectorField,
      position: positionField,
      shirtNumber: shirtNumberField,
      birthDate: birthDateField,
    };

    const specificField = attributeMap[editingAttribute];
    if (specificField) {
      return [[specificField], [evolutionDateField]];
    }
  }

  if (isEvolution) {
    return [
      [sectorField, positionField],
      [overallField, potentialField],
      [heightField, weightField],
      [evolutionDateField],
    ];
  }

  return [
    [nameField, nationalityField],
    [sectorField, positionField],
    [overallField, potentialField],
    [heightField, weightField, shirtNumberField],
    [birthDateField, arrivalDateField],
  ];
};
