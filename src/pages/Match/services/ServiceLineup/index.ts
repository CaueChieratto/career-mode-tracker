import {
  doc,
  writeBatch,
  setDoc,
} from "firebase/firestore";
import { auth, db } from "../../../../common/services/Firebase";
import { PlayerMatchStat } from "../../../../common/interfaces/PlayerMatchStat";
import { SavedLineup } from "../../../../common/interfaces/Lineup";
import { getLineupPlayerIds } from "../../components/LineupTab/helpers/getLineupPlayerIds";
import {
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

export const ServiceLineup = {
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

    const activePlayerIds = getLineupPlayerIds(lineup);
    const statsMap = new Map<string, PlayerMatchStat>(
      playerStats.map((stat) => [stat.playerId, stat]),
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
    const previousMap = previousPlayerStats
      ? new Map<string, PlayerMatchStat>(
          previousPlayerStats.map((stat) => [stat.playerId, stat]),
        )
      : null;

    const statsToWrite = previousMap
      ? finalStats.filter((stat) => !isStatEqual(stat, previousMap.get(stat.playerId)))
      : finalStats;

    const writeCount = effectiveRemovedIds.size + statsToWrite.length + 2;
    if (writeCount > 500) {
      throw new Error(
        "A atualização de escalação excede o limite de 500 escritas para commit atômico.",
      );
    }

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
};
