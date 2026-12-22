import { formatDateInput, formatDateInputShort } from "../../../common/utils/Date";
import { formatCompactNumber } from "../../../common/utils/FormatValue";
import { NumberInputMode } from "../types";

export const getDefaultMaxDigits = (mode: NumberInputMode): number | undefined => {
  switch (mode) {
    case "date-short":
      return 4;
    case "date-full":
      return 8;
    case "day-only":
      return 2;
    case "range-pair":
      return 4;
    case "currency-compact":
      return 12;
    case "integer":
    default:
      return undefined;
  }
};

export const formatCanonicalValue = (
  rawValue: string,
  mode: NumberInputMode,
): string => {
  if (!rawValue) return "";

  switch (mode) {
    case "date-short":
      return formatDateInputShort(rawValue);
    case "date-full":
      return formatDateInput(rawValue);
    case "day-only":
      return rawValue.replace(/\D/g, "").slice(0, 2);
    case "range-pair": {
      const digits = rawValue.replace(/\D/g, "").slice(0, 4);
      if (digits.length <= 2) return digits;
      return `${digits.slice(0, 2)}-${digits.slice(2, 4)}`;
    }
    case "currency-compact": {
      const normalized = rawValue.replace(",", ".");
      const num = Number(normalized);
      if (normalized === "" || Number.isNaN(num)) return "";
      if (Math.abs(num) >= 1000) {
        return formatCompactNumber(num);
      }
      return normalized;
    }
    case "integer":
    default:
      return rawValue.replace(/\D/g, "");
  }
};

export const formatMaskedDisplay = (
  rawValue: string,
  mode: NumberInputMode,
  decimalSeparator: "." | "," = ".",
): string => {
  const canonical = formatCanonicalValue(rawValue, mode);
  if (!canonical) return "";

  if (mode === "currency-compact" && decimalSeparator === ",") {
    return canonical.replace(".", ",");
  }

  return canonical;
};
