// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, cleanup, waitFor } from "@testing-library/react";
import { useSeasonData } from "../common/hooks/Seasons/UseSeasonData";
import { Career } from "../common/interfaces/Career";
import { ClubData } from "../common/interfaces/club/clubData";
import { Players } from "../common/interfaces/playersInfo/players";
import * as useCareerHook from "../common/hooks/Career/UseCareer";

const yamal = { id: "yamal", name: "Lamine Yamal", position: "PD" } as Players;
const pedri = { id: "pedri", name: "Pedri", position: "MC" } as Players;

const makeSeason = (
  id: string,
  players: Players[],
  matches?: ClubData["matches"],
): ClubData =>
  ({
    id,
    seasonNumber: 1,
    players,
    ...(matches !== undefined ? { matches } : {}),
  }) as unknown as ClubData;

const makeCareer = (id: string, clubName: string, seasons: ClubData[]): Career => ({
  id,
  clubName,
  managerName: "Hansi Flick",
  createdAt: new Date("2026-07-01"),
  updatedAt: 1000,
  teamBadge: "barca.png",
  nation: "Espanha",
  colorsTeams: [],
  trophies: [],
  clubData: seasons,
});

describe("useSeasonData - preservação da última temporada hidratada", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("preserva a versão hidratada durante desidratação transitória e substitui após nova hidratação", async () => {
    const initialHydrated = makeSeason("s1", [yamal], []);
    const updatedHydrated = makeSeason("s1", [yamal, pedri], []);
    const unhydrated = makeSeason("s1", []);

    let storeCareers = [makeCareer("c1", "FC Barcelona", [initialHydrated])];
    let hydrationStatus: "hydrated" | "hydrating" | "unhydrated" | "error" =
      "hydrated";
    let resolveHydration: ((s: ClubData) => void) | null = null;

    const ensureSeasonHydrated = vi.fn().mockImplementation(
      () =>
        new Promise<ClubData>((resolve) => {
          resolveHydration = (s) => {
            hydrationStatus = "hydrated";
            storeCareers = [makeCareer("c1", "FC Barcelona", [s])];
            resolve(s);
          };
        }),
    );

    vi.spyOn(useCareerHook, "useCareers").mockImplementation(() => ({
      careers: storeCareers,
      loading: false,
      hydrationByCareer: { c1: { s1: hydrationStatus } },
      ensureSeasonHydrated,
    }));

    const { result, rerender } = renderHook(
      ({ cId, sId }) => useSeasonData(cId, sId),
      { initialProps: { cId: "c1", sId: "s1" } },
    );

    expect(result.current.season?.players).toHaveLength(1);
    expect(result.current.isSeasonHydrated).toBe(true);

    // Snapshot desidratado chega após atualização de career.updatedAt
    hydrationStatus = "unhydrated";
    storeCareers = [makeCareer("c1", "FC Barcelona", [unhydrated])];
    rerender({ cId: "c1", sId: "s1" });

    // Deve continuar expondo a versão hidratada anterior enquanto reidrata
    expect(result.current.season?.players).toHaveLength(1);
    expect(result.current.season?.players[0].id).toBe("yamal");
    expect(result.current.isSeasonHydrated).toBe(true);
    expect(result.current.loading).toBe(false);

    // Reidratação conclui com a nova versão
    await act(async () => {
      resolveHydration?.(updatedHydrated);
    });
    rerender({ cId: "c1", sId: "s1" });

    await waitFor(() => {
      expect(result.current.season?.players).toHaveLength(2);
    });
  });

  it("limpa a referência preservada ao trocar de carreira ou de temporada", () => {
    const s1Hydrated = makeSeason("s1", [yamal], []);
    const s2Unhydrated = makeSeason("s2", []);
    const c2s1Unhydrated = makeSeason("s1", []);

    const careers = [
      makeCareer("c1", "FC Barcelona", [s1Hydrated, s2Unhydrated]),
      makeCareer("c2", "FC Barcelona B", [c2s1Unhydrated]),
    ];

    vi.spyOn(useCareerHook, "useCareers").mockReturnValue({
      careers,
      loading: false,
      hydrationByCareer: {
        c1: { s1: "hydrated", s2: "unhydrated" },
        c2: { s1: "unhydrated" },
      },
      ensureSeasonHydrated: vi.fn().mockImplementation(() => new Promise(() => {})),
    });

    const { result, rerender } = renderHook(
      ({ cId, sId }) => useSeasonData(cId, sId),
      { initialProps: { cId: "c1", sId: "s1" } },
    );

    expect(result.current.season?.players).toHaveLength(1);

    // Troca de temporada (c1: s1 -> s2 não hidratada): não deve vazar s1
    rerender({ cId: "c1", sId: "s2" });
    expect(result.current.season?.id).toBe("s2");
    expect(result.current.season?.players).toHaveLength(0);

    // Volta para c1:s1 hidratada e depois troca de carreira (c1 -> c2)
    rerender({ cId: "c1", sId: "s1" });
    expect(result.current.season?.players).toHaveLength(1);

    rerender({ cId: "c2", sId: "s1" });
    expect(result.current.career?.id).toBe("c2");
    expect(result.current.season?.players).toHaveLength(0);
  });

  it("não preserva dados antigos indefinidamente em caso de erro de hidratação e recupera depois", async () => {
    const initialHydrated = makeSeason("s1", [yamal], []);
    const recoveredHydrated = makeSeason("s1", [yamal, pedri], []);
    const unhydrated = makeSeason("s1", []);

    let storeCareers = [makeCareer("c1", "FC Barcelona", [initialHydrated])];
    let hydrationStatus: "hydrated" | "hydrating" | "unhydrated" | "error" =
      "hydrated";
    let rejectHydration: ((err: Error) => void) | null = null;

    const ensureSeasonHydrated = vi.fn().mockImplementation(
      () =>
        new Promise<ClubData>((_, reject) => {
          rejectHydration = (err) => {
            hydrationStatus = "error";
            reject(err);
          };
        }),
    );

    vi.spyOn(useCareerHook, "useCareers").mockImplementation(() => ({
      careers: storeCareers,
      loading: false,
      hydrationByCareer: { c1: { s1: hydrationStatus } },
      ensureSeasonHydrated,
    }));

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const { result, rerender } = renderHook(
      ({ cId, sId }) => useSeasonData(cId, sId),
      { initialProps: { cId: "c1", sId: "s1" } },
    );

    expect(result.current.season?.players).toHaveLength(1);

    // Desidrata e falha na hidratação
    hydrationStatus = "unhydrated";
    storeCareers = [makeCareer("c1", "FC Barcelona", [unhydrated])];
    rerender({ cId: "c1", sId: "s1" });

    await act(async () => {
      rejectHydration?.(new Error("NETWORK_ERROR"));
    });
    rerender({ cId: "c1", sId: "s1" });

    // Após erro, não deve manter dados antigos presos indefinidamente
    await waitFor(() => {
      expect(result.current.season?.players).toHaveLength(0);
      expect(result.current.isSeasonHydrated).toBe(false);
    });

    // Recuperação posterior quando nova hidratação entrega dados válidos
    hydrationStatus = "hydrated";
    storeCareers = [makeCareer("c1", "FC Barcelona", [recoveredHydrated])];
    rerender({ cId: "c1", sId: "s1" });

    expect(result.current.season?.players).toHaveLength(2);
    expect(result.current.isSeasonHydrated).toBe(true);

    consoleSpy.mockRestore();
  });
});
