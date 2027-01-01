import { Career } from "../interfaces/Career";
import { FinancialEntry } from "../interfaces/finance";
import { Match } from "../interfaces/Match";
import { Players } from "../interfaces/playersInfo/players";
import { TableRowData } from "../interfaces/Table";
import { AcademyPlayers, AcademyTournaments } from "../interfaces/AcademyData";
import { validateHexColor } from "./authAndMediaValidators";
import { validateFullDate, validateShortDate } from "./dateValidators";
import {
  validateDecimalRange,
  validateIntegerRange,
  validateMaxNumericDigits,
  validateRangePair,
} from "./numberValidators";
import { validateEntityName } from "./textValidators";

const assertOk = (res: { valid: boolean; error?: string }): void => {
  if (!res.valid) {
    throw new Error(res.error || "Dados inválidos.");
  }
};

/**
 * Valida invariantes de entrada antes de persistir uma carreira.
 */
export const assertValidCareerInput = (career: Partial<Career>): void => {
  if (career.clubName !== undefined) {
    assertOk(
      validateEntityName(career.clubName, "Clube", { required: true }),
    );
  }
  if (career.managerName !== undefined) {
    assertOk(
      validateEntityName(career.managerName, "Técnico", { required: true }),
    );
  }
  if (Array.isArray(career.colorsTeams)) {
    career.colorsTeams.forEach((color, idx) => {
      if (color) {
        assertOk(validateHexColor(color, `Cor ${idx + 1}`, false));
      }
    });
  }
};

/**
 * Valida invariantes de entrada antes de persistir um jogador no elenco.
 */
export const assertValidPlayerInput = (player: Partial<Players>): void => {
  if (player.name !== undefined) {
    assertOk(
      validateEntityName(player.name, "Nome do Jogador", { required: true }),
    );
  }
  if (player.overall !== undefined && player.overall !== null) {
    assertOk(
      validateIntegerRange(player.overall, "Overall", { min: 1, max: 99 }),
    );
  }
  if (player.shirtNumber !== undefined && player.shirtNumber !== null) {
    assertOk(
      validateIntegerRange(player.shirtNumber, "Número", { min: 0, max: 99 }),
    );
  }
};

/**
 * Valida uma lista de estatísticas individuais de atletas em uma partida.
 */
export const assertValidPlayerMatchStatsInput = (
  playerStats: Match["playerStats"],
): void => {
  if (!Array.isArray(playerStats)) return;
  for (const ps of playerStats) {
    if (ps.minutesPlayed !== undefined && ps.minutesPlayed !== null) {
      assertOk(
        validateMaxNumericDigits(ps.minutesPlayed, "Minutos Jogados", {
          maxDigits: 3,
        }),
      );
    }
    if (ps.rating !== undefined && ps.rating !== null) {
      assertOk(
        validateDecimalRange(ps.rating, "Nota", {
          min: 0,
          max: 10,
          maxDecimals: 2,
        }),
      );
    }
  }
};

/**
 * Valida invariantes de entrada antes de persistir uma partida ou estatísticas de partida.
 */
export const assertValidMatchInput = (match: Partial<Match>): void => {
  if (match.homeTeam !== undefined) {
    assertOk(
      validateEntityName(match.homeTeam, "Mandante", { required: true }),
    );
  }
  if (match.awayTeam !== undefined) {
    assertOk(
      validateEntityName(match.awayTeam, "Visitante", { required: true }),
    );
  }
  assertValidPlayerMatchStatsInput(match.playerStats);
};

/**
 * Valida invariantes de entrada antes de persistir uma linha da tabela de classificação.
 */
export const assertValidTableRowInput = (row: Partial<TableRowData>): void => {
  if (row.name !== undefined) {
    assertOk(validateEntityName(row.name, "Time", { required: true }));
  }
  for (const [val, label] of [
    [row.played, "Jogos (J)"],
    [row.won, "Vitórias (V)"],
    [row.drawn, "Empates (E)"],
    [row.lost, "Derrotas (D)"],
    [row.goalsFor, "Gols Pró (GP)"],
    [row.goalsAgainst, "Gols Contra (GC)"],
  ] as const) {
    if (val !== undefined && val !== null) {
      assertOk(validateIntegerRange(val, label, { min: 0 }));
    }
  }
};

/**
 * Valida invariantes de entrada antes de persistir um lançamento financeiro.
 */
