import { FieldConfig } from "../../../../Player/forms/types/FieldConfig";
import { TournamentFormTexts } from "../../types/TournamentFormTexts";
import { AcademyTournaments } from "../../../../../../../../../common/interfaces/AcademyData";

type GetFormRowsParams = {
  texts: TournamentFormTexts;
  isEdit?: boolean;
  initialData?: Partial<AcademyTournaments>;
};

export const getTournamentFormRows = ({
  texts,
  isEdit,
  initialData,
}: GetFormRowsParams): FieldConfig[][] => {
  const defaultDateValue =
    isEdit && initialData?.date ? initialData.date.substring(0, 5) : undefined;

  const dateField: FieldConfig = {
    name: "date",
    label: texts.dateLabel,
    placeholder: texts.datePlaceholder,
    numberMode: "date-short",
    maxDigits: 4,
    required: true,
    maxLength: 5,
    defaultValue: defaultDateValue,
  };

  return [[dateField]];
};
