import {
  FIFA_COUNTRY_CODES,
  resolveCountryFlagCode,
} from "../../../../common/constants/FIFA_COUNTRY_CODES";

const NATION_NAME_CODES: Record<string, string> = {
  ESPANHA: "ES",
  SPAIN: "ES",
  BRASIL: "BR",
  BRAZIL: "BR",
  ALEMANHA: "DE",
  GERMANY: "DE",
  FRANCA: "FR",
  FRANCE: "FR",
  ITALIA: "IT",
  ITALY: "IT",
  PORTUGAL: "PT",
  HOLANDA: "NL",
  NETHERLANDS: "NL",
  "PAISES BAIXOS": "NL",
  BELGICA: "BE",
  BELGIUM: "BE",
  TURQUIA: "TR",
  TURKEY: "TR",
  ESCOCIA: "GB-SCT",
  ROMENIA: "RO",
  ROMANIA: "RO",
  ARGENTINA: "AR",
  ARABIA: "SA",
  "ARABIA SAUDITA": "SA",
  "SAUDI ARABIA": "SA",
  "ESTADOS UNIDOS": "US",
  "UNITED STATES": "US",
  MEXICO: "MX",
  URUGUAI: "UY",
  URUGUAY: "UY",
  COLOMBIA: "CO",
  CHILE: "CL",
  JAPAO: "JP",
  JAPAN: "JP",
  "COREIA DO SUL": "KR",
  AUSTRIA: "AT",
  SUICA: "CH",
  SWITZERLAND: "CH",
  DINAMARCA: "DK",
  DENMARK: "DK",
  NORUEGA: "NO",
  NORWAY: "NO",
  SUECIA: "SE",
  SWEDEN: "SE",
  POLONIA: "PL",
  POLAND: "PL",
  GRECIA: "GR",
  GREECE: "GR",
  CROACIA: "HR",
  CROATIA: "HR",
  UCRANIA: "UA",
  UKRAINE: "UA",
  RUSSIA: "RU",
};

/**
 * Resolve códigos ISO de bandeira para uso no HeaderSeason, suportando códigos FIFA
 * e nomes de países por extenso (com ou sem acento).
 */
export const resolveHeaderFlagCode = (nation?: string): string => {
  if (!nation) return "";
  const normalized = nation
    .trim()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase();
  if (FIFA_COUNTRY_CODES[normalized]) return FIFA_COUNTRY_CODES[normalized];
  if (NATION_NAME_CODES[normalized]) return NATION_NAME_CODES[normalized];
  return resolveCountryFlagCode(nation);
};
