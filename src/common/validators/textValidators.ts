import { ValidationResult, failValidation, okValidation } from "./types";

// Detecta caracteres de controle ASCII (preserva \t, \n, \r quando permitido e todo Unicode legítimo)
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

/**
 * Retorna true se a string contiver caracteres de controle ASCII inválidos.
 */
export const hasControlChars = (value: string): boolean =>
  CONTROL_CHARS_RE.test(value);

export interface EntityNameOptions {
  required?: boolean;
  minLength?: number;
  maxLength?: number;
}

/**
 * Valida nomes de entidades (jogadores, clubes, técnicos, estádios, fases, categorias)
 * preservando acentuação, apóstrofos, hífens, pontos, "&", aspas, números e Unicode legítimo.
 */
export const validateEntityName = (
  value: string | undefined | null,
  label: string,
  options: EntityNameOptions = {},
): ValidationResult => {
  const { required = false, minLength = 1, maxLength = 120 } = options;
  const raw = value ?? "";

  if (hasControlChars(raw)) {
    return failValidation(`${label} contém caracteres inválidos.`);
  }

  const trimmed = raw.trim();
  if (!trimmed) {
    return required
      ? failValidation(`${label} é obrigatório.`)
      : okValidation();
  }

  if (trimmed.length < minLength) {
    return failValidation(
      `${label} deve ter pelo menos ${minLength} caractere(s).`,
    );
  }

  if (trimmed.length > maxLength) {
    return failValidation(
      `${label} deve ter no máximo ${maxLength} caracteres.`,
    );
  }

  return okValidation();
};

export interface CountryCodeOptions {
  required?: boolean;
  label?: string;
}

/**
 * Valida código FIFA de 3 letras (ex.: BRA, ARG, ESP) contra o dicionário oficial.
 */
export const validateCountryCode = (
  value: string | undefined | null,
  validCodes: Record<string, unknown> | readonly string[],
  options: CountryCodeOptions = {},
): ValidationResult => {
  const { required = false, label = "País" } = options;
  const trimmed = (value ?? "").trim().toUpperCase();

  if (!trimmed) {
    return required
      ? failValidation(`${label} é obrigatório.`)
      : okValidation();
  }

  const exists = Array.isArray(validCodes)
    ? validCodes.includes(trimmed)
    : Object.prototype.hasOwnProperty.call(validCodes, trimmed);

  if (!exists) {
    return failValidation(`${label} inválido (${trimmed}).`);
  }

  return okValidation();
};
