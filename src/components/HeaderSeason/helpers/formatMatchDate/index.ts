const MONTHS_PT = [
  "Janeiro",
  "Fevereiro",
  "Março",
  "Abril",
  "Maio",
  "Junho",
  "Julho",
  "Agosto",
  "Setembro",
  "Outubro",
  "Novembro",
  "Dezembro",
];

/**
 * Formata datas numéricas (YYYY-MM-DD ou DD/MM/YYYY) para "19 de Fevereiro de 2028",
 * preservando strings já formatadas por extenso.
 */
export const formatMatchHeaderDate = (rawDate?: string): string => {
  if (!rawDate) return "";
  const trimmed = rawDate.trim();

  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (isoMatch) {
    const year = isoMatch[1];
    const monthIdx = parseInt(isoMatch[2], 10) - 1;
    const day = parseInt(isoMatch[3], 10);
    const monthName = MONTHS_PT[monthIdx];
    if (monthName) return `${day} de ${monthName} de ${year}`;
  }

  const brMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(trimmed);
  if (brMatch) {
    const day = parseInt(brMatch[1], 10);
    const monthIdx = parseInt(brMatch[2], 10) - 1;
    const rawYear = brMatch[3];
    const year = rawYear.length === 2 ? `20${rawYear}` : rawYear;
    const monthName = MONTHS_PT[monthIdx];
    if (monthName) return `${day} de ${monthName} de ${year}`;
  }

  return trimmed;
};
