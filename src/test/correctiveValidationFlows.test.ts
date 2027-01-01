// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { buildFormFields } from "../pages/Match/components/MatchDetailsTab/views/AddDetails/helpers/buildFormFields";
import { usePlayerEditor } from "../pages/Academy/layouts/AcademyContent/components/Player/components/PlayerEditor/hooks/usePlayerEditor";
import { useAddTransferPlayerActions } from "../layout/SectionView/features/ClubTabs/SquadTab/views/AddTransferPlayer/hooks/useAddTransferPlayerActions";
import { useManageMatch } from "../pages/Academy/layouts/AcademyContent/components/Tournament/features/Match/components/ManageMatchView/hooks/useManageMatch";
import { toast } from "../common/services/ToastService";
import type { Career } from "../common/interfaces/Career";
import type { ClubData } from "../common/interfaces/club/clubData";
import type { AcademyPlayers, AcademyTournaments } from "../common/interfaces/AcademyData";

const { mockUpdateTournamentMatch, mockAcademyContext } = vi.hoisted(() => {
  const mockUpdateTournamentMatch = vi.fn(async () => {});
  const mockAcademyContext = {
    editingEvolutionEvent: null,
    setEditingEvolutionEvent: vi.fn(),
    playersAcademy: [] as AcademyPlayers[],
    allPlayersAcademy: [] as AcademyPlayers[],
    selectedTournament: undefined as AcademyTournaments | undefined,
    allTournamentsAcademy: [] as AcademyTournaments[],
    onUpdateTournamentMatch: mockUpdateTournamentMatch,
    career: {
      id: "c1",
      clubName: "FC Barcelona",
      managerName: "Hansi Flick",
      nation: "ESP",
      createdAt: new Date("2024-07-01T00:00:00Z"),
      teamBadge: "",
      colorsTeams: ["#004D98", "#A50044"],
      trophies: [],
      clubData: [],
    } as Career,
  };
  return { mockUpdateTournamentMatch, mockAcademyContext };
});

vi.mock(
  "../pages/Academy/layouts/contexts/AcademyContext/hooks/useAcademyContext",
  () => ({
    useAcademyContext: () => mockAcademyContext,
  }),
);

vi.mock("../common/services/ToastService", () => ({
  toast: {
    warning: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
    info: vi.fn(),
  },
}));

vi.mock("../common/services/ServicePlayers", () => ({
  ServicePlayers: {
    getPlayersBySeason: vi.fn(async () => []),
    editPlayerInSeason: vi.fn(async () => {}),
    addPlayerToSeason: vi.fn(async () => ({ id: "p-new" })),
  },
}));

const baseCareer: Career = mockAcademyContext.career;
const baseSeason: ClubData = {
  id: "s1",
  seasonNumber: 1,
  players: [],
  matches: [],
};

