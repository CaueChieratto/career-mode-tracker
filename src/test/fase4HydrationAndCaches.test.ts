// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { User } from "firebase/auth";
import { onAuthStateChanged } from "firebase/auth";
import { getDocs, onSnapshot, querySnapshot } from "./mocks/firestore";
import { auth } from "./mocks/firebaseClient";
import {
  clearGettersCache,
  getAllCareers,
  hydrateSeasonOnDemand,
  invalidateSeasonCache,
} from "../common/helpers/Getters";
import {
  ensureSeasonHydrated,
  resetCareersStoreForTests,
  useCareers,
} from "../common/hooks/Career/UseCareer";
import { ServiceClubBadges } from "../common/services/ServiceClubBadges";
import { ServiceMatches } from "../common/services/ServiceMatches";
import { PlayersCrudService } from "../common/services/ServicePlayers/PlayersCrudService";
import { ServiceTable } from "../common/services/ServiceTable";
import { AcademyService } from "../pages/Academy/layouts/AcademyContent/services/AcademyService";
import { useAcademyTabData } from "../layout/SectionView/features/ClubTabs/AcademyTab/hooks/useAcademyTabData";
import { career, match, season } from "./factories/domain";

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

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
vi.mock(
  "../pages/Academy/layouts/AcademyContent/services/AcademyService",
  () => ({
    AcademyService: {
      getPlayersAcademy: vi.fn(async () => []),
      getTournamentsAcademy: vi.fn(async () => []),
    },
  }),
);

