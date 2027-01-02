import { useCallback, useState } from "react";
import { savePlayerMatchStats } from "../../services/savePlayerMatchStats";
import type { SavePlayerMatchStatsParams } from "../../services/savePlayerMatchStats";
import type {
  PlayerStatsBooleanValues,
  PlayerStatsFormValues,
} from "../../types";
import { Match } from "../../../../../../../../common/interfaces/Match";
import { toast } from "../../../../../../../../common/services/ToastService";
import {
  validateDecimalRange,
  validateIntegerRange,
  validateMatchMinute,
  validateMaxNumericDigits,
  validatePercentage,
} from "../../../../../../../../common/validators";

interface UseSavePlayerStatsParams extends Omit<
  SavePlayerMatchStatsParams,
  "player" | "formValues" | "booleanValues"
> {
  player: SavePlayerMatchStatsParams["player"] | undefined;
  formValues: PlayerStatsFormValues;
  booleanValues: PlayerStatsBooleanValues;
  onClose: () => void;
  onSaved?: (match: Partial<Match>) => void;
}

export const useSavePlayerStats = ({
  career,
  season,
  match,
  player,
  formValues,
  booleanValues,
  onClose,
  onSaved,
}: UseSavePlayerStatsParams) => {
  const [isSaving, setIsSaving] = useState(false);

  const savePlayerStats = useCallback(async () => {
    if (!career || !season || !match || !player) {
      return;
    }

    const minutesRes = validateMaxNumericDigits(
      formValues.minutesPlayed,
      "Minutos Jogados",
      { maxDigits: 3 },
    );
    if (!minutesRes.valid) {
      toast.warning(minutesRes.error!);
      return;
    }

    if (formValues.rating !== undefined && formValues.rating !== "") {
      const ratingRes = validateDecimalRange(formValues.rating, "Nota", {
        min: 0,
        max: 10,
        maxDecimals: 2,
      });
      if (!ratingRes.valid) {
        toast.warning(ratingRes.error!);
        return;
      }
    }

    for (const [key, label] of [
      ["xG", "xG"],
      ["xA", "xA"],
      ["distanceKm", "Dist. (Km)"],
    ] as const) {
      const val = formValues[key];
      if (val !== undefined && val !== "") {
        const res = validateDecimalRange(val, label, { min: 0 });
        if (!res.valid) {
          toast.warning(res.error!);
          return;
        }
      }
    }

    for (const [key, label] of [
      ["finishingPrecision", "Precisão Chutes (%)"],
      ["passPrecision", "Precisão Passes (%)"],
      ["dribblePrecision", "Precisão Condu. (%)"],
      ["tacklePrecision", "Precisão Div. (%)"],
    ] as const) {
      const val = formValues[key];
      if (val !== undefined && val !== "") {
        const res = validatePercentage(val, label);
        if (!res.valid) {
          toast.warning(res.error!);
          return;
        }
      }
    }

    for (const [key, val] of Object.entries(formValues)) {
      if (val === undefined || val === "") continue;
      if (
        key.startsWith("goalMinute_") ||
        key.startsWith("ownGoalMinute_") ||
        key === "yellowCardMinute" ||
        key === "secondYellowCardMinute" ||
        key === "redCardMinute"
      ) {
        const minRes = validateMatchMinute(val, "Minuto do evento", {
          hasExtraTime: Boolean(match?.hasExtraTime),
        });
        if (!minRes.valid) {
          toast.warning(minRes.error!);
          return;
        }
      }
    }

    const intKeys: Array<[string, string]> = [
      ["cleanSheets", "Defesas"],
      ["matchGoals", "Gols"],
      ["assists", "Assistências"],
      ["ownGoals", "Gols Contra"],
      ["totalFinishings", "Chutes"],
      ["totalPasses", "Passes"],
      ["totalDribbles", "Conduções"],
      ["totalTackles", "Divididas"],
      ["ballsRecovered", "Bolas Rec."],
      ["ballsLost", "Bolas Perd."],
      ["offsides", "Impedimentos"],
      ["foulsCommitted", "Faltas Cometidas"],
      ["foulsSuffered", "Faltas Sofridas"],
      ["penaltiesWon", "Pênaltis Sofridos"],
      ["preAssists", "Pré-Assistências"],
      ["keyPasses", "Passes Imp."],
      ["penaltiesCommitted", "Pênaltis Com."],
      ["penaltiesSaved", "Pênaltis Defendidos"],
    ];
    for (const [key, label] of intKeys) {
      const val = formValues[key];
      if (val !== undefined && val !== "") {
        const res = validateIntegerRange(val, label, { min: 0 });
        if (!res.valid) {
          toast.warning(res.error!);
          return;
        }
      }
    }

    setIsSaving(true);

    try {
      const { updatedPlayerStats } = await savePlayerMatchStats({
        career,
        season,
        match,
        player,
        formValues,
        booleanValues,
      });

      onSaved?.({
        playerStats: updatedPlayerStats,
      });

      toast.success("Estatísticas do jogador salvas com sucesso!");

      onClose();
    } catch (error) {
      console.error("Erro: ", error);
      toast.error("Erro ao salvar as estatísticas do jogador. Tente novamente.");
    } finally {
      setIsSaving(false);
    }
  }, [
    career,
    season,
    match,
    player,
    formValues,
    booleanValues,
    onClose,
    onSaved,
  ]);

  return {
    isSaving,
    savePlayerStats,
  };
};
