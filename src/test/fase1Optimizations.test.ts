import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { getDoc } from "firebase/firestore";
import { FootballDataService } from "../common/services/FootballDataService";
import { AcademyService } from "../pages/Academy/layouts/AcademyContent/services/AcademyService";
import type { ClubData } from "../common/interfaces/club/clubData";

vi.mock("../common/services/Firebase", () => ({
  auth: { currentUser: { uid: "test-user-uid" } },
  db: {},
}));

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
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    FootballDataService.clearCache();
    vi.stubEnv("VITE_FOOTBALL_DATA_API_TOKEN", "test-token");
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("executa apenas 1 chamada HTTP para buscas sequenciais e paralelas", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        count: 2,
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
      }),
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const [res1, res2] = await Promise.all([
      FootballDataService.fetchTeamByClubName("FC Barcelona"),
      FootballDataService.fetchTeamByClubName("Atleti"),
    ]);

    const res3 = await FootballDataService.fetchTeamByClubName("Barcelona");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(res1?.name).toBe("FC Barcelona");
    expect(res2?.name).toBe("Club Atlético de Madrid");
    expect(res3?.name).toBe("FC Barcelona");
  });

  it("nao cacheia resposta com erro HTTP 429 permitindo nova tentativa", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          count: 1,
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
      });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const first = await FootballDataService.fetchTeamByClubName("FC Barcelona");
    const second =
      await FootballDataService.fetchTeamByClubName("FC Barcelona");

    expect(first).toBeNull();
    expect(second?.name).toBe("FC Barcelona");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("expira o cache apos o TTL de 30 minutos e refaz a busca HTTP", async () => {
    vi.useFakeTimers();
    try {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          count: 1,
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
      });
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      await FootballDataService.fetchTeamByClubName("FC Barcelona");
      expect(fetchMock).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(30 * 60 * 1000 + 1);

      await FootballDataService.fetchTeamByClubName("FC Barcelona");
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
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