describe("Fase 4 - Hidratacao sob demanda, ServiceClubBadges e AcademyTab (F-02, F-07, F-08)", () => {
  beforeEach(() => {
    resetCareersStoreForTests();
    clearGettersCache();
    ServiceClubBadges.clearCache();
    auth.currentUser = { uid: "user-fcb" };
    vi.clearAllMocks();
    vi.mocked(ServiceMatches.getMatchesBySeason).mockResolvedValue([]);
    vi.mocked(PlayersCrudService.getPlayersBySeason).mockResolvedValue([]);
    vi.mocked(ServiceTable.getTableBySeason).mockResolvedValue([]);
    vi.mocked(AcademyService.getPlayersAcademy).mockResolvedValue([]);
    vi.mocked(AcademyService.getTournamentsAcademy).mockResolvedValue([]);
  });

  afterEach(() => {
    resetCareersStoreForTests();
    clearGettersCache();
    ServiceClubBadges.clearCache();
  });

  it("F-02: getAllCareers nao hidrata subcolecoes antecipadamente na lista de carreiras", () => {
    const fcbCareer = career({
      id: "fcb-1",
      clubName: "FC Barcelona",
      updatedAt: 1000,
      clubData: [
        season({ id: "s1", seasonNumber: 1 }),
        season({ id: "s2", seasonNumber: 2 }),
      ],
    });
    // Remove arrays pré-populados da factory para simular payload do Firestore
    delete (fcbCareer.clubData[0] as { matches?: unknown }).matches;
    delete (fcbCareer.clubData[0] as { players?: unknown }).players;

    onSnapshot.mockImplementation((_q, cb) => {
      (cb as (snap: unknown) => void)(
        querySnapshot([{ id: fcbCareer.id, data: fcbCareer }]),
      );
      return vi.fn();
    });

    const received: unknown[] = [];
    getAllCareers("user-fcb", (list) => received.push(list));

    expect(received).toHaveLength(1);
    expect(ServiceMatches.getMatchesBySeason).not.toHaveBeenCalled();
    expect(PlayersCrudService.getPlayersBySeason).not.toHaveBeenCalled();
    expect(ServiceTable.getTableBySeason).not.toHaveBeenCalled();
  });

  it("F-02: hydrateSeasonOnDemand deduplica chamadas simultaneas e reutiliza cache granular", async () => {
    const s1 = season({ id: "s1", seasonNumber: 1 });
    delete (s1 as { matches?: unknown }).matches;
    delete (s1 as { players?: unknown }).players;

    const [r1, r2, r3] = await Promise.all([
      hydrateSeasonOnDemand("user-fcb", "fcb-1", s1, { careerUpdatedAt: 1000 }),
      hydrateSeasonOnDemand("user-fcb", "fcb-1", s1, { careerUpdatedAt: 1000 }),
      hydrateSeasonOnDemand("user-fcb", "fcb-1", s1, { careerUpdatedAt: 1000 }),
    ]);

    expect(r1).toBe(r2);
    expect(r2).toBe(r3);
    expect(ServiceMatches.getMatchesBySeason).toHaveBeenCalledTimes(1);
    expect(PlayersCrudService.getPlayersBySeason).toHaveBeenCalledTimes(1);
    expect(ServiceTable.getTableBySeason).toHaveBeenCalledTimes(1);

    // Nova chamada apos cache hit nao refaz leituras
    await hydrateSeasonOnDemand("user-fcb", "fcb-1", s1, {
      careerUpdatedAt: 1000,
    });
    expect(ServiceMatches.getMatchesBySeason).toHaveBeenCalledTimes(1);

    // Invalidacao forca nova leitura
    invalidateSeasonCache("fcb-1", "s1");
    await hydrateSeasonOnDemand("user-fcb", "fcb-1", s1, {
      careerUpdatedAt: 1000,
    });
    expect(ServiceMatches.getMatchesBySeason).toHaveBeenCalledTimes(2);
  });

  it("F-07: ServiceClubBadges deduplica e cacheia getDocs entre resolveClubBadge e resolveClubColors", async () => {
    const fcbCareer = career({
      id: "fcb-1",
      clubName: "FC Barcelona",
      teamBadge: "https://example.com/fcb.png",
      colorsTeams: ["#004d98", "#a50044"],
    });
    getDocs.mockResolvedValue(
      querySnapshot([{ id: fcbCareer.id, data: fcbCareer }]) as never,
    );

    const [badge, colors] = await Promise.all([
      ServiceClubBadges.resolveClubBadge("FC Barcelona"),
      ServiceClubBadges.resolveClubColors("FC Barcelona"),
    ]);

    expect(badge).toBe("https://example.com/fcb.png");
    expect(colors).toEqual(["#004d98", "#a50044"]);
    expect(getDocs).toHaveBeenCalledTimes(1);

    ServiceClubBadges.invalidateUserCache("user-fcb");
    await ServiceClubBadges.resolveClubBadge("FC Barcelona");
    expect(getDocs).toHaveBeenCalledTimes(2);
  });

  it("F-08: useAcademyTabData reutiliza academyPlayers e players hidratados sem re-buscar", async () => {
    const fcbSeason = season({
      id: "s1",
      seasonNumber: 1,
      players: [],
      academyPlayers: [
        {
          id: "a1",
          name: "Lamine Yamal",
          nation: "Espanha",
          overall: 80,
          position: "PD",
          sector: "Ataque",
          status: "promoted",
          arrivalDate: "01/07/2024",
          evolutionHistory: [],
        } as never,
      ],
    });
    const fcbCareer = career({
      id: "fcb-1",
      clubName: "FC Barcelona",
      clubData: [fcbSeason],
    });

    const { result } = renderHook(() =>
      useAcademyTabData({
        career: fcbCareer,
        season: fcbSeason,
        isGeral: false,
        isActive: true,
      }),
    );

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(AcademyService.getPlayersAcademy).not.toHaveBeenCalled();
    expect(PlayersCrudService.getPlayersBySeason).not.toHaveBeenCalled();
    expect(AcademyService.getTournamentsAcademy).toHaveBeenCalledTimes(1);
    expect(result.current.allAcademyPlayers).toHaveLength(1);
  });

  it("F-02: falha em ensureSeasonHydrated marca erro, encerra estado e permite retry bem-sucedido", async () => {
    const fcbCareer = career({
      id: "fcb-1",
      clubName: "FC Barcelona",
      updatedAt: 1000,
      clubData: [season({ id: "s1", seasonNumber: 1 })],
    });
    delete (fcbCareer.clubData[0] as { matches?: unknown }).matches;
    delete (fcbCareer.clubData[0] as { players?: unknown }).players;

    let authCb: ((u: User | null) => void) | null = null;
    vi.mocked(onAuthStateChanged).mockImplementation((_auth, cb) => {
      authCb = cb as (u: User | null) => void;
      return vi.fn();
    });
    onSnapshot.mockImplementation((_q, cb) => {
      (cb as (snap: unknown) => void)(
        querySnapshot([{ id: fcbCareer.id, data: fcbCareer }]),
      );
      return vi.fn();
    });

    const { result, unmount } = renderHook(() => useCareers());
    act(() => {
      authCb?.({ uid: "user-fcb" } as unknown as User);
    });
    await waitFor(() => expect(result.current.loading).toBe(false));

    vi.mocked(ServiceMatches.getMatchesBySeason).mockRejectedValueOnce(
      new Error("network-error"),
    );

    await expect(ensureSeasonHydrated("fcb-1", "s1")).rejects.toThrow(
      "network-error",
    );
    await waitFor(() => {
      expect(result.current.hydrationByCareer?.["fcb-1"]?.["s1"]).toBe("error");
      expect(result.current.error?.message).toBe("network-error");
    });

    // Retry bem-sucedido
    vi.mocked(ServiceMatches.getMatchesBySeason).mockResolvedValueOnce([
      match({ matchesId: "m-retry" }),
    ]);
    const recovered = await ensureSeasonHydrated("fcb-1", "s1");
    expect(recovered?.matches).toHaveLength(1);
    await waitFor(() => {
      expect(result.current.hydrationByCareer?.["fcb-1"]?.["s1"]).toBe(
        "hydrated",
      );
    });

    unmount();
  });

  it("F-07 (concorrencia): invalidacao durante getDocs em andamento impede repopular cache com dado antigo", async () => {
    const staleDeferred = createDeferred<unknown>();
    const staleCareer = career({
      id: "fcb-1",
      clubName: "FC Barcelona",
      teamBadge: "https://stale.example/fcb.png",
    });
    const freshCareer = career({
      id: "fcb-1",
      clubName: "FC Barcelona",
      teamBadge: "https://fresh.example/fcb.png",
    });

    getDocs
      .mockReturnValueOnce(staleDeferred.promise as never)
      .mockResolvedValueOnce(
        querySnapshot([{ id: freshCareer.id, data: freshCareer }]) as never,
      );

    // 1. Dispara busca inicial que fica pendente
    const firstPromise = ServiceClubBadges.resolveClubBadge("FC Barcelona");

    // 2. Invalida enquanto a requisicao ainda esta em andamento
    ServiceClubBadges.invalidateUserCache("user-fcb");

    // 3. Resolve a requisicao antiga depois da invalidacao
    staleDeferred.resolve(
      querySnapshot([{ id: staleCareer.id, data: staleCareer }]),
    );
    const firstBadge = await firstPromise;
    expect(firstBadge).toBe("https://stale.example/fcb.png");

    // 4. Proxima chamada NAO deve usar o dado antigo do cache e deve buscar o novo
    const secondBadge = await ServiceClubBadges.resolveClubBadge("FC Barcelona");
    expect(secondBadge).toBe("https://fresh.example/fcb.png");
    expect(getDocs).toHaveBeenCalledTimes(2);
  });

  it("F-02 (concorrencia): invalidacao durante hydrateSeasonOnDemand em andamento impede repopular cache com dado antigo", async () => {
    const s1 = season({ id: "s1", seasonNumber: 1 });
    delete (s1 as { matches?: unknown }).matches;
    delete (s1 as { players?: unknown }).players;

    const staleMatchesDeferred = createDeferred<ReturnType<typeof match>[]>();
    vi.mocked(ServiceMatches.getMatchesBySeason)
      .mockReturnValueOnce(staleMatchesDeferred.promise)
      .mockResolvedValueOnce([match({ matchesId: "m-fresh" })]);

    // 1. Inicia hidratacao que fica pendente
    const firstHydration = hydrateSeasonOnDemand("user-fcb", "fcb-1", s1, {
      careerUpdatedAt: 1000,
    });

    // 2. Invalida enquanto a hidratacao ainda esta em andamento
    invalidateSeasonCache("fcb-1", "s1");

    // 3. Resolve a hidratacao antiga com dado obsoleto
    staleMatchesDeferred.resolve([match({ matchesId: "m-stale" })]);
    const staleResult = await firstHydration;
    expect(staleResult.matches?.[0]?.matchesId).toBe("m-stale");

    // 4. Proxima hidratacao NAO deve ler o dado obsoleto do cache
    const freshResult = await hydrateSeasonOnDemand("user-fcb", "fcb-1", s1, {
      careerUpdatedAt: 1000,
    });
    expect(freshResult.matches?.[0]?.matchesId).toBe("m-fresh");
    expect(ServiceMatches.getMatchesBySeason).toHaveBeenCalledTimes(2);
  });
});
