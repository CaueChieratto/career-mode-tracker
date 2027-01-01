import { formatDateInput, formatDateInputShort } from "../../../common/utils/Date";
import { CurrencyUnit, NumberInputMode } from "../types";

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
      return undefined;
    case "integer":
    default:
      return undefined;
  }
};

export const formatCanonicalValue = (
  rawValue: string,
  mode: NumberInputMode,
  unit: CurrencyUnit = "",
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
      if (normalized === "") return "";

      if (unit !== "") {
        const cleanNum = normalized.endsWith(".")
          ? normalized.slice(0, -1)
          : normalized;
        if (cleanNum === "" || Number.isNaN(Number(cleanNum))) return "";
        return `${cleanNum}${unit}`;
      }

      if (Number.isNaN(Number(normalized))) return "";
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
  unit: CurrencyUnit = "",
): string => {
  if (mode === "currency-compact" && unit !== "") {
    if (!rawValue) return "";
    const formatted =
      decimalSeparator === "," ? rawValue.replace(".", ",") : rawValue;
    return `${formatted}${unit}`;
  }

  const canonical = formatCanonicalValue(rawValue, mode, unit);
  if (!canonical) return "";

  if (mode === "currency-compact" && decimalSeparator === ",") {
    return canonical.replace(".", ",");
  }

  return canonical;
};
