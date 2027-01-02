import { useState, useMemo, useEffect, useCallback, useRef } from "react";
import { v4 as uuidv4 } from "uuid";
import { useForm } from "../../../../../../../common/hooks/UseForm";
import { formatRating } from "../../../../../../../common/utils/FormatRating";
import { formatMatchMinuteInput } from "../../../../../../../common/utils/matchMinute";
import { Field } from "../../../../../../../components/FormSection";
import { ServiceMatches } from "../../../../../../../common/services/ServiceMatches";
import { buildFormFields } from "../helpers/buildFormFields";
import { buildInitialFormValues } from "./helpers/buildInitialFormValues";
import { buildMatchPayload } from "./helpers/buildMatchPayload";
import { resolveCardConflicts } from "./helpers/resolveCardConflicts";
import { Match } from "../../../../../../../common/interfaces/Match";
import { Career } from "../../../../../../../common/interfaces/Career";
import { ClubData } from "../../../../../../../common/interfaces/club/clubData";
import { ServiceCareer } from "../../../../../../../common/services/ServiceCareer";
import { getSeasonName } from "../../../../../../../common/utils/GetSeasonName";
import { ServiceOpponentPlayers } from "../../../../../../../common/services/ServiceOpponentPlayers";
import { OpponentPlayer } from "../../../../../../../common/interfaces/OpponentPlayer";
import { toast } from "../../../../../../../common/services/ToastService";
import {
  validateDecimalRange,
  validateEntityName,
  validateIntegerRange,
  validateMatchMinute,
} from "../../../../../../../common/validators";

type UseAddDetailsProps = {
  career: Career;
  season: ClubData;
  match: Match;
  onClose: () => void;
  onSaved?: (match: Partial<Match>) => void;
};

const ADD_DETAILS_STATIC_NUMERIC_FIELDS = new Set([
  "homeScore",
  "awayScore",
  "stoppage1T",
  "stoppage2T",
  "opponentMvpRating",
  "stoppageET1",
  "stoppageET2",
  "homePenScore",
  "awayPenScore",
  "opponentCardCount",
  "opponentOwnGoalCount",
]);

const isAddDetailsMinuteField = (key: string): boolean =>
  key.startsWith("opponentGoalMinute_") ||
  key.startsWith("opponentYellowMin_") ||
  key.startsWith("opponentSecondYellowMin_") ||
  key.startsWith("opponentRedMin_") ||
  key.startsWith("opponentOwnGoalMinute_");

const isAddDetailsNumericField = (key: string): boolean =>
  ADD_DETAILS_STATIC_NUMERIC_FIELDS.has(key) ||
  isAddDetailsMinuteField(key);

