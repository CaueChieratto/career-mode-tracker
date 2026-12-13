import { TransferBonus } from "../interfaces/playersInfo/transferTerms";

export type PerformanceBonusMetric =
  | "matches"
  | "goals"
  | "assists"
  | "cleanSheets";

export interface PerformanceBonusStats {
  games: number;
  goals: number;
  assists: number;
  cleanSheets: number;
}

/**
 * Normaliza o nome de objetivo de desempenho (ex.: "Partidas", "Gols marcados")
 * para a métrica canônica correspondente.
 */
export const resolvePerformanceMetric = (
  objective?: string,
): PerformanceBonusMetric | undefined => {
  if (!objective) return undefined;
  const normalized = objective
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

  if (!normalized) return undefined;

  if (
    normalized.includes("sem sofrer") ||
    normalized.includes("clean sheet") ||
    normalized.includes("cleansheet") ||
    normalized.includes("baliza zero")
  ) {
    return "cleanSheets";
  }
  if (normalized.includes("assist")) {
    return "assists";
  }
  if (normalized.includes("gol")) {
    return "goals";
  }
  if (normalized.includes("partida") || normalized.includes("jogo") || normalized === "matches") {
    return "matches";
  }

  return undefined;
};

/**
 * Resolve a métrica efetiva de um bônus de desempenho a partir de `bonus.metric`
 * ou dos campos textuais legados (`bonusTarget`, `targetObjective`, `name`).
 */
export const getEffectivePerformanceMetric = (
  bonus: Pick<
    TransferBonus,
    "metric" | "bonusTarget" | "targetObjective" | "name"
  >,
): PerformanceBonusMetric | undefined => {
  if (bonus.metric) return bonus.metric;
  return (
    resolvePerformanceMetric(bonus.bonusTarget) ||
    resolvePerformanceMetric(bonus.targetObjective) ||
    resolvePerformanceMetric(bonus.name)
  );
};

/**
 * Identifica se um bônus de desempenho funciona no modo por ocorrência/unidade
 * (típico dos Termos do Atleta, onde não há campo de contagem/meta fixa).
 */
export const isPerOccurrencePerformanceBonus = (
  bonus?: Partial<TransferBonus> | null,
): boolean => {
  if (!bonus) return false;
  if (bonus.isPerOccurrence === false) return false;

  const isPerformance =
    bonus.bonusCategory === "Desempenho" ||
    bonus.category === "performance" ||
    Boolean(bonus.metric);

  if (!isPerformance) return false;

  const hasTargetCount =
    (typeof bonus.metricTarget === "number" && bonus.metricTarget > 0) ||
    (typeof bonus.targetCount === "number" && bonus.targetCount > 0);

  if (bonus.isPerOccurrence === true && !hasTargetCount) {
    return true;
  }

  return !hasTargetCount;
};

/**
 * Retorna a contagem acumulada na temporada para a métrica especificada.
 */
export const getPerformanceMetricProgress = (
  metric: PerformanceBonusMetric | undefined,
  stats: PerformanceBonusStats,
): number => {
  if (!metric) return 0;
  switch (metric) {
    case "matches":
      return stats.games || 0;
    case "goals":
      return stats.goals || 0;
    case "assists":
      return stats.assists || 0;
    case "cleanSheets":
      return stats.cleanSheets || 0;
    default:
      return 0;
  }
};

/**
 * Calcula o valor financeiro total acumulado de um bônus por ocorrência.
 */
export const calculatePerOccurrenceBonusTotal = (
  bonus: Pick<TransferBonus, "value">,
  progress: number,
): number => {
  const unitValue = Number(bonus.value) || 0;
  if (unitValue <= 0 || progress <= 0) return 0;
  return Math.round(unitValue * progress);
};

/**
 * Retorna o sufixo legível da unidade do bônus por ocorrência.
 */
export const formatPerOccurrenceUnitLabel = (
  bonus: Pick<
    TransferBonus,
    "metric" | "bonusTarget" | "targetObjective" | "name"
  >,
): string => {
  const metric = getEffectivePerformanceMetric(bonus);
  switch (metric) {
    case "matches":
      return "por partida";
    case "goals":
      return "por gol";
    case "assists":
      return "por assistência";
    case "cleanSheets":
      return "por jogo sem sofrer gols";
    default:
      return "por ocorrência";
  }
};

/**
 * Retorna a contagem formatada com unidade no singular/plural (ex.: "1 partida", "20 partidas").
 */
export const formatPerOccurrenceCountLabel = (
  bonus: Pick<
    TransferBonus,
    "metric" | "bonusTarget" | "targetObjective" | "name"
  >,
  count: number,
): string => {
  const metric = getEffectivePerformanceMetric(bonus);
  const isSingular = count === 1;
  switch (metric) {
    case "matches":
      return `${count} ${isSingular ? "partida" : "partidas"}`;
    case "goals":
      return `${count} ${isSingular ? "gol" : "gols"}`;
    case "assists":
      return `${count} ${isSingular ? "assistência" : "assistências"}`;
    case "cleanSheets":
      return `${count} ${isSingular ? "jogo sem sofrer gols" : "jogos sem sofrer gols"}`;
    default:
      return `${count} ${isSingular ? "ocorrência" : "ocorrências"}`;
  }
};
