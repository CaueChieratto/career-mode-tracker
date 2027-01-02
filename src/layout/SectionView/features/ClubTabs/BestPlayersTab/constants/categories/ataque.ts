import { UnifiedCardConfig } from "../types";
import {
  formatDec,
  formatTotal,
  formatTotalParts,
  formatFrequency,
  formatFrequencyParts,
  formatPerGame,
  formatPerGameParts,
  formatPer90,
  formatPer90Parts,
} from "../helpers";

export const ataqueCards: UnifiedCardConfig[] = [
  {
    id: "goals",
    title: "Gols",
    category: "ataque",
    tabs: [
      {
        id: "totals",
        label: "Totais",
        key: "goals",
        format: (v) => formatTotal(v, "gol", "gols"),
        formatParts: (v) => formatTotalParts(v, "gol", "gols"),
      },
      {
        id: "frequency",
        label: "Frequência",
        key: "goalFrequency",
        isAscending: true,
        format: (v) => formatFrequency(v, "gol"),
        formatParts: (v) => formatFrequencyParts(v, "gol"),
      },
      {
        id: "perGame",
        label: "Por Jogo",
        key: "goalsPerGame",
        format: (v) => formatPerGame(v, "gol", "gols"),
        formatParts: (v) => formatPerGameParts(v, "gol", "gols"),
      },
      {
        id: "per90",
        label: "Por 90 min",
        key: "goalsPer90",
        format: (v) => formatPer90(v, "gol", "gols"),
        formatParts: (v) => formatPer90Parts(v, "gol", "gols"),
      },
    ],
  },
  {
    id: "goalParticipations",
    title: "Participações em Gols",
    category: "ataque",
    tabs: [
      {
        id: "totals",
        label: "Totais",
        key: "goalParticipations",
        format: (v) => formatTotal(v, "participação", "participações"),
        formatParts: (v) =>
          formatTotalParts(v, "participação", "participações"),
      },
      {
        id: "frequency",
        label: "Frequência",
        key: "participationFrequency",
        isAscending: true,
        format: (v) => formatFrequency(v, "participação"),
        formatParts: (v) => formatFrequencyParts(v, "participação"),
      },
      {
        id: "perGame",
        label: "Por Jogo",
        key: "goalParticipationsPerGame",
        format: (v) => formatPerGame(v, "participação", "participações"),
        formatParts: (v) =>
          formatPerGameParts(v, "participação", "participações"),
      },
      {
        id: "per90",
        label: "Por 90 min",
        key: "goalParticipationsPer90",
        format: (v) => formatPer90(v, "participação", "participações"),
        formatParts: (v) =>
          formatPer90Parts(v, "participação", "participações"),
      },
    ],
  },
  {
    id: "totalFinishings",
    title: "Chutes",
    category: "ataque",
    tabs: [
      {
        id: "totals",
        label: "Totais",
        key: "totalFinishings",
        format: (v) => formatTotal(v, "chute", "chutes"),
        formatParts: (v) => formatTotalParts(v, "chute", "chutes"),
      },
      {
        id: "perGame",
        label: "Por Jogo",
        key: "finishingsPerGame",
        format: (v) => formatPerGame(v, "chute", "chutes"),
        formatParts: (v) => formatPerGameParts(v, "chute", "chutes"),
      },
      {
        id: "per90",
        label: "Por 90 min",
        key: "finishingsPer90",
        format: (v) => formatPer90(v, "chute", "chutes"),
        formatParts: (v) => formatPer90Parts(v, "chute", "chutes"),
      },
    ],
  },
  {
    id: "finishingsOnTarget",
    title: "Chutes no Alvo",
    category: "ataque",
    tabs: [
      {
        id: "totals",
        label: "Totais",
        key: "finishingsOnTarget",
        format: (v) => formatTotal(v, "chute no alvo", "chutes no alvo"),
        formatParts: (v) => formatTotalParts(v, "chute no alvo", "chutes no alvo"),
      },
      {
        id: "perGame",
        label: "Por Jogo",
        key: "finishingsOnTargetPerGame",
        format: (v) => formatPerGame(v, "chute no alvo", "chutes no alvo"),
        formatParts: (v) =>
          formatPerGameParts(v, "chute no alvo", "chutes no alvo"),
      },
      {
        id: "per90",
        label: "Por 90 min",
        key: "finishingsOnTargetPer90",
        format: (v) => formatPer90(v, "chute no alvo", "chutes no alvo"),
        formatParts: (v) =>
          formatPer90Parts(v, "chute no alvo", "chutes no alvo"),
      },
    ],
  },
  {
    id: "finishingsMissed",
    title: "Chutes para Fora",
    category: "ataque",
    tabs: [
      {
        id: "totals",
        label: "Totais",
        key: "finishingsMissed",
        format: (v) => formatTotal(v, "chute para fora", "chutes para fora"),
        formatParts: (v) =>
          formatTotalParts(v, "chute para fora", "chutes para fora"),
      },
      {
        id: "perGame",
        label: "Por Jogo",
        key: "finishingsMissedPerGame",
        format: (v) => formatPerGame(v, "chute para fora", "chutes para fora"),
        formatParts: (v) =>
          formatPerGameParts(v, "chute para fora", "chutes para fora"),
      },
      {
        id: "per90",
        label: "Por 90 min",
        key: "finishingsMissedPer90",
        format: (v) => formatPer90(v, "chute para fora", "chutes para fora"),
        formatParts: (v) =>
          formatPer90Parts(v, "chute para fora", "chutes para fora"),
      },
    ],
  },
  {
    id: "xG",
    title: "xG (Gols Esperados)",
    category: "ataque",
    tabs: [
      {
        id: "totals",
        label: "Totais",
        key: "xG",
        format: (v) => `${formatDec(v)} xG`,
        formatParts: (v) => ({ value: `${formatDec(v)} xG` }),
      },
      {
        id: "perGame",
        label: "Por Jogo",
        key: "xGPerGame",
        format: (v) => `${formatDec(v)} xG por partida`,
        formatParts: (v) => ({
          value: `${formatDec(v)} xG`,
          description: "por partida",
        }),
      },
      {
        id: "per90",
        label: "Por 90 min",
        key: "xGPer90",
        format: (v) => `${formatDec(v)} xG a cada 90 minutos`,
        formatParts: (v) => ({
          value: `${formatDec(v)} xG`,
          description: "a cada 90 min",
        }),
      },
    ],
  },
  {
    id: "offsides",
    title: "Impedimentos",
    category: "ataque",
    tabs: [
      {
        id: "totals",
        label: "Totais",
        key: "offsides",
        format: (v) => formatTotal(v, "impedimento", "impedimentos"),
        formatParts: (v) => formatTotalParts(v, "impedimento", "impedimentos"),
      },
      {
        id: "perGame",
        label: "Por Jogo",
        key: "offsidesPerGame",
        format: (v) => formatPerGame(v, "impedimento", "impedimentos"),
        formatParts: (v) =>
          formatPerGameParts(v, "impedimento", "impedimentos"),
      },
      {
        id: "per90",
        label: "Por 90 min",
        key: "offsidesPer90",
        format: (v) => formatPer90(v, "impedimento", "impedimentos"),
        formatParts: (v) => formatPer90Parts(v, "impedimento", "impedimentos"),
      },
    ],
  },
  {
    id: "foulsSuffered",
    title: "Faltas Sofridas",
    category: "ataque",
    tabs: [
      {
        id: "totals",
        label: "Totais",
        key: "foulsSuffered",
        format: (v) => formatTotal(v, "falta sofrida", "faltas sofridas"),
        formatParts: (v) =>
          formatTotalParts(v, "falta sofrida", "faltas sofridas"),
      },
      {
        id: "perGame",
        label: "Por Jogo",
        key: "foulsSufferedPerGame",
        format: (v) => formatPerGame(v, "falta sofrida", "faltas sofridas"),
        formatParts: (v) =>
          formatPerGameParts(v, "falta sofrida", "faltas sofridas"),
      },
      {
        id: "per90",
        label: "Por 90 min",
        key: "foulsSufferedPer90",
        format: (v) => formatPer90(v, "falta sofrida", "faltas sofridas"),
        formatParts: (v) =>
          formatPer90Parts(v, "falta sofrida", "faltas sofridas"),
      },
    ],
  },
  {
    id: "penaltiesWon",
    title: "Pênaltis Sofridos",
    category: "ataque",
    tabs: [
      {
        id: "totals",
        label: "Totais",
        key: "penaltiesWon",
        format: (v) => formatTotal(v, "pênalti sofrido", "pênaltis sofridos"),
        formatParts: (v) =>
          formatTotalParts(v, "pênalti sofrido", "pênaltis sofridos"),
      },
      {
        id: "perGame",
        label: "Por Jogo",
        key: "penaltiesWonPerGame",
        format: (v) =>
          formatPerGame(v, "pênalti sofrido", "pênaltis sofridos"),
        formatParts: (v) =>
          formatPerGameParts(v, "pênalti sofrido", "pênaltis sofridos"),
      },
      {
        id: "per90",
        label: "Por 90 min",
        key: "penaltiesWonPer90",
        format: (v) => formatPer90(v, "pênalti sofrido", "pênaltis sofridos"),
        formatParts: (v) =>
          formatPer90Parts(v, "pênalti sofrido", "pênaltis sofridos"),
      },
    ],
  },
  {
    id: "penaltyGoals",
    title: "Gols de Pênalti",
    category: "ataque",
    tabs: [
      {
        id: "totals",
        label: "Totais",
        key: "penaltyGoals",
        format: (v) => formatTotal(v, "gol de pênalti", "gols de pênalti"),
        formatParts: (v) =>
          formatTotalParts(v, "gol de pênalti", "gols de pênalti"),
      },
      {
        id: "perGame",
        label: "Por Jogo",
        key: "penaltyGoalsPerGame",
        format: (v) => formatPerGame(v, "gol de pênalti", "gols de pênalti"),
        formatParts: (v) =>
          formatPerGameParts(v, "gol de pênalti", "gols de pênalti"),
      },
      {
        id: "per90",
        label: "Por 90 min",
        key: "penaltyGoalsPer90",
        format: (v) => formatPer90(v, "gol de pênalti", "gols de pênalti"),
        formatParts: (v) =>
          formatPer90Parts(v, "gol de pênalti", "gols de pênalti"),
      },
    ],
  },
];

