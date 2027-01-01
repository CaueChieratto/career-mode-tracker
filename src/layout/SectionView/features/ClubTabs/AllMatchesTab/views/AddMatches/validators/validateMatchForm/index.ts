import {
  validateEntityName,
  validateShortDate,
} from "../../../../../../../../../common/validators";

interface MatchFormValues {
  date: string;
  league: string;
  opponentTeam: string;
  stadium?: string;
  stage?: string;
}

interface ValidationResult {
  valid: boolean;
  message?: string;
}

export function validateMatchForm(values: MatchFormValues): ValidationResult {
  const { date, league, opponentTeam, stadium, stage } = values;

  if (!date || !league || !opponentTeam) {
    return {
      valid: false,
      message: "Por favor, preencha todos os campos obrigatórios da partida.",
    };
  }

  const opponentRes = validateEntityName(opponentTeam, "Adversário", {
    required: true,
  });
  if (!opponentRes.valid) {
    return { valid: false, message: opponentRes.error };
  }

  if (stadium) {
    const stadiumRes = validateEntityName(stadium, "Estádio");
    if (!stadiumRes.valid) {
      return { valid: false, message: stadiumRes.error };
    }
  }

  if (stage) {
    const stageRes = validateEntityName(stage, "Fase");
    if (!stageRes.valid) {
      return { valid: false, message: stageRes.error };
    }
  }

  const matchDateParts = /^(\d{1,2})\/(\d{1,2})$/.exec(date.trim());
  const normalizedDate = matchDateParts
    ? `${matchDateParts[1].padStart(2, "0")}/${matchDateParts[2].padStart(2, "0")}`
    : "";
  const dateRes = validateShortDate(normalizedDate, {
    required: true,
    label: "Data",
  });
  if (!dateRes.valid) {
    return {
      valid: false,
      message: "Data inválida. Use o formato DD/MM.",
    };
  }

  return { valid: true };
}
