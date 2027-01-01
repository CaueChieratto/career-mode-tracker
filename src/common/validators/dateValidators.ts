import { ValidationResult, failValidation, okValidation } from "./types";

const MONTH_NAME_TO_NUMBER: Record<string, number> = {
  janeiro: 1,
  jan: 1,
  fevereiro: 2,
  fev: 2,
  marco: 3,
  mar: 3,
  abril: 4,
  abr: 4,
  maio: 5,
  mai: 5,
  junho: 6,
  jun: 6,
  julho: 7,
  jul: 7,
  agosto: 8,
  ago: 8,
  setembro: 9,
  set: 9,
  outubro: 10,
  out: 10,
  novembro: 11,
  nov: 11,
  dezembro: 12,
  dez: 12,
};

const normalizeMonthKey = (month: string): string =>
  month
    .trim()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

/**
 * Retorna true se o ano for bissexto no calendário gregoriano.
 */
export const isLeapYear = (year: number): boolean =>
  (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

/**
 * Retorna a quantidade de dias reais de um mês (1..12) em determinado ano.
 */
export const getDaysInMonth = (month: number, year: number = 2000): number => {
  if (!Number.isInteger(month) || month < 1 || month > 12) return 0;
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  if ([4, 6, 9, 11].includes(month)) return 30;
  return 31;
};

/**
 * Verifica se dia, mês e ano formam uma data calendário válida.
 */
export const isValidCalendarDate = (
  day: number,
  month: number,
  year: number,
): boolean => {
  if (
    !Number.isInteger(day) ||
    !Number.isInteger(month) ||
    !Number.isInteger(year)
  ) {
    return false;
  }
  if (month < 1 || month > 12) return false;
  const maxDays = getDaysInMonth(month, year);
  return day >= 1 && day <= maxDays;
};

/**
 * Converte nome ou número de mês em inteiro 1..12, ou null se inválido.
 */
export const resolveMonthNumber = (
  monthNameOrNumber?: string | number | null,
): number | null => {
  if (typeof monthNameOrNumber === "number") {
    return Number.isInteger(monthNameOrNumber) &&
      monthNameOrNumber >= 1 &&
      monthNameOrNumber <= 12
      ? monthNameOrNumber
      : null;
  }
  if (typeof monthNameOrNumber !== "string") return null;
  const trimmed = monthNameOrNumber.trim();
  if (!trimmed) return null;

  if (/^\d{1,2}$/.test(trimmed)) {
    const num = Number(trimmed);
    return num >= 1 && num <= 12 ? num : null;
  }

  return MONTH_NAME_TO_NUMBER[normalizeMonthKey(trimmed)] ?? null;
};

export interface FullDateValidationOptions {
  required?: boolean;
  label?: string;
  minYear?: number;
  maxYear?: number;
  disallowFuture?: boolean;
  referenceDate?: Date;
}

/**
 * Valida uma data completa no formato DD/MM/AAAA com verificação de calendário e ano bissexto.
 */
export const validateFullDate = (
  value: string | undefined | null,
  options: FullDateValidationOptions = {},
): ValidationResult => {
  const {
    required = false,
    label = "Data",
    minYear = 1900,
    maxYear = 2100,
    disallowFuture = false,
    referenceDate = new Date(),
  } = options;

  const trimmed = (value ?? "").trim();
  if (!trimmed) {
    return required
      ? failValidation(`${label} é obrigatória.`)
      : okValidation();
  }

  const match = trimmed.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!match) {
    return failValidation(`${label} deve estar no formato DD/MM/AAAA.`);
  }

  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);

  if (year < minYear || year > maxYear) {
    return failValidation(
      `${label} deve ter um ano entre ${minYear} e ${maxYear}.`,
    );
  }

  if (!isValidCalendarDate(day, month, year)) {
    return failValidation(`${label} inválida no calendário.`);
  }

  if (disallowFuture) {
    const parsed = new Date(year, month - 1, day);
    const refEnd = new Date(
      referenceDate.getFullYear(),
      referenceDate.getMonth(),
      referenceDate.getDate(),
    );
    if (parsed.getTime() > refEnd.getTime()) {
      return failValidation(`${label} não pode ser uma data futura.`);
    }
  }

  return okValidation();
};

export interface ShortDateValidationOptions {
  required?: boolean;
  label?: string;
  /** Ano de referência para validar 29/02. Quando omitido, usa ano bissexto (2000) permitindo 29/02. */
  year?: number;
}

/**
 * Valida uma data curta no formato DD/MM com verificação de dias reais do mês.
 */
export const validateShortDate = (
  value: string | undefined | null,
  options: ShortDateValidationOptions = {},
): ValidationResult => {
  const { required = false, label = "Data", year = 2000 } = options;

  const trimmed = (value ?? "").trim();
  if (!trimmed) {
    return required
      ? failValidation(`${label} é obrigatória.`)
      : okValidation();
  }

  const match = trimmed.match(/^(\d{2})\/(\d{2})$/);
  if (!match) {
    return failValidation(`${label} deve estar no formato DD/MM.`);
  }

  const day = Number(match[1]);
  const month = Number(match[2]);

  if (!isValidCalendarDate(day, month, year)) {
    return failValidation(`${label} inválida no calendário.`);
  }

  return okValidation();
};

export interface DayOfMonthValidationOptions {
  required?: boolean;
  label?: string;
  year?: number;
}

/**
 * Valida apenas o dia do mês (1..31), respeitando o mês selecionado quando informado.
 */
export const validateDayOfMonth = (
  value: string | undefined | null,
  monthNameOrNumber?: string | number | null,
  options: DayOfMonthValidationOptions = {},
): ValidationResult => {
  const { required = false, label = "Dia", year = 2000 } = options;

  const trimmed = (value ?? "").trim();
  if (!trimmed) {
    return required
      ? failValidation(`${label} é obrigatório.`)
      : okValidation();
  }

  if (!/^\d{1,2}$/.test(trimmed)) {
    return failValidation(`${label} deve conter apenas dígitos (1 a 31).`);
  }

  const day = Number(trimmed);
  const monthNum = resolveMonthNumber(monthNameOrNumber);
  const maxDays = monthNum ? getDaysInMonth(monthNum, year) : 31;

  if (day < 1 || day > maxDays) {
    return failValidation(
      monthNum
        ? `${label} inválido para o mês selecionado (1 a ${maxDays}).`
        : `${label} deve estar entre 1 e 31.`,
    );
  }

  return okValidation();
};
