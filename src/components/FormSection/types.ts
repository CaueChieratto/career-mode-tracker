import { ModalType } from "../../common/types/enums/ModalType";
import { NumberInputMode } from "../MaskedNumberInput/types";

export type Field = {
  id: string;
  name: string;
  icon: React.ReactNode;
  checkbox?: boolean;
  inputType?: string;
  numberMode?: NumberInputMode;
  maxDigits?: number;
  decimalSeparator?: "." | ",";
  inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"];
  step?: string | number;
  pattern?: string;
  placeholder?: string;
  options?: readonly string[];
  disabled?: boolean;
  transform?: "uppercase" | "capitalize";
  maxLength?: number;
  max?: number;
  min?: number;
  note?: string;
  isSigningOnly?: boolean;
  editOnly?: boolean;
  addOnly?: boolean;
  action?: ModalType | string;
  useAlternateStyle?: boolean;
  orientation?: "horizontal" | "vertical";
  isMatch?: boolean;
  required?: boolean;
  colSpan?: number;
  compactRow?: boolean;
  showIcon?: boolean;
  subLabel?: string;
  getOptionBadge?: (option: string) => string | undefined;
  onBlur?: (e: React.FocusEvent<HTMLInputElement>) => void;
  onPaste?: (e: React.ClipboardEvent<HTMLInputElement>) => void;
};

export type FormSectionProps = {
  title?: string;
  hideTitle?: boolean;
  rows: readonly (readonly Field[])[];
  formValues?: Record<string, string>;
  activePlaceholderValues?: Record<string, string>;
  variant?: "default" | "grouped";
  footer?: React.ReactNode;
  isGoalkeeper?: boolean;
  isMatch?: boolean;
  isEditing?: boolean;
  onInputChange?: (
    e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>,
    field: Field,
  ) => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  onKeyUp?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  onBooleanChange?: (name: string, value: boolean) => void;
  onActionClick?: (modal: ModalType | string) => void;
  onSelectOption?: (option: string, field: Field) => void;
};

