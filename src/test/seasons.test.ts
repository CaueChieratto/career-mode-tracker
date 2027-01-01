import { beforeEach, describe, expect, it, vi } from "vitest";
import { ServiceSeasons } from "../common/services/ServiceSeasons";
import { getCareerById } from "../common/helpers/Getters";
import { updateCareerFirestore } from "../common/helpers/Setters";
import { auth } from "./mocks/firebaseClient";
import {
  arrayUnion,
  deleteDoc,
  getDoc,
  getDocs,
  getDocsFromServer,
  querySnapshot,
  runTransaction,
  writeBatch,
} from "./mocks/firestore";
import {
  academyPlayer,
  career,
  deepFreeze,
  player,
  season,
} from "./factories/domain";
import { loanPlayer, rosterScenarios } from "./fixtures/scenarios";

vi.mock("../common/helpers/Getters", () => ({
  getCareerById: vi.fn(),
  updateCachedCareer: vi.fn(),
  hydrateSeasonOnDemand: vi.fn(async (_uid, _careerId, s) => s),
  invalidateSeasonCache: vi.fn(),
}));
vi.mock("../common/helpers/Setters", () => ({
  updateCareerFirestore: vi.fn(),
}));

const batchSet = vi.fn<(...args: unknown[]) => void>();
const batchUpdate = vi.fn<(...args: unknown[]) => void>();
const batchDelete = vi.fn<(...args: unknown[]) => void>();
const commit = vi.fn<() => Promise<void>>();

beforeEach(() => {
  auth.currentUser = { uid: "test-user" };
  batchSet.mockReset();
  batchUpdate.mockReset();
  batchDelete.mockReset();
  commit.mockReset().mockResolvedValue(undefined);
  writeBatch.mockReset().mockReturnValue({
    set: batchSet,
    update: batchUpdate,
    delete: batchDelete,
    commit,
  } as never);
  arrayUnion.mockClear();
  getDoc.mockReset();
  getDocs.mockReset();
  runTransaction.mockReset();
  getDocsFromServer.mockReset().mockResolvedValue(querySnapshot([]));
  deleteDoc.mockReset().mockResolvedValue(undefined);
  vi.mocked(getCareerById).mockReset();
  vi.mocked(updateCareerFirestore).mockReset().mockResolvedValue(undefined);
});

