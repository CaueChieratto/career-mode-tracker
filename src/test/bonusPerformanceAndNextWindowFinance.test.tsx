// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { buildSaleClausesSections } from "../layout/SectionView/features/ClubTabs/SquadTab/views/TransferPlayer/constants/buildTransfersFormSections";
import { buildRenewalBonusSection } from "../layout/SectionView/features/ClubTabs/SquadTab/views/RenewPlayer/constants/buildRenewalFormSections";
import { RenewalFormValues } from "../layout/SectionView/features/ClubTabs/SquadTab/views/RenewPlayer/types";
import { useTransferBonusesForm } from "../layout/SectionView/hooks/useTransferBonusesForm";
import { validateTransfer } from "../layout/SectionView/features/ClubTabs/SquadTab/views/TransferPlayer/validators/transferValidator";
import { reconcileSeasonFinancialEntries } from "../common/services/ServiceFinance/reconciliation";
import { evaluateBonus } from "../common/services/ServiceFinance/clauseAutoEvaluator";
import { ClubData } from "../common/interfaces/club/clubData";
import { Players } from "../common/interfaces/playersInfo/players";
import { Career } from "../common/interfaces/Career";
import { TransferBonus } from "../common/interfaces/playersInfo/transferTerms";
import { Match } from "../common/interfaces/Match";

// Mocks do Firebase
vi.mock("../common/services/Firebase", () => ({
  db: {},
  auth: { currentUser: { uid: "barca-user" } },
}));

vi.mock("firebase/firestore", () => ({
  doc: vi.fn(),
  collection: vi.fn(),
  setDoc: vi.fn().mockResolvedValue(undefined),
  getDoc: vi.fn(),
  deleteDoc: vi.fn().mockResolvedValue(undefined),
  deleteField: vi.fn(),
}));

const barcaCareer: Career = {
  id: "career-fc-barcelona",
  clubName: "FC Barcelona",
  managerName: "Hansi Flick",
  createdAt: new Date("2024-07-01"),
  teamBadge: "",
  nation: "ESP",
  currency: "EUR",
  colorsTeams: ["#004d98", "#a50044"],
  trophies: [],
  customBonusObjectives: {},
  clubData: [],
};