export const assertValidFinancialEntryInput = (
  entry: Partial<FinancialEntry>,
): void => {
  if (entry.category !== undefined) {
    assertOk(
      validateEntityName(entry.category, "Categoria", { required: true }),
    );
  }
  if (entry.amount !== undefined) {
    if (
      typeof entry.amount !== "number" ||
      !Number.isFinite(entry.amount) ||
      entry.amount <= 0
    ) {
      throw new Error("Valor financeiro deve ser maior que zero.");
    }
  }
};

/**
 * Valida invariantes de entrada de um atleta da Base sem mutar o objeto recebido.
 */
export const assertValidAcademyPlayerInput = (
  player: Partial<AcademyPlayers>,
): void => {
  if (player.name !== undefined) {
    assertOk(
      validateEntityName(player.name, "Nome do Atleta", { required: true }),
    );
  }
  if (player.overall !== undefined && player.overall !== null) {
    assertOk(
      validateIntegerRange(player.overall, "Overall", { min: 1, max: 99 }),
    );
  }
  if (typeof player.potential === "string" && player.potential.includes("-")) {
    assertOk(
      validateRangePair(player.potential, "Potencial", { min: 1, max: 99 }),
    );
  }
};

const validateAcademyDateString = (dateStr: string, label: string): void => {
  const trimmed = dateStr.trim();
  if (!trimmed) return;
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(trimmed)) {
    assertOk(validateFullDate(trimmed, { label }));
  } else if (/^\d{2}\/\d{2}$/.test(trimmed)) {
    assertOk(validateShortDate(trimmed, { label }));
  }
};

export const ACADEMY_MATCH_STATUS_OPTIONS = [
  "Quartas de Final",
  "Semifinal",
  "Final",
] as const;

export interface AcademyTournamentValidationOptions {
  allowedLegacyStatusesByMatchId?: ReadonlyMap<string, string>;
}

/**
 * Valida invariantes de entrada de um torneio da Base e suas partidas antes de persistir.
 */
export const assertValidAcademyTournamentInput = (
  tournament: Partial<AcademyTournaments>,
  options?: AcademyTournamentValidationOptions,
): void => {
  if (tournament.name !== undefined) {
    assertOk(
      validateEntityName(tournament.name, "Nome do Torneio", { required: true }),
    );
  }
  if (typeof tournament.date === "string") {
    validateAcademyDateString(tournament.date, "Data do Torneio");
  }
  if (Array.isArray(tournament.matches)) {
    for (const m of tournament.matches) {
      if (m.opponentTeam !== undefined) {
        assertOk(
          validateEntityName(m.opponentTeam, "Adversário", { required: true }),
        );
      }
      if (m.status !== undefined && m.status !== null) {
        const trimmedStatus = String(m.status).trim();
        const isOfficialStatus = ACADEMY_MATCH_STATUS_OPTIONS.includes(
          trimmedStatus as (typeof ACADEMY_MATCH_STATUS_OPTIONS)[number],
        );
        const persistedLegacyStatus =
          m.id && options?.allowedLegacyStatusesByMatchId?.get(m.id);
        const isPreservedLegacyStatus =
          persistedLegacyStatus !== undefined &&
          String(m.status) === persistedLegacyStatus;

        if (!isOfficialStatus && !isPreservedLegacyStatus) {
          throw new Error(
            "Fase da partida inválida. Valores permitidos: Quartas de Final, Semifinal, Final.",
          );
        }
      }
      if (typeof m.date === "string") {
        validateAcademyDateString(m.date, "Data da Partida");
      }
      for (const [val, label] of [
        [m.userGoals, "Seus Gols"],
        [m.opponentGoals, "Gols do Adversário"],
        [m.userPenalties, "Pênaltis (Seus)"],
        [m.opponentPenalties, "Pênaltis (Adversário)"],
      ] as const) {
        if (val !== undefined && val !== null) {
          assertOk(validateIntegerRange(val, label, { min: 0 }));
        }
      }
      if (Array.isArray(m.lineup)) {
        for (const ps of m.lineup) {
          for (const [val, label] of [
            [ps.goals, "Gols"],
            [ps.assists, "Assistências"],
            [ps.defesas, "Defesas"],
          ] as const) {
            if (val !== undefined && val !== null) {
              assertOk(validateIntegerRange(val, label, { min: 0 }));
            }
          }
          if (ps.rating !== undefined && ps.rating !== null) {
            assertOk(
              validateDecimalRange(ps.rating, "Nota", {
                min: 0,
                max: 10,
                maxDecimals: 2,
              }),
            );
          }
        }
      }
    }
  }
};