describe("criação write-only de temporada", () => {
  it("cria a primeira temporada com ID determinístico e zero reads", async () => {
    await ServiceSeasons.addSeason(career());

    expect(batchSet).not.toHaveBeenCalled();
    expect(arrayUnion).toHaveBeenCalledWith({
      id: "season-1",
      seasonNumber: 1,
      players: [],
      leagues: [],
    });
    expect(batchUpdate).toHaveBeenCalledWith(
      { path: "users/test-user/careers/c1" },
      {
        clubData: {
          __op: "arrayUnion",
          elements: [
            {
              id: "season-1",
              seasonNumber: 1,
              players: [],
              leagues: [],
            },
          ],
        },
        updatedAt: expect.any(Number),
      },
    );
    expect(commit).toHaveBeenCalledOnce();
    expect(getDoc).not.toHaveBeenCalled();
    expect(getDocs).not.toHaveBeenCalled();
    expect(runTransaction).not.toHaveBeenCalled();
  });

  it("usa o menor número livre e copia apenas a temporada anterior", async () => {
    const input = career({
      clubData: [
        season({ players: [player()] }),
        season({ id: "s3", seasonNumber: 3 }),
      ],
    });
    await ServiceSeasons.addSeason(input);

    expect(arrayUnion).toHaveBeenCalledWith(
      expect.objectContaining({ id: "season-2", seasonNumber: 2 }),
    );
    expect(batchSet).toHaveBeenCalledTimes(1);
  });

  it("transporta elenco elegível e só atletas ativos da base", async () => {
    const players = rosterScenarios().filter((entry) => entry.id !== "loan");
    players[0] = player({ age: 20, contractTime: 0, buy: true, ballonDor: 2 });
    const incomingIdx = players.findIndex((p) => p.id === "incoming");
    if (incomingIdx >= 0) {
      players[incomingIdx] = {
        ...players[incomingIdx],
        contract: [
          {
            ...players[incomingIdx].contract[0],
            dataArrival: new Date(2024, 0, 15),
          },
        ],
      };
    }
    const input = deepFreeze(
      career({
        clubData: [
          season({
            players,
            academyPlayers: [
              academyPlayer(),
              academyPlayer({ id: "a2", status: "promoted" }),
              academyPlayer({ id: "a3", status: "released" }),
            ],
          }),
        ],
      }),
    );

    await ServiceSeasons.addSeason(input);
    const writes = batchSet.mock.calls.map((call) => call[1]);
    expect(writes).toHaveLength(4);
    expect(writes[0]).toMatchObject({
      id: "p1",
      age: 21,
      contractTime: 0,
      buy: false,
      ballonDor: 0,
      statsLeagues: [],
    });
    expect(writes[1]).toMatchObject({
      id: "incoming",
      sell: true,
      incomingLoan: false,
      loan: false,
      contract: [
        expect.objectContaining({
          leftClub: "Origem",
          dataExit: expect.any(Date),
        }),
      ],
    });
    expect(writes[2]).toMatchObject({ id: "promoted", isAcademy: true });
    expect(writes[3]).toMatchObject({ id: "a1", evolutionHistory: [] });
  });

  it("incomingLoan com loanDuration > 1 continua no clube e tem loanDuration decrementado", async () => {
    const startOfSeasonLoan = loanPlayer(true, 2);
    startOfSeasonLoan.contract[0].dataArrival = new Date(2024, 0, 15);
    const input = deepFreeze(
      career({
        clubData: [
          season({
            players: [startOfSeasonLoan],
          }),
        ],
      }),
    );
    const before = structuredClone(input);

    await ServiceSeasons.addSeason(input);
    const transported = batchSet.mock.calls[0][1] as ReturnType<
      typeof player
    >;
    expect(transported.incomingLoan).toBe(true);
    expect(transported.sell).toBe(false);
    expect(transported.contract).toHaveLength(1);
    expect(transported.contract[0].loanDuration).toBe(1);
    expect(input).toEqual(before);
  });

  it("incomingLoan com 1.6 (1 ano e 6 meses) continua no clube na 1ª virada e passa para 0.6", async () => {
    const loanPlayer16 = loanPlayer(true, 1.6);
    loanPlayer16.contractTime = 1.6;

    const input = deepFreeze(
      career({
        clubData: [
          season({
            players: [loanPlayer16],
          }),
        ],
      }),
    );

    await ServiceSeasons.addSeason(input);
    const transported = batchSet.mock.calls[0][1] as ReturnType<
      typeof player
    >;
    expect(transported.incomingLoan).toBe(true);
    expect(transported.sell).toBe(false);
    expect(transported.contract[0].loanDuration).toBe(0.6);
    expect(transported.contractTime).toBe(0.6);
  });

  it("incomingLoan com 0.6 (6 meses) encerra empréstimo na virada de temporada", async () => {
    const loanPlayer06 = loanPlayer(true, 0.6);
    loanPlayer06.contractTime = 0.6;

    const input = deepFreeze(
      career({
        clubData: [
          season({
            players: [loanPlayer06],
          }),
        ],
      }),
    );

    await ServiceSeasons.addSeason(input);
    const transported = batchSet.mock.calls[0][1] as ReturnType<
      typeof player
    >;
    expect(transported.incomingLoan).toBe(false);
    expect(transported.sell).toBe(true);
    expect(transported.loan).toBe(false);
  });

  it.each([
    ["Inglaterra", 6],
    ["Brasil", 0],
    ["País desconhecido", 0],
  ])(
    "preserva o calendário de %s ao devolver atleta emprestado",
    async (nation, expectedMonth) => {
      const input = deepFreeze(
        career({
          nation,
          clubData: [season({ players: [loanPlayer()] })],
        }),
      );
      const before = structuredClone(input);

      await ServiceSeasons.addSeason(input);
      const transported = batchSet.mock.calls[0][1] as ReturnType<
        typeof player
      >;
      expect(transported.loan).toBe(false);
      expect(transported.contract).toHaveLength(3);
      expect(transported.contract[1].dataArrival?.getMonth()).toBe(
        expectedMonth,
      );
      expect(input).toEqual(before);
    },
  );

  it.each([
    ["Inglaterra", 6],
    ["Brasil", 0],
    ["País desconhecido", 0],
  ])(
    "preserva o calendário de %s ao registrar saída de incomingLoan",
    async (nation, expectedMonth) => {
      const startOfSeasonLoan = loanPlayer(true, 1);
      if (nation !== "Inglaterra") {
        startOfSeasonLoan.contract[0].dataArrival = new Date(2024, 0, 15);
      }
      const input = deepFreeze(
        career({
          nation,
          clubData: [season({ players: [startOfSeasonLoan] })],
        }),
      );
      const before = structuredClone(input);

      await ServiceSeasons.addSeason(input);
      const transported = batchSet.mock.calls[0][1] as ReturnType<
        typeof player
      >;
      expect(transported.sell).toBe(true);
      expect(transported.incomingLoan).toBe(false);
      expect(transported.loan).toBe(false);
      expect(transported.contract).toHaveLength(1);
      const exitDate = transported.contract[0].dataExit;
      expect(exitDate).toBeInstanceOf(Date);
      expect(exitDate?.getMonth()).toBe(expectedMonth);
      expect(exitDate?.getDate()).toBe(1);
      expect(input).toEqual(before);
    },
  );

  it("jogador real com loan: false e incomingLoan: true registra saída corretamente", async () => {
    const realIncomingPlayer = player({
      id: "real-incoming",
      loan: false,
      incomingLoan: true,
      contract: [
        {
          buyValue: 0,
          sellValue: 0,
          fromClub: "Barcelona",
          leftClub: "",
          dataArrival: new Date("2024-07-01T00:00:00Z"),
          dataExit: null,
          loanDuration: 1,
          isLoan: true,
        },
      ],
    });
    const input = deepFreeze(
      career({
        nation: "Inglaterra",
        clubData: [season({ players: [realIncomingPlayer] })],
      }),
    );
    const before = structuredClone(input);

    await ServiceSeasons.addSeason(input);
    const transported = batchSet.mock.calls[0][1] as ReturnType<
      typeof player
    >;
    expect(transported.sell).toBe(true);
    expect(transported.incomingLoan).toBe(false);
    expect(transported.loan).toBe(false);
    expect(transported.contract[0].leftClub).toBe("Barcelona");
    expect(transported.contract[0].dataExit?.getMonth()).toBe(6);
    expect(transported.contract[0].dataExit?.getDate()).toBe(1);
    expect(input).toEqual(before);
  });

  it("duas chamadas do mesmo snapshot usam os mesmos paths e metadados", async () => {
    const input = deepFreeze(
      career({ clubData: [season({ players: [player()] })] }),
    );
    await Promise.all([
      ServiceSeasons.addSeason(input),
      ServiceSeasons.addSeason(input),
    ]);

    expect(batchSet.mock.calls[0]).toEqual(batchSet.mock.calls[1]);
    expect(arrayUnion.mock.calls[0]).toEqual(arrayUnion.mock.calls[1]);
    expect(commit).toHaveBeenCalledTimes(2);
  });

  it("não duplica temporadas ao notificar atualizações de carreira mesmo se a nova temporada já estiver no estado", async () => {
    const useCareerModule = await import("../common/hooks/Career/UseCareer");
    let capturedUpdater: ((prev: ReturnType<typeof career>[]) => ReturnType<typeof career>[]) | undefined;
    const notifySpy = vi
      .spyOn(useCareerModule, "notifyCareersUpdated")
      .mockImplementation((updater) => {
        capturedUpdater = updater as typeof capturedUpdater;
      });

    const input = career({
      id: "c1",
      clubData: [season({ id: "season-1", seasonNumber: 1 })],
    });

    await ServiceSeasons.addSeason(input);

    expect(capturedUpdater).toBeDefined();

    // Cenário: O snapshot do Firestore já emitiu season-2 para o estado local
    const newSeasonData = season({
      id: "season-2",
      seasonNumber: 2,
      players: [],
      leagues: [],
    });
    const stateAlreadyWithSeason2 = [
      career({
        id: "c1",
        clubData: [season({ id: "season-1", seasonNumber: 1 }), newSeasonData],
      }),
    ];

    const result = capturedUpdater!(stateAlreadyWithSeason2);
    expect(result[0].clubData).toHaveLength(2);
    expect(
      result[0].clubData.filter((s) => s.id === "season-2" || s.seasonNumber === 2),
    ).toHaveLength(1);

    notifySpy.mockRestore();
  });

  it("falha do commit não publica estado local nem escrita separada", async () => {
    const input = deepFreeze(
      career({ clubData: [season({ players: [player()] })] }),
    );
    vi.spyOn(console, "error").mockImplementation(() => {});
    commit.mockRejectedValueOnce(new Error("commit-failed"));

    await expect(ServiceSeasons.addSeason(input)).rejects.toThrow(
      "commit-failed",
    );
    expect(input.clubData).toHaveLength(1);
    expect(updateCareerFirestore).not.toHaveBeenCalled();
  });

  it("recusa lote acima de 500 writes antes de criar o batch", async () => {
    const players = Array.from({ length: 500 }, (_, index) =>
      player({ id: `p${index}` }),
    );
    await expect(
      ServiceSeasons.addSeason(
        career({ clubData: [season({ players })] }),
      ),
    ).rejects.toThrow("limite de 500 escritas");
    expect(writeBatch).not.toHaveBeenCalled();
  });

  it("sem autenticação não inicia read nem write", async () => {
    auth.currentUser = null;
    await expect(ServiceSeasons.addSeason(career())).rejects.toThrow(
      "Usuário não autenticado",
    );
    expect(writeBatch).not.toHaveBeenCalled();
    expect(getDoc).not.toHaveBeenCalled();
    expect(getDocs).not.toHaveBeenCalled();
  });

  it("não cria temporada de carreira com base sem snapshot carregado", async () => {
    const input = career({
      academy: { name: "Academia", nickname: "Base", tournament: "" },
      clubData: [season()],
    });
    await expect(ServiceSeasons.addSeason(input)).rejects.toThrow(
      "Jogadores da base não foram carregados",
    );
    expect(writeBatch).not.toHaveBeenCalled();
  });
});