describe("1. Bônus & Metas - Seleção Única de Objetivos de Desempenho", () => {
  it("buildSaleClausesSections filtra objetivos de desempenho já adicionados", () => {
    const existingBonuses: TransferBonus[] = [
      {
        id: "bonus-1",
        direction: "receivable",
        category: "performance",
        bonusCategory: "Desempenho",
        name: "Gols marcados",
        bonusTarget: "Gols marcados",
        value: 1000000,
        status: "pending",
      },
    ];

    const result = buildSaleClausesSections(
      {
        hasBonus: true,
        isRetirement: false,
        isEndContract: false,
        isReturnLoan: false,
        hasInstallments: false,
        hasPlayerSwap: false,
        hasOtherClauses: false,
        firstRefusal: false,
        hasBuyOption: false,
      },
      { bonusCategory: "Desempenho" },
      {},
      existingBonuses,
      null,
    );

    // "Gols marcados" não deve estar nas opções
    expect(result.objectiveOptions).not.toContain("Gols marcados");
    // Mas os outros objetivos de desempenho devem continuar disponíveis
    expect(result.objectiveOptions).toContain("Assistências");
    expect(result.objectiveOptions).toContain("Partidas");
    expect(result.objectiveOptions).toContain("Partidas sem sofrer gols");
  });

  it("buildSaleClausesSections mantém o objetivo disponível quando em edição (editingBonusIndex)", () => {
    const existingBonuses: TransferBonus[] = [
      {
        id: "bonus-1",
        direction: "receivable",
        category: "performance",
        bonusCategory: "Desempenho",
        name: "Gols marcados",
        bonusTarget: "Gols marcados",
        value: 1000000,
        status: "pending",
      },
      {
        id: "bonus-2",
        direction: "receivable",
        category: "performance",
        bonusCategory: "Desempenho",
        name: "Assistências",
        bonusTarget: "Assistências",
        value: 500000,
        status: "pending",
      },
    ];

    // Editando o bônus de índice 0 ("Gols marcados")
    const result = buildSaleClausesSections(
      {
        hasBonus: true,
        isRetirement: false,
        isEndContract: false,
        isReturnLoan: false,
        hasInstallments: false,
        hasPlayerSwap: false,
        hasOtherClauses: false,
        firstRefusal: false,
        hasBuyOption: false,
      },
      { bonusCategory: "Desempenho" },
      {},
      existingBonuses,
      0,
    );

    // "Gols marcados" deve permanecer disponível porque é o que está sendo editado
    expect(result.objectiveOptions).toContain("Gols marcados");
    // "Assistências" deve continuar excluído porque pertence ao outro bônus (índice 1)
    expect(result.objectiveOptions).not.toContain("Assistências");
  });

  it("buildRenewalBonusSection filtra objetivos de desempenho já adicionados em renovações/chegadas", () => {
    const bonuses: TransferBonus[] = [
      {
        id: "b-pedri-1",
        direction: "payable",
        category: "performance",
        bonusCategory: "Desempenho",
        name: "Assistências",
        bonusTarget: "Assistências",
        value: 800000,
        status: "pending",
      },
    ];

    const section = buildRenewalBonusSection(
      bonuses,
      null,
      { bonusCategory: "Desempenho" } as unknown as RenewalFormValues,
    );

    expect(section.objectiveOptions).not.toContain("Assistências");
    expect(section.objectiveOptions).toContain("Gols marcados");
    expect(section.objectiveOptions).toContain("Partidas");
  });

  it("useTransferBonusesForm impede adicionar objetivo de desempenho duplicado", () => {
    const { result } = renderHook(() => useTransferBonusesForm());

    const bonus1: TransferBonus = {
      id: "b1",
      direction: "receivable",
      category: "performance",
      bonusCategory: "Desempenho",
      name: "Gols marcados",
      bonusTarget: "Gols marcados",
      value: 1000000,
      status: "pending",
    };

    const bonusDuplicate: TransferBonus = {
      id: "b2",
      direction: "receivable",
      category: "performance",
      bonusCategory: "Desempenho",
      name: "Gols marcados",
      bonusTarget: "Gols marcados",
      value: 2000000,
      status: "pending",
    };

    let addedFirst = false;
    let addedDuplicate = false;

    act(() => {
      addedFirst = result.current.handleAddOrEditBonus(bonus1);
    });
    expect(addedFirst).toBe(true);
    expect(result.current.bonuses).toHaveLength(1);

    act(() => {
      addedDuplicate = result.current.handleAddOrEditBonus(bonusDuplicate);
    });
    expect(addedDuplicate).toBe(false);
    expect(result.current.bonuses).toHaveLength(1);
  });

  it("validateTransfer rejeita bônus de desempenho duplicados em draftedBonuses", () => {
    const duplicateBonuses: TransferBonus[] = [
      {
        id: "b1",
        direction: "receivable",
        category: "performance",
        bonusCategory: "Desempenho",
        name: "Gols marcados",
        bonusTarget: "Gols marcados",
        value: 1000000,
        status: "pending",
      },
      {
        id: "b2",
        direction: "receivable",
        category: "performance",
        bonusCategory: "Desempenho",
        name: "Gols marcados",
        bonusTarget: "Gols marcados",
        value: 1500000,
        status: "pending",
      },
    ];

    const validation = validateTransfer(
      {
        sellValue: "50M",
        toClub: "PSG",
        dateExit: "10/08",
      },
      {
        isRetirement: false,
        isEndContract: false,
        isReturnLoan: false,
        hasInstallments: false,
        hasPlayerSwap: false,
        hasBonus: true,
        hasOtherClauses: false,
        firstRefusal: false,
        hasBuyOption: false,
      },
      1,
      duplicateBonuses,
    );

    expect(validation.isValid).toBe(false);
    expect(validation.error).toContain("já foi selecionado");
  });
});

