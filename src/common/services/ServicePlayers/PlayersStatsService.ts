import { deleteField, doc, getDoc, setDoc } from "firebase/firestore";
import { db } from "../Firebase";
import { updateCareerFirestore } from "../../helpers/Setters";
import { updateCachedCareer } from "../../helpers/Getters";
import { Career } from "../../interfaces/Career";
import { LeagueStats } from "../../interfaces/playersStats/leagueStats";
import { requireAuth } from "./helpers/authHelpers";
import { Players } from "../../interfaces/playersInfo/players";
import { sanitizeFirestoreData } from "../../utils/sanitizeFirestore";

export const PlayersStatsService = {

  updatePlayerStatsLeagues: async (
    career: Career,
    seasonId: string,
    playerId: string,
    allLeagueStats: LeagueStats[],
  ): Promise<void> => {
    const user = requireAuth();
    const playerRef = doc(
      db,
      `users/${user.uid}/careers/${career.id}/seasons/${seasonId}/players`,
      playerId,
    );

    await setDoc(
      playerRef,
      { statsLeagues: allLeagueStats, manualStatsLeagues: deleteField() },
      { merge: true },
    );
    const nextUpdatedAt = Date.now();
    await updateCareerFirestore(user.uid, career.id, { updatedAt: nextUpdatedAt });

    if (Array.isArray(career.clubData)) {
      const updatedClubData = career.clubData.map((season) => {
        if (season.id !== seasonId || !Array.isArray(season.players)) {
          return season;
        }
        return {
          ...season,
          players: season.players.map((p) =>
            p.id === playerId ? { ...p, statsLeagues: allLeagueStats } : p,
          ),
        };
      });
      updateCachedCareer({
        ...career,
        updatedAt: nextUpdatedAt,
        clubData: updatedClubData,
      });
    }
  },

  updatePlayerBallonDor: async (
    careerId: string,
    seasonId: string,
    playerId: string,
    ballonDor: number,
  ): Promise<void> => {
    const user = requireAuth();
    const playerRef = doc(
      db,
      `users/${user.uid}/careers/${careerId}/seasons/${seasonId}/players`,
      playerId,
    );

    await setDoc(playerRef, { ballonDor }, { merge: true });
    await updateCareerFirestore(user.uid, careerId, { updatedAt: Date.now() });
  },

  deleteLeagueStatsFromPlayer: async (
    careerId: string,
    seasonId: string,
    playerId: string,
    leagueName: string,
  ): Promise<void> => {
    const user = requireAuth();
    const playerRef = doc(
      db,
      `users/${user.uid}/careers/${careerId}/seasons/${seasonId}/players`,
      playerId,
    );

    const playerSnap = await getDoc(playerRef);
    if (!playerSnap.exists()) throw new Error("Jogador não encontrado");

    const player = playerSnap.data() as Players;
    const updatedStatsLeagues = (player.statsLeagues || []).filter(
      (league) => league.leagueName !== leagueName,
    );

    const cleanPlayer = { ...player } as Players & {
      manualStatsLeagues?: LeagueStats[];
    };
    delete cleanPlayer.manualStatsLeagues;

    await setDoc(
      playerRef,
      sanitizeFirestoreData({
        ...cleanPlayer,
        statsLeagues: updatedStatsLeagues,
      }),
    );
    await updateCareerFirestore(user.uid, careerId, { updatedAt: Date.now() });
  },
};
