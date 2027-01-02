import { parseValue } from "../utils/FormatValue";
import { parseMatchMinute } from "../utils/matchMinute";
import { ValidationResult, failValidation, okValidation } from "./types";

const isBlankInput = (value: string | number | undefined | null): boolean => {
  if (value === undefined || value === null) return true;
  if (typeof value === "number") return Number.isNaN(value);
  return value.trim() === "";
};

const normalizeDecimalString = (value: string | number): string =>
  typeof value === "number" ? String(value) : value.trim().replace(",", ".");

export interface IntegerRangeOptions {
  required?: boolean;
  min?: number;
  max?: number;
}

/**
 * Valida um número inteiro dentro de uma faixa [min, max].
 */
export const validateIntegerRange = (
  value: string | number | undefined | null,
  label: string,
  options: IntegerRangeOptions = {},
): ValidationResult => {
  const { required = false, min, max } = options;

  if (isBlankInput(value)) {
    return required
      ? failValidation(`${label} é obrigatório.`)
      : okValidation();
  }

  const str = typeof value === "number" ? String(value) : value!.trim();
  if (!/^-?\d+$/.test(str)) {
    return failValidation(`${label} deve ser um número inteiro válido.`);
  }

  const num = Number(str);
  if (!Number.isSafeInteger(num)) {
    return failValidation(`${label} inválido.`);
  }

  if (min !== undefined && num < min) {
    return failValidation(`${label} deve ser maior ou igual a ${min}.`);
  }

  if (max !== undefined && num > max) {
    return failValidation(`${label} deve ser menor ou igual a ${max}.`);
  }

  return okValidation();
};

export interface DecimalRangeOptions {
  required?: boolean;
  min?: number;
  max?: number;
  maxDecimals?: number;
}

/**
 * Valida um número decimal dentro de uma faixa [min, max] e opcionalmente com limite de casas decimais.
 */
export const validateDecimalRange = (
  value: string | number | undefined | null,
  label: string,
  options: DecimalRangeOptions = {},
): ValidationResult => {
  const { required = false, min, max, maxDecimals } = options;

  if (isBlankInput(value)) {
    return required
      ? failValidation(`${label} é obrigatório.`)
      : okValidation();
  }

  const normalized = normalizeDecimalString(value!);
  if (!/^-?\d+(?:\.\d+)?$/.test(normalized)) {
    return failValidation(`${label} deve ser um número válido.`);
  }

  if (maxDecimals !== undefined) {
    const [, decPart = ""] = normalized.split(".");
    if (decPart.length > maxDecimals) {
      return failValidation(
        `${label} deve ter no máximo ${maxDecimals} casa(s) decimal(is).`,
      );
    }
  }

  const num = Number(normalized);
  if (!Number.isFinite(num)) {
    return failValidation(`${label} inválido.`);
  }

  if (min !== undefined && num < min) {
    return failValidation(`${label} deve ser maior ou igual a ${min}.`);
  }

  if (max !== undefined && num > max) {
    return failValidation(`${label} deve ser menor ou igual a ${max}.`);
  }

  return okValidation();
};

export interface PercentageOptions {
  required?: boolean;
}

/**
 * Valida porcentagem entre 0 e 100.
 */
export const validatePercentage = (
  value: string | number | undefined | null,
  label: string,
  options: PercentageOptions = {},
): ValidationResult =>
  validateDecimalRange(value, label, {
    required: options.required,
    min: 0,
    max: 100,
    maxDecimals: 2,
  });

export interface RangePairOptions {
  required?: boolean;
  min?: number;
  max?: number;
}

/**
 * Valida pares de intervalo no formato NN-NN (ex.: potencial 84-94) garantindo min <= primeiro <= segundo <= max.
 */
export const validateRangePair = (
  value: string | undefined | null,
  label: string,
  options: RangePairOptions = {},
): ValidationResult => {
  const { required = false, min = 1, max = 99 } = options;
  const trimmed = (value ?? "").trim();

  if (!trimmed) {
    return required
      ? failValidation(`${label} é obrigatório.`)
      : okValidation();
  }

  const match = trimmed.match(/^(\d{2})-(\d{2})$/);
  if (!match) {
    return failValidation(
      `${label} deve estar no formato NN-NN (ex: 84-94).`,
    );
  }

  const first = Number(match[1]);
  const second = Number(match[2]);

  if (first < min || second > max) {
    return failValidation(`${label} deve estar entre ${min} e ${max}.`);
  }

  if (first > second) {
    return failValidation(
      `${label}: o valor mínimo (${first}) não pode ser maior que o máximo (${second}).`,
    );
  }

  return okValidation();
};

