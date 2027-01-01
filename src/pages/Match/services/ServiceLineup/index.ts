import {
  doc,
  runTransaction,
  writeBatch,
  setDoc,
} from "firebase/firestore";
import { auth, db } from "../../../../common/services/Firebase";
import { Match } from "../../../../common/interfaces/Match";
import { PlayerMatchStat } from "../../../../common/interfaces/PlayerMatchStat";
import { SavedLineup } from "../../../../common/interfaces/Lineup";
import { getLineupPlayerIds } from "../../components/LineupTab/helpers/getLineupPlayerIds";
import {
  isQuotaExceededActive,
  isQuotaExceededError,
  markQuotaExceeded,
} from "../../../../common/utils/firestoreRetry";
import { updateCareerFirestore } from "../../../../common/helpers/Setters";

const isStatEqual = (a?: PlayerMatchStat, b?: PlayerMatchStat): boolean => {
  if (!a || !b) return false;
  return JSON.stringify(a) === JSON.stringify(b);
};

const saveMatchDocDirectly = async (
  userUid: string,
  careerId: string,
  matchRef: ReturnType<typeof doc>,
  lineup: SavedLineup,
  finalStats: PlayerMatchStat[],
): Promise<void> => {
  await setDoc(
    matchRef,
    {
      lineup,
      playerStats: finalStats,
      _playerStatsVersion: 1,
    },
    { merge: true },
  );
  try {
    await updateCareerFirestore(userUid, careerId, {
      updatedAt: Date.now(),
    });
  } catch {
    // ignore
  }
};

interface ComputedLineupDelta {
  effectiveRemovedIds: Set<string>;
  finalStats: PlayerMatchStat[];
  statsToWrite: PlayerMatchStat[];
  writeCount: number;
}

const computeLineupStatsDelta = (
  lineup: SavedLineup,
  candidateStats: PlayerMatchStat[],
  removedPlayerIds: string[],
  comparisonStats?: PlayerMatchStat[],
): ComputedLineupDelta => {
  const activePlayerIds = getLineupPlayerIds(lineup);
  const statsMap = new Map<string, PlayerMatchStat>(
    candidateStats.map((stat) => [stat.playerId, stat]),
  );

  const effectiveRemovedIds = new Set<string>();
  for (const id of removedPlayerIds) {
    if (!activePlayerIds.has(id)) {
      effectiveRemovedIds.add(id);
    }
  }
  for (const [id] of statsMap) {
    if (!activePlayerIds.has(id)) {
      effectiveRemovedIds.add(id);
    }
  }

  for (const id of effectiveRemovedIds) {
    statsMap.delete(id);
  }

  const finalStats = Array.from(statsMap.values());
  const comparisonMap = comparisonStats
    ? new Map<string, PlayerMatchStat>(
        comparisonStats.map((stat) => [stat.playerId, stat]),
      )
    : null;

  const statsToWrite = comparisonMap
    ? finalStats.filter((stat) => !isStatEqual(stat, comparisonMap.get(stat.playerId)))
    : finalStats;

  const writeCount = effectiveRemovedIds.size + statsToWrite.length + 2;
  if (writeCount > 500) {
    throw new Error(
      "A atualização de escalação excede o limite de 500 escritas para commit atômico.",
    );
  }

  return {
    effectiveRemovedIds,
    finalStats,
    statsToWrite,
    writeCount,
  };
};

