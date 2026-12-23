import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { getDoc, getDocs } from "firebase/firestore";
import {
  clearGettersCache,
  getCareerById,
} from "../common/helpers/Getters";
import { ServiceCareerGroup } from "../pages/GroupCareerPage/services/ServiceCareerGroup";
import { auth } from "./mocks/firebaseClient";
import { career, season } from "./factories/domain";

vi.mock("../common/services/ServiceMatches", () => ({
  ServiceMatches: {
    getMatchesBySeason: vi.fn(async () => []),
  },
}));
vi.mock("../common/services/ServicePlayers/PlayersCrudService", () => ({
  PlayersCrudService: {
    getPlayersBySeason: vi.fn(async () => []),
  },
}));
vi.mock("../common/services/ServiceTable", () => ({
  ServiceTable: {
    getTableBySeason: vi.fn(async () => []),
  },
}));

describe("Fase 3 - getCareerById cache e ServiceCareerGroup.revalidateIfStale (F-01)", () => {
  beforeEach(async () => {
    clearGettersCache();
    auth.currentUser = { uid: "user-fcb" };
    vi.clearAllMocks();
    const { ServiceMatches } = await import(
      "../common/services/ServiceMatches"
    );
    const { PlayersCrudService } = await import(
      "../common/services/ServicePlayers/PlayersCrudService"
    );
    const { ServiceTable } = await import("../common/services/ServiceTable");
    vi.mocked(ServiceMatches.getMatchesBySeason).mockResolvedValue([]);
    vi.mocked(PlayersCrudService.getPlayersBySeason).mockResolvedValue([]);
    vi.mocked(ServiceTable.getTableBySeason).mockResolvedValue([]);
  });

  afterEach(() => {
    clearGettersCache();
  });

  it("getCareerById reutiliza listCareersCache quando updatedAt e uid coincidem", async () => {
    const fcbCareer = career({
      id: "career-fcb",
      clubName: "FC Barcelona",
      updatedAt: 1000,
      clubData: [season({ id: "s1", seasonNumber: 1 })],
    });

    vi.mocked(getDoc).mockResolvedValue({
      exists: () => true,
      data: () => fcbCareer,
    } as never);

    const first = await getCareerById("user-fcb", "career-fcb");
    const second = await getCareerById("user-fcb", "career-fcb");

    expect(first.clubName).toBe("FC Barcelona");
    expect(second.clubName).toBe("FC Barcelona");
    // getDocs (para subcolecoes de Getters) nao deve ser chamado na 2a vez;
    // e getMatchesBySeason/getPlayersBySeason/getTableBySeason rodam apenas 1x.
    const { ServiceMatches } = await import(
      "../common/services/ServiceMatches"
    );
    expect(ServiceMatches.getMatchesBySeason).toHaveBeenCalledTimes(1);
    expect(getDocs).not.toHaveBeenCalled();
  });

  it("revalidateIfStale retorna stateSave sem chamar getCareerById quando updatedAt e careerIds estao atualizados", async () => {
    const fcbCareer = career({
      id: "career-fcb",
      clubName: "FC Barcelona",
      updatedAt: 1000,
      clubData: [
        season({ id: "s1", seasonNumber: 1, matches: [], players: [] }),
      ],
    });

    const stateSave = {
      id: "group-1",
      managerName: "Hansi Flick",
      careers: [fcbCareer],
      careerIds: ["career-fcb"],
      createdAt: new Date(),
      updatedAt: 5000,
    };

    vi.mocked(getDoc).mockResolvedValueOnce({
      exists: () => true,
      data: () => ({
        careerIds: ["career-fcb"],
        updatedAt: 5000,
      }),
    } as never);

    const result = await ServiceCareerGroup.revalidateIfStale(
      "group-1",
      stateSave,
    );

    expect(result).toBe(stateSave);
    expect(getDoc).toHaveBeenCalledTimes(1);
  });

  it("revalidateIfStale busca grupo atualizado quando updatedAt remoto mudou", async () => {
    const fcbCareer = career({
      id: "career-fcb",
      clubName: "FC Barcelona",
      updatedAt: 1000,
      clubData: [
        season({ id: "s1", seasonNumber: 1, matches: [], players: [] }),
      ],
    });

    const stateSave = {
      id: "group-1",
      managerName: "Hansi Flick",
      careers: [fcbCareer],
      careerIds: ["career-fcb"],
      createdAt: new Date(),
      updatedAt: 5000,
    };

    vi.mocked(getDoc)
      .mockResolvedValueOnce({
        exists: () => true,
        data: () => ({
          careerIds: ["career-fcb"],
          updatedAt: 9999,
        }),
      } as never)
      .mockResolvedValueOnce({
        exists: () => true,
        data: () => ({
          managerName: "Hansi Flick",
          careerIds: ["career-fcb"],
          createdAt: new Date(),
          updatedAt: 9999,
        }),
      } as never)
      .mockResolvedValueOnce({
        exists: () => true,
        data: () => ({ ...fcbCareer, updatedAt: 9999 }),
      } as never);

    const result = await ServiceCareerGroup.revalidateIfStale(
      "group-1",
      stateSave,
    );

    expect(result).not.toBe(stateSave);
    expect(result?.updatedAt).toBe(9999);
    expect(getDoc).toHaveBeenCalledTimes(3);
  });
});