describe("2. Transferências do tipo Próxima Janela no Relatório Financeiro", () => {
  it("NÃO entra como receita no relatório financeiro se a janela não abriu e o jogador não saiu", () => {
    const pedri: Players = {
      id: "p_pedri",
      name: "Pedri",
      overall: 89,
      position: "MC",
      sector: "Meio-Campo",
      age: 22,
      shirtNumber: "8",
      nation: "ESP",
      buy: false,
      sell: false, // Ainda no clube (não saiu)
      captain: false,
      ballonDor: 0,
      statsLeagues: [],
      contract: [
        {
          buyValue: 0,
          fromClub: "FC Barcelona",
          dataArrival: null,
          leftClub: "Manchester City",
          sellValue: 100000000,
          timing: "Proxima Janela",
          dataExit: new Date("2024-07-15"), // Acordo em julho
        },
      ],
    };

    // Temporada sem partidas finalizadas em dezembro que abram a janela de janeiro
    const season: ClubData = {
      id: "s_2024_2025",
      seasonNumber: 1,
      players: [pedri],
      matches: [
        {
          id: "m_1",
          adversary: "Real Madrid",
          date: "10/08/2024",
          status: "FINISHED",
        } as unknown as Match,
      ],
    };

    const entries = reconcileSeasonFinancialEntries(season, [], barcaCareer);

    // Não deve conter a entrada de receita de venda do Pedri
    const saleEntry = entries.find((e) => e.id === "transfer_sell_p_pedri_0");
    expect(saleEntry).toBeUndefined();
  });

  it("remove entrada automática prévia de venda com Próxima Janela se a janela ainda não abriu nem o jogador saiu", () => {
    const pedri: Players = {
      id: "p_pedri",
      name: "Pedri",
      overall: 89,
      position: "MC",
      sector: "Meio-Campo",
      age: 22,
      shirtNumber: "8",
      nation: "ESP",
      buy: false,
      sell: false,
      captain: false,
      ballonDor: 0,
      statsLeagues: [],
      contract: [
        {
          buyValue: 0,
          fromClub: "FC Barcelona",
          dataArrival: null,
          leftClub: "Manchester City",
          sellValue: 100000000,
          timing: "Proxima Janela",
          dataExit: new Date("2024-07-15"),
        },
      ],
    };

    const season: ClubData = {
      id: "s_2024_2025",
      seasonNumber: 1,
      players: [pedri],
      matches: [],
    };

    // Simulando que existia uma entrada anterior salva prematuramente
    const existingEntries = [
      {
        id: "transfer_sell_p_pedri_0",
        type: "revenue" as const,
        category: "Transferências (vendas de atletas)",
        amount: 100000000,
        isAutomatic: true,
        source: "transfer" as const,
      },
    ];

    const entries = reconcileSeasonFinancialEntries(season, existingEntries, barcaCareer);
    const saleEntry = entries.find((e) => e.id === "transfer_sell_p_pedri_0");
    expect(saleEntry).toBeUndefined();
  });

  it("ENTRA como receita no relatório financeiro quando o jogador já saiu (player.sell = true)", () => {
    const pedri: Players = {
      id: "p_pedri",
      name: "Pedri",
      overall: 89,
      position: "MC",
      sector: "Meio-Campo",
      age: 22,
      shirtNumber: "8",
      nation: "ESP",
      buy: false,
      sell: true, // Jogador já saiu
      captain: false,
      ballonDor: 0,
      statsLeagues: [],
      contract: [
        {
          buyValue: 0,
          fromClub: "FC Barcelona",
          dataArrival: null,
          leftClub: "Manchester City",
          sellValue: 100000000,
          timing: "Proxima Janela",
          dataExit: new Date("2024-07-15"),
        },
      ],
    };

    const season: ClubData = {
      id: "s_2024_2025",
      seasonNumber: 1,
      players: [pedri],
      matches: [],
    };

    const entries = reconcileSeasonFinancialEntries(season, [], barcaCareer);
    const saleEntry = entries.find((e) => e.id === "transfer_sell_p_pedri_0");
    expect(saleEntry).toBeDefined();
    expect(saleEntry?.amount).toBe(100000000);
    expect(saleEntry?.type).toBe("revenue");
  });

  it("ENTRA como receita no relatório financeiro quando a janela abre através das partidas (shouldPlayerLeaveOnNextWindow)", () => {
    const gavi: Players = {
      id: "p_gavi",
      name: "Gavi",
      overall: 88,
      position: "MC",
      sector: "Meio-Campo",
      age: 20,
      shirtNumber: "6",
      nation: "ESP",
      buy: false,
      sell: false, // Ainda marcado como false, mas calendário avançou para a janela
      captain: false,
      ballonDor: 0,
      statsLeagues: [],
      contract: [
        {
          buyValue: 0,
          fromClub: "FC Barcelona",
          dataArrival: null,
          leftClub: "Bayern München",
          sellValue: 90000000,
          timing: "Proxima Janela",
          dataExit: new Date("2024-07-20"), // Acordo no verão
        },
      ],
    };

    // Acordo feito em julho/2024. A janela de inverno abre quando o mês antecedente (dezembro)
    // tem sua última partida FINISHED e há avanço no calendário (jogo em janeiro).
    const season: ClubData = {
      id: "s_2024_2025",
      seasonNumber: 1,
      players: [gavi],
      matches: [
        {
          id: "m_dec",
          adversary: "Sevilla",
          date: "31/12/2024",
          status: "FINISHED",
        } as unknown as Match,
        {
          id: "m_jan",
          adversary: "Athletic Club",
          date: "04/01/2025",
          status: "SCHEDULED",
        } as unknown as Match,
      ],
    };

    const entries = reconcileSeasonFinancialEntries(season, [], barcaCareer);
    const saleEntry = entries.find((e) => e.id === "transfer_sell_p_gavi_0");
    expect(saleEntry).toBeDefined();
    expect(saleEntry?.amount).toBe(90000000);
    expect(saleEntry?.type).toBe("revenue");
  });
});

