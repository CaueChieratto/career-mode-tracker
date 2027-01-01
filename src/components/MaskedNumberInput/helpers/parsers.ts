import { parseValue } from "../../../common/utils/FormatValue";
import {
  validateDayOfMonth,
  validateFullDate,
  validateRangePair,
  validateShortDate,
} from "../../../common/validators";
import { CurrencyUnit, DecomposedCurrencyValue, NumberInputMode } from "../types";

export const normalizeCurrencyUnitKey = (key: string): CurrencyUnit | null => {
  switch (key.toLowerCase()) {
    case "k":
      return "k";
    case "m":
      return "M";
    case "b":
      return "B";
    default:
      return null;
  }
};

export const sanitizeDigits = (value: string, maxDigits?: number): string => {
  const digits = value.replace(/\D/g, "");
  return maxDigits !== undefined ? digits.slice(0, maxDigits) : digits;
};

export const sanitizeCurrencyRaw = (
  value: string,
  maxDigits?: number,
): string => {
  const normalized = value.replace(/,/g, ".").replace(/[^0-9.]/g, "");
  if (!normalized) return "";

  const dotIndex = normalized.indexOf(".");
  let cleaned = normalized;
  if (dotIndex !== -1) {
    const intPart = normalized.slice(0, dotIndex);
    const decPart = normalized.slice(dotIndex + 1).replace(/\./g, "");
    cleaned = `${intPart}.${decPart}`;
  }

  if (maxDigits !== undefined) {
    const digitCount = cleaned.replace(".", "").length;
    if (digitCount > maxDigits) {
      let count = 0;
      let result = "";
      for (const char of cleaned) {
        if (char === ".") {
          if (count < maxDigits) result += char;
          continue;
        }
        if (count >= maxDigits) break;
        result += char;
        count += 1;
      }
      cleaned = result;
    }
  }

  return cleaned;
};

export const decomposeCurrencyValue = (
  canonicalValue: string,
  maxDigits?: number,
): DecomposedCurrencyValue => {
  if (!canonicalValue) return { raw: "", unit: "" };

  const trimmed = canonicalValue.trim();
  if (!trimmed) return { raw: "", unit: "" };

  const suffixMatch = trimmed.match(/([kmb])\s*$/i);
  if (suffixMatch) {
    const unit = normalizeCurrencyUnitKey(suffixMatch[1]) ?? "";
    const numPart = trimmed
      .slice(0, suffixMatch.index)
      .replace(/[€£$R\s]/g, "");
    const raw = sanitizeCurrencyRaw(numPart, maxDigits);
    if (!raw) return { raw: "", unit: "" };
    return { raw, unit };
  }

  const hasCurrencyOrSpaces = /[€£$R\s]/.test(trimmed);
  const normalized = trimmed.replace(/\s+/g, "");
  const hasMultipleDots = (normalized.match(/\./g) || []).length > 1;
  const hasThousandsDot = /\.\d{3}$/.test(normalized);

  if (hasCurrencyOrSpaces || hasMultipleDots || hasThousandsDot) {
    const parsed = parseValue(trimmed);
    if (parsed === 0 && !/0/.test(trimmed)) return { raw: "", unit: "" };
    const rounded = Math.round(parsed);
    return {
      raw: sanitizeCurrencyRaw(String(rounded), maxDigits),
      unit: "",
    };
  }

  return {
    raw: sanitizeCurrencyRaw(trimmed, maxDigits),
    unit: "",
  };
};

export const decomposeInitialValue = (
  canonicalValue: string,
  mode: NumberInputMode,
  maxDigits?: number,
): string => {
  if (!canonicalValue) return "";

  if (mode === "currency-compact") {
    return decomposeCurrencyValue(canonicalValue, maxDigits).raw;
  }

  return sanitizeDigits(canonicalValue, maxDigits);
};

export const parseCurrencyPasteValue = (
  text: string,
  maxDigits: number = 12,
): DecomposedCurrencyValue => {
  if (!text) return { raw: "", unit: "" };
  const cleaned = text.trim();
  if (!cleaned) return { raw: "", unit: "" };

  if (/[kmb]\s*$/i.test(cleaned)) {
    return decomposeCurrencyValue(cleaned, maxDigits);
  }

  const parsed = parseValue(cleaned);
  if (parsed === 0 && !/0/.test(cleaned)) return { raw: "", unit: "" };

  const rounded = Math.round(parsed);
  if (rounded < 0 || !Number.isFinite(rounded)) return { raw: "", unit: "" };

  return {
    raw: sanitizeCurrencyRaw(String(rounded), maxDigits),
    unit: "",
  };
};

export const parsePastedText = (
  text: string,
  mode: NumberInputMode,
  maxDigits?: number,
): string => {
  if (!text) return "";

  if (mode === "currency-compact") {
    return parseCurrencyPasteValue(text, maxDigits ?? 12).raw;
  }

  return sanitizeDigits(text, maxDigits);
};

export const validateMaskedValue = (
  rawDigits: string,
  canonicalValue: string,
  mode: NumberInputMode,
  required?: boolean,
  pattern?: string,
): string => {
  if (!rawDigits) {
    return "";
  }

  if (mode === "range-pair") {
    if (pattern) {
      try {
        const regex = new RegExp(`^(?:${pattern})$`);
        if (!regex.test(canonicalValue)) {
          return "Informe o potencial no formato NN-NN (ex: 84-94).";
        }
      } catch {
        // Ignore invalid pattern strings and fall back to length check
      }
    }
    if (rawDigits.length !== 4) {
      return required
        ? "Informe o potencial no formato NN-NN (ex: 84-94)."
        : "";
    }
    const pairResult = validateRangePair(canonicalValue, "Potencial", {
      required,
      min: 1,
      max: 99,
    });
    return pairResult.valid ? "" : pairResult.error || "";
  }

  if (mode === "date-short") {
    if (rawDigits.length < 4) {
      return required ? "Informe a data no formato DD/MM." : "";
    }
    const shortResult = validateShortDate(canonicalValue, { required });
    return shortResult.valid ? "" : shortResult.error || "";
  }

  if (mode === "date-full") {
    if (rawDigits.length < 8) {
      return required ? "Informe a data no formato DD/MM/AAAA." : "";
    }
    const fullResult = validateFullDate(canonicalValue, { required });
    return fullResult.valid ? "" : fullResult.error || "";
  }

  if (mode === "day-only") {
    if (rawDigits.length < 1) {
      return required ? "Informe o dia." : "";
    }
    const dayResult = validateDayOfMonth(canonicalValue, undefined, { required });
    return dayResult.valid ? "" : dayResult.error || "";
  }

  return "";
};
