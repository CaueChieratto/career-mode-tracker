import { UnifiedCardConfig } from "../types";
import {
  formatDec,
  pluralize,
  formatTotal,
  formatTotalParts,
  formatPerGame,
  formatPerGameParts,
  formatPer90,
  formatPer90Parts,
} from "../helpers";

export const defesaCards: UnifiedCardConfig[] = [
  {
    id: "ballsRecovered",
    title: "Bolas Recuperadas",
    category: "defesa",
    tabs: [
      {
        id: "totals",
        label: "Totais",
        key: "ballsRecovered",
        format: (v) => formatTotal(v, "bola recuperada", "bolas recuperadas"),
        formatParts: (v) =>
          formatTotalParts(v, "bola recuperada", "bolas recuperadas"),
      },
      {
        id: "perGame",
        label: "Por Jogo",
        key: "ballsRecoveredPerGame",
        format: (v) =>
          `${formatDec(v)} ${pluralize(v, "recuperação", "recuperações")} de bola por partida`,
        formatParts: (v) => ({
          value: `${formatDec(v)} ${pluralize(v, "recuperação", "recuperações")}`,
          description: "de bola por partida",
        }),
      },
      {
        id: "per90",
        label: "Por 90 min",
        key: "ballsRecoveredPer90",
        format: (v) =>
          `${formatDec(v)} ${pluralize(v, "recuperação", "recuperações")} de bola a cada 90 minutos`,
        formatParts: (v) => ({
          value: `${formatDec(v)} ${pluralize(v, "recuperação", "recuperações")}`,
          description: "de bola a cada 90 min",
        }),
      },
    ],
  },
  {
    id: "ballsLost",
    title: "Bolas Perdidas",
    category: "defesa",
    tabs: [
      {
        id: "totals",
        label: "Totais",
        key: "ballsLost",
        format: (v) => formatTotal(v, "bola perdida", "bolas perdidas"),
        formatParts: (v) =>
          formatTotalParts(v, "bola perdida", "bolas perdidas"),
      },
      {
        id: "perGame",
        label: "Por Jogo",
        key: "ballsLostPerGame",
        format: (v) => formatPerGame(v, "bola perdida", "bolas perdidas"),
        formatParts: (v) =>
          formatPerGameParts(v, "bola perdida", "bolas perdidas"),
      },
      {
        id: "per90",
        label: "Por 90 min",
        key: "ballsLostPer90",
        format: (v) => formatPer90(v, "bola perdida", "bolas perdidas"),
        formatParts: (v) =>
          formatPer90Parts(v, "bola perdida", "bolas perdidas"),
      },
    ],
  },
  {
    id: "totalTackles",
    title: "Divididas",
    category: "defesa",
    tabs: [
      {
        id: "totals",
        label: "Totais",
        key: "totalTackles",
        format: (v) => formatTotal(v, "dividida", "divididas"),
        formatParts: (v) => formatTotalParts(v, "dividida", "divididas"),
      },
      {
        id: "perGame",
        label: "Por Jogo",
        key: "tacklesPerGame",
        format: (v) => formatPerGame(v, "dividida", "divididas"),
        formatParts: (v) => formatPerGameParts(v, "dividida", "divididas"),
      },
      {
        id: "per90",
        label: "Por 90 min",
        key: "tacklesPer90",
        format: (v) => formatPer90(v, "dividida", "divididas"),
        formatParts: (v) => formatPer90Parts(v, "dividida", "divididas"),
      },
    ],
  },
  {
    id: "tacklesCompleted",
    title: "Divididas Ganhas",
    category: "defesa",
    tabs: [
      {
        id: "totals",
        label: "Totais",
        key: "tacklesCompleted",
        format: (v) =>
          `${v} ${pluralize(v, "dividida ganha", "divididas ganhas")}`,
        formatParts: (v) => ({
          value: `${v} ${pluralize(v, "dividida", "divididas")}`,
          description: pluralize(v, "ganha", "ganhas"),
        }),
      },
      {
        id: "perGame",
        label: "Por Jogo",
        key: "tacklesCompletedPerGame",
        format: (v) =>
          `${formatDec(v)} ${pluralize(v, "dividida ganha", "divididas ganhas")} por partida`,
        formatParts: (v) => ({
          value: `${formatDec(v)} ${pluralize(v, "dividida", "divididas")}`,
          description: `${pluralize(v, "ganha", "ganhas")} por partida`,
        }),
      },
      {
        id: "per90",
        label: "Por 90 min",
        key: "tacklesCompletedPer90",
        format: (v) =>
          `${formatDec(v)} ${pluralize(v, "dividida ganha", "divididas ganhas")} a cada 90 minutos`,
        formatParts: (v) => ({
          value: `${formatDec(v)} ${pluralize(v, "dividida", "divididas")}`,
          description: `${pluralize(v, "ganha", "ganhas")} a cada 90 min`,
        }),
      },
    ],
  },
  {
    id: "tacklesMissed",
    title: "Divididas Perdidas",
    category: "defesa",
    tabs: [
      {
        id: "totals",
        label: "Totais",
        key: "tacklesMissed",
        format: (v) =>
          `${v} ${pluralize(v, "dividida perdida", "divididas perdidas")}`,
        formatParts: (v) => ({
          value: `${v} ${pluralize(v, "dividida", "divididas")}`,
          description: pluralize(v, "perdida", "perdidas"),
        }),
      },
      {
        id: "perGame",
        label: "Por Jogo",
        key: "tacklesMissedPerGame",
        format: (v) =>
          `${formatDec(v)} ${pluralize(v, "dividida perdida", "divididas perdidas")} por partida`,
        formatParts: (v) => ({
          value: `${formatDec(v)} ${pluralize(v, "dividida", "divididas")}`,
          description: `${pluralize(v, "perdida", "perdidas")} por partida`,
        }),
      },
      {
        id: "per90",
        label: "Por 90 min",
        key: "tacklesMissedPer90",
        format: (v) =>
          `${formatDec(v)} ${pluralize(v, "dividida perdida", "divididas perdidas")} a cada 90 minutos`,
        formatParts: (v) => ({
          value: `${formatDec(v)} ${pluralize(v, "dividida", "divididas")}`,
          description: `${pluralize(v, "perdida", "perdidas")} a cada 90 min`,
        }),
      },
    ],
  },
];
