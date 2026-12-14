import {
  collection,
  doc,
  getDoc,
  getDocs,
  updateDoc,
  writeBatch,
} from "firebase/firestore";
import { v4 as uuidv4 } from "uuid";
import { auth, db } from "../Firebase";
import { Career } from "../../interfaces/Career";
import { CareerGroup } from "../../interfaces/CareerGroup";
import { OpponentPlayer } from "../../interfaces/OpponentPlayer";
import { normalizeOpponentEvents } from "./helpers/opponentCards";

const normalizePlayerName = (name: string): string =>
  name.trim().toLowerCase().replace(/\s+/g, " ");

const normalizeTeamName = (team?: string): string =>
  (team || "").trim().toLowerCase().replace(/\s+/g, " ");

const LEGACY_DUPLICATE_CLEANUP_CAREER_IDS = new Set([
  "1f8e4c7f-4dc0-4c72-a15a-86628d3f457b",
]);
const LEGACY_DUPLICATE_CLEANUP_MAX_SEASON = 2;

const isSeasonEligibleForLegacyCleanup = (
  seasonId: string,
  seasonNumber?: number,
): boolean => {
  if (typeof seasonNumber === "number") {
    return seasonNumber <= LEGACY_DUPLICATE_CLEANUP_MAX_SEASON;
  }
  return seasonId === "season-1" || seasonId === "season-2";
};

export const deduplicateOpponentPlayersList = (
  players: OpponentPlayer[],
): {
  deduplicated: OpponentPlayer[];
  duplicateIdMap: Map<string, string>;
  hasChanges: boolean;
} => {
  const canonicalByKey = new Map<string, OpponentPlayer>();
  const duplicateIdMap = new Map<string, string>();
  const deduplicated: OpponentPlayer[] = [];

  for (const rawPlayer of players) {
    if (!rawPlayer?.name?.trim()) continue;
    const player = sanitizeOpponentPlayer(rawPlayer);
    const key = `${normalizePlayerName(player.name)}::${normalizeTeamName(player.team)}`;
    const canonical = canonicalByKey.get(key);

    if (!canonical) {
      canonicalByKey.set(key, player);
      deduplicated.push(player);
    } else {
      if (player.id !== canonical.id) {
        duplicateIdMap.set(player.id, canonical.id);
      }
      if (player.isFormerPlayer && !canonical.isFormerPlayer) {
        canonical.isFormerPlayer = true;
      }
      if (
        player.createdAt &&
        (!canonical.createdAt || player.createdAt < canonical.createdAt)
      ) {
        canonical.createdAt = player.createdAt;
      }
    }
  }

  return {
    deduplicated,
    duplicateIdMap,
    hasChanges:
      duplicateIdMap.size > 0 || deduplicated.length !== players.length,
  };
};

