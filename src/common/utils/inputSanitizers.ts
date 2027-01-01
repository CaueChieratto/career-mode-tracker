export type StrictNumericKind = "integer" | "decimal" | "rating";

/**
 * Sanitizes an integer string to digits only (0-9), optionally capped at maxDigits.
 */
export const sanitizeDigitsInput = (
  value: string,
  maxDigits?: number,
): string => {
  const digits = value.replace(/\D/g, "");
  return maxDigits !== undefined ? digits.slice(0, maxDigits) : digits;
};

/**
 * Sanitizes a decimal string allowing digits (0-9) and a single "." separator
 * (normalizing "," to "."), optionally capped at maxDigits total digits and maxDecimals.
 */
export const sanitizeDecimalInput = (
  value: string,
  options?: { maxDigits?: number; maxDecimals?: number },
): string => {
  const normalized = value.replace(/,/g, ".").replace(/[^0-9.]/g, "");
  if (!normalized) return "";

  const dotIndex = normalized.indexOf(".");
  let cleaned = normalized;
  if (dotIndex !== -1) {
    const intPart = normalized.slice(0, dotIndex);
    let decPart = normalized.slice(dotIndex + 1).replace(/\./g, "");
    if (options?.maxDecimals !== undefined) {
      decPart = decPart.slice(0, options.maxDecimals);
    }
    cleaned = `${intPart}.${decPart}`;
  }

  if (options?.maxDigits !== undefined) {
    let digitCount = 0;
    let result = "";
    for (const char of cleaned) {
      if (char === ".") {
        if (digitCount < options.maxDigits) result += char;
        continue;
      }
      if (digitCount >= options.maxDigits) break;
      result += char;
      digitCount += 1;
    }
    cleaned = result;
  }

  return cleaned;
};

/**
 * Forces the DOM input value to match the sanitized canonical value whenever they diverge
 * or when the browser flags validity.badInput (e.g. ":" typed into <input type="number"> on mobile).
 */
export const syncInputDomValue = (
  inputElement: HTMLInputElement | null | undefined,
  sanitizedValue: string,
): void => {
  if (!inputElement) return;
  if (inputElement.validity?.badInput || inputElement.value !== sanitizedValue) {
    inputElement.value = sanitizedValue;
  }
};

/**
 * Checks whether a single incoming character/chunk is allowed for the given strict numeric kind.
 */
export const isAllowedNumericInputChunk = (
  data: string,
  kind: StrictNumericKind,
  currentValue: string,
): boolean => {
  if (!data) return true;

  if (kind === "integer") {
    return /^\d+$/.test(data);
  }

  // "decimal" and "rating" allow digits and "." / ","
  if (!/^[0-9.,]+$/.test(data)) {
    return false;
  }

  // For plain decimal (not auto-formatted rating), prevent inserting a second separator
  if (kind === "decimal" && /[.,]/.test(data) && /[.,]/.test(currentValue)) {
    return false;
  }

  return true;
};