describe("regressão de exclusão de temporada", () => {
  it("remove subcoleções e playerStats antes da partida", async () => {
    vi.mocked(getCareerById).mockImplementation(async (_uid, _id, callback) => {
      const input = career({ clubData: [season()] });
      callback?.(input.clubData);
      return input;
    });
    getDocsFromServer.mockImplementation(async (ref) => {
      const path = (ref as { path: string }).path;
      return querySnapshot([{ id: `${path}/child`, data: {} }]);
    });

    await ServiceSeasons.deleteSeason("c1", "s1");
    expect(batchDelete).toHaveBeenCalledTimes(8);
    expect(deleteDoc).toHaveBeenCalledTimes(1);
    expect(updateCareerFirestore).toHaveBeenCalledWith("test-user", "c1", {
      clubData: [],
      trophies: [],
      updatedAt: expect.any(Number),
    });
  });

  it("remove temporada dos troféus correspondentes ao deletar temporada mantendo outras temporadas", async () => {
    const barcaCareer = career({
      clubName: "FC Barcelona",
      managerName: "Hansi Flick",
      nation: "Espanha",
      createdAt: new Date("2023-08-01T00:00:00Z"),
      clubData: [
        season({ id: "s1", seasonNumber: 1 }),
        season({ id: "s2", seasonNumber: 2 }),
      ],
      trophies: [
        {
          leagueName: "La Liga",
          leagueImage: "laliga.png",
          seasons: ["23/24", "24/25"],
        },
      ],
    });

    vi.mocked(getCareerById).mockImplementation(async (_uid, _id, callback) => {
      callback?.(barcaCareer.clubData);
      return barcaCareer;
    });

    await ServiceSeasons.deleteSeason("c1", "s1");

    expect(updateCareerFirestore).toHaveBeenCalledWith("test-user", "c1", {
      clubData: expect.any(Array),
      trophies: [
        {
          leagueName: "La Liga",
          leagueImage: "laliga.png",
          seasons: ["24/25"],
        },
      ],
      updatedAt: expect.any(Number),
    });
  });

  it("remove o troféu por completo se a temporada deletada era sua única conquista", async () => {
    const barcaCareer = career({
      clubName: "FC Barcelona",
      managerName: "Hansi Flick",
      nation: "Espanha",
      createdAt: new Date("2023-08-01T00:00:00Z"),
      clubData: [season({ id: "s1", seasonNumber: 1 })],
      trophies: [
        {
          leagueName: "UEFA Champions League",
          leagueImage: "ucl.png",
          seasons: ["23/24"],
        },
      ],
    });

    vi.mocked(getCareerById).mockImplementation(async (_uid, _id, callback) => {
      callback?.(barcaCareer.clubData);
      return barcaCareer;
    });

    await ServiceSeasons.deleteSeason("c1", "s1");

    expect(updateCareerFirestore).toHaveBeenCalledWith("test-user", "c1", {
      clubData: [],
      trophies: [],
      updatedAt: expect.any(Number),
    });
  });

  it("falha de leitura impede exclusão parcial", async () => {
    vi.mocked(getCareerById).mockImplementation(async (_uid, _id, callback) => {
      const input = career({ clubData: [season()] });
      callback?.(input.clubData);
      return input;
    });
    getDocsFromServer.mockRejectedValue(new Error("offline"));

    await expect(ServiceSeasons.deleteSeason("c1", "s1")).rejects.toThrow(
      "offline",
    );
    expect(deleteDoc).not.toHaveBeenCalled();
    expect(batchDelete).not.toHaveBeenCalled();
    expect(updateCareerFirestore).not.toHaveBeenCalled();
  });
});