export const useAddDetails = ({
  career,
  season,
  match,
  onClose,
  onSaved,
}: UseAddDetailsProps) => {
  const [isSaving, setIsSaving] = useState(false);
  const [opponentPlayers, setOpponentPlayers] = useState<OpponentPlayer[]>([]);
  const [explicitSelectedPlayers, setExplicitSelectedPlayers] = useState<
    Record<string, { id: string; name: string; isFormerPlayer?: boolean }>
  >({});
  const [activePlaceholderValues, setActivePlaceholderValues] = useState<
    Record<string, string>
  >({});
  const {
    formValues,
    setFormValues,
    booleanValues,
    setBooleanValues,
    handleInputChange,
    handleBooleanChange,
  } = useForm();
  const initializedMatchId = useRef<string | null>(null);

  const isUserHome = match?.homeTeam === career?.clubName;
  const opponentTeam = isUserHome ? match?.awayTeam : match?.homeTeam;

  const formerClubPlayers = useMemo<OpponentPlayer[]>(() => {
    if (!career?.clubData) return [];
    const seen = new Set<string>();
    const exPlayers: OpponentPlayer[] = [];

    const activeCurrentSeasonIds = new Set<string>();
    const activeCurrentSeasonNames = new Set<string>();
    (season?.players || []).forEach((p) => {
      if (!p.sell) {
        if (p.id) activeCurrentSeasonIds.add(p.id);
        if (p.playedWithUs) activeCurrentSeasonIds.add(p.playedWithUs);
        if (p.name) activeCurrentSeasonNames.add(p.name.trim().toLowerCase());
      }
    });

    for (const s of career.clubData) {
      const isPastSeason = s.seasonNumber < (season?.seasonNumber || 1);
      for (const p of s.players || []) {
        const normalizedName = p.name?.trim().toLowerCase() || "";
        if (
          activeCurrentSeasonIds.has(p.id) ||
          (p.playedWithUs && activeCurrentSeasonIds.has(p.playedWithUs)) ||
          activeCurrentSeasonNames.has(normalizedName)
        ) {
          continue;
        }

        const hasLeftInSeason =
          Boolean(p.sell) ||
          (p.contract || []).some((c) => Boolean(c.leftClub) && !c.isLoan);

        if ((isPastSeason || hasLeftInSeason) && p.name && !seen.has(p.id)) {
          seen.add(p.id);
          exPlayers.push({
            id: p.id,
            name: p.name.trim(),
            team: opponentTeam,
            isFormerPlayer: true,
            careerId: career.id,
          });
        }
      }
    }
    return exPlayers;
  }, [
    career?.clubData,
    career?.id,
    opponentTeam,
    season?.players,
    season?.seasonNumber,
  ]);

  const combinedOpponentPlayers = useMemo<OpponentPlayer[]>(() => {
    const list = [...opponentPlayers];
    for (const fp of formerClubPlayers) {
      const existing = list.find(
        (p) =>
          p.id === fp.id ||
          p.name.trim().toLowerCase() === fp.name.trim().toLowerCase(),
      );
      if (existing) {
        existing.isFormerPlayer = true;
      } else {
        list.push(fp);
      }
    }
    return list;
  }, [opponentPlayers, formerClubPlayers]);

  useEffect(() => {
    let isActive = true;
    if (!career?.id) return;

    const loadOpponentPlayers = async () => {
      try {
        const list = await ServiceOpponentPlayers.getOpponentPlayers(
          career.id,
          career.groupId,
          opponentTeam,
          season?.seasonNumber,
        );
        if (isActive) {
          setOpponentPlayers(list);
        }
      } catch (err) {
        console.error("Erro ao carregar jogadores adversários:", err);
      }
    };

    void loadOpponentPlayers();

    return () => {
      isActive = false;
    };
  }, [
    career?.id,
    career?.groupId,
    opponentTeam,
    season?.seasonNumber,
  ]);

  useEffect(() => {
    if (!match || !career || initializedMatchId.current === match.matchesId)
      return;
    const { initialFormValues, booleansToSet, initialSelectedPlayers } =
      buildInitialFormValues(match, career.clubName);
    const nextPlaceholders: Record<string, string> = {};
    const nextFormValues: Record<string, string> = { ...initialFormValues };
    Object.entries(initialFormValues).forEach(([key, val]) => {
      if (val && isAddDetailsNumericField(key)) {
        nextPlaceholders[key] = val;
        nextFormValues[key] = "";
      }
    });
    setActivePlaceholderValues(nextPlaceholders);
    setFormValues(nextFormValues);
    if (initialSelectedPlayers) {
      setExplicitSelectedPlayers(initialSelectedPlayers);
    }
    booleansToSet.forEach(({ key, value }) => handleBooleanChange(key, value));
    initializedMatchId.current = match.matchesId;
  }, [match, career, setFormValues, handleBooleanChange]);

  const handleSelectOption = useCallback(
    (optionValue: string, field: Field) => {
      const normalizedValue = optionValue.trim().toLowerCase();
      const found =
        combinedOpponentPlayers.find(
          (p) =>
            p.name.trim().toLowerCase() === normalizedValue &&
            (p.team?.trim().toLowerCase() ===
              opponentTeam?.trim().toLowerCase() ||
              p.isFormerPlayer),
        ) ||
        combinedOpponentPlayers.find(
          (p) => p.name.trim().toLowerCase() === normalizedValue,
        );

      if (found) {
        setExplicitSelectedPlayers((prev) => ({
          ...prev,
          [field.id]: {
            id: found.id,
            name: found.name,
            isFormerPlayer: found.isFormerPlayer,
          },
        }));
      }
      setFormValues((prev) => ({ ...prev, [field.id]: optionValue }));
    },
    [combinedOpponentPlayers, opponentTeam, setFormValues],
  );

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
    (
      e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>,
      field: Field,
    ) => {
      let value = e.target.value;
      if (field.id === "opponentMvpRating") {
        value = formatRating(value);
        setFormValues((prev) => ({ ...prev, [field.id]: value }));
        return;
      }

      if (isAddDetailsMinuteField(field.id)) {
        value = formatMatchMinuteInput(
          value,
          Boolean(booleanValues.hasExtraTime),
        );
        setFormValues((prev) => ({ ...prev, [field.id]: value }));
        return;
      }

      if (field.id === "opponentCardCount") {
        const nextCount = Math.max(0, Number(value) || 0);
        for (let i = 0; i < nextCount; i++) {
          if (
            booleanValues[`opponentYellow_${i}`] === undefined &&
            !booleanValues[`opponentSecondYellow_${i}`] &&
            !booleanValues[`opponentRed_${i}`]
          ) {
            handleBooleanChange(`opponentYellow_${i}`, true);
          }
        }
      }

      const isExplicit =
        "isExplicitSelection" in e.target
          ? Boolean(
              (e.target as { isExplicitSelection?: boolean })
                .isExplicitSelection,
            )
          : false;
      if (isExplicit) {
        handleSelectOption(value, field);
      } else {
        setExplicitSelectedPlayers((prev) => {
          if (!prev[field.id]) return prev;
          const next = { ...prev };
          delete next[field.id];
          return next;
        });
      }

      handleInputChange(e, field);
    },
    [
      booleanValues,
      handleBooleanChange,
      handleInputChange,
      handleSelectOption,
      setFormValues,
    ],
  );

  const handleLocalBooleanChange = useCallback(
    (fieldId: string, value: boolean) => {
      if (fieldId.startsWith("opponentYellow_") && !value) {
        const idx = Number(fieldId.split("_")[1]);
        const hasOtherCard =
          Boolean(booleanValues[`opponentSecondYellow_${idx}`]) ||
          Boolean(booleanValues[`opponentRed_${idx}`]);

        if (!Number.isNaN(idx) && !hasOtherCard) {
          const currentCount = Number(effectiveFormValues.opponentCardCount) || 0;
          if (currentCount > 0) {
            const nextCount = Math.max(0, currentCount - 1);
            const stringPrefixes = [
              "opponentCardPlayer_",
              "opponentYellowMin_",
              "opponentSecondYellowMin_",
              "opponentRedMin_",
            ];
            const boolPrefixes = [
              "opponentYellow_",
              "opponentSecondYellow_",
              "opponentRed_",
            ];

            setFormValues((prev) => {
              const next = { ...prev };
              for (let j = idx; j < currentCount - 1; j++) {
                for (const prefix of [...stringPrefixes, ...boolPrefixes]) {
                  const srcKey = `${prefix}${j + 1}`;
                  const dstKey = `${prefix}${j}`;
                  if (srcKey in next) {
                    next[dstKey] = next[srcKey];
                  } else {
                    delete next[dstKey];
                  }
                }
              }
              const lastIdx = currentCount - 1;
              for (const prefix of [...stringPrefixes, ...boolPrefixes]) {
                delete next[`${prefix}${lastIdx}`];
              }
              next.opponentCardCount = nextCount > 0 ? String(nextCount) : "";
              return next;
            });

            setBooleanValues((prev) => {
              const next = { ...prev };
              for (let j = idx; j < currentCount - 1; j++) {
                for (const prefix of boolPrefixes) {
                  const srcKey = `${prefix}${j + 1}`;
                  const dstKey = `${prefix}${j}`;
                  if (srcKey in next) {
                    next[dstKey] = next[srcKey];
                  } else {
                    delete next[dstKey];
                  }
                }
              }
              const lastIdx = currentCount - 1;
              for (const prefix of boolPrefixes) {
                delete next[`${prefix}${lastIdx}`];
              }
              return next;
            });

            setActivePlaceholderValues((prev) => {
              const next = { ...prev };
              delete next.opponentCardCount;
              for (let j = idx; j < currentCount - 1; j++) {
                for (const prefix of stringPrefixes) {
                  const srcKey = `${prefix}${j + 1}`;
                  const dstKey = `${prefix}${j}`;
                  if (srcKey in next) {
                    next[dstKey] = next[srcKey];
                  } else {
                    delete next[dstKey];
                  }
                }
              }
              const lastIdx = currentCount - 1;
              for (const prefix of stringPrefixes) {
                delete next[`${prefix}${lastIdx}`];
              }
              return next;
            });

            setExplicitSelectedPlayers((prev) => {
              const next = { ...prev };
              for (let j = idx; j < currentCount - 1; j++) {
                const srcKey = `opponentCardPlayer_${j + 1}`;
                const dstKey = `opponentCardPlayer_${j}`;
                if (srcKey in next) {
                  next[dstKey] = next[srcKey];
                } else {
                  delete next[dstKey];
                }
              }
              delete next[`opponentCardPlayer_${currentCount - 1}`];
              return next;
            });

            return;
          }
        }
      }

      const { updates } = resolveCardConflicts(fieldId, value);
      updates.forEach(({ key, value }) => handleBooleanChange(key, value));
      handleBooleanChange(fieldId, value);
    },
    [
      booleanValues,
      effectiveFormValues.opponentCardCount,
      handleBooleanChange,
      setBooleanValues,
      setFormValues,
    ],
  );

  const opponentScore =
    Number(
      isUserHome
        ? effectiveFormValues.awayScore
        : effectiveFormValues.homeScore,
    ) || 0;
  const userScore =
    Number(
      isUserHome
        ? effectiveFormValues.homeScore
        : effectiveFormValues.awayScore,
    ) || 0;
  const opponentCardCount = Number(effectiveFormValues.opponentCardCount) || 0;
  const opponentOwnGoalCount =
    Number(effectiveFormValues.opponentOwnGoalCount) || 0;

  const opponentPlayerOptions = useMemo(() => {
    return combinedOpponentPlayers.map((p) => p.name);
  }, [combinedOpponentPlayers]);

  const saveDetails = useCallback(async () => {
    if (!career || !season || !match) return;

    const mergedDetails: Record<string, string> = {
      ...activePlaceholderValues,
      ...Object.fromEntries(
        Object.entries(formValues).filter(([, v]) => v !== undefined && v !== ""),
      ),
    };

    for (const [key, label] of [
      ["homeScore", "Gols (Mandante)"],
      ["awayScore", "Gols (Visitante)"],
      ["stoppage1T", "Acréscimos 1º Tempo"],
      ["stoppage2T", "Acréscimos 2º Tempo"],
      ["stoppageET1", "Acréscimos 1º Tempo Extra"],
      ["stoppageET2", "Acréscimos 2º Tempo Extra"],
      ["homePenScore", "Pênaltis (Mandante)"],
      ["awayPenScore", "Pênaltis (Visitante)"],
    ] as const) {
      const val = mergedDetails[key];
      if (val !== undefined && val !== "") {
        const res = validateIntegerRange(val, label, { min: 0 });
        if (!res.valid) {
          toast.warning(res.error!);
          return;
        }
      }
    }

    if (mergedDetails.opponentMvpName) {
      const mvpRes = validateEntityName(
        mergedDetails.opponentMvpName,
        "Nome do MVP (Adversário)",
      );
      if (!mvpRes.valid) {
        toast.warning(mvpRes.error!);
        return;
      }
    }

    if (mergedDetails.opponentMvpRating) {
      const mvpRatingRes = validateDecimalRange(
        mergedDetails.opponentMvpRating,
        "Nota do MVP",
        { min: 0, max: 10, maxDecimals: 2 },
      );
      if (!mvpRatingRes.valid) {
        toast.warning(mvpRatingRes.error!);
        return;
      }
    }

    for (const [key, val] of Object.entries(mergedDetails)) {
      if (!val) continue;
      if (
        key.startsWith("opponentGoalMinute_") ||
        key.startsWith("opponentYellowMin_") ||
        key.startsWith("opponentSecondYellowMin_") ||
        key.startsWith("opponentRedMin_") ||
        key.startsWith("opponentOwnGoalMinute_")
      ) {
        const minRes = validateMatchMinute(val, "Minuto do evento", {
          hasExtraTime: Boolean(booleanValues.hasExtraTime),
        });
        if (!minRes.valid) {
          toast.warning(minRes.error!);
          return;
        }
      }
    }

    setIsSaving(true);
    try {
      const isUserHome = match.homeTeam === career.clubName;
      const opponentTeam = isUserHome ? match.awayTeam : match.homeTeam;

      const fieldPlayerInfoMap: Record<
        string,
        { id: string; isFormerPlayer?: boolean }
      > = {};
      const newPlayersToSave: {
        id: string;
        name: string;
        team?: string;
        isFormerPlayer?: boolean;
      }[] = [];
      const newPlayersById = new Map<
        string,
        {
          id: string;
          name: string;
          team?: string;
          isFormerPlayer?: boolean;
        }
      >();
      const sessionPlayersByName = new Map<
        string,
        { id: string; isFormerPlayer?: boolean }
      >();

      const normalizePlayerName = (name: string) =>
        name.trim().toLowerCase().replace(/\s+/g, " ");

      const addPlayerToSave = (playerData: {
        id: string;
        name: string;
        team?: string;
        isFormerPlayer?: boolean;
      }) => {
        if (!newPlayersById.has(playerData.id)) {
          newPlayersById.set(playerData.id, playerData);
          newPlayersToSave.push(playerData);
        }
      };

      const fieldKeysToProcess: string[] = [];
      for (let i = 0; i < opponentScore; i++) {
        fieldKeysToProcess.push(`opponentGoalPlayer_${i}`);
        fieldKeysToProcess.push(`opponentAssistPlayer_${i}`);
      }
      for (let i = 0; i < opponentCardCount; i++) {
        fieldKeysToProcess.push(`opponentCardPlayer_${i}`);
      }
      for (let i = 0; i < opponentOwnGoalCount; i++) {
        fieldKeysToProcess.push(`opponentOwnGoalPlayer_${i}`);
      }
      if (formValues.opponentMvpName?.trim()) {
        fieldKeysToProcess.push("opponentMvpName");
      }

      // First pass: resolve explicitly selected players so manual fields in the same match reuse their ID
      for (const fieldKey of fieldKeysToProcess) {
        const rawName = formValues[fieldKey];
        if (!rawName || !rawName.trim()) continue;
        const trimmedName = rawName.trim();
        const normalizedName = normalizePlayerName(trimmedName);

        const explicit = explicitSelectedPlayers[fieldKey];
        if (explicit && normalizePlayerName(explicit.name) === normalizedName) {
          const info = {
            id: explicit.id,
            isFormerPlayer: explicit.isFormerPlayer,
          };
          fieldPlayerInfoMap[fieldKey] = info;
          sessionPlayersByName.set(normalizedName, info);
          addPlayerToSave({
            id: explicit.id,
            name: trimmedName,
            team: opponentTeam,
            isFormerPlayer: explicit.isFormerPlayer,
          });
        }
      }

      // Second pass: resolve manually typed players, reusing a single ID per normalized name in this save
      for (const fieldKey of fieldKeysToProcess) {
        if (fieldPlayerInfoMap[fieldKey]) continue;
        const rawName = formValues[fieldKey];
        if (!rawName || !rawName.trim()) continue;
        const trimmedName = rawName.trim();
        const normalizedName = normalizePlayerName(trimmedName);

        const existingInSession = sessionPlayersByName.get(normalizedName);
        if (existingInSession) {
          fieldPlayerInfoMap[fieldKey] = existingInSession;
        } else {
          const newId = uuidv4();
          const info = { id: newId, isFormerPlayer: false };
          fieldPlayerInfoMap[fieldKey] = info;
          sessionPlayersByName.set(normalizedName, info);
          addPlayerToSave({
            id: newId,
            name: trimmedName,
            team: opponentTeam,
            isFormerPlayer: false,
          });
        }
      }

      let allKnownPlayers = combinedOpponentPlayers;
      if (newPlayersToSave.length > 0) {
        try {
          const savedList = await ServiceOpponentPlayers.saveOpponentPlayers(
            career.id,
            newPlayersToSave,
            career.groupId,
            { skipCareerWrite: !career.groupId },
          );
          if (savedList && savedList.length > 0) {
            allKnownPlayers = savedList;
            setOpponentPlayers(savedList);
          }
        } catch (err) {
          console.warn("Aviso ao persistir jogadores adversários:", err);
        }
      }

      const { updatedMatch } = buildMatchPayload(
        match,
        effectiveFormValues,
        booleanValues,
        isUserHome,
        undefined,
        fieldPlayerInfoMap,
      );
      await ServiceMatches.updateMatchDetailsInSeason(
        career,
        season,
        match,
        updatedMatch as Match,
        !booleanValues.hasPenalties,
        allKnownPlayers,
      );
      if (
        (updatedMatch.stage?.trim().toLowerCase() === "final" ||
          match.stage?.trim().toLowerCase() === "final") &&
        updatedMatch.result === "V"
      ) {
        try {
          const seasonName = getSeasonName(
            season.seasonNumber,
            career.createdAt,
            career.nation,
          );
          await ServiceCareer.saveClubTrophies(
            career.id,
            [match.league],
            [seasonName],
          );
        } catch (trophyErr) {
          console.error("Erro ao adicionar título na final:", trophyErr);
          toast.warning(
            "Detalhes salvos, mas houve falha ao registrar o título da temporada.",
          );
        }
      }
      toast.success("Detalhes da partida salvos com sucesso!");
      onSaved?.(updatedMatch as Match);
      onClose();
    } finally {
      setIsSaving(false);
    }
  }, [
    effectiveFormValues,
    formValues,
    booleanValues,
    match,
    career,
    season,
    opponentScore,
    opponentCardCount,
    opponentOwnGoalCount,
    combinedOpponentPlayers,
    explicitSelectedPlayers,
    onClose,
    onSaved,
  ]);

  const opponentGoalOptions = useMemo(() => {
    return Array.from({ length: opponentScore }).map((_, i) => {
      const min = effectiveFormValues[`opponentGoalMinute_${i}`];
      const player = effectiveFormValues[`opponentGoalPlayer_${i}`];
      if (player && min) return `${player} - ${min}'`;
      if (player) return player;
      if (min) return `${min}'`;
      return `Gol ${i + 1}`;
    });
  }, [opponentScore, effectiveFormValues]);

  const fields = useMemo(
    () =>
      buildFormFields(
        !!booleanValues.hasExtraTime,
        !!booleanValues.hasPenalties,
        opponentScore,
        opponentCardCount,
        opponentOwnGoalCount,
        userScore,
        opponentGoalOptions,
        booleanValues,
        match?.homeTeam,
        match?.awayTeam,
        formValues,
        opponentPlayerOptions,
        combinedOpponentPlayers,
        opponentTeam,
      ),
    [
      booleanValues,
      opponentScore,
      opponentCardCount,
      opponentGoalOptions,
      opponentOwnGoalCount,
      userScore,
      match?.homeTeam,
      match?.awayTeam,
      formValues,
      opponentPlayerOptions,
      combinedOpponentPlayers,
      opponentTeam,
    ],
  );

  return {
    isSaving,
    fields,
    formValues,
    activePlaceholderValues,
    handleInputChange: handleLocalInputChange,
    handleBooleanChange: handleLocalBooleanChange,
    handleSelectOption,
    saveDetails,
  };
};
