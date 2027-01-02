export interface ParsedMatchMinute {
  base: number;
  stoppage: number;
  totalClock: number;
  isStoppage: boolean;
  hasExplicitStoppage: boolean;
  raw: string;
}

/**
 * Interpreta um minuto de evento de partida no formato inteiro (ex.: 45, "87")
 * ou com acréscimos explícitos separados por vírgula/ponto (ex.: "45,1", "90.2", "105,1", "120,1").
 */
export const parseMatchMinute = (
  value: string | number | undefined | null,
): ParsedMatchMinute | null => {
  if (value === undefined || value === null) return null;
  const trimmed = String(value).trim().replace(/'/g, "");
  if (!trimmed) return null;

  const normalized = trimmed.replace(/,/g, ".");
  const match = normalized.match(/^(\d+)(?:\.(\d+))?$/);
  if (!match) return null;

  const intPart = match[1];
  const decPart = match[2];
  const base = Number(intPart);
  if (!Number.isFinite(base)) return null;

  if (decPart !== undefined) {
    const stoppage = Number(decPart);
    if (!Number.isFinite(stoppage)) return null;
    return {
      base,
      stoppage,
      totalClock: base + stoppage,
      isStoppage: stoppage > 0,
      hasExplicitStoppage: true,
      raw: `${intPart},${decPart}`,
    };
  }

  return {
    base,
    stoppage: 0,
    totalClock: base,
    isStoppage: false,
    hasExplicitStoppage: false,
    raw: intPart,
  };
};

/**
 * Formata a digitação de minuto de evento de partida:
 * - Limita a parte base a 2 dígitos sem prorrogação e 3 dígitos com prorrogação.
 * - Aceita vírgula ou ponto para acréscimos (normalizando para ",").
 */
export const formatMatchMinuteInput = (
  value: string,
  hasExtraTime: boolean = false,
): string => {
  if (!value) return "";
  const maxIntDigits = hasExtraTime ? 3 : 2;
  const normalized = value.replace(/\./g, ",").replace(/[^0-9,]/g, "");
  if (!normalized) return "";

  const commaIndex = normalized.indexOf(",");
  if (commaIndex === -1) {
    return normalized.slice(0, maxIntDigits);
  }

  const intPart = normalized.slice(0, commaIndex).slice(0, maxIntDigits);
  const decPart = normalized
    .slice(commaIndex + 1)
    .replace(/,/g, "")
    .slice(0, 2);

  if (!intPart && !decPart) return "";
  return `${intPart},${decPart}`;
};

/**
 * Formata minuto de evento para exibição (ex.: 87 -> "87'", "45,1" -> "45' +1").
 */
export const formatMatchMinuteDisplay = (
  value: string | number | undefined | null,
): string => {
  const parsed = parseMatchMinute(value);
  if (!parsed) {
    const str = value !== undefined && value !== null ? String(value).trim() : "";
    return str ? (str.endsWith("'") ? str : `${str}'`) : "";
  }

  if (parsed.hasExplicitStoppage && parsed.stoppage > 0) {
    return `${parsed.base}' +${parsed.stoppage}`;
  }

  return `${parsed.base}'`;
};

/**
 * Converte valor de minuto do formulário para armazenamento em PlayerMatchStat
 * (mantém número quando inteiro puro e string "45,1" quando houver acréscimo).
 */
export const serializeMatchMinuteValue = (
  value: string | number | undefined | null,
): number | string | undefined => {
  const parsed = parseMatchMinute(value);
  if (!parsed || parsed.base <= 0) return undefined;
  if (parsed.hasExplicitStoppage && parsed.stoppage > 0) {
    return `${parsed.base},${parsed.stoppage}`;
  }
  return parsed.base;
};