export interface CurrencyAmountOptions {
  required?: boolean;
  allowZero?: boolean;
  max?: number;
}

const COMPACT_CURRENCY_SYNTAX_RE =
  /^[€£$R\s]*\d+(?:[.,]\d+)?(?:\.\d{3})*\s*[kmb]?$/i;

/**
 * Valida valores monetários compactos (ex.: 50M, 1.2M, 500k, 1,5B, 100000).
 */
export const validateCurrencyAmount = (
  value: string | number | undefined | null,
  label: string,
  options: CurrencyAmountOptions = {},
): ValidationResult => {
  const { required = false, allowZero = true, max } = options;

  if (isBlankInput(value)) {
    return required
      ? failValidation(`${label} é obrigatório.`)
      : okValidation();
  }

  let numeric: number;
  if (typeof value === "number") {
    numeric = value;
  } else {
    const trimmed = value!.trim();
    if (trimmed.startsWith("-")) {
      return failValidation(`${label} não pode ser negativo.`);
    }
    const strippedCurrency = trimmed.replace(/^R\$\s*/i, "").trim();
    if (!COMPACT_CURRENCY_SYNTAX_RE.test(strippedCurrency)) {
      return failValidation(`${label} possui formato monetário inválido.`);
    }
    numeric = parseValue(trimmed);
  }

  if (!Number.isFinite(numeric)) {
    return failValidation(`${label} inválido.`);
  }

  if (numeric < 0) {
    return failValidation(`${label} não pode ser negativo.`);
  }

  if (!allowZero && numeric <= 0) {
    return failValidation(`${label} deve ser maior que zero.`);
  }

  if (max !== undefined && numeric > max) {
    return failValidation(`${label} excede o limite máximo permitido.`);
  }

  return okValidation();
};

export interface MatchMinuteOptions {
  required?: boolean;
  min?: number;
  max?: number;
  hasExtraTime?: boolean;
}

/**
 * Valida minuto de evento de partida (gols, cartões): aceita inteiros ou formato com acréscimos ("45,1", "90,1").
 * Não deve ser usado para `minutesPlayed`.
 */
export const validateMatchMinute = (
  value: string | number | undefined | null,
  label: string,
  options: MatchMinuteOptions = {},
): ValidationResult => {
  const { required = false, min = 1, hasExtraTime } = options;

  if (isBlankInput(value)) {
    return required
      ? failValidation(`${label} é obrigatório.`)
      : okValidation();
  }

  const parsed = parseMatchMinute(value);
  if (!parsed) {
    return failValidation(
      `${label} deve ser um minuto válido (ex.: 45 ou 45,1).`,
    );
  }

  const maxBase =
    options.max ??
    (hasExtraTime === false ? 90 : hasExtraTime === true ? 120 : 130);

  if (parsed.base < min || parsed.base > maxBase) {
    return failValidation(
      `${label} deve estar entre ${min} e ${maxBase}.`,
    );
  }

  if (parsed.hasExplicitStoppage) {
    if (parsed.stoppage < 1 || parsed.stoppage > 30) {
      return failValidation(
        `${label}: acréscimos devem estar entre 1 e 30 minutos.`,
      );
    }
  }

  return okValidation();
};

export interface MaxNumericDigitsOptions {
  required?: boolean;
  maxDigits?: number;
}

/**
 * Valida sequência numérica inteira não-negativa com limite exclusivo de dígitos (ex.: `minutesPlayed` até 3 dígitos).
 * Não aplica limites mínimo ou máximo de valor nem limites esportivos.
 */
export const validateMaxNumericDigits = (
  value: string | number | undefined | null,
  label: string,
  options: MaxNumericDigitsOptions = {},
): ValidationResult => {
  const { required = false, maxDigits = 3 } = options;

  if (isBlankInput(value)) {
    return required
      ? failValidation(`${label} é obrigatório.`)
      : okValidation();
  }

  const str = typeof value === "number" ? String(value) : value!.trim();
  if (!/^\d+$/.test(str)) {
    return failValidation(`${label} deve conter apenas dígitos numéricos.`);
  }

  if (str.length > maxDigits) {
    return failValidation(
      `${label} deve ter no máximo ${maxDigits} caracteres numéricos.`,
    );
  }

  return okValidation();
};
