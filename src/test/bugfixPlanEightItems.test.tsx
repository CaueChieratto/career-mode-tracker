// @vitest-environment jsdom
import React from "react";
import { MemoryRouter } from "react-router-dom";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
  within,
  renderHook,
  act,
} from "@testing-library/react";
import {
  isSpecialExitClub,
  resolveEffectiveRenewalDate,
} from "../common/services/ServicePlayers/helpers/contractHelpers";
import { getContractFormattedDate } from "../layout/SectionView/features/ClubTabs/FinanceTab/views/ManageClauses/helpers/manageClausesFormatters";
import { PlayersStatsService } from "../common/services/ServicePlayers/PlayersStatsService";
import { calculatePlayerSeasonStats, evaluateBonus } from "../common/services/ServiceFinance/clauseAutoEvaluator";
import { useSeasonStatsFormData } from "../common/hooks/Players/UseSeasonStatsFormData";
import FormField from "../components/FormField";
import FieldRenderer from "../components/FieldRenderer";
import { BudgetOverviewCard } from "../layout/SectionView/features/ClubTabs/FinanceTab/components/BudgetOverviewCard";
import AddFinancialEntry from "../layout/SectionView/features/ClubTabs/FinanceTab/views/AddFinancialEntry";
import { useManageClausesTransfers } from "../layout/SectionView/features/ClubTabs/FinanceTab/views/ManageClauses/hooks/useManageClausesTransfers";
import { useAddDetails } from "../pages/Match/components/MatchDetailsTab/views/AddDetails/hooks/useAddDetails";
import { useProposalClubClausesForm } from "../layout/SectionView/features/ClubTabs/FinanceTab/views/ProposalClubClauses/hooks/useProposalClubClausesForm";
import { ServiceFinance } from "../common/services/ServiceFinance";
import { ServiceProposals } from "../common/services/ServiceProposals";
import { ServiceOpponentPlayers } from "../common/services/ServiceOpponentPlayers";
import { transferEditRevertService } from "../common/services/ServicePlayers/contractServices/transferEditRevertService";
import { playerRenewalService } from "../common/services/ServicePlayers/contractServices/playerRenewalService";
import { toast } from "../common/services/ToastService";
import { career, season, player } from "./factories/domain";
import { Match } from "../common/interfaces/Match";
import { TransferBonus } from "../common/interfaces/playersInfo/transferTerms";
import { TransferProposal } from "../common/interfaces/proposals/transferProposal";

const mocks = vi.hoisted(() => ({
  getCareerById: vi.fn(),
  updateCareerFirestore: vi.fn().mockResolvedValue(undefined),
  getDoc: vi.fn(),
  setDoc: vi.fn().mockResolvedValue(undefined),
  deleteDoc: vi.fn().mockResolvedValue(undefined),
  doc: vi.fn((_db: unknown, path: string, id?: string) => ({ path, id })),
}));

vi.mock("firebase/firestore", () => ({
  doc: mocks.doc,
  getDoc: mocks.getDoc,
  setDoc: mocks.setDoc,
  updateDoc: vi.fn().mockResolvedValue(undefined),
  deleteDoc: mocks.deleteDoc,
  deleteField: vi.fn(() => "__DELETE__"),
  collection: vi.fn(),
}));

vi.mock("../common/services/Firebase", () => ({
  auth: { currentUser: { uid: "uid-barca-test" } },
  db: {},
}));

vi.mock("../common/helpers/Getters", () => ({
  getCareerById: mocks.getCareerById,
  updateCachedCareer: vi.fn(),
}));

vi.mock("../common/helpers/Setters", () => ({
  updateCareerFirestore: mocks.updateCareerFirestore,
}));

vi.mock("../common/services/ServiceOpponentPlayers", () => ({
  ServiceOpponentPlayers: {
    getOpponentPlayers: vi.fn().mockResolvedValue([]),
    saveOpponentPlayers: vi.fn().mockResolvedValue([]),
  },
}));

