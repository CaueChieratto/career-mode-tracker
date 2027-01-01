import {
  getDocs,
  getDoc,
  setDoc,
  deleteDoc,
  updateDoc,
  doc,
  writeBatch,
  deleteField,
  runTransaction,
} from "firebase/firestore";
import { v4 as uuidv4 } from "uuid";
import { Players } from "../../../../../../common/interfaces/playersInfo/players";
import { db } from "../../../../../../common/services/Firebase";
import {
  assertValidAcademyPlayerInput,
  assertValidAcademyTournamentInput,
  sanitizeAnnotationHtml,
  validateFullDate,
  validateShortDate,
} from "../../../../../../common/validators";
import {
  AcademyMatches,
  AcademyPlayers,
  AcademyTournaments,
} from "../../../../../../common/interfaces/AcademyData";
import { evaluateTournamentStatus } from "../../components/Tournament/helpers/evaluateTournamentStatus";

import { Career } from "../../../../../../common/interfaces/Career";
import { ClubData } from "../../../../../../common/interfaces/club/clubData";
import {
  getAsyncUser,
  getAcademyCollection,
  requireUser,
  getAcademyDoc,
} from "./helpers";
import { buildEvolutionHistory } from "./helpers/buildEvolutionHistory";
import { buildPlayerAcademyTournaments } from "./helpers/buildPlayerAcademyTournaments";
import { buildPromotedPlayer } from "./helpers/buildPromotedPlayer";
import { buildReleasedAcademyPlayerUpdate } from "./helpers/buildReleasedAcademyPlayerUpdate";
import { withFirestoreRetry } from "../../../../../../common/utils/firestoreRetry";
import { invalidateCareerHydration } from "../../../../../../common/hooks/Career/UseCareer";

interface AcademyCacheEntry<T> {
  uid: string;
  data: T;
}

const academyPlayersCache = new Map<string, AcademyCacheEntry<AcademyPlayers[]>>();
const academyTournamentsCache = new Map<
  string,
  AcademyCacheEntry<AcademyTournaments[]>
>();
const inFlightAcademyPlayers = new Map<string, Promise<AcademyPlayers[]>>();
const inFlightAcademyTournaments = new Map<
  string,
  Promise<AcademyTournaments[]>
>();
const seasonInvalidationEpochs = new Map<string, number>();
let globalAcademyCacheEpoch = 0;
let lastAcademyCacheUid: string | null = null;

function buildAcademyCacheKey(
  uid: string,
  careerId: string,
  seasonId: string,
): string {
  return `${uid}:${careerId}:${seasonId}`;
}

function getEffectiveAcademyEpoch(careerId: string, seasonId: string): number {
  return (
    globalAcademyCacheEpoch +
    (seasonInvalidationEpochs.get(`${careerId}:${seasonId}`) || 0) +
    (seasonInvalidationEpochs.get(`${careerId}:*`) || 0)
  );
}

function syncAcademyCacheUid(uid: string): void {
  if (lastAcademyCacheUid !== null && lastAcademyCacheUid !== uid) {
    globalAcademyCacheEpoch += 1;
    academyPlayersCache.clear();
    academyTournamentsCache.clear();
    inFlightAcademyPlayers.clear();
    inFlightAcademyTournaments.clear();
  }
  lastAcademyCacheUid = uid;
}

