import { useMemo, useState, useCallback, useEffect, useRef } from "react";
import { ClubData } from "../../../../../../common/interfaces/club/clubData";
import { SavedLineup } from "../../../../../../common/interfaces/Lineup";
import { Players } from "../../../../../../common/interfaces/playersInfo/players";
import { Formation, FORMATIONS } from "../../../../constants/Formations";
import { assignPlayerToSlot } from "../../helpers/assignPlayerToSlot";
import { buildLineupAfterFormationChange } from "../../helpers/buildLineupAfterFormationChange";
import { buildSavedLineupSnapshot } from "../../helpers/buildSavedLineup";
import { getAssignedPlayerIds } from "../../helpers/getAssignedPlayerIds";
import {
  resolveInitialFormation,
  resolveInitialState,
} from "../../helpers/lineupInitializers";
import { removePlayerFromSlot } from "../../helpers/removePlayerFromSlot";
import { swapLineupPlayers } from "../../helpers/swapLineupPlayers";
import { scheduleLineupSlotScroll } from "../../services/scheduleLineupSlotScroll";
import { LineupState } from "../../types";
import { isPlayerSoldOrDeparted } from "../../../../../../common/services/ServicePlayers/helpers/transferTimingHelpers";

const areLineupStatesEqual = (a: LineupState, b: LineupState): boolean => {
  if (a.goalkeeper.slotId !== b.goalkeeper.slotId) return false;
  if ((a.goalkeeper.player?.id ?? null) !== (b.goalkeeper.player?.id ?? null)) {
    return false;
  }
  if (a.lines.length !== b.lines.length) return false;
  for (let i = 0; i < a.lines.length; i++) {
    if (a.lines[i].length !== b.lines[i].length) return false;
    for (let j = 0; j < a.lines[i].length; j++) {
      if (a.lines[i][j].slotId !== b.lines[i][j].slotId) return false;
      if ((a.lines[i][j].player?.id ?? null) !== (b.lines[i][j].player?.id ?? null)) {
        return false;
      }
    }
  }
  if (a.bench.length !== b.bench.length) return false;
  for (let i = 0; i < a.bench.length; i++) {
    if (a.bench[i].slotId !== b.bench[i].slotId) return false;
    if ((a.bench[i].player?.id ?? null) !== (b.bench[i].player?.id ?? null)) {
      return false;
    }
  }
  return true;
};

export const useLineup = (
  season: ClubData,
  initialLineup?: SavedLineup,
  matchId?: string,
) => {
  const initialFormation = useMemo(
    () => resolveInitialFormation(initialLineup),
    [initialLineup],
  );

  const [selectedFormation, setSelectedFormation] =
    useState<Formation>(initialFormation);

  const [lineup, setLineup] = useState<LineupState>(() =>
    resolveInitialState(initialFormation, season, initialLineup),
  );

  const [selectingSlotId, setSelectingSlotId] = useState<string | null>(null);

  const contextKey = `${season.id}:${matchId ?? ""}`;
  const lastContextKeyRef = useRef(contextKey);
  const lastInitialLineupRef = useRef(initialLineup);
  const hasLocalEditsRef = useRef(false);

  useEffect(() => {
    const contextChanged = lastContextKeyRef.current !== contextKey;
    const savedLineupChanged = lastInitialLineupRef.current !== initialLineup;

    if (contextChanged || savedLineupChanged) {
      lastContextKeyRef.current = contextKey;
      lastInitialLineupRef.current = initialLineup;
      hasLocalEditsRef.current = false;
      if (contextChanged) {
        setSelectingSlotId(null);
      }
    }

    if (hasLocalEditsRef.current) {
      return;
    }

    const isSeasonTemporarilyUnhydrated =
      !Array.isArray(season.matches) && (season.players || []).length === 0;

    if (!contextChanged && isSeasonTemporarilyUnhydrated) {
      return;
    }

    const nextFormation = resolveInitialFormation(initialLineup);
    const nextLineup = resolveInitialState(nextFormation, season, initialLineup);

    setSelectedFormation((prev) =>
      prev.name === nextFormation.name ? prev : nextFormation,
    );
    setLineup((prev) =>
      areLineupStatesEqual(prev, nextLineup) ? prev : nextLineup,
    );
  }, [contextKey, initialLineup, season, season.players]);

  const swapPlayers = useCallback(
    (firstSlotId: string, secondSlotId: string) => {
      hasLocalEditsRef.current = true;
      setLineup((currentLineup) =>
        swapLineupPlayers(currentLineup, firstSlotId, secondSlotId),
      );
    },
    [],
  );

  const handleFormationChange = useCallback((formationName: string) => {
    const formation = FORMATIONS.find(({ name }) => name === formationName);

    if (!formation) {
      return;
    }

    hasLocalEditsRef.current = true;
    setSelectedFormation(formation);
    setSelectingSlotId(null);

    setLineup((currentLineup) =>
      buildLineupAfterFormationChange(currentLineup, formation),
    );
  }, []);

  const openPlayerPicker = useCallback((slotId: string) => {
    setSelectingSlotId((currentSlotId) =>
      currentSlotId === slotId ? null : slotId,
    );
  }, []);

  const closePlayerPicker = useCallback(() => {
    setSelectingSlotId(null);
  }, []);

  const assignPlayer = useCallback(
    (player: Players) => {
      if (!selectingSlotId) {
        return;
      }

      hasLocalEditsRef.current = true;
      const targetSlotId = selectingSlotId;

      setLineup((currentLineup) =>
        assignPlayerToSlot(currentLineup, targetSlotId, player),
      );

      setSelectingSlotId(null);
      scheduleLineupSlotScroll(targetSlotId);
    },
    [selectingSlotId],
  );

  const removePlayer = useCallback((slotId: string) => {
    hasLocalEditsRef.current = true;
    setLineup((currentLineup) => removePlayerFromSlot(currentLineup, slotId));

    setSelectingSlotId(null);
  }, []);

  const buildSavedLineup = useCallback(
    (): SavedLineup => buildSavedLineupSnapshot(lineup, selectedFormation),
    [lineup, selectedFormation],
  );

  const assignedPlayerIds = useMemo(
    () => getAssignedPlayerIds(lineup, selectingSlotId),
    [lineup, selectingSlotId],
  );

  const activePlayers = useMemo(
    () =>
      (season.players || []).filter(
        (player) => !isPlayerSoldOrDeparted(player, season.matches),
      ),
    [season.players, season.matches],
  );

  return {
    selectedFormation,
    lineup,
    selectingSlotId,
    assignedPlayerIds,
    activePlayers,
    handleFormationChange,
    openPlayerPicker,
    closePlayerPicker,
    assignPlayer,
    removePlayer,
    buildSavedLineup,
    swapPlayers,
  };
};