vi.mock("../common/services/ServiceFinance", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../common/services/ServiceFinance")>();
  return {
    ...actual,
    ServiceFinance: {
      ...actual.ServiceFinance,
      getReportBySeason: vi.fn(),
      getConsolidatedReport: vi.fn(),
      addEntry: vi.fn().mockResolvedValue({}),
      deleteEntry: vi.fn().mockResolvedValue(undefined),
      getCustomCategories: vi
        .fn()
        .mockResolvedValue({ revenues: [], expenses: [] }),
    },
  };
});

vi.mock("../common/services/ServiceProposals", () => ({
  ServiceProposals: {
    getProposalsBySeason: vi.fn().mockResolvedValue([]),
    listenProposals: vi.fn(() => vi.fn()),
    createProposal: vi.fn().mockResolvedValue({ id: "prop-unexpected" }),
    updateProposal: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock("../common/hooks/Seasons/UseSeasonTheme", () => ({
  useSeasonTheme: () => ({
    clubColor: "#004d98",
    darkClubColor: "#a50044",
    activeStyle: { color: "#ffffff", backgroundColor: "#004d98" },
  }),
}));

vi.mock("../contexts/SeasonThemeContext", () => ({
  useSeasonTheme: () => ({
    clubColor: "#004d98",
    darkClubColor: "#a50044",
    activeStyle: { color: "#ffffff", backgroundColor: "#004d98" },
  }),
}));

describe("Correções do BUGFIX_ANALYSIS_AND_PLAN.md (8 itens)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    vi.mocked(ServiceFinance.getCustomCategories).mockResolvedValue({
      revenues: [],
      expenses: [],
    });
    vi.mocked(ServiceProposals.getProposalsBySeason).mockResolvedValue([]);
    vi.mocked(ServiceProposals.listenProposals).mockReturnValue(vi.fn());
    vi.mocked(ServiceOpponentPlayers.getOpponentPlayers).mockResolvedValue([]);
    vi.mocked(ServiceOpponentPlayers.saveOpponentPlayers).mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
  });

  describe("Bug 1 — Saídas especiais na reversão e em ManageClauses", () => {
    it("isSpecialExitClub reconhece todos os status de saída legados e atuais", () => {
      expect(isSpecialExitClub("Aposentadoria")).toBe(true);
      expect(isSpecialExitClub("Aposentou")).toBe(true);
      expect(isSpecialExitClub("Encerrou a Carreira")).toBe(true);
      expect(isSpecialExitClub("Fim de Contrato")).toBe(true);
      expect(isSpecialExitClub("Passes Livres")).toBe(true);
      expect(isSpecialExitClub("Rescisão de Contrato")).toBe(true);
      expect(isSpecialExitClub("Real Madrid")).toBe(false);
      expect(isSpecialExitClub("")).toBe(false);
    });

    it.each([
      "Encerrou a Carreira",
      "Passes Livres",
      "Rescisão de Contrato",
    ])("não cria proposta no Firestore ao reverter saída '%s'", async (leftClub) => {
      const targetPlayer = player({
        id: "p-iniesta",
        name: "Andrés Iniesta",
        sell: true,
        contract: [
          {
            buyValue: 0,
            sellValue: 0,
            fromClub: "La Masia",
            leftClub,
            isLoan: false,
            dataArrival: new Date(2024, 6, 1),
            dataExit: new Date(2024, 9, 10),
          },
        ],
      });
      const testSeason = season({
        id: "s-2024",
        seasonNumber: 1,
        players: [targetPlayer],
      });
      const testCareer = career({
        id: "c-barca",
        clubName: "FC Barcelona",
        managerName: "Hansi Flick",
        clubData: [testSeason],
      });

      mocks.getCareerById.mockResolvedValue(testCareer);
      mocks.getDoc.mockResolvedValue({
        exists: () => true,
        data: () => structuredClone(targetPlayer),
      });
      vi.mocked(ServiceFinance.getReportBySeason).mockResolvedValue({
        seasonId: "s-2024",
        entries: [],
      } as never);

      await transferEditRevertService.revertTransferInSeason({
        careerId: testCareer.id,
        seasonId: testSeason.id,
        playerId: targetPlayer.id,
        contractIndex: 0,
        direction: "exit",
      });

      expect(ServiceProposals.createProposal).not.toHaveBeenCalled();
      expect(ServiceProposals.getProposalsBySeason).not.toHaveBeenCalled();
    });

    it("useManageClausesTransfers não gera cards em exitTransfers para saídas especiais", () => {
      const specialExitPlayers = [
        "Encerrou a Carreira",
        "Passes Livres",
        "Rescisão de Contrato",
      ].map((leftClub, idx) =>
        player({
          id: `p-special-${idx}`,
          name: `Atleta Especial ${idx}`,
          sell: true,
          contract: [
            {
              seasonId: "s-2024",
              buyValue: 0,
              sellValue: 0,
              fromClub: "",
              leftClub,
              isLoan: false,
              dataArrival: new Date(2024, 6, 1),
              dataExit: new Date(2024, 8, 1),
            },
          ],
        }),
      );
      const testSeason = season({
        id: "s-2024",
        seasonNumber: 1,
        players: specialExitPlayers,
      });
      const testCareer = career({
        id: "c-barca",
        clubName: "FC Barcelona",
        managerName: "Hansi Flick",
        clubData: [testSeason],
      });

      const { result } = renderHook(() =>
        useManageClausesTransfers({
          career: testCareer,
          season: testSeason,
        }),
      );

      expect(result.current.exitTransfers).toHaveLength(0);
    });
  });

  describe("Bug 2 — Coexistência de estatísticas manuais e de partidas", () => {
    it("mantém jogador com stats vindos de partidas disponível para adição manual", () => {
      const pedri = player({
        id: "p-pedri",
        name: "Pedri",
        shirtNumber: "8",
        sell: false,
        statsLeagues: [
          {
            leagueName: "La Liga",
            leagueImage: "",
            stats: { games: 5, goals: 2, assists: 1, rating: 7.8, cleanSheets: 0 },
          },
        ],
        manualStatsLeagues: [],
      });
      const testSeason = season({
        id: "s-2024",
        seasonNumber: 1,
        players: [pedri],
        leagues: [{ name: "La Liga", logo: "", trophy: "" }],
      });

      const { result } = renderHook(() =>
        useSeasonStatsFormData({
          season: testSeason,
          leagues: [],
          originalLeagueNameToEdit: null,
        }),
      );

      const playerField = result.current.finalFormItems
        .flatMap((s) => s.fields.flat())
        .find((f) => f.id === "playerName") as
        | { id: string; options?: readonly string[] }
        | undefined;
      expect(playerField?.options).toContain("Pedri");
    });

    it("updatePlayerStatsLeagues remove manualStatsLeagues residual no Firestore", async () => {
      const testCareer = career({ id: "c-barca", clubName: "FC Barcelona" });
      await PlayersStatsService.updatePlayerStatsLeagues(
        testCareer,
        "s-2024",
        "p-pedri",
        [
          {
            leagueName: "La Liga",
            leagueImage: "",
            stats: { games: 3, goals: 1, assists: 2, rating: 8.1, cleanSheets: 0 },
          },
        ],
      );

      expect(mocks.setDoc).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          statsLeagues: expect.any(Array),
          manualStatsLeagues: "__DELETE__",
        }),
        { merge: true },
      );
    });
  });

  describe("Bug 3 — Exclusão de lançamento financeiro via toast.confirm", () => {
    it("usa toast.confirm ao excluir e não abre Modal de exclusão", async () => {
      const entry = {
        id: "entry-1",
        type: "revenue" as const,
        category: "Patrocínio",
        amount: 500000,
        isAutomatic: false,
        source: "manual" as const,
      };
      const testSeason = season({
        id: "s-2024",
        seasonNumber: 1,
        financialReport: { entries: [entry] } as never,
      });
      const testCareer = career({
        id: "c-barca",
        clubName: "FC Barcelona",
        managerName: "Hansi Flick",
        clubData: [testSeason],
      });

      vi.mocked(ServiceFinance.getReportBySeason).mockResolvedValue({
        seasonId: "s-2024",
        entries: [entry],
      } as never);
      const confirmSpy = vi.spyOn(toast, "confirm").mockResolvedValue(true);

      render(
        <MemoryRouter>
          <AddFinancialEntry
            career={testCareer}
            season={testSeason}
            onClose={vi.fn()}
          />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByText("Patrocínio")).toBeTruthy();
      });

      const card = screen.getByTestId("financial-entry-card-entry-1");
      const deleteBtn = within(card).getByRole("button", { name: /excluir/i });
      fireEvent.click(deleteBtn);

      await waitFor(() => {
        expect(confirmSpy).toHaveBeenCalledWith(
          "Excluir Lançamento Financeiro?",
          expect.objectContaining({
            tone: "danger",
            confirmLabel: "Excluir",
          }),
        );
      });
      await waitFor(() => {
        expect(ServiceFinance.deleteEntry).toHaveBeenCalledWith(
          "c-barca",
          "s-2024",
          "entry-1",
          undefined,
        );
      });
    });
  });

  describe("Bug 4 — Selects de parcelas independentes e sem autopreenchimento", () => {
    it("FieldRenderer preserva installmentsYears mesmo quando installmentsPercentage é Nenhum", () => {
      render(
        <FieldRenderer
          field={{
            id: "installmentsYears",
            name: "Parcelas",
            icon: <span />,
            inputType: "custom-select",
            options: ["Nenhum", "2 Parcelas", "3 Parcelas"],
          }}
          formValues={{
            installmentsPercentage: "Nenhum",
            installmentsYears: "3 Parcelas",
          }}
          clubColor="#004d98"
        />,
      );

      expect(screen.getByText("3 Parcelas")).toBeTruthy();
    });

    it("selecionar installmentsPercentage não autopreenche '2 Parcelas'", () => {
      const proposal: TransferProposal = {
        id: "prop-1",
        careerId: "c-barca",
        seasonId: "s-2024",
        type: "compra",
        overallStatus: "em_andamento",
        playerId: "p-yamal",
        playerName: "Lamine Yamal",
        playerNation: "Espanha",
        playerPosition: "RW",
        playerSector: "Ataque",
        timing: "Imediata",
        createdAt: Date.now(),
        updatedAt: Date.now(),
        clubNegotiation: {
          status: "em_negociacao",
          partnerClub: "FC Barcelona",
          transferFee: 10000000,
        },
      };
      const testSeason = season({ id: "s-2024", seasonNumber: 1 });
      const testCareer = career({
        id: "c-barca",
        clubName: "FC Barcelona",
        clubData: [testSeason],
      });

      const { result } = renderHook(() =>
        useProposalClubClausesForm({
          career: testCareer,
          season: testSeason,
          proposal,
        }),
      );

      act(() => {
        result.current.handleInputChange({
          target: { name: "installmentsPercentage", value: "50%" },
        });
      });

      expect(result.current.formValues.installmentsPercentage).toBe("50%");
      expect(result.current.formValues.installmentsYears).not.toBe("2 Parcelas");
      expect(result.current.booleanValues.hasInstallments).toBe(false);
    });
  });

  describe("Bug 5 — Disciplina do adversário em AddDetails", () => {
    it("inicializa amarelo como true e decrementa/reindexa ao marcar Não sem outro cartão", () => {
      const testSeason = season({ id: "s-2024", seasonNumber: 1 });
      const testCareer = career({
        id: "c-barca",
        clubName: "FC Barcelona",
        clubData: [testSeason],
      });
      const testMatch: Match = {
        matchesId: "m-clasico",
        date: "26/10/2026",
        league: "La Liga",
        homeTeam: "FC Barcelona",
        awayTeam: "Real Madrid",
        result: "V",
        status: "FINISHED",
        homeScore: 4,
        awayScore: 0,
      };

      const { result } = renderHook(() =>
        useAddDetails({
          career: testCareer,
          season: testSeason,
          match: testMatch,
          onClose: vi.fn(),
        }),
      );

      act(() => {
        result.current.handleInputChange(
          {
            target: { name: "opponentCardCount", value: "2" },
          } as React.ChangeEvent<HTMLInputElement>,
          { id: "opponentCardCount", name: "Cartões", icon: <span /> },
        );
      });

      expect(result.current.formValues.opponentYellow_0).toBe("true");
      expect(result.current.formValues.opponentYellow_1).toBe("true");

      act(() => {
        result.current.handleInputChange(
          {
            target: { name: "opponentCardPlayer_1", value: "Jogador 2" },
          } as React.ChangeEvent<HTMLInputElement>,
          { id: "opponentCardPlayer_1", name: "Jogador 2", icon: <span /> },
        );
      });

      act(() => {
        result.current.handleBooleanChange("opponentYellow_0", false);
      });

      expect(result.current.formValues.opponentCardCount).toBe("1");
      expect(result.current.formValues.opponentCardPlayer_0).toBe("Jogador 2");
      expect(result.current.formValues.opponentYellow_1).toBeUndefined();
    });
  });

  describe("Bug 6 — Cor de placeholders ativos no modo edição", () => {
    it("aplica classe active_placeholder apenas quando activePlaceholderValue está presente", () => {
      const { container: withActive } = render(
        <FormField
          field={{
            id: "salary",
            name: "Salário",
            icon: <span />,
            placeholder: "Ex: 100k",
          }}
          value=""
          variant="grouped"
          activePlaceholderValue="150k"
          onChange={vi.fn()}
        />,
      );
      const activeInput = withActive.querySelector('input[type="text"]');
      expect(activeInput?.className).toContain("grouped_input_active_placeholder");

      const { container: withoutActive } = render(
        <FormField
          field={{
            id: "salary",
            name: "Salário",
            icon: <span />,
            placeholder: "Ex: 100k",
          }}
          value=""
          variant="grouped"
          onChange={vi.fn()}
        />,
      );
      const hintInput = withoutActive.querySelector('input[type="text"]');
      expect(hintInput?.className).not.toContain("grouped_input_active_placeholder");
    });
  });

  describe("Bug 7 — Sem flash de Load em BudgetOverviewCard", () => {
    it("não exibe Load mesmo quando season.financialReport está ausente", () => {
      vi.mocked(ServiceFinance.getReportBySeason).mockImplementation(
        () => new Promise(() => {}),
      );

      const testSeason = season({
        id: "s-2024",
        seasonNumber: 1,
      });
      const testCareer = career({
        id: "c-barca",
        clubName: "FC Barcelona",
        clubData: [testSeason],
      });

      const { queryByTestId } = render(
        <BudgetOverviewCard career={testCareer} season={testSeason} />,
      );

      expect(queryByTestId("loading-spinner")).toBeNull();
      expect(queryByTestId("revenue-total-value")).toBeTruthy();
    });
  });

  describe("Bug 8 — Data da renovação e cálculo de bônus pós-renovação", () => {
    it("persiste agreementDate real em createPlayerRenewal", async () => {
      const lamine = player({
        id: "p-yamal",
        name: "Lamine Yamal",
        salary: 30000,
        contractTime: 3,
        contractUntil: "30/06/2027",
        contract: [],
      });
      const testSeason = season({
        id: "s-2026",
        seasonNumber: 1,
        players: [lamine],
      });
      const testCareer = career({
        id: "c-barca",
        clubName: "FC Barcelona",
        nation: "Espanha",
        createdAt: new Date(2026, 6, 1),
        clubData: [testSeason],
      });
      mocks.getCareerById.mockResolvedValue(testCareer);
      vi.mocked(ServiceFinance.getReportBySeason).mockResolvedValue({
        seasonId: testSeason.id,
        entries: [],
      } as never);

      const updated = await playerRenewalService.createPlayerRenewal({
        careerId: testCareer.id,
        seasonId: testSeason.id,
        playerId: lamine.id,
        salary: "50k",
        agreementDate: "11/10/2026",
      });

      const savedContract = updated.contract?.[0];
      expect(savedContract?.dataArrival).toBeInstanceOf(Date);
      expect((savedContract?.dataArrival as Date).getDate()).toBe(11);
      expect((savedContract?.dataArrival as Date).getMonth()).toBe(9);
      expect(updated.evolutionHistory?.[0]?.date).toBe("11/10");
    });

    it("ignora jogos anteriores à data de renovação no cálculo de bônus por ocorrência", () => {
      const matches: Match[] = Array.from({ length: 5 }, (_, idx) => ({
        matchesId: `m-pre-${idx}`,
        date: "10/10",
        league: "La Liga",
        homeTeam: "FC Barcelona",
        awayTeam: `Rival ${idx}`,
        result: "V",
        status: "FINISHED",
        homeScore: 2,
        awayScore: 0,
        playerStats: [
          {
            playerId: "p-yamal",
            minutesPlayed: 90,
            goals: 1,
            assists: 0,
            defenses: 0,
            distanceKm: 10,
            rating: 8.5,
            yellowCard: false,
            redCard: false,
          },
        ],
      }));

      const renewalDate = new Date(2026, 9, 11);
      const statsPreOnly = calculatePlayerSeasonStats(
        "p-yamal",
        matches,
        "FC Barcelona",
        renewalDate,
      );
      expect(statsPreOnly.games).toBe(0);

      const bonus: TransferBonus = {
        id: "b-match-fee",
        name: "Bônus por partida",
        value: 5000,
        category: "performance",
        bonusCategory: "Desempenho",
        metric: "matches",
        isPerOccurrence: true,
        direction: "payable",
        status: "pending",
      };

      const evalBefore = evaluateBonus(
        bonus,
        "p-yamal",
        [],
        matches,
        [],
        "FC Barcelona",
        [],
        renewalDate,
      );
      expect(evalBefore.calculatedProgress).toBe(0);

      const matchesWithPost: Match[] = [
        ...matches,
        {
          matchesId: "m-post-1",
          date: "11/10",
          league: "La Liga",
          homeTeam: "FC Barcelona",
          awayTeam: "Sevilla FC",
          result: "V",
          status: "FINISHED",
          homeScore: 3,
          awayScore: 1,
          playerStats: [
            {
              playerId: "p-yamal",
              minutesPlayed: 90,
              goals: 1,
              assists: 1,
              defenses: 0,
              distanceKm: 10,
              rating: 8.8,
              yellowCard: false,
              redCard: false,
            },
          ],
        },
      ];

      const evalAfter = evaluateBonus(
        bonus,
        "p-yamal",
        [],
        matchesWithPost,
        [],
        "FC Barcelona",
        [],
        renewalDate,
      );
      expect(evalAfter.calculatedProgress).toBe(1);
    });

    it("resolve data real de renovação antiga a partir da proposta concluída e formata Timestamp", () => {
      const seasonStart = new Date(2026, 6, 1);
      const seasonEnd = new Date(2027, 5, 30);
      const gavi = player({
        id: "p-gavi",
        name: "Gavi",
        contract: [
          {
            isRenewal: true,
            seasonId: "s-2026",
            buyValue: 0,
            sellValue: 0,
            fromClub: "",
            leftClub: "",
            dataArrival: seasonStart,
          },
        ],
      });
      const oldProposal: TransferProposal = {
        id: "prop-gavi-renewal",
        careerId: "c-barca",
        seasonId: "s-2026",
        type: "renovacao",
        overallStatus: "concluida",
        playerId: "p-gavi",
        playerName: "Gavi",
        playerNation: "Espanha",
        playerPosition: "CM",
        playerSector: "Meia",
        agreementDate: "11/10/2026",
        finalizedAt: new Date(2026, 9, 11).getTime(),
      };

      const resolved = resolveEffectiveRenewalDate(
        gavi.contract![0],
        gavi,
        0,
        [oldProposal],
        "s-2026",
        { startDate: seasonStart, endDate: seasonEnd },
      );

      expect(resolved).toBeInstanceOf(Date);
      expect(resolved?.getDate()).toBe(11);
      expect(resolved?.getMonth()).toBe(9);
      expect(
        getContractFormattedDate({
          ...gavi.contract![0],
          dataArrival: {
            seconds: Math.floor(new Date(2026, 9, 11, 12, 0, 0).getTime() / 1000),
            nanoseconds: 0,
          } as unknown as Date,
        }),
      ).toBe("11/10");
    });
  });
});