describe("Fase corretiva — Fluxos reais de validação", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("AddDetails/buildFormFields aplica normalização NFD em getFilteredOpponentOptions", () => {
    const sections = buildFormFields(
      false,
      false,
      0,
      0,
      0,
      0,
      [],
      {},
      "FC Barcelona",
      "Real Madrid",
      { opponentMvpName: "Jose" },
      ["José María", "N'Golo Kanté", "Vinícius Júnior"],
    );
    const mvpField = sections[0].fields[2][0];
    expect(mvpField.options).toEqual(["José María"]);

    const sectionsAccented = buildFormFields(
      false,
      false,
      0,
      0,
      0,
      0,
      [],
      {},
      "FC Barcelona",
      "Real Madrid",
      { opponentMvpName: "Kante" },
      ["José María", "N'Golo Kanté"],
    );
    expect(sectionsAccented[0].fields[2][0].options).toEqual(["N'Golo Kanté"]);
  });

  it("usePlayerEditor.handleUpdateDates rejeita 31/02 antes de chamar onUpdatePlayer", async () => {
    const onUpdatePlayer = vi.fn(async () => {});
    const player: AcademyPlayers = {
      id: "a1",
      name: "Lamine Yamal",
      nationality: "ESP",
      sector: "Ataque",
      position: "PD",
      overall: 75,
      potential: "88-95",
      height: 178,
      weight: 68,
      age: 16,
      arrivalDate: "01/07/2024",
      annotations: "",
      status: "promoted",
      exitDate: "15/08/2024",
      evolutionHistory: [],
    };

    const { result } = renderHook(() =>
      usePlayerEditor({
        player,
        career: baseCareer,
        seasonId: "s1",
        onUpdatePlayer,
      }),
    );

    act(() => {
      result.current.setExitDate("31/02");
    });

    await act(async () => {
      await result.current.handleUpdateDates({
        preventDefault: () => {},
      } as React.FormEvent);
    });

    expect(onUpdatePlayer).not.toHaveBeenCalled();
    expect(toast.warning).toHaveBeenCalled();

    act(() => {
      result.current.setExitDate("29/02");
    });

    await act(async () => {
      await result.current.handleUpdateDates({
        preventDefault: () => {},
      } as React.FormEvent);
    });

    expect(onUpdatePlayer).toHaveBeenCalledTimes(1);
  });

  it("useAddTransferPlayerActions.handleSaveTransfer valida contractUntil, signingBonus, agentFee e dateArrival na etapa final", async () => {
    const baseParams = {
      career: baseCareer,
      season: baseSeason,
      onClose: vi.fn(),
      booleanValues: {},
      transferType: "Compra" as const,
      setIsLoading: vi.fn(),
    };

    const { result: invalidDateHook } = renderHook(() =>
      useAddTransferPlayerActions({
        ...baseParams,
        formValues: {
          playerName: "Pedri González",
          fromClub: "Las Palmas",
          position: "MC",
          sector: "Meia",
          buyValue: "20M",
          salary: "100k",
          contractUntil: "31/02/2025",
        },
      }),
    );

    await act(async () => {
      await invalidDateHook.current.handleSaveTransfer();
    });
    expect(toast.warning).toHaveBeenCalled();
    expect(baseParams.onClose).not.toHaveBeenCalled();

    vi.clearAllMocks();

    const { result: invalidArrivalHook } = renderHook(() =>
      useAddTransferPlayerActions({
        ...baseParams,
        formValues: {
          playerName: "Pedri González",
          fromClub: "Las Palmas",
          position: "MC",
          sector: "Meia",
          buyValue: "20M",
          salary: "100k",
          contractUntil: "30/06/2030",
          signingBonus: "-5M",
          dateArrival: "31/02",
        },
      }),
    );

    await act(async () => {
      await invalidArrivalHook.current.handleSaveTransfer();
    });
    expect(toast.warning).toHaveBeenCalled();
    expect(baseParams.onClose).not.toHaveBeenCalled();
  });

  it("Academy useManageMatch bloqueia placar negativo e nota > 10 antes de persistir", async () => {
    const tournament: AcademyTournaments = {
      id: "t1",
      name: "Copa Base",
      date: "01/08/2024",
      totalMatches: 1,
      tournamentResult: "",
      isChampion: false,
      matches: [
        {
          id: "am1",
          date: "01/08",
          opponentTeam: "Rival",
          userGoals: 0,
          opponentGoals: 0,
          result: "SCHEDULED",
          lineup: [
            {
              playerId: "a1",
              playerName: "Junior",
              goals: 1,
              assists: 0,
              rating: 11,
              defesas: 0,
            },
          ],
        },
      ],
    };
    mockAcademyContext.selectedTournament = tournament;
    mockAcademyContext.allTournamentsAcademy = [tournament];

    const { result } = renderHook(() =>
      useManageMatch(tournament.matches[0], vi.fn()),
    );

    act(() => {
      result.current.setUserGoals(-1);
      result.current.setOpponentGoals(0);
    });

    await act(async () => {
      await result.current.handleSave();
    });

    expect(mockUpdateTournamentMatch).not.toHaveBeenCalled();
    expect(toast.warning).toHaveBeenCalled();

    vi.clearAllMocks();

    await act(async () => {
      await result.current.handleSavePlayerStats("a1");
    });

    expect(mockUpdateTournamentMatch).not.toHaveBeenCalled();
    expect(toast.warning).toHaveBeenCalled();
  });
});
