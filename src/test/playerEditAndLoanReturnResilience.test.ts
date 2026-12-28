// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { getDoc, getDocs, setDoc, updateDoc } from "./mocks/firestore";
import { auth } from "./mocks/firebaseClient";
import {
  clearGettersCache,
  getCareerById,
} from "../common/helpers/Getters";
import { PlayersCrudService } from "../common/services/ServicePlayers/PlayersCrudService";
import { PlayersContractService } from "../common/services/ServicePlayers/PlayersContractService";
import { Career } from "../common/interfaces/Career";
import { ClubData } from "../common/interfaces/club/clubData";
import { Players } from "../common/interfaces/playersInfo/players";

describe("Resiliência na edição de jogador e retorno manual de empréstimo", () => {
  const basePlayer: Players = {
    id: "p-1",
    name: "Pedri",
    overall: 88,
    sector: "Meio-campo",
    position: "MC",
    age: 23,
    nation: "Espanha",
    shirtNumber: "8",
    buy: false,
    captain: false,
    sell: false,
    loan: true,
    ballonDor: 0,
    contract: [
      {
        fromClub: "FC Barcelona",
        leftClub: "Arsenal",
        buyValue: 0,
        sellValue: 0,
        dataArrival: new Date("2026-07-01T00:00:00Z"),
        dataExit: new Date("2026-08-01T00:00:00Z"),
        isLoan: true,
        loanDuration: 1,
      },
    ],
    statsLeagues: [],
  };

  const baseCareer: Career = {
    id: "career-1",
    clubName: "FC Barcelona",
    managerName: "Hansi Flick",
    nation: "Espanha",
    teamBadge: "",
    colorsTeams: [],
    trophies: [],
    currency: "EUR",
    createdAt: new Date("2026-07-01T00:00:00Z"),
    updatedAt: 1000,
    clubData: [
      {
        id: "season-1",
        seasonNumber: 1,
        players: [],
        leagues: [],
      } as ClubData,
    ],
  };

  beforeEach(() => {
    vi.clearAllMocks();
    clearGettersCache();
    auth.currentUser = { uid: "user-1" };
  });

  it("getCareerById não envenena listCareersCache quando hidratação de subcoleção falha", async () => {
    getDoc.mockResolvedValue({
      exists: () => true,
      id: baseCareer.id,
      data: () => ({ ...baseCareer }),
      metadata: { fromCache: false, hasPendingWrites: false },
    });

    // 1ª chamada: falha na leitura da subcoleção players
    getDocs
      .mockResolvedValueOnce({ docs: [] }) // matches
      .mockRejectedValueOnce(new Error("WebChannelConnection transport errored")) // players
      .mockResolvedValueOnce({ docs: [] }); // table

    const firstAttempt = await getCareerById("user-1", "career-1");
    expect(firstAttempt.clubData[0].players).toEqual([]);

    // 2ª chamada com o mesmo updatedAt: NÃO deve retornar cache corrompido
    getDocs
      .mockResolvedValueOnce({ docs: [] }) // matches
      .mockResolvedValueOnce({
        docs: [{ id: basePlayer.id, data: () => ({ ...basePlayer }) }],
      }) // players
      .mockResolvedValueOnce({ docs: [] }); // table

    const secondAttempt = await getCareerById("user-1", "career-1");
    expect(secondAttempt.clubData[0].players).toHaveLength(1);
    expect(secondAttempt.clubData[0].players[0].id).toBe("p-1");
  });

  it("editPlayerInSeason lê diretamente o documento do jogador sem hidratar todas as temporadas", async () => {
    getDoc.mockResolvedValueOnce({
      exists: () => true,
      id: basePlayer.id,
      data: () => ({ ...basePlayer }),
    });
    setDoc.mockResolvedValue(undefined);
    updateDoc.mockResolvedValue(undefined);

    await PlayersCrudService.editPlayerInSeason(
      "career-1",
      "season-1",
      "p-1",
      { overall: 89 },
    );

    expect(getDocs).not.toHaveBeenCalled();
    expect(setDoc).toHaveBeenCalled();
  });

  it("returnPlayerFromLoan lê diretamente player + career sem hidratar todas as temporadas", async () => {
    getDoc
      .mockResolvedValueOnce({
        exists: () => true,
        id: basePlayer.id,
        data: () => ({ ...basePlayer }),
      })
      .mockResolvedValueOnce({
        exists: () => true,
        id: baseCareer.id,
        data: () => ({ ...baseCareer }),
      });
    setDoc.mockResolvedValue(undefined);
    updateDoc.mockResolvedValue(undefined);

    await PlayersContractService.returnPlayerFromLoan(
      "career-1",
      "season-1",
      "p-1",
      "10/01",
    );

    expect(getDocs).not.toHaveBeenCalled();
    expect(setDoc).toHaveBeenCalled();
    const savedPayload = setDoc.mock.calls[0][1] as Players;
    expect(savedPayload.loan).toBe(false);
    expect(savedPayload.sell).toBe(false);
  });
});
