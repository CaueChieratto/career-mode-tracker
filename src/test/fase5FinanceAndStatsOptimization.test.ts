// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { getDoc, setDoc } from "firebase/firestore";
import { ServiceFinance } from "../common/services/ServiceFinance";
import * as Reconciliation from "../common/services/ServiceFinance/reconciliation";
import {
  augmentCareerWithMatchStats,
  augmentSeasonWithMatchStats,
  filterSupersededPlayers,
  getAggregatedPlayersForCareer,
} from "../common/stats/helpers/mergeMatchStats";
import { auth } from "./mocks/firebaseClient";
import { career, match, player, season } from "./factories/domain";

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("Fase 5 - ServiceFinance (F-04)", () => {
  beforeEach(() => {
    ServiceFinance.clearMemoryCache();
    localStorage.clear();
    auth.currentUser = { uid: "user-fcb" };
    vi.clearAllMocks();
  });

  afterEach(() => {
    ServiceFinance.clearMemoryCache();
    vi.restoreAllMocks();
  });

  it("deduplica chamadas simultaneas de getReportBySeason e reutiliza cache em memoria", async () => {
    vi.mocked(getDoc).mockResolvedValue({
      exists: () => true,
      data: () => ({
        seasonId: "s1",
        seasonNumber: 1,
        entries: [
          {
            id: "e1",
            type: "revenue",
            category: "Premiação",
            amount: 5_000_000,
            description: "Título LaLiga",
            isAutomatic: false,
            source: "manual",
          },
        ],
      }),
    } as never);

    const [r1, r2] = await Promise.all([
      ServiceFinance.getReportBySeason("fcb-1", "s1", 1),
      ServiceFinance.getReportBySeason("fcb-1", "s1", 1),
    ]);

    expect(getDoc).toHaveBeenCalledTimes(1);
    expect(r1.entries).toHaveLength(1);
    expect(r2.entries).toHaveLength(1);

    const getItemSpy = vi.spyOn(Storage.prototype, "getItem");
    const r3 = await ServiceFinance.getReportBySeason("fcb-1", "s1", 1);
    expect(r3.entries[0].amount).toBe(5_000_000);
    expect(getDoc).toHaveBeenCalledTimes(1);
    expect(getItemSpy).not.toHaveBeenCalled();
  });

  it("getConsolidatedReport limita concorrencia a <= 4, preserva ordem das temporadas e evita dupla reconciliacao", async () => {
    let inFlight = 0;
    let maxInFlight = 0;

    vi.mocked(getDoc).mockImplementation(async (ref: unknown) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 15));
      inFlight -= 1;
      const path = (ref as { path?: string })?.path || "";
      const matchSeason = path.match(/seasons\/(s\d+)\//);
      const sId = matchSeason?.[1] || "s1";
      return {
        exists: () => true,
        data: () => ({
          seasonId: sId,
          seasonNumber: Number(sId.slice(1)),
          entries: [
            {
              id: `entry-${sId}`,
              type: "revenue",
              category: "Bilheteria",
              amount: 100_000,
              description: `Camp Nou ${sId}`,
              isAutomatic: false,
              source: "manual",
            },
          ],
        }),
      } as never;
    });

    const reconcileSpy = vi.spyOn(
      Reconciliation,
      "reconcileSeasonFinancialEntries",
    );

    const seasons = Array.from({ length: 6 }, (_, i) =>
      season({
        id: `s${i + 1}`,
        seasonNumber: i + 1,
        players: [player({ id: `p${i + 1}`, name: "Lamine Yamal" })],
        financialReport: {
          seasonId: `s${i + 1}`,
          seasonNumber: i + 1,
          entries: [],
        },
      }),
    );

    const fcbCareer = career({
      id: "fcb-6",
      clubName: "FC Barcelona",
      clubData: seasons,
    });

    const consolidated = await ServiceFinance.getConsolidatedReport(fcbCareer);

    expect(maxInFlight).toBeLessThanOrEqual(4);
    expect(maxInFlight).toBeGreaterThan(1);
    expect(reconcileSpy).toHaveBeenCalledTimes(6); // exatamente 1x por temporada (sem dupla reconciliacao)
    expect(
      consolidated.entries
        .filter((e) => e.id.startsWith("entry-"))
        .map((e) => e.id),
    ).toEqual([
      "entry-s1",
      "entry-s2",
      "entry-s3",
      "entry-s4",
      "entry-s5",
      "entry-s6",
    ]);
  });

  it("concorrencia e retry: invalidacao durante getReportBySeason pendente impede repopular cache com dado antigo", async () => {
    const staleDeferred = createDeferred<unknown>();
    vi.mocked(setDoc).mockResolvedValue(undefined as never);

    vi.mocked(getDoc)
      .mockReturnValueOnce(staleDeferred.promise as never)
      .mockResolvedValue({
        exists: () => true,
        data: () => ({
          seasonId: "s1",
          seasonNumber: 1,
          entries: [
            {
              id: "to-delete-1",
              type: "revenue",
              category: "Bilheteria",
              amount: 100_000,
              description: "Item removido",
              isAutomatic: false,
              source: "manual",
            },
            {
              id: "fresh-1",
              type: "revenue",
              category: "Bilheteria",
              amount: 900_000,
              description: "Camp Nou Atualizado",
              isAutomatic: false,
              source: "manual",
            },
          ],
        }),
      } as never);

    // 1. Inicia leitura com payload de temporada (fica pendente em getDoc #1)
    const firstPromise = ServiceFinance.getReportBySeason(
      "fcb-race",
      "s1",
      1,
      season({ id: "s1", seasonNumber: 1, players: [] }),
    );

    // 2. Dispara mutacao real (deleteEntry -> notifyFinanceReportUpdated) enquanto #1 ainda esta pendente
    await ServiceFinance.deleteEntry("fcb-race", "s1", "to-delete-1", false);

    // 3. Resolve a primeira requisicao com dado antigo depois da invalidacao
    staleDeferred.resolve({
      exists: () => true,
      data: () => ({
        seasonId: "s1",
        seasonNumber: 1,
        entries: [
          {
            id: "stale-1",
            type: "revenue",
            category: "Bilheteria",
            amount: 10_000,
            description: "Dado Antigo",
            isAutomatic: false,
            source: "manual",
          },
        ],
      }),
    });
    await firstPromise;

    // 4. Nova busca deve retornar "fresh-1" e nunca "stale-1" do reportMemoryCache
    localStorage.clear();
    const freshReport = await ServiceFinance.getReportBySeason(
      "fcb-race",
      "s1",
      1,
    );
    expect(freshReport.entries.map((e) => e.id)).toEqual(["fresh-1"]);
  });

  it("permite retry apos erro em getDoc sem manter Promise falha em inFlightReportRequests", async () => {
    vi.mocked(getDoc)
      .mockRejectedValueOnce(new Error("unavailable"))
      .mockResolvedValueOnce({
        exists: () => true,
        data: () => ({
          seasonId: "s1",
          seasonNumber: 1,
          entries: [
            {
              id: "recovered-1",
              type: "revenue",
              category: "Premiação",
              amount: 3_000_000,
              description: "Copa del Rey",
              isAutomatic: false,
              source: "manual",
            },
          ],
        }),
      } as never);

    // Na 1a chamada, getDoc falha (capturado internamente retornando vazio)
    const first = await ServiceFinance.getReportBySeason("fcb-err", "s1", 1);
    expect(first.entries).toEqual([]);

    // Limpa memoria para forcar nova tentativa se necessario
    ServiceFinance.clearMemoryCache();
    const retried = await ServiceFinance.getReportBySeason("fcb-err", "s1", 1);
    expect(retried.entries.map((e) => e.id)).toEqual(["recovered-1"]);
  });
});

