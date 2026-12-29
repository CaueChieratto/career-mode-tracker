export type NumberInputMode =
  | "integer"
  | "date-short"
  | "date-full"
  | "day-only"
  | "range-pair"
  | "currency-compact";

export type CurrencyUnit = "" | "k" | "M" | "B";

export interface DecomposedCurrencyValue {
  raw: string;
  unit: CurrencyUnit;
}

export interface MaskedNumberInputProps {
  id?: string;
  name?: string;
  mode: NumberInputMode;
  value?: string;
  defaultValue?: string | number;
  placeholder?: string;
  activePlaceholderValue?: string;
  className?: string;
  wrapperClassName?: string;
  disabled?: boolean;
  readOnly?: boolean;
  required?: boolean;
  min?: number | string;
  max?: number | string;
  maxDigits?: number;
  maxLength?: number;
  step?: number | string;
  decimalSeparator?: "." | ",";
  pattern?: string;
  autoComplete?: string;
  title?: string;
  tabIndex?: number;
  dataTestId?: string;
  ariaLabel?: string;
  onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onInput?: (e: React.FormEvent<HTMLInputElement>) => void;
  onBlur?: (e: React.FocusEvent<HTMLInputElement>) => void;
  onFocus?: (e: React.FocusEvent<HTMLInputElement>) => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  onKeyUp?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  onPaste?: (e: React.ClipboardEvent<HTMLInputElement>) => void;
}