export const ServiceLineup = {
  /**
   * Persistência rápida sem leituras prévias (writeBatch), ideal para fluxos em que
   * o snapshot local de `playerStats` é autoritativo e evita chamadas `batchGet` / 429.
   */
  saveLineupToMatch: async (
    careerId: string,
    seasonId: string,
    matchesId: string,
    lineup: SavedLineup,
    playerStats: PlayerMatchStat[],
    removedPlayerIds: string[] = [],
    previousPlayerStats?: PlayerMatchStat[],
  ): Promise<PlayerMatchStat[]> => {
    const user = auth.currentUser;
    if (!user) throw new Error("Usuário não autenticado");

    const matchRef = doc(
      db,
      `users/${user.uid}/careers/${careerId}/seasons/${seasonId}/matches`,
      matchesId,
    );
    const careerRef = doc(db, `users/${user.uid}/careers/${careerId}`);

    const { effectiveRemovedIds, finalStats, statsToWrite } =
      computeLineupStatsDelta(
        lineup,
        playerStats,
        removedPlayerIds,
        previousPlayerStats,
      );

    const batch = writeBatch(db);
    for (const playerId of effectiveRemovedIds) {
      batch.delete(doc(matchRef, "playerStats", playerId));
    }
    for (const stat of statsToWrite) {
      batch.set(doc(matchRef, "playerStats", stat.playerId), stat, {
        merge: true,
      });
    }
    batch.update(matchRef, {
      lineup,
      playerStats: finalStats,
      _playerStatsVersion: 1,
    });
    batch.update(careerRef, { updatedAt: Date.now() });

    try {
      await batch.commit();
    } catch (error: unknown) {
      if (isQuotaExceededError(error)) {
        markQuotaExceeded();
        console.warn(
          "Firestore quota exceeded during saveLineupToMatch; falling back to direct write.",
          error,
        );
        await saveMatchDocDirectly(user.uid, careerId, matchRef, lineup, finalStats);
        return finalStats;
      }
      throw error;
    }

    return finalStats;
  },

  /**
   * Persistência transacional autoritativa (`runTransaction` com leitura única de `matchRef`).
   * Preserva estatísticas gravadas no servidor para atletas ativos mesmo quando o snapshot local
   * está incompleto ou concorrendo com `ServiceMatches.savePlayerStatsToSubcollection`.
   */
  saveLineupTransactional: async (
    careerId: string,
    seasonId: string,
    matchesId: string,
    lineup: SavedLineup,
    playerStats: PlayerMatchStat[],
    removedPlayerIds: string[] = [],
    previousPlayerStats?: PlayerMatchStat[],
  ): Promise<PlayerMatchStat[]> => {
    const user = auth.currentUser;
    if (!user) throw new Error("Usuário não autenticado");

    const matchRef = doc(
      db,
      `users/${user.uid}/careers/${careerId}/seasons/${seasonId}/matches`,
      matchesId,
    );
    const careerRef = doc(db, `users/${user.uid}/careers/${careerId}`);

    if (isQuotaExceededActive()) {
      const { finalStats } = computeLineupStatsDelta(
        lineup,
        playerStats,
        removedPlayerIds,
        previousPlayerStats,
      );
      await saveMatchDocDirectly(user.uid, careerId, matchRef, lineup, finalStats);
      return finalStats;
    }

    try {
      return await runTransaction(
        db,
        async (transaction) => {
          const matchSnap = await transaction.get(matchRef);
          if (!matchSnap.exists()) {
            throw new Error("Partida não encontrada para salvar a formação.");
          }

          const matchData = matchSnap.data() as Match;
          const serverStats: PlayerMatchStat[] = matchData.playerStats || [];
          const statsByPlayer = new Map<string, PlayerMatchStat>(
            serverStats.map((stat) => [stat.playerId, stat]),
          );
          const previousMap = previousPlayerStats
            ? new Map<string, PlayerMatchStat>(
                previousPlayerStats.map((stat) => [stat.playerId, stat]),
              )
            : null;

          for (const callerStat of playerStats) {
            const existsOnServer = statsByPlayer.has(callerStat.playerId);
            const callerChangedStat =
              previousMap !== null &&
              !isStatEqual(callerStat, previousMap.get(callerStat.playerId));
            if (!existsOnServer || callerChangedStat) {
              statsByPlayer.set(callerStat.playerId, callerStat);
            }
          }

          const { effectiveRemovedIds, finalStats, statsToWrite } =
            computeLineupStatsDelta(
              lineup,
              Array.from(statsByPlayer.values()),
              removedPlayerIds,
              serverStats,
            );

          for (const playerId of effectiveRemovedIds) {
            transaction.delete(doc(matchRef, "playerStats", playerId));
          }
          for (const stat of statsToWrite) {
            transaction.set(doc(matchRef, "playerStats", stat.playerId), stat, {
              merge: true,
            });
          }
          transaction.update(matchRef, {
            lineup,
            playerStats: finalStats,
            _playerStatsVersion: 1,
          });
          transaction.update(careerRef, { updatedAt: Date.now() });

          return finalStats;
        },
        { maxAttempts: 5 },
      );
    } catch (error: unknown) {
      if (isQuotaExceededError(error)) {
        markQuotaExceeded();
        console.warn(
          "Firestore quota exceeded during saveLineupTransactional; falling back to direct write.",
          error,
        );
        const { finalStats } = computeLineupStatsDelta(
          lineup,
          playerStats,
          removedPlayerIds,
          previousPlayerStats,
        );
        await saveMatchDocDirectly(user.uid, careerId, matchRef, lineup, finalStats);
        return finalStats;
      }
      throw error;
    }
  },
};