const remapDuplicatePlayerIdsInCareerMatches = async (
  uid: string,
  careerId: string,
  duplicateIdMap: Map<string, string>,
): Promise<void> => {
  if (duplicateIdMap.size === 0) return;

  const seasonsRef = collection(db, `users/${uid}/careers/${careerId}/seasons`);
  const seasonsSnap = await getDocs(seasonsRef);
  if (seasonsSnap.empty) return;

  const pendingUpdates: {
    ref: ReturnType<typeof doc>;
    data: {
      opponentMvpPlayerId?: string;
      opponentEvents?: Record<string, unknown>;
    };
  }[] = [];

  for (const seasonDoc of seasonsSnap.docs) {
    const seasonData = seasonDoc.data() as { seasonNumber?: number } | undefined;
    if (
      !isSeasonEligibleForLegacyCleanup(seasonDoc.id, seasonData?.seasonNumber)
    ) {
      continue;
    }

    const matchesRef = collection(
      db,
      `users/${uid}/careers/${careerId}/seasons/${seasonDoc.id}/matches`,
    );
    const matchesSnap = await getDocs(matchesRef);

    for (const matchDoc of matchesSnap.docs) {
      const matchData = matchDoc.data() as {
        opponentEvents?: {
          goals?: { playerId?: string }[];
          assists?: { playerId?: string }[];
          cards?: { playerId?: string }[];
          ownGoals?: { playerId?: string }[];
        };
        opponentMvpPlayerId?: string;
      };

      let matchChanged = false;
      const updatePayload: {
        opponentMvpPlayerId?: string;
        opponentEvents?: Record<string, unknown>;
      } = {};

      if (
        matchData.opponentMvpPlayerId &&
        duplicateIdMap.has(matchData.opponentMvpPlayerId)
      ) {
        updatePayload.opponentMvpPlayerId = duplicateIdMap.get(
          matchData.opponentMvpPlayerId,
        );
        matchChanged = true;
      }

      if (matchData.opponentEvents) {
        let eventsChanged = false;
        const remapList = <T extends { playerId?: string }>(items?: T[]) => {
          if (!Array.isArray(items)) return items;
          let listChanged = false;
          const mapped = items.map((item) => {
            if (item?.playerId && duplicateIdMap.has(item.playerId)) {
              listChanged = true;
              return { ...item, playerId: duplicateIdMap.get(item.playerId) };
            }
            return item;
          });
          if (listChanged) eventsChanged = true;
          return mapped;
        };

        const nextEvents = {
          ...matchData.opponentEvents,
          ...(matchData.opponentEvents.goals
            ? { goals: remapList(matchData.opponentEvents.goals) }
            : {}),
          ...(matchData.opponentEvents.assists
            ? { assists: remapList(matchData.opponentEvents.assists) }
            : {}),
          ...(matchData.opponentEvents.cards
            ? { cards: remapList(matchData.opponentEvents.cards) }
            : {}),
          ...(matchData.opponentEvents.ownGoals
            ? { ownGoals: remapList(matchData.opponentEvents.ownGoals) }
            : {}),
        };

        if (eventsChanged) {
          updatePayload.opponentEvents = nextEvents;
          matchChanged = true;
        }
      }

      if (matchChanged) {
        pendingUpdates.push({
          ref: doc(
            db,
            `users/${uid}/careers/${careerId}/seasons/${seasonDoc.id}/matches/${matchDoc.id}`,
          ),
          data: updatePayload,
        });
      }
    }
  }

  for (let i = 0; i < pendingUpdates.length; i += 450) {
    const batch = writeBatch(db);
    for (const item of pendingUpdates.slice(i, i + 450)) {
      batch.update(item.ref, item.data);
    }
    await batch.commit();
  }
};

export const sanitizeOpponentPlayer = (
  player: OpponentPlayer,
): OpponentPlayer => {
  const sanitized: OpponentPlayer = {
    id: player.id || uuidv4(),
    name: player.name.trim(),
    createdAt: player.createdAt || Date.now(),
  };

  if (player.team && player.team.trim() !== "") {
    sanitized.team = player.team.trim();
  }
  if (player.groupId) {
    sanitized.groupId = player.groupId;
  } else if (player.careerId) {
    sanitized.careerId = player.careerId;
  }
  if (player.isFormerPlayer) {
    sanitized.isFormerPlayer = true;
  }

  return sanitized;
};

export const extractOpponentPlayersFromCareer = (
  careerData: Career,
): OpponentPlayer[] => {
  const playerMap = new Map<string, OpponentPlayer>();

  careerData.clubData?.forEach((season) => {
    season.matches?.forEach((match) => {
      const oppEvents = normalizeOpponentEvents(match.opponentEvents);
      const isHome = match.homeTeam === careerData.clubName;
      const opponentTeam = isHome ? match.awayTeam : match.homeTeam;

      const recordPlayer = (
        name?: string,
        existingId?: string,
        isFormerPlayer?: boolean,
      ) => {
        if (!name || !name.trim()) return;
        const normalized = normalizePlayerName(name);
        const mapKey = existingId || normalized;
        if (!playerMap.has(mapKey)) {
          const raw: OpponentPlayer = {
            id: existingId || uuidv4(),
            name: name.trim(),
            createdAt: Date.now(),
            ...(opponentTeam ? { team: opponentTeam } : {}),
            ...(careerData.id ? { careerId: careerData.id } : {}),
            ...(isFormerPlayer ? { isFormerPlayer: true } : {}),
          };
          playerMap.set(mapKey, sanitizeOpponentPlayer(raw));
        }
      };

      oppEvents?.goals?.forEach((g) =>
        recordPlayer(g.player, g.playerId, g.isFormerPlayer),
      );
      oppEvents?.assists?.forEach((a) =>
        recordPlayer(a.player, a.playerId, a.isFormerPlayer),
      );
      oppEvents?.cards?.forEach((c) =>
        recordPlayer(c.player, c.playerId, c.isFormerPlayer),
      );
      oppEvents?.ownGoals?.forEach((og) =>
        recordPlayer(og.player, og.playerId, og.isFormerPlayer),
      );
      if (match.opponentMvpName) {
        recordPlayer(
          match.opponentMvpName,
          match.opponentMvpPlayerId,
          match.opponentMvpIsFormerPlayer,
        );
      }
    });
  });

  return Array.from(playerMap.values());
};

