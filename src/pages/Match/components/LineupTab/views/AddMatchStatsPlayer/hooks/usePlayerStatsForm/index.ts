import { useRef, useEffect, useCallback, useMemo, useState } from "react";
import { useForm } from "../../../../../../../../common/hooks/UseForm";
import {
  formatDistanceKm,
  formatExpectedStat,
  formatRating,
} from "../../../../../../../../common/utils/FormatRating";
import { formatMatchMinuteInput } from "../../../../../../../../common/utils/matchMinute";
import { Field } from "../../../../../../../../components/FormSection";
import { FormFields } from "../../constants/FormFields";
import {
  calculateSubstituteMinutes,
  getMaximumMatchMinutes,
} from "../../helpers/calculateSubstitutionMinutes";
import { getInitialFormValues } from "../../helpers/getInitialFormValues";
import { updateMissedStats } from "../../helpers/updateMissedStats";
import { PlayerStatsFormProps, PlayerStatsInputEvent } from "../../types";

const PERCENTAGE_FIELD_IDS: readonly string[] = [
  "passPrecision",
  "finishingPrecision",
  "dribblePrecision",
  "tacklePrecision",
];

const RATING_FIELD_IDS: readonly string[] = ["rating"];

const EXPECTED_FIELD_IDS: readonly string[] = ["xG", "xA"];

const PRECISION_FIELD_IDS: readonly string[] = [
  "totalPasses",
  "passPrecision",
  "totalFinishings",
  "finishingPrecision",
  "totalDribbles",
  "dribblePrecision",
  "totalTackles",
  "tacklePrecision",
];

const isPlayerStatsMinuteField = (key: string): boolean =>
  key.startsWith("goalMinute_") ||
  key.startsWith("ownGoalMinute_") ||
  key === "yellowCardMinute" ||
  key === "secondYellowCardMinute" ||
  key === "redCardMinute";

const isPlayerStatsSelectField = (key: string): boolean =>
  key === "substituteIn" ||
  key === "penaltyGoal" ||
  key.startsWith("assistToGoal_");

