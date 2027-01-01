import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { getDoc } from "firebase/firestore";
import { invokeVercelApi } from "../common/services/VercelApiClient";
import { FootballDataService } from "../common/services/FootballDataService";
import { AcademyService } from "../pages/Academy/layouts/AcademyContent/services/AcademyService";
import type { ClubData } from "../common/interfaces/club/clubData";

vi.mock("../common/services/Firebase", () => ({
  auth: {
    currentUser: {
      uid: "test-user-uid",
      getIdToken: async () => "test-id-token",
    },
  },
  db: {},
  getFirebaseAppCheckToken: async () => null,
}));

vi.mock("../common/services/VercelApiClient", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../common/services/VercelApiClient")>();
  return {
    ...actual,
    invokeVercelApi: vi.fn(),
  };
});

vi.mock("firebase/firestore", async () => {
  const actual =
    await vi.importActual<typeof import("firebase/firestore")>(
      "firebase/firestore",
    );
  return {
    ...actual,
    collection: vi.fn((_db, path: string) => ({ path })),
    doc: vi.fn((_db, path: string, id?: string) => ({
      path: id ? `${path}/${id}` : path,
    })),
    getDoc: vi.fn(),
  };
});

describe("Fase 1 - FootballDataService cache e deduplicacao (F-10)", () => {
  beforeEach(() => {
    FootballDataService.clearCache();
    vi.mocked(invokeVercelApi).mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("executa apenas 1 chamada da API para buscas sequenciais e paralelas", async () => {
    const apiSpy = vi.mocked(invokeVercelApi).mockResolvedValue({
      teams: [
        {
          id: 81,
          name: "FC Barcelona",
          shortName: "Barça",
          tla: "FCB",
          crest: "https://example.com/fcb.png",
        },
        {
          id: 78,
          name: "Club Atlético de Madrid",
          shortName: "Atleti",
          tla: "ATM",
          crest: "https://example.com/atm.png",
        },
      ],
    });

    const [res1, res2] = await Promise.all([
      FootballDataService.fetchTeamByClubName("FC Barcelona"),
      FootballDataService.fetchTeamByClubName("Atleti"),
    ]);

    const res3 = await FootballDataService.fetchTeamByClubName("Barcelona");

    expect(apiSpy).toHaveBeenCalledTimes(1);
    expect(res1?.name).toBe("FC Barcelona");
    expect(res2?.name).toBe("Club Atlético de Madrid");
    expect(res3?.name).toBe("FC Barcelona");
  });

  it("nao cacheia resposta com erro resource-exhausted permitindo nova tentativa", async () => {
    const apiSpy = vi
      .mocked(invokeVercelApi)
      .mockRejectedValueOnce({
        code: "resource-exhausted",
        message: "Limite atingido",
      })
      .mockResolvedValueOnce({
        teams: [
          {
            id: 81,
            name: "FC Barcelona",
            shortName: "Barça",
            tla: "FCB",
            crest: "https://example.com/fcb.png",
          },
        ],
      });

    const first = await FootballDataService.fetchTeamByClubName("FC Barcelona");
    const second =
      await FootballDataService.fetchTeamByClubName("FC Barcelona");

    expect(first).toBeNull();
    expect(second?.name).toBe("FC Barcelona");
    expect(apiSpy).toHaveBeenCalledTimes(2);
  });

  it("nao persiste resposta vazia ou invalida no cache", async () => {
    const apiSpy = vi
      .mocked(invokeVercelApi)
      .mockResolvedValueOnce({ teams: [] })
      .mockResolvedValueOnce({
        teams: [
          {
            id: 81,
            name: "FC Barcelona",
            shortName: "Barça",
            tla: "FCB",
            crest: "https://example.com/fcb.png",
          },
        ],
      });

    const first = await FootballDataService.fetchTeamByClubName("FC Barcelona");
    const second =
      await FootballDataService.fetchTeamByClubName("FC Barcelona");

    expect(first).toBeNull();
    expect(second?.name).toBe("FC Barcelona");
    expect(apiSpy).toHaveBeenCalledTimes(2);
  });

  it("expira o cache apos o TTL de 30 minutos e refaz a busca via API", async () => {
    vi.useFakeTimers();
    try {
      const apiSpy = vi.mocked(invokeVercelApi).mockResolvedValue({
        teams: [
          {
            id: 81,
            name: "FC Barcelona",
            shortName: "Barça",
            tla: "FCB",
            crest: "https://example.com/fcb.png",
          },
        ],
      });

      await FootballDataService.fetchTeamByClubName("FC Barcelona");
      expect(apiSpy).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(30 * 60 * 1000 + 1);

      await FootballDataService.fetchTeamByClubName("FC Barcelona");
      expect(apiSpy).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reutiliza cache valido de sessionStorage sem chamar a callable", async () => {
    const store = new Map<string, string>();
    store.set(
      "football_data_teams_cache_v1",
      JSON.stringify({
        timestamp: Date.now(),
        teams: [
          {
            id: 81,
            name: "FC Barcelona",
            shortName: "Barça",
            tla: "FCB",
            crest: "https://example.com/fcb.png",
          },
        ],
      }),
    );
    vi.stubGlobal("sessionStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    });

    const apiSpy = vi.mocked(invokeVercelApi);

    const res = await FootballDataService.fetchTeamByClubName("FC Barcelona");
    expect(res?.name).toBe("FC Barcelona");
    expect(apiSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

describe("Fase 1 - AcademyService.getPlayerAnnotationsAcrossSeasons (F-12)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("retorna anotacao da memoria sem consultar Firestore quando clubData esta hidratado", async () => {
    const clubData = [
      {
        id: "season-1",
        seasonNumber: 1,
        academyPlayers: [
          {
            id: "lamine-yamal",
            name: "Lamine Yamal",
            annotations: "Promovido de La Masia",
          },
        ],
      },
      {
        id: "season-2",
        seasonNumber: 2,
        academyPlayers: [
          {
            id: "lamine-yamal",
            name: "Lamine Yamal",
            annotations: "Segunda temporada",
          },
        ],
      },
    ] as unknown as ClubData[];

    const notes = await AcademyService.getPlayerAnnotationsAcrossSeasons(
      "career-fcb",
      ["season-1", "season-2"],
      "lamine-yamal",
      clubData,
    );

    expect(notes).toBe("Promovido de La Masia");
    expect(getDoc).not.toHaveBeenCalled();
  });

  it("para no primeiro getDoc com anotacoes no Firestore sem ler temporadas seguintes", async () => {
    vi.mocked(getDoc).mockResolvedValueOnce({
      exists: () => true,
      data: () => ({ annotations: "Destaque de La Masia" }),
    } as never);

    const notes = await AcademyService.getPlayerAnnotationsAcrossSeasons(
      "career-fcb",
      ["season-1", "season-2", "season-3"],
      "pedri",
    );

    expect(notes).toBe("Destaque de La Masia");
    expect(getDoc).toHaveBeenCalledTimes(1);
  });
});
