import { parseValue } from "../../../common/utils/FormatValue";
import { NumberInputMode } from "../types";

const CURRENCY_MULTIPLIERS: Record<string, number> = {
  k: 1_000,
  m: 1_000_000,
  b: 1_000_000_000,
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

export const decomposeInitialValue = (
  canonicalValue: string,
  mode: NumberInputMode,
  maxDigits?: number,
): string => {
  if (!canonicalValue) return "";

  if (mode === "currency-compact") {
    const trimmed = canonicalValue.trim();
    if (!trimmed) return "";

    const hasSuffix = /[kmb]\s*$/i.test(trimmed);
    const hasCurrencyOrSpaces = /[€£$R\s]/.test(trimmed);
    const normalized = trimmed.replace(/\s+/g, "");
    const hasMultipleDots = (normalized.match(/\./g) || []).length > 1;
    const hasThousandsDot = /\.\d{3}$/.test(normalized);

    if (hasSuffix || hasCurrencyOrSpaces || hasMultipleDots || hasThousandsDot) {
      const parsed = parseValue(trimmed);
      if (parsed === 0 && !/0/.test(trimmed)) return "";
      const rounded = Math.round(parsed);
      return sanitizeCurrencyRaw(String(rounded), maxDigits);
    }

    return sanitizeCurrencyRaw(trimmed, maxDigits);
  }

  return sanitizeDigits(canonicalValue, maxDigits);
};

export const expandCurrencyMultiplier = (
  rawValue: string,
  key: string,
  maxDigits: number = 12,
): string | null => {
  const multiplier = CURRENCY_MULTIPLIERS[key.toLowerCase()];
  if (!multiplier || !rawValue) return null;

  const num = Number(rawValue.replace(",", "."));
  if (Number.isNaN(num) || num <= 0) return null;

  const expanded = Math.round(num * multiplier);
  if (!Number.isFinite(expanded)) return null;

  return String(expanded).slice(0, maxDigits);
};

export const parseCurrencyPaste = (
  text: string,
  maxDigits: number = 12,
): string => {
  if (!text) return "";
  const cleaned = text.trim();
  if (!cleaned) return "";

  const parsed = parseValue(cleaned);
  if (parsed === 0 && !/0/.test(cleaned)) return "";

  const rounded = Math.round(parsed);
  if (rounded < 0 || !Number.isFinite(rounded)) return "";

  return String(rounded).slice(0, maxDigits);
};

export const parsePastedText = (
  text: string,
  mode: NumberInputMode,
  maxDigits?: number,
): string => {
  if (!text) return "";

  if (mode === "currency-compact") {
    return parseCurrencyPaste(text, maxDigits ?? 12);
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
    if (required && rawDigits.length !== 4) {
      return "Informe o potencial no formato NN-NN (ex: 84-94).";
    }
    return "";
  }

  if (mode === "date-short" && required && rawDigits.length < 4) {
    return "Informe a data no formato DD/MM.";
  }

  if (mode === "date-full" && required && rawDigits.length < 8) {
    return "Informe a data no formato DD/MM/AAAA.";
  }

  if (mode === "day-only" && required && rawDigits.length < 1) {
    return "Informe o dia.";
  }

  return "";
};