describe("Fase 5 - mergeMatchStats e filterSupersededPlayers (F-05)", () => {
  it("preserva equivalencia exata com playedWithUs, prefixo academy- e absorcao de contratos", () => {
    const pOriginal = player({
      id: "p_pedri_1",
      name: "Pedri González",
      overall: 85,
      sell: true,
      contract: [
        {
          leftClub: "Las Palmas",
          sellValue: "5M",
          dataExit: "01/07/2020",
        } as never,
      ],
    });
    const pRetorno = player({
      id: "p_pedri_2",
      name: "Pedri González",
      overall: 89,
      sell: false,
      playedWithUs: "p_pedri_1",
      contract: [],
    });
    const pAcademy = player({
      id: "academy-lamine",
      name: "Lamine Yamal",
      isAcademy: true,
      academyData: { id: "lamine" } as never,
      overall: 88,
      sell: false,
    });

    const s1 = season({
      id: "s1",
      seasonNumber: 1,
      players: [pOriginal, pRetorno, pAcademy],
      leagues: [{ name: "LaLiga", logo: "/images/leagues/laliga.png" } as never],
      matches: [
        match({
          matchesId: "m1",
          league: "LaLiga",
          status: "FINISHED",
          homeTeam: "FC Barcelona",
          awayTeam: "Real Madrid",
          homeScore: 4,
          awayScore: 0,
          playerStats: [
            {
              playerId: "p_pedri_1",
              goals: 1,
              assists: 2,
              rating: 8.5,
              minutesPlayed: 90,
            } as never,
            {
              playerId: "lamine",
              goals: 2,
              assists: 1,
              rating: 9.2,
              minutesPlayed: 85,
            } as never,
          ],
        }),
      ],
    });

    const aug1 = augmentSeasonWithMatchStats(s1, "FC Barcelona");
    const aug2 = augmentSeasonWithMatchStats(s1, "FC Barcelona");

    // Reutilizacao via WeakMap na mesma referencia
    expect(aug2).toBe(aug1);
    expect(aug1.players.map((p) => p.id)).toEqual([
      "p_pedri_2",
      "academy-lamine",
    ]);

    const pedri = aug1.players.find((p) => p.id === "p_pedri_2")!;
    expect(pedri.contract).toHaveLength(1);
    expect(pedri.statsLeagues[0].stats).toMatchObject({
      games: 1,
      goals: 1,
      assists: 2,
      cleanSheets: 1,
      rating: 8.5,
    });

    const yamal = aug1.players.find((p) => p.id === "academy-lamine")!;
    expect(yamal.statsLeagues[0].stats).toMatchObject({
      games: 1,
      goals: 2,
      assists: 1,
      cleanSheets: 1,
      rating: 9.2,
    });

    // filterSupersededPlayers com matchByIdentity=true
    const filteredIdentity = filterSupersededPlayers(
      [pOriginal, pRetorno, pAcademy],
      { matchByIdentity: true },
    );
    expect(filteredIdentity.map((p) => p.id)).toEqual([
      "p_pedri_2",
      "academy-lamine",
    ]);
  });

  it("processa perfil large (6 temporadas x 50 jogos x 28 atletas) em tempo reduzido e sem recalculo duplicado", () => {
    const players28 = Array.from({ length: 28 }, (_, i) =>
      player({ id: `p-${i}`, name: `Atleta ${i}`, sell: false }),
    );
    const matches50 = Array.from({ length: 50 }, (_, mIdx) =>
      match({
        matchesId: `m-${mIdx}`,
        league: "LaLiga",
        status: "FINISHED",
        homeTeam: "FC Barcelona",
        awayTeam: "Valencia",
        homeScore: 2,
        awayScore: 1,
        playerStats: players28.slice(0, 11).map((p) => ({
          playerId: p.id,
          goals: 0,
          assists: 0,
          rating: 7.5,
          minutesPlayed: 90,
        })) as never,
      }),
    );

    const seasons6 = Array.from({ length: 6 }, (_, sIdx) =>
      season({
        id: `s-${sIdx + 1}`,
        seasonNumber: sIdx + 1,
        players: players28.map((p) => ({ ...p })),
        matches: matches50,
      }),
    );

    const largeCareer = career({
      id: "fcb-large",
      clubName: "FC Barcelona",
      clubData: seasons6,
    });

    const t0 = performance.now();
    const augmented = augmentCareerWithMatchStats(largeCareer);
    const t1 = performance.now();
    const aggregated = getAggregatedPlayersForCareer(largeCareer);

    expect(augmented.clubData).toHaveLength(6);
    expect(aggregated).toHaveLength(28);
    expect(t1 - t0).toBeLessThan(1000);
    // WeakMap hit na segunda chamada
    expect(augmentCareerWithMatchStats(largeCareer)).toBe(augmented);
  });

  it("atualiza resultados no WeakMap quando uma nova referencia de temporada e fornecida", () => {
    const pedri = player({ id: "p-pedri", name: "Pedri González", sell: false });
    const s1 = season({
      id: "s1",
      seasonNumber: 1,
      players: [pedri],
      matches: [
        match({
          matchesId: "m1",
          league: "LaLiga",
          status: "FINISHED",
          homeTeam: "FC Barcelona",
          awayTeam: "Real Betis",
          homeScore: 2,
          awayScore: 0,
          playerStats: [
            {
              playerId: "p-pedri",
              goals: 1,
              assists: 0,
              rating: 8.0,
              minutesPlayed: 90,
            } as never,
          ],
        }),
      ],
    });

    const firstAug = augmentSeasonWithMatchStats(s1, "FC Barcelona");
    expect(firstAug.players[0].statsLeagues[0].stats.games).toBe(1);
    expect(firstAug.players[0].statsLeagues[0].stats.goals).toBe(1);

    // Nova referencia de temporada com mais uma partida
    const s1Updated = {
      ...s1,
      matches: [
        ...(s1.matches || []),
        match({
          matchesId: "m2",
          league: "LaLiga",
          status: "FINISHED",
          homeTeam: "FC Barcelona",
          awayTeam: "Sevilla",
          homeScore: 3,
          awayScore: 1,
          playerStats: [
            {
              playerId: "p-pedri",
              goals: 2,
              assists: 1,
              rating: 9.0,
              minutesPlayed: 90,
            } as never,
          ],
        }),
      ],
    };

    const secondAug = augmentSeasonWithMatchStats(s1Updated, "FC Barcelona");
    expect(secondAug).not.toBe(firstAug);
    expect(secondAug.players[0].statsLeagues[0].stats.games).toBe(2);
    expect(secondAug.players[0].statsLeagues[0].stats.goals).toBe(3);
    expect(secondAug.players[0].statsLeagues[0].stats.assists).toBe(1);
    expect(secondAug.players[0].statsLeagues[0].stats.rating).toBe(8.5);
  });
});