export const AcademyService = {
  clearCache(): void {
    globalAcademyCacheEpoch += 1;
    academyPlayersCache.clear();
    academyTournamentsCache.clear();
    inFlightAcademyPlayers.clear();
    inFlightAcademyTournaments.clear();
    lastAcademyCacheUid = null;
  },

  invalidateSeasonCache(careerId: string, seasonId?: string): void {
    if (seasonId) {
      const epochKey = `${careerId}:${seasonId}`;
      seasonInvalidationEpochs.set(
        epochKey,
        (seasonInvalidationEpochs.get(epochKey) || 0) + 1,
      );
      for (const key of Array.from(academyPlayersCache.keys())) {
        if (key.endsWith(`:${careerId}:${seasonId}`)) {
          academyPlayersCache.delete(key);
        }
      }
      for (const key of Array.from(academyTournamentsCache.keys())) {
        if (key.endsWith(`:${careerId}:${seasonId}`)) {
          academyTournamentsCache.delete(key);
        }
      }
      for (const key of Array.from(inFlightAcademyPlayers.keys())) {
        if (key.endsWith(`:${careerId}:${seasonId}`)) {
          inFlightAcademyPlayers.delete(key);
        }
      }
      for (const key of Array.from(inFlightAcademyTournaments.keys())) {
        if (key.endsWith(`:${careerId}:${seasonId}`)) {
          inFlightAcademyTournaments.delete(key);
        }
      }
      return;
    }

    const careerEpochKey = `${careerId}:*`;
    seasonInvalidationEpochs.set(
      careerEpochKey,
      (seasonInvalidationEpochs.get(careerEpochKey) || 0) + 1,
    );
    for (const key of Array.from(academyPlayersCache.keys())) {
      if (key.includes(`:${careerId}:`)) {
        academyPlayersCache.delete(key);
      }
    }
    for (const key of Array.from(academyTournamentsCache.keys())) {
      if (key.includes(`:${careerId}:`)) {
        academyTournamentsCache.delete(key);
      }
    }
    for (const key of Array.from(inFlightAcademyPlayers.keys())) {
      if (key.includes(`:${careerId}:`)) {
        inFlightAcademyPlayers.delete(key);
      }
    }
    for (const key of Array.from(inFlightAcademyTournaments.keys())) {
      if (key.includes(`:${careerId}:`)) {
        inFlightAcademyTournaments.delete(key);
      }
    }
  },

  peekCachedPlayersAcademy(
    careerId: string,
    seasonId: string,
  ): AcademyPlayers[] | undefined {
    const uid = lastAcademyCacheUid;
    if (!uid) return undefined;
    const cached = academyPlayersCache.get(
      buildAcademyCacheKey(uid, careerId, seasonId),
    );
    return cached?.data;
  },

  peekCachedTournamentsAcademy(
    careerId: string,
    seasonId: string,
  ): AcademyTournaments[] | undefined {
    const uid = lastAcademyCacheUid;
    if (!uid) return undefined;
    const cached = academyTournamentsCache.get(
      buildAcademyCacheKey(uid, careerId, seasonId),
    );
    return cached?.data;
  },

  async getCachedPlayersAcademy(
    careerId: string,
    seasonId: string,
    options?: { force?: boolean },
  ): Promise<AcademyPlayers[]> {
    const user = await getAsyncUser();
    syncAcademyCacheUid(user.uid);
    const cacheKey = buildAcademyCacheKey(user.uid, careerId, seasonId);

    if (!options?.force) {
      const cached = academyPlayersCache.get(cacheKey);
      if (cached && cached.uid === user.uid) {
        return cached.data;
      }
      const inFlight = inFlightAcademyPlayers.get(cacheKey);
      if (inFlight) {
        return inFlight;
      }
    }

    const startEpoch = getEffectiveAcademyEpoch(careerId, seasonId);
    const promise = AcademyService.getPlayersAcademy(careerId, seasonId)
      .then((players) => {
        if (startEpoch === getEffectiveAcademyEpoch(careerId, seasonId)) {
          academyPlayersCache.set(cacheKey, { uid: user.uid, data: players });
        }
        return players;
      })
      .finally(() => {
        if (inFlightAcademyPlayers.get(cacheKey) === promise) {
          inFlightAcademyPlayers.delete(cacheKey);
        }
      });

    inFlightAcademyPlayers.set(cacheKey, promise);
    return promise;
  },

  async getCachedTournamentsAcademy(
    careerId: string,
    seasonId: string,
    options?: { force?: boolean },
  ): Promise<AcademyTournaments[]> {
    const user = await getAsyncUser();
    syncAcademyCacheUid(user.uid);
    const cacheKey = buildAcademyCacheKey(user.uid, careerId, seasonId);

    if (!options?.force) {
      const cached = academyTournamentsCache.get(cacheKey);
      if (cached && cached.uid === user.uid) {
        return cached.data;
      }
      const inFlight = inFlightAcademyTournaments.get(cacheKey);
      if (inFlight) {
        return inFlight;
      }
    }

    const startEpoch = getEffectiveAcademyEpoch(careerId, seasonId);
    const promise = AcademyService.getTournamentsAcademy(careerId, seasonId)
      .then((tournaments) => {
        if (startEpoch === getEffectiveAcademyEpoch(careerId, seasonId)) {
          academyTournamentsCache.set(cacheKey, {
            uid: user.uid,
            data: tournaments,
          });
        }
        return tournaments;
      })
      .finally(() => {
        if (inFlightAcademyTournaments.get(cacheKey) === promise) {
          inFlightAcademyTournaments.delete(cacheKey);
        }
      });

    inFlightAcademyTournaments.set(cacheKey, promise);
    return promise;
  },

  async preloadAcademy(
    careerId: string,
    seasonIds: string[],
  ): Promise<void> {
    const uniqueSeasonIds = Array.from(new Set(seasonIds.filter(Boolean)));
    if (!careerId || uniqueSeasonIds.length === 0) return;

    await Promise.all([
      ...uniqueSeasonIds.map((sId) =>
        AcademyService.getCachedPlayersAcademy(careerId, sId),
      ),
      ...uniqueSeasonIds.map((sId) =>
        AcademyService.getCachedTournamentsAcademy(careerId, sId),
      ),
    ]);
  },
  async getPlayersAcademy(
    careerId: string,
    seasonId: string,
  ): Promise<AcademyPlayers[]> {
    const user = await getAsyncUser();
    const querySnapshot = await getDocs(
      getAcademyCollection(user.uid, careerId, seasonId, "academyPlayers"),
    );
    return querySnapshot.docs.map((doc) => doc.data() as AcademyPlayers);
  },

  async getTournamentsAcademy(
    careerId: string,
    seasonId: string,
  ): Promise<AcademyTournaments[]> {
    const user = await getAsyncUser();
    const querySnapshot = await getDocs(
      getAcademyCollection(user.uid, careerId, seasonId, "academyTournaments"),
    );
    return querySnapshot.docs.map((doc) => doc.data() as AcademyTournaments);
  },

  getPlayerAnnotationsAcrossSeasons: async (
    careerId: string,
    seasonIds: string[],
    academyPlayerId: string,
    clubData?: ClubData[],
  ): Promise<string> => {
    const seasonsToFetch: string[] = [];

    if (clubData && clubData.length > 0) {
      const seasonMap = new Map(clubData.map((s) => [s.id, s]));
      for (const seasonId of seasonIds) {
        const season = seasonMap.get(seasonId);
        if (season && Array.isArray(season.academyPlayers)) {
          const found = season.academyPlayers.find(
            (p) => p.id === academyPlayerId,
          );
          if (found?.annotations) {
            return found.annotations;
          }
          // Temporada já hidratada em memória sem anotações para este jogador;
          // evita leitura redundante no Firestore.
          continue;
        }
        seasonsToFetch.push(seasonId);
      }
    } else {
      seasonsToFetch.push(...seasonIds);
    }

    if (seasonsToFetch.length === 0) {
      return "";
    }

    const user = await getAsyncUser();
    for (const seasonId of seasonsToFetch) {
      const docRef = getAcademyDoc(
        user.uid,
        careerId,
        seasonId,
        "academyPlayers",
        academyPlayerId,
      );
      const snap = await getDoc(docRef);
      if (snap.exists() && snap.data().annotations) {
        return snap.data().annotations as string;
      }
    }
    return "";
  },

  addPlayerToAcademy: async (
    careerId: string,
    seasonId: string,
    playerData: Omit<AcademyPlayers, "id" | "status" | "evolutionHistory">,
  ): Promise<void> => {
    const user = requireUser();
    assertValidAcademyPlayerInput(playerData);
    const newEvolution = buildEvolutionHistory(
      playerData.arrivalDate,
      "Jogador recrutado para a categoria de base.",
      "none",
      "academy",
    );

    const newAcademyPlayer: AcademyPlayers = {
      ...playerData,
      ...(typeof playerData.annotations === "string"
        ? { annotations: sanitizeAnnotationHtml(playerData.annotations) }
        : {}),
      id: uuidv4(),
      status: "academy",
      evolutionHistory: [newEvolution],
    };

    await setDoc(
      getAcademyDoc(
        user.uid,
        careerId,
        seasonId,
        "academyPlayers",
        newAcademyPlayer.id,
      ),
      newAcademyPlayer,
    );
    invalidateCareerHydration(careerId, seasonId);
    AcademyService.invalidateSeasonCache(careerId, seasonId);
  },

  addTournamentToAcademy: async (
    careerId: string,
    seasonId: string,
    tournamentData: Omit<AcademyTournaments, "id">,
  ): Promise<void> => {
    const user = requireUser();
    assertValidAcademyTournamentInput(tournamentData);
    const newTournament: AcademyTournaments = {
      ...tournamentData,
      id: uuidv4(),
    };
    await setDoc(
      getAcademyDoc(
        user.uid,
        careerId,
        seasonId,
        "academyTournaments",
        newTournament.id,
      ),
      newTournament,
    );
    AcademyService.invalidateSeasonCache(careerId, seasonId);
  },

  updatePlayerAcademy: async (
    careerId: string,
    seasonId: string,
    updatedPlayer: AcademyPlayers,
  ): Promise<void> => {
    const user = requireUser();
    assertValidAcademyPlayerInput(updatedPlayer);
    const sanitizedAnnotations =
      typeof updatedPlayer.annotations === "string"
        ? sanitizeAnnotationHtml(updatedPlayer.annotations)
        : updatedPlayer.annotations;
    const docRef = getAcademyDoc(
      user.uid,
      careerId,
      seasonId,
      "academyPlayers",
      updatedPlayer.id,
    );

    await updateDoc(docRef, {
      ...updatedPlayer,
      ...(sanitizedAnnotations !== undefined
        ? { annotations: sanitizedAnnotations }
        : {}),
    });
    invalidateCareerHydration(careerId, seasonId);
    AcademyService.invalidateSeasonCache(careerId, seasonId);
  },

  updateTournamentMetadataAcademy: async (
    careerId: string,
    seasonId: string,
    tournamentId: string,
    metadata: Partial<Pick<AcademyTournaments, "name" | "date">>,
  ): Promise<AcademyTournaments> => {
    const user = requireUser();
    const docRef = getAcademyDoc(
      user.uid,
      careerId,
      seasonId,
      "academyTournaments",
      tournamentId,
    );

    return runTransaction(db, async (transaction) => {
      const snap = await transaction.get(docRef);
      if (!snap.exists()) {
        throw new Error("Torneio não encontrado.");
      }

      const current: AcademyTournaments = {
        ...(snap.data() as AcademyTournaments),
        id: tournamentId,
      };
      const metadataPatch: Partial<Pick<AcademyTournaments, "name" | "date">> = {};
      if (metadata.name !== undefined) metadataPatch.name = metadata.name;
      if (metadata.date !== undefined) metadataPatch.date = metadata.date;

      const next: AcademyTournaments = {
        ...current,
        ...metadataPatch,
      };

      const allowedLegacyStatusesByMatchId = new Map<string, string>();
      if (Array.isArray(current.matches)) {
        for (const existingMatch of current.matches) {
          if (
            typeof existingMatch.id === "string" &&
            typeof existingMatch.status === "string"
          ) {
            allowedLegacyStatusesByMatchId.set(
              existingMatch.id,
              existingMatch.status,
            );
          }
        }
      }

      assertValidAcademyTournamentInput(next, {
        allowedLegacyStatusesByMatchId,
      });

      if (Object.keys(metadataPatch).length > 0) {
        transaction.update(docRef, metadataPatch);
      }

      return next;
    }).then((persisted) => {
      AcademyService.invalidateSeasonCache(careerId, seasonId);
      return persisted;
    });
  },

  addTournamentMatchAcademy: async (
    careerId: string,
    seasonId: string,
    tournamentId: string,
    match: AcademyMatches,
  ): Promise<AcademyTournaments> => {
    const user = requireUser();
    const docRef = getAcademyDoc(
      user.uid,
      careerId,
      seasonId,
      "academyTournaments",
      tournamentId,
    );

    return runTransaction(db, async (transaction) => {
      const snap = await transaction.get(docRef);
      if (!snap.exists()) {
        throw new Error("Torneio não encontrado.");
      }

      const current: AcademyTournaments = {
        ...(snap.data() as AcademyTournaments),
        id: tournamentId,
      };
      const currentMatches = Array.isArray(current.matches)
        ? current.matches
        : [];
      if (currentMatches.some((m) => m.id === match.id)) {
        throw new Error("Já existe uma partida com este ID no torneio.");
      }

      const nextMatches = [...currentMatches, match];
      const derived = evaluateTournamentStatus(nextMatches);
      const next: AcademyTournaments = {
        ...current,
        matches: nextMatches,
        totalMatches: nextMatches.length,
        ...derived,
      };

      const allowedLegacyStatusesByMatchId = new Map<string, string>();
      for (const existingMatch of currentMatches) {
        if (
          typeof existingMatch.id === "string" &&
          typeof existingMatch.status === "string"
        ) {
          allowedLegacyStatusesByMatchId.set(
            existingMatch.id,
            existingMatch.status,
          );
        }
      }

      assertValidAcademyTournamentInput(next, {
        allowedLegacyStatusesByMatchId,
      });

      transaction.update(docRef, {
        matches: nextMatches,
        totalMatches: nextMatches.length,
        ...derived,
      });

      return next;
    }).then((persisted) => {
      AcademyService.invalidateSeasonCache(careerId, seasonId);
      return persisted;
    });
  },

  updateTournamentMatchAcademy: async (
    careerId: string,
    seasonId: string,
    tournamentId: string,
    match: AcademyMatches,
  ): Promise<AcademyTournaments> => {
    const user = requireUser();
    const docRef = getAcademyDoc(
      user.uid,
      careerId,
      seasonId,
      "academyTournaments",
      tournamentId,
    );

    return runTransaction(db, async (transaction) => {
      const snap = await transaction.get(docRef);
      if (!snap.exists()) {
        throw new Error("Torneio não encontrado.");
      }

      const current: AcademyTournaments = {
        ...(snap.data() as AcademyTournaments),
        id: tournamentId,
      };
      const currentMatches = Array.isArray(current.matches)
        ? current.matches
        : [];
      if (!currentMatches.some((m) => m.id === match.id)) {
        throw new Error("Partida não encontrada no torneio.");
      }

      const nextMatches = currentMatches.map((m) =>
        m.id === match.id ? match : m,
      );
      const derived = evaluateTournamentStatus(nextMatches);
      const next: AcademyTournaments = {
        ...current,
        matches: nextMatches,
        totalMatches: nextMatches.length,
        ...derived,
      };

      const allowedLegacyStatusesByMatchId = new Map<string, string>();
      for (const existingMatch of currentMatches) {
        if (
          typeof existingMatch.id === "string" &&
          typeof existingMatch.status === "string"
        ) {
          allowedLegacyStatusesByMatchId.set(
            existingMatch.id,
            existingMatch.status,
          );
        }
      }

      assertValidAcademyTournamentInput(next, {
        allowedLegacyStatusesByMatchId,
      });

      transaction.update(docRef, {
        matches: nextMatches,
        totalMatches: nextMatches.length,
        ...derived,
      });

      return next;
    }).then((persisted) => {
      AcademyService.invalidateSeasonCache(careerId, seasonId);
      return persisted;
    });
  },

  deleteTournamentMatchAcademy: async (
    careerId: string,
    seasonId: string,
    tournamentId: string,
    matchId: string,
  ): Promise<AcademyTournaments> => {
    const user = requireUser();
    const docRef = getAcademyDoc(
      user.uid,
      careerId,
      seasonId,
      "academyTournaments",
      tournamentId,
    );

    return runTransaction(db, async (transaction) => {
      const snap = await transaction.get(docRef);
      if (!snap.exists()) {
        throw new Error("Torneio não encontrado.");
      }

      const current: AcademyTournaments = {
        ...(snap.data() as AcademyTournaments),
        id: tournamentId,
      };
      const currentMatches = Array.isArray(current.matches)
        ? current.matches
        : [];
      const nextMatches = currentMatches.filter((m) => m.id !== matchId);

      const derived = evaluateTournamentStatus(nextMatches);
      const next: AcademyTournaments = {
        ...current,
        matches: nextMatches,
        totalMatches: nextMatches.length,
        ...derived,
      };

      const allowedLegacyStatusesByMatchId = new Map<string, string>();
      for (const existingMatch of currentMatches) {
        if (
          typeof existingMatch.id === "string" &&
          typeof existingMatch.status === "string"
        ) {
          allowedLegacyStatusesByMatchId.set(
            existingMatch.id,
            existingMatch.status,
          );
        }
      }

      assertValidAcademyTournamentInput(next, {
        allowedLegacyStatusesByMatchId,
      });

      transaction.update(docRef, {
        matches: nextMatches,
        totalMatches: nextMatches.length,
        ...derived,
      });

      return next;
    }).then((persisted) => {
      AcademyService.invalidateSeasonCache(careerId, seasonId);
      return persisted;
    });
  },

  promotePlayerToProfessional: async (
    career: Career,
    seasonId: string,
    academyPlayer: AcademyPlayers,
    promotionDate?: string,
    academyTournaments: AcademyTournaments[] = [],
  ): Promise<{
    academyPlayer: AcademyPlayers;
    professional: Players;
  }> => {
    const user = requireUser();
    assertValidAcademyPlayerInput(academyPlayer);
    if (promotionDate) {
      const trimmedDate = promotionDate.trim();
      const dateRes = /^\d{2}\/\d{2}\/\d{4}$/.test(trimmedDate)
        ? validateFullDate(trimmedDate, { label: "Data da Promoção" })
        : /^\d{2}\/\d{2}$/.test(trimmedDate)
          ? validateShortDate(trimmedDate, { label: "Data da Promoção" })
          : { valid: false, error: "Data da Promoção inválida." };
      if (!dateRes.valid) {
        throw new Error(dateRes.error || "Data da Promoção inválida.");
      }
    }
    const requestedDate =
      promotionDate || new Date().toLocaleDateString("pt-BR");
    const careerId = career.id;
    const currentSeason = career.clubData.find(
      (season) => season.id === seasonId,
    );
    if (!currentSeason) throw new Error("Temporada não encontrada");
    if (academyPlayer.status === "released") {
      throw new Error("Origem de promoção inválida");
    }

    const careerRef = doc(db, `users/${user.uid}/careers/${careerId}`);
    const academyRef = getAcademyDoc(
      user.uid,
      careerId,
      seasonId,
      "academyPlayers",
      academyPlayer.id,
    );
    const eventId = `promotion:${JSON.stringify([seasonId, academyPlayer.id])}`;

    const linkedPlayers = career.clubData.flatMap((season) =>
      (season.players || []).filter(
        (player) =>
          player.isAcademy && player.academyData?.id === academyPlayer.id,
      ),
    );
    const linkedIds = new Set(linkedPlayers.map((player) => player.id));
    if (linkedIds.size > 1) {
      throw new Error("Mais de um profissional vinculado à mesma origem");
    }

    const professionalId = [...linkedIds][0] || `academy-${academyPlayer.id}`;
    const existing = (currentSeason.players || []).find(
      (player) => player.id === professionalId,
    );
    const history = academyPlayer.evolutionHistory || [];
    const previousEvent =
      history.find((event) => event.id === eventId) ||
      (academyPlayer.status === "promoted"
        ? [...history]
            .reverse()
            .find(
              (event) =>
                event.changedAttribute === "status" &&
                event.oldValue === "academy" &&
                event.newValue === "promoted",
            )
        : undefined);

    if (existing) {
      if (
        academyPlayer.status === "promoted" &&
        previousEvent &&
        existing.isAcademy &&
        existing.academyData?.id === academyPlayer.id &&
        existing.academyData?.status === "promoted" &&
        existing.academyHistory?.some((event) => event.id === previousEvent.id)
      ) {
        return { academyPlayer, professional: existing };
      }
      throw new Error("Vínculo de promoção existente inconsistente");
    }
    if (academyPlayer.status === "promoted" && !previousEvent) {
      throw new Error("Histórico de promoção ausente");
    }

    const effectiveDate = previousEvent?.date || requestedDate;
    const promotionEvolution = previousEvent || {
      ...buildEvolutionHistory(
        effectiveDate,
        "Promovido ao elenco profissional.",
        "academy",
        "promoted",
      ),
      id: eventId,
    };
    const sanitizedAnnotations =
      typeof academyPlayer.annotations === "string"
        ? sanitizeAnnotationHtml(academyPlayer.annotations)
        : academyPlayer.annotations;
    const promotedAcademyPlayer: AcademyPlayers = {
      ...academyPlayer,
      ...(sanitizedAnnotations !== undefined
        ? { annotations: sanitizedAnnotations }
        : {}),
      status: "promoted",
      exitDate:
        academyPlayer.status === "promoted"
          ? academyPlayer.exitDate || effectiveDate
          : effectiveDate,
      evolutionHistory: previousEvent
        ? history
        : [...history, promotionEvolution],
    };
    const professional: Players = {
      ...buildPromotedPlayer(
        promotedAcademyPlayer,
        effectiveDate,
        buildPlayerAcademyTournaments(academyTournaments, academyPlayer.id),
        career.academy?.nickname,
      ),
      id: professionalId,
    };
    const professionalRef = getAcademyDoc(
      user.uid,
      careerId,
      seasonId,
      "players",
      professionalId,
    );
    const batch = writeBatch(db);
    batch.set(academyRef, promotedAcademyPlayer, { merge: true });
    batch.set(professionalRef, professional);
    batch.update(careerRef, {
      updatedAt: Math.max(Date.now(), (career.updatedAt || 0) + 1),
    });
    await withFirestoreRetry(() => batch.commit());
    invalidateCareerHydration(careerId, seasonId);
    AcademyService.invalidateSeasonCache(careerId, seasonId);

    return { academyPlayer: promotedAcademyPlayer, professional };
  },

  releasePlayerAcademy: async (
    careerId: string,
    seasonId: string,
    academyPlayer: AcademyPlayers,
    releaseDate: string,
  ): Promise<void> => {
    const user = requireUser();
    const docRef = getAcademyDoc(
      user.uid,
      careerId,
      seasonId,
      "academyPlayers",
      academyPlayer.id,
    );

    await updateDoc(
      docRef,
      buildReleasedAcademyPlayerUpdate(
        academyPlayer,
        releaseDate,
        deleteField(),
      ),
    );
    invalidateCareerHydration(careerId, seasonId);
    AcademyService.invalidateSeasonCache(careerId, seasonId);
  },

  deletePlayerAcademy: async (
    careerId: string,
    seasonId: string,
    playerId: string,
  ): Promise<void> => {
    const user = requireUser();
    await deleteDoc(
      getAcademyDoc(user.uid, careerId, seasonId, "academyPlayers", playerId),
    );
    invalidateCareerHydration(careerId, seasonId);
    AcademyService.invalidateSeasonCache(careerId, seasonId);
  },

  deleteTournamentAcademy: async (
    careerId: string,
    seasonId: string,
    tournamentId: string,
  ): Promise<void> => {
    const user = requireUser();
    await deleteDoc(
      getAcademyDoc(
        user.uid,
        careerId,
        seasonId,
        "academyTournaments",
        tournamentId,
      ),
    );
    AcademyService.invalidateSeasonCache(careerId, seasonId);
  },
};
