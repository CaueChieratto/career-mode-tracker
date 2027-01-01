// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from "vitest";
import { ServiceFinance } from "../common/services/ServiceFinance";
import { clearSessionCaches } from "../common/services/Auth/sessionCleanup";
import { buildNextSeasonPlayers } from "../common/services/ServiceSeasons/helpers/buildNextSeasonPlayers";
import { reconcileSeasonFinancialEntries } from "../common/services/ServiceFinance/reconciliation";
import { auth } from "./mocks/firebaseClient";
import * as firestoreMocks from "./mocks/firestore";
import { career, player, season } from "./factories/domain";

describe("Auditoria D21/D22 — Isolamento de Cache e Integridade Financeira", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    ServiceFinance.clearCache();
    auth.currentUser = { uid: "uid-a" };
    vi.clearAllMocks();
    firestoreMocks.getDoc.mockResolvedValue(
      firestoreMocks.documentSnapshot("report", {}, false),
    );
    firestoreMocks.setDoc.mockResolvedValue(undefined);
  });

  it("clearSessionCaches limpa reportMemoryCache, hydratedReportsSession e deletedEntryIdsByReport sem vazar dados entre sessões", async () => {
    const careerId = "c_barca";
    const seasonId = "s_2026";
    const storageKey = `finance_report_${careerId}_${seasonId}`;

    // Sessão 1: grava e lê relatório em memória
    localStorage.setItem(
      storageKey,
      JSON.stringify({
        seasonId,
        seasonNumber: 1,
        entries: [
          {
            id: "entry_user_a",
            type: "revenue",
            category: "Patrocínio",
            amount: 5000000,
            source: "manual",
            isAutomatic: false,
          },
        ],
      }),
    );

    const sessionAReport = await ServiceFinance.getReportBySeason(
      careerId,
      seasonId,
    );
    expect(sessionAReport.entries.map((e) => e.id)).toEqual(["entry_user_a"]);

    // Exclui o lançamento na sessão A (marca em deletedEntryIdsByReport)
    await ServiceFinance.deleteEntry(careerId, seasonId, "entry_user_a");

    // Logout / troca de usuário
    clearSessionCaches();
    localStorage.clear();

    // Sessão 2: novo relatório com mesmo ID que fora excluído na Sessão A
    localStorage.setItem(
      storageKey,
      JSON.stringify({
        seasonId,
        seasonNumber: 1,
        entries: [
          {
            id: "entry_user_a",
            type: "revenue",
            category: "Bilheteria",
            amount: 2000000,
            source: "manual",
            isAutomatic: false,
          },
        ],
      }),
    );

    const sessionBReport = await ServiceFinance.getReportBySeason(
      careerId,
      seasonId,
    );
    expect(sessionBReport.entries).toHaveLength(1);
    expect(sessionBReport.entries[0].category).toBe("Bilheteria");
    expect(sessionBReport.entries[0].amount).toBe(2000000);
  });

  it("isola cache em memória por UID mesmo sem limpar localStorage e propaga atualização/exclusão no relatório", async () => {
    const careerId = "shared_career_id";
    const seasonId = "s_1";
    const storageKey = `finance_report_${careerId}_${seasonId}`;

    // Usuário A cria relatório em memória
    auth.currentUser = { uid: "uid-user-a" };
    localStorage.setItem(
      storageKey,
      JSON.stringify({
        seasonId,
        seasonNumber: 1,
        entries: [
          {
            id: "manual_1",
            type: "revenue",
            category: "Premiação A",
            amount: 1000000,
            source: "manual",
            isAutomatic: false,
          },
        ],
      }),
    );

    const reportA = await ServiceFinance.getReportBySeason(careerId, seasonId);
    expect(reportA.entries).toHaveLength(1);

    // Usuário A atualiza lançamento
    await ServiceFinance.updateEntry(careerId, seasonId, "manual_1", {
      amount: 1500000,
    });
    const reportAAfterUpdate = await ServiceFinance.getReportBySeason(
      careerId,
      seasonId,
    );
    expect(reportAAfterUpdate.entries[0].amount).toBe(1500000);

    // Troca para Usuário B com estado distinto em Firestore (getMemoryReportKey usa uid)
    localStorage.removeItem(storageKey);
    auth.currentUser = { uid: "uid-user-b" };
    firestoreMocks.getDoc.mockResolvedValueOnce(
      firestoreMocks.documentSnapshot(
        "report",
        {
          seasonId,
          seasonNumber: 1,
          entries: [
            {
              id: "manual_b",
              type: "expense",
              category: "Infraestrutura B",
              amount: 400000,
              source: "manual",
              isAutomatic: false,
            },
          ],
        },
        true,
      ),
    );

    const reportB = await ServiceFinance.getReportBySeason(careerId, seasonId);
    expect(reportB.entries.map((e) => e.id)).toEqual(["manual_b"]);
    expect(reportB.entries[0].category).toBe("Infraestrutura B");
  });

  it("preserva bônus liquidado na temporada 1 e reinicia paid* na virada para temporada 2 sem duplicar lançamentos", () => {
    const pedriS1 = player({
      id: "pedri_8",
      name: "Pedri",
      contractTime: 3,
      contract: [
        {
          buyValue: 0,
          sellValue: 0,
          fromClub: "",
          leftClub: "",
          dataArrival: new Date("2026-07-01"),
          seasonId: "s1",
          bonuses: [
            {
              id: "b_campeao",
              direction: "payable",
              category: "objective",
              bonusCategory: "Objetivo atingido",
              bonusOrigin: "club",
              name: "Ser campeão",
              value: 3000000,
              status: "paid",
              paid: true,
              paidSeasonId: "s1",
              paidSeasonNumber: 1,
              paidAmount: 3000000,
            },
            {
              id: "b_artilharia",
              direction: "payable",
              category: "performance",
              bonusCategory: "Desempenho",
              bonusOrigin: "player",
              name: "Gols na Liga",
              metric: "goals",
              targetCount: 15,
              value: 2000000,
              status: "paid",
              paid: true,
              paidSeasonId: "s1",
              paidSeasonNumber: 1,
              paidAmount: 2000000,
            },
          ],
        },
      ],
    });

    const s1 = season({ id: "s1", seasonNumber: 1, players: [pedriS1], matches: [] });
    const c = career({ id: "c_barca", clubName: "FC Barcelona", clubData: [s1] });

    const s1EntriesFirst = reconcileSeasonFinancialEntries(s1, [], c);
    const s1EntriesSecond = reconcileSeasonFinancialEntries(s1, s1EntriesFirst, c);
    expect(s1EntriesFirst.filter((e) => e.clauseType === "bonus")).toHaveLength(2);
    expect(s1EntriesSecond.filter((e) => e.clauseType === "bonus")).toHaveLength(2);
    expect(
      s1EntriesSecond.find((e) => e.sourceId === "b_campeao")?.amount,
    ).toBe(3000000);
    expect(
      s1EntriesSecond.find((e) => e.sourceId === "b_artilharia")?.amount,
    ).toBe(2000000);

    const s2Players = buildNextSeasonPlayers(s1.players, new Date("2027-07-01"), {
      seasonNumber: 2,
      newSeasonId: "s2",
      careerCreatedAt: c.createdAt,
      careerNation: c.nation,
      previousSeasonNumber: 1,
    });
    const pedriS2 = s2Players.find((p) => p.id === "pedri_8")!;
    const bonusesS2 = pedriS2.contract[0].bonuses!;
    expect(bonusesS2.find((b) => b.id === "b_campeao")).toBeUndefined();
    const bonusPlayerS2 = bonusesS2.find((b) => b.id === "b_artilharia")!;
    expect(bonusPlayerS2.status).toBe("pending");
    expect(bonusPlayerS2.paid).toBeUndefined();
    expect(bonusPlayerS2.paidSeasonId).toBeUndefined();
    expect(bonusPlayerS2.paidSeasonNumber).toBeUndefined();
    expect(bonusPlayerS2.paidAmount).toBeUndefined();

    const s2 = season({ id: "s2", seasonNumber: 2, players: s2Players, matches: [] });
    const s2Entries = reconcileSeasonFinancialEntries(s2, [], c);
    expect(s2Entries.filter((e) => e.clauseType === "bonus")).toHaveLength(0);
  });
});