export const ServiceOpponentPlayers = {
  getOpponentPlayers: async (
    careerId: string,
    groupId?: string | null,
    teamName?: string,
    seasonNumber?: number,
  ): Promise<OpponentPlayer[]> => {
    const user = auth.currentUser;
    if (!user) return [];

    try {
      const cleanupDuplicatesIfNeeded = async (
        players: OpponentPlayer[],
        targetRef: ReturnType<typeof doc>,
      ): Promise<OpponentPlayer[]> => {
        if (
          !LEGACY_DUPLICATE_CLEANUP_CAREER_IDS.has(careerId) ||
          (typeof seasonNumber === "number" &&
            seasonNumber > LEGACY_DUPLICATE_CLEANUP_MAX_SEASON)
        ) {
          return players;
        }
        const { deduplicated, duplicateIdMap, hasChanges } =
          deduplicateOpponentPlayersList(players);
        if (!hasChanges) {
          return players;
        }
        try {
          await updateDoc(targetRef, {
            opponentPlayers: deduplicated,
            updatedAt: Date.now(),
          });
          await remapDuplicatePlayerIdsInCareerMatches(
            user.uid,
            careerId,
            duplicateIdMap,
          );
        } catch (cleanupErr) {
          console.warn(
            "Falha ao limpar jogadores adversários duplicados:",
            cleanupErr,
          );
        }
        return deduplicated;
      };

      if (groupId) {
        const groupRef = doc(db, `users/${user.uid}/careerGroups/${groupId}`);
        const groupSnap = await getDoc(groupRef);
        if (groupSnap.exists()) {
          const groupData = groupSnap.data() as CareerGroup;
          if (groupData.opponentPlayers && groupData.opponentPlayers.length > 0) {
            const cleaned = await cleanupDuplicatesIfNeeded(
              groupData.opponentPlayers,
              groupRef,
            );
            return ServiceOpponentPlayers.sortAndFilter(cleaned, teamName);
          }
        }
      }

      const careerRef = doc(db, `users/${user.uid}/careers/${careerId}`);
      const careerSnap = await getDoc(careerRef);
      if (careerSnap.exists()) {
        const careerData = careerSnap.data() as Career;
        let players = careerData.opponentPlayers;

        if (!players || players.length === 0) {
          players = extractOpponentPlayersFromCareer(careerData);
          if (players.length > 0) {
            const sanitizedBootstrap = players.map(sanitizeOpponentPlayer);
            try {
              if (groupId) {
                const groupRef = doc(
                  db,
                  `users/${user.uid}/careerGroups/${groupId}`,
                );
                await updateDoc(groupRef, {
                  opponentPlayers: sanitizedBootstrap,
                  updatedAt: Date.now(),
                });
              } else {
                await updateDoc(careerRef, {
                  opponentPlayers: sanitizedBootstrap,
                  updatedAt: Date.now(),
                });
              }
            } catch (err) {
              console.warn("Falha ao salvar bootstrap de opponentPlayers:", err);
            }
          }
        } else {
          players = await cleanupDuplicatesIfNeeded(players, careerRef);
        }

        return ServiceOpponentPlayers.sortAndFilter(players || [], teamName);
      }
    } catch (error) {
      console.error("Erro ao buscar jogadores adversários:", error);
    }

    return [];
  },

  saveOpponentPlayers: async (
    careerId: string,
    playersToSave: {
      name: string;
      team?: string;
      id?: string;
      isFormerPlayer?: boolean;
    }[],
    groupId?: string | null,
    options?: { skipCareerWrite?: boolean },
  ): Promise<OpponentPlayer[]> => {
    const user = auth.currentUser;
    if (!user) return [];

    const validNewPlayers = playersToSave.filter(
      (p) => p && typeof p.name === "string" && p.name.trim() !== "",
    );
    if (validNewPlayers.length === 0) return [];

    try {
      const targetRef = groupId
        ? doc(db, `users/${user.uid}/careerGroups/${groupId}`)
        : doc(db, `users/${user.uid}/careers/${careerId}`);

      const targetSnap = await getDoc(targetRef);
      if (!targetSnap.exists()) return [];

      const targetData = targetSnap.data() as {
        opponentPlayers?: OpponentPlayer[];
      };
      const existingList: OpponentPlayer[] = targetData.opponentPlayers || [];

      const playerMap = new Map<string, OpponentPlayer>();
      existingList.forEach((p) => {
        playerMap.set(p.id, sanitizeOpponentPlayer(p));
      });

      let hasNew = false;
      validNewPlayers.forEach((p) => {
        if (p.id) {
          const existingById = playerMap.get(p.id);
          if (existingById) {
            if (p.isFormerPlayer && !existingById.isFormerPlayer) {
              existingById.isFormerPlayer = true;
              hasNew = true;
            }
            if (p.team && p.team !== existingById.team) {
              existingById.team = p.team.trim();
              hasNew = true;
            }
          } else {
            const newPlayer: OpponentPlayer = {
              id: p.id,
              name: p.name.trim(),
              createdAt: Date.now(),
              ...(p.team?.trim() ? { team: p.team.trim() } : {}),
              ...(p.isFormerPlayer ? { isFormerPlayer: true } : {}),
              ...(groupId ? { groupId } : careerId ? { careerId } : {}),
            };
            playerMap.set(p.id, sanitizeOpponentPlayer(newPlayer));
            hasNew = true;
          }
          return;
        }

        const normalized = normalizePlayerName(p.name);
        const existingByName = Array.from(playerMap.values()).find(
          (item) => normalizePlayerName(item.name) === normalized,
        );
        if (!existingByName) {
          const newPlayer: OpponentPlayer = {
            id: uuidv4(),
            name: p.name.trim(),
            createdAt: Date.now(),
            ...(p.team?.trim() ? { team: p.team.trim() } : {}),
            ...(p.isFormerPlayer ? { isFormerPlayer: true } : {}),
            ...(groupId ? { groupId } : careerId ? { careerId } : {}),
          };
          playerMap.set(newPlayer.id, sanitizeOpponentPlayer(newPlayer));
          hasNew = true;
        } else if (p.isFormerPlayer && !existingByName.isFormerPlayer) {
          existingByName.isFormerPlayer = true;
          hasNew = true;
        }
      });

      const updatedList = Array.from(playerMap.values()).map(
        sanitizeOpponentPlayer,
      );

      if (hasNew) {
        if (!groupId && options?.skipCareerWrite) {
          // Permite que o chamador persista opponentPlayers no mesmo writeBatch da partida
        } else {
          await updateDoc(targetRef, {
            opponentPlayers: updatedList,
            updatedAt: Date.now(),
          });
        }
      }

      return updatedList;
    } catch (error) {
      console.error("Erro ao salvar jogadores adversários:", error);
      return [];
    }
  },

  sortAndFilter: (
    players: OpponentPlayer[],
    teamName?: string,
  ): OpponentPlayer[] => {
    const sorted = [...players].sort((a, b) => {
      if (teamName) {
        const aMatchesTeam =
          a.team?.trim().toLowerCase() === teamName.trim().toLowerCase();
        const bMatchesTeam =
          b.team?.trim().toLowerCase() === teamName.trim().toLowerCase();
        if (aMatchesTeam && !bMatchesTeam) return -1;
        if (!aMatchesTeam && bMatchesTeam) return 1;
      }
      return a.name.localeCompare(b.name, "pt-BR");
    });
    return sorted;
  },
};