export const usePlayerStatsForm = ({
  match,
  season,
  playerId,
  isGoalkeeper,
  playerIsInLineup,
  substitutionData,
  availableGoalsForAssist,
}: PlayerStatsFormProps) => {
  const [activePlaceholderValues, setActivePlaceholderValues] = useState<
    Record<string, string>
  >({});
  const {
    formValues,
    setFormValues,
    booleanValues,
    handleInputChange,
    handleKeyDown,
    handleKeyUp,
    handleBooleanChange,
  } = useForm();

  const isInitialized = useRef(false);
  const autoCalculatedMinutesRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!match || !playerId || isInitialized.current || !playerIsInLineup) {
      return;
    }

    const initialValues = getInitialFormValues(match, playerId);

    if (!initialValues) {
      isInitialized.current = true;
      return;
    }

    const nextPlaceholders: Record<string, string> = {};
    const nextValues: Record<string, string> = { ...initialValues.values };
    Object.entries(initialValues.values).forEach(([key, val]) => {
      if (val && !isPlayerStatsSelectField(key)) {
        nextPlaceholders[key] = val;
        nextValues[key] = "";
      }
    });
    setActivePlaceholderValues(nextPlaceholders);
    setFormValues(nextValues);

    handleBooleanChange("yellowCard", initialValues.booleans.yellowCard);

    handleBooleanChange(
      "secondYellowCard",
      initialValues.booleans.secondYellowCard,
    );

    handleBooleanChange("redCard", initialValues.booleans.redCard);

    isInitialized.current = true;
  }, [match, playerId, setFormValues, handleBooleanChange, playerIsInLineup]);

  const effectiveFormValues = useMemo(() => {
    const merged: Record<string, string> = { ...activePlaceholderValues };
    Object.entries(formValues).forEach(([key, val]) => {
      if (val !== undefined && val !== "") {
        merged[key] = val;
      }
    });
    return merged;
  }, [activePlaceholderValues, formValues]);

  const handleLocalInputChange = useCallback(
    (event: PlayerStatsInputEvent, field: Field) => {
      let value = event.target.value;

      if (PERCENTAGE_FIELD_IDS.includes(field.id)) {
        if (value !== "") {
          const numericValue = Number(value.replace(/\D/g, ""));

          value = String(Math.min(100, Math.max(0, numericValue)));
        }
      }

      if (field.id === "minutesPlayed") {
        value = value.replace(/\D/g, "").slice(0, 3);

        setFormValues((previousValues) => ({
          ...previousValues,
          [field.id]: value,
        }));

        return;
      }

      if (RATING_FIELD_IDS.includes(field.id)) {
        value = formatRating(value);

        setFormValues((previousValues) => ({
          ...previousValues,
          [field.id]: value,
        }));

        return;
      }

      if (EXPECTED_FIELD_IDS.includes(field.id)) {
        value = formatExpectedStat(value);

        setFormValues((previousValues) => ({
          ...previousValues,
          [field.id]: value,
        }));

        return;
      }

      if (field.id === "distanceKm") {
        value = formatDistanceKm(value);

        setFormValues((previousValues) => ({
          ...previousValues,
          [field.id]: value,
        }));

        return;
      }

      if (PRECISION_FIELD_IDS.includes(field.id)) {
        setFormValues((previousValues) => {
          const updated = updateMissedStats({
            ...activePlaceholderValues,
            ...previousValues,
            [field.id]: value,
          });
          return {
            ...previousValues,
            [field.id]: value,
            ...(updated.passesMissed !== undefined && {
              passesMissed: updated.passesMissed,
            }),
            ...(updated.finishingsMissed !== undefined && {
              finishingsMissed: updated.finishingsMissed,
            }),
            ...(updated.dribblesMissed !== undefined && {
              dribblesMissed: updated.dribblesMissed,
            }),
            ...(updated.tacklesMissed !== undefined && {
              tacklesMissed: updated.tacklesMissed,
            }),
          };
        });

        return;
      }

      if (field.id === "substituteIn") {
        const isDefaultStarterMinutes =
          substitutionData.isStarter &&
          !formValues.minutesPlayed &&
          activePlaceholderValues.minutesPlayed ===
            String(getMaximumMatchMinutes(match));
        const isPreviousAutoMinutes =
          autoCalculatedMinutesRef.current !== undefined &&
          effectiveFormValues.minutesPlayed ===
            autoCalculatedMinutesRef.current;

        const calculatedMinutes = calculateSubstituteMinutes({
          value,
          currentMinutes:
            isDefaultStarterMinutes || isPreviousAutoMinutes
              ? 0
              : effectiveFormValues.minutesPlayed,
          playerId,
          match,
          playerStats: match.playerStats,
          players: season.players,
        });

        if (calculatedMinutes !== undefined) {
          autoCalculatedMinutesRef.current = calculatedMinutes;
        }

        setFormValues((previousValues) => ({
          ...previousValues,
          [field.id]: value,
          ...(calculatedMinutes !== undefined && {
            minutesPlayed: calculatedMinutes,
          }),
        }));

        return;
      }

      if (field.id.startsWith("goalMinute_")) {
        const formattedMinute = formatMatchMinuteInput(
          value,
          Boolean(match?.hasExtraTime),
        );
        setFormValues((previousValues) => {
          const next = { ...previousValues, [field.id]: formattedMinute };
          const currentPenalty =
            next.penaltyGoal ?? activePlaceholderValues.penaltyGoal;
          if (currentPenalty && currentPenalty !== "Nenhum") {
            const cleanTarget = currentPenalty.replace(/'/g, "").trim();
            const goalsTotal =
              Number(
                next.matchGoals ?? activePlaceholderValues.matchGoals ?? 0,
              ) || 0;
            const stillExists = Array.from({ length: goalsTotal }).some(
              (_, i) => {
                const m = (
                  next[`goalMinute_${i}`] ??
                  activePlaceholderValues[`goalMinute_${i}`] ??
                  ""
                ).trim();
                return m === cleanTarget;
              },
            );
            if (!stillExists) {
              next.penaltyGoal = "Nenhum";
            }
          }
          return next;
        });
        return;
      }

      if (isPlayerStatsMinuteField(field.id)) {
        const formattedMinute = formatMatchMinuteInput(
          value,
          Boolean(match?.hasExtraTime),
        );
        setFormValues((previousValues) => ({
          ...previousValues,
          [field.id]: formattedMinute,
        }));
        return;
      }

      handleInputChange(event, field);
    },
    [
      handleInputChange,
      setFormValues,
      match,
      season,
      effectiveFormValues.minutesPlayed,
      activePlaceholderValues,
      playerId,
    ],
  );

  const handleLocalBooleanChange = useCallback(
    (fieldId: string, value: boolean) => {
      if (fieldId === "secondYellowCard" && value) {
        handleBooleanChange("redCard", false);
      }

      if (fieldId === "redCard" && value) {
        handleBooleanChange("secondYellowCard", false);
      }

      if (fieldId === "yellowCard" && !value) {
        handleBooleanChange("secondYellowCard", false);
      }

      handleBooleanChange(fieldId, value);
    },
    [handleBooleanChange],
  );

  const matchGoalsCount = Number(effectiveFormValues.matchGoals) || 0;

  const assistsCount = Number(effectiveFormValues.assists) || 0;

  const ownGoalsCount = Number(effectiveFormValues.ownGoals) || 0;

  const hasYellowCard = booleanValues.yellowCard || false;

  const hasSecondYellowCard = booleanValues.secondYellowCard || false;

  const hasRedCard = booleanValues.redCard || false;

  const formFields = useMemo(
    () =>
      FormFields(
        substitutionData.options,
        substitutionData.isStarter,
        matchGoalsCount,
        assistsCount,
        availableGoalsForAssist,
        ownGoalsCount,
        hasYellowCard,
        hasSecondYellowCard,
        hasRedCard,
        effectiveFormValues,
        isGoalkeeper,
      ),
    [
      substitutionData,
      matchGoalsCount,
      assistsCount,
      availableGoalsForAssist,
      ownGoalsCount,
      hasYellowCard,
      hasSecondYellowCard,
      hasRedCard,
      effectiveFormValues,
      isGoalkeeper,
    ],
  );

  return {
    formValues,
    effectiveFormValues,
    activePlaceholderValues,
    booleanValues,
    formFields,
    handleLocalBooleanChange,
    handleKeyDown,
    handleKeyUp,
    handleLocalInputChange,
  };
};