describe("3. Bônus de Desempenho por Ocorrência (Termos do Atleta sem contagem)", () => {
  it("acumula 100k por partida em 20 jogos (total 2.000.000) em evaluateBonus e reconcileSeasonFinancialEntries", () => {
    const bonusPerMatch: TransferBonus = {
      id: "b_barca_matches",
      direction: "payable",
      category: "performance",
      bonusCategory: "Desempenho",
      name: "Partidas",
      bonusTarget: "Partidas",
      metric: "matches",
      value: 100_000,
      status: "pending",
      bonusOrigin: "player",
      isPerOccurrence: true,
    };

    const yamal: Players = {
      id: "p_yamal_occ",
      name: "Lamine Yamal",
      overall: 88,
      position: "PD",
      sector: "Ataque",
      age: 17,
      shirtNumber: "19",
      nation: "ESP",
      buy: true,
      sell: false,
      captain: false,
      ballonDor: 0,
      statsLeagues: [],
      contract: [
        {
          buyValue: 0,
          sellValue: 0,
          fromClub: "FC Barcelona",
          dataArrival: new Date("2024-07-01"),
          leftClub: "",
          isRenewal: true,
          bonuses: [bonusPerMatch],
        },
      ],
    };

    const matches: Match[] = Array.from({ length: 20 }, (_, i) => ({
      matchesId: `m_occ_${i + 1}`,
      homeTeam: "FC Barcelona",
      awayTeam: "Sevilla",
      homeScore: 2,
      awayScore: 0,
      date: "10/09/2024",
      status: "FINISHED",
      playerStats: [
        {
          playerId: "p_yamal_occ",
          playerName: "Lamine Yamal",
          minutesPlayed: 90,
          goals: 0,
          assists: 0,
        },
      ],
    })) as unknown as Match[];

    const evalRes = evaluateBonus(
      bonusPerMatch,
      "p_yamal_occ",
      [yamal],
      matches,
      [],
      "FC Barcelona",
    );
    expect(evalRes.calculatedProgress).toBe(20);
    expect(evalRes.isReadyToPay).toBe(false);

    const season: ClubData = {
      id: "s_2024_2025",
      seasonNumber: 1,
      players: [yamal],
      matches,
    };

    const entries = reconcileSeasonFinancialEntries(season, [], barcaCareer);
    const bonusEntry = entries.find((e) => e.id === "bonus_b_barca_matches");
    expect(bonusEntry).toBeDefined();
    expect(bonusEntry?.amount).toBe(2_000_000);
    expect(bonusEntry?.type).toBe("expense");
  });

  it("calcula corretamente 100k por gol, assistência e partida sem sofrer gols e atualiza incrementalmente sem duplicar", () => {
    const bGoals: TransferBonus = {
      id: "b_goals_occ",
      direction: "payable",
      category: "performance",
      bonusCategory: "Desempenho",
      name: "Gols marcados",
      value: 100_000,
      status: "pending",
      bonusOrigin: "player",
    };
    const bAssists: TransferBonus = {
      id: "b_assists_occ",
      direction: "payable",
      category: "performance",
      bonusCategory: "Desempenho",
      name: "Assistências",
      value: 100_000,
      status: "pending",
      bonusOrigin: "player",
    };
    const bClean: TransferBonus = {
      id: "b_clean_occ",
      direction: "payable",
      category: "performance",
      bonusCategory: "Desempenho",
      name: "Partidas sem sofrer gols",
      value: 100_000,
      status: "pending",
      bonusOrigin: "player",
    };

    const pedri: Players = {
      id: "p_pedri_occ",
      name: "Pedri",
      overall: 89,
      position: "MC",
      sector: "Meio-Campo",
      age: 22,
      shirtNumber: "8",
      nation: "ESP",
      buy: true,
      sell: false,
      captain: false,
      ballonDor: 0,
      statsLeagues: [],
      contract: [
        {
          buyValue: 0,
          sellValue: 0,
          fromClub: "FC Barcelona",
          dataArrival: new Date("2024-07-01"),
          leftClub: "",
          isRenewal: true,
          bonuses: [bGoals, bAssists, bClean],
        },
      ],
    };

    const match1 = {
      matchesId: "m_1",
      homeTeam: "FC Barcelona",
      awayTeam: "Girona",
      homeScore: 2,
      awayScore: 0,
      date: "15/09/2024",
      status: "FINISHED",
      playerStats: [
        {
          playerId: "p_pedri_occ",
          playerName: "Pedri",
          minutesPlayed: 90,
          goals: 1,
          assists: 1,
        },
      ],
    } as unknown as Match;

    const season1: ClubData = {
      id: "s_2024_2025",
      seasonNumber: 1,
      players: [pedri],
      matches: [match1],
    };

    const entriesAfter1 = reconcileSeasonFinancialEntries(season1, [], barcaCareer);
    expect(entriesAfter1.find((e) => e.id === "bonus_b_goals_occ")?.amount).toBe(100_000);
    expect(entriesAfter1.find((e) => e.id === "bonus_b_assists_occ")?.amount).toBe(100_000);
    expect(entriesAfter1.find((e) => e.id === "bonus_b_clean_occ")?.amount).toBe(100_000);

    // Segunda partida com mais 1 gol -> total de gols passa para 2 (200k), sem duplicar lançamento
    const match2 = {
      matchesId: "m_2",
      homeTeam: "FC Barcelona",
      awayTeam: "Valencia",
      homeScore: 3,
      awayScore: 1,
      date: "22/09/2024",
      status: "FINISHED",
      playerStats: [
        {
          playerId: "p_pedri_occ",
          playerName: "Pedri",
          minutesPlayed: 90,
          goals: 1,
          assists: 0,
        },
      ],
    } as unknown as Match;

    const season2: ClubData = {
      ...season1,
      matches: [match1, match2],
    };

    const entriesAfter2 = reconcileSeasonFinancialEntries(
      season2,
      entriesAfter1,
      barcaCareer,
    );
    const goalEntries = entriesAfter2.filter((e) => e.id === "bonus_b_goals_occ");
    expect(goalEntries).toHaveLength(1);
    expect(goalEntries[0].amount).toBe(200_000);
  });

  it("reconcilia bônus salvos em contract[i].contractDetails.performanceBonuses no relatório financeiro", () => {
    const lamine = {
      id: "p_lamine_cd",
      name: "Lamine Yamal",
      overall: 88,
      position: "RW",
      sector: "Ataque",
      age: 18,
      salary: 0,
      nation: "ESP",
      shirtNumber: "19",
      playerValue: 120_000_000,
      buy: false,
      captain: false,
      sell: false,
      contractTime: 4,
      ballonDor: 0,
      contract: [
        {
          isRenewal: true,
          seasonId: "s_2024_2025",
          buyValue: 0,
          sellValue: 0,
          fromClub: "",
          leftClub: "",
          dataArrival: new Date("2024-07-01"),
          salary: 0,
          contractTime: 4,
          contractDetails: {
            signingBonus: 1_500_000,
            performanceBonuses: [
              {
                id: "cd_perf_goal",
                direction: "payable" as const,
                category: "performance" as const,
                bonusCategory: "Desempenho" as const,
                name: "Gols marcados",
                bonusTarget: "Gols marcados",
                value: 250_000,
                status: "pending" as const,
                isPerOccurrence: true,
              },
              {
                id: "cd_obj_paid",
                direction: "payable" as const,
                category: "objective" as const,
                bonusCategory: "Objetivo atingido" as const,
                name: "Título da La Liga",
                value: 3_000_000,
                status: "paid" as const,
                paid: true,
                paidSeasonId: "s_2024_2025",
                paidSeasonNumber: 1,
              },
            ],
          },
        },
      ],
      statsLeagues: [],
    } as unknown as Players;

    const match1 = {
      matchesId: "m_lamine_1",
      homeTeam: "FC Barcelona",
      awayTeam: "Sevilla",
      homeScore: 2,
      awayScore: 0,
      date: "15/09/2024",
      status: "FINISHED",
      playerStats: [
        {
          playerId: "p_lamine_cd",
          playerName: "Lamine Yamal",
          minutesPlayed: 90,
          goals: 2,
          assists: 0,
        },
      ],
    } as unknown as Match;

    const season1: ClubData = {
      id: "s_2024_2025",
      seasonNumber: 1,
      players: [lamine],
      matches: [match1],
    };

    const entries = reconcileSeasonFinancialEntries(season1, [], barcaCareer);

    expect(entries.find((e) => e.id === "signing_bonus_p_lamine_cd_0")?.amount).toBe(1_500_000);
    expect(entries.find((e) => e.id === "bonus_cd_perf_goal")?.amount).toBe(500_000);
    expect(entries.find((e) => e.id === "bonus_cd_obj_paid")?.amount).toBe(3_000_000);
  });

  it("categoriza bônus a receber de atleta vendido como 'Bônus de conquista' (nunca Transferência) e preserva na reconciliação", () => {
    const soldPlayer = {
      id: "p_ferran_sold",
      name: "Ferran Torres",
      overall: 84,
      position: "RW",
      sector: "Ataque",
      age: 26,
      salary: 0,
      nation: "ESP",
      shirtNumber: "7",
      playerValue: 35_000_000,
      buy: false,
      captain: false,
      sell: true,
      contractTime: 0,
      ballonDor: 0,
      contract: [
        {
          buyValue: 0,
          sellValue: 12_000_000,
          fromClub: "",
          leftClub: "Villarreal",
          dataArrival: new Date("2024-07-01"),
          dataExit: new Date("2025-07-15"),
          seasonId: "s_2025_2026",
          bonuses: [
            {
              id: "bonus_ferran_matches",
              direction: "receivable" as const,
              category: "performance" as const,
              bonusCategory: "Desempenho" as const,
              name: "Partidas",
              bonusTarget: "Partidas",
              value: 50_000,
              status: "paid" as const,
              paid: true,
              paidSeasonId: "s_2025_2026",
              paidSeasonNumber: 2,
              partnerClub: "Villarreal",
            },
          ],
        },
      ],
      statsLeagues: [],
    } as unknown as Players;

    const season2: ClubData = {
      id: "s_2025_2026",
      seasonNumber: 2,
      players: [soldPlayer],
      matches: [],
    };

    const legacyExistingEntries = [
      {
        id: "bonus_bonus_ferran_matches",
        type: "revenue" as const,
        category: "Transferências (vendas de atletas)",
        amount: 50_000,
        isAutomatic: true,
        source: "clause" as const,
        sourceId: "bonus_ferran_matches",
        transferDirection: "exit" as const,
        clauseType: "bonus" as const,
        description: "Recebimento de bônus (Partidas) referente a Ferran Torres",
      },
    ];

    const entries = reconcileSeasonFinancialEntries(
      season2,
      legacyExistingEntries,
      barcaCareer,
    );

    const bonusEntry = entries.find((e) => e.id === "bonus_bonus_ferran_matches");
    expect(bonusEntry).toBeDefined();
    expect(bonusEntry?.type).toBe("revenue");
    expect(bonusEntry?.amount).toBe(50_000);
    expect(bonusEntry?.category).toBe("Bônus de conquista");

    const saleEntry = entries.find((e) => e.id === "transfer_sell_p_ferran_sold_0");
    expect(saleEntry?.amount).toBe(12_000_000);
    expect(saleEntry?.category).toBe("Transferências (vendas de atletas)");
  });
});
