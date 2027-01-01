// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
  renderHook,
  act,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { PlayerForm } from "../pages/Academy/layouts/AcademyContent/components/Player/forms/components/PlayerForm";
import { TournamentWorkspace } from "../pages/Academy/layouts/AcademyContent/components/Tournament/views/TournamentWorkspace";
import { AcademyPlayersCardContent } from "../pages/Academy/layouts/AcademyContent/components/Cards/contents/AcademyPlayersCardContent";
import { useAcademyViewState } from "../pages/Academy/layouts/AcademyContent/hooks/useAcademyViewState";
import { usePlayerEditor } from "../pages/Academy/layouts/AcademyContent/components/Player/components/PlayerEditor/hooks/usePlayerEditor";
import { AcademyContext } from "../pages/Academy/layouts/contexts/AcademyContext";
import { TEXTS } from "../pages/Academy/layouts/AcademyContent/components/Player/containers/CreateAcademyPlayerForm/constants/TEXTS";
import { toast } from "../common/services/ToastService";
import { Career } from "../common/interfaces/Career";
import {
  AcademyPlayers,
  AcademyTournaments,
} from "../common/interfaces/AcademyData";

const barcaCareer: Career = {
  id: "barca-academy-1",
  clubName: "FC Barcelona",
  nation: "Espanha",
  createdAt: new Date("2025-07-01"),
  teamBadge: "barca.png",
  academy: { name: "La Masia", nickname: "La Masia" },
  clubData: [
    {
      id: "season-1",
      seasonNumber: 1,
      players: [],
      matches: [],
      table: [],
      teams: [],
    },
  ],
} as unknown as Career;

const cubarsi: AcademyPlayers = {
  id: "cubarsi-2",
  name: "Pau Cubarsí",
  nationality: "ESP",
  age: 17,
  sector: "Defesa",
  position: "ZAG",
  overall: 76,
  potential: "90",
  height: 184,
  weight: 75,
  shirtNumber: 2,
  arrivalDate: "10/07/2025",
  status: "academy",
  seasonId: "season-1",
  annotations: "",
  evolutionHistory: [],
};

const bernal: AcademyPlayers = {
  ...cubarsi,
  id: "bernal-28",
  name: "Marc Bernal",
  sector: "Meia",
  position: "VOL",
  shirtNumber: 28,
};

const lamine: AcademyPlayers = {
  ...cubarsi,
  id: "lamine-19",
  name: "Lamine Yamal",
  sector: "Ataque",
  position: "PD",
  overall: 82,
  potential: "94",
  shirtNumber: 19,
};

const mockContextValue = {
  career: barcaCareer,
  seasonId: "season-1",
  seasonNumber: 1,
  isGeral: false,
  allCareers: [barcaCareer],
  allPlayersAcademy: [cubarsi, bernal, lamine],
  playersAcademy: [cubarsi, bernal, lamine],
  tournamentsAcademy: [],
  selectedPlayer: lamine,
  selectedPlayerId: null,
  selectedTournament: undefined,
  selectedTournamentId: null,
  activeCardIndex: null,
  isAddingPlayer: false,
  isAddingTournament: false,
  isPromotingPlayer: false,
  isFocusedViewActive: false,
  isAnimationDisabled: false,
  playerClick: vi.fn(),
  tournamentClick: vi.fn(),
  back: vi.fn(),
  setActiveCardIndex: vi.fn(),
  setIsAddingPlayer: vi.fn(),
  setIsAddingTournament: vi.fn(),
  setIsPromotingPlayer: vi.fn(),
  onUpdatePlayer: vi.fn(),
  onDeletePlayer: vi.fn(),
  onReleasePlayer: vi.fn(),
  onUpdateTournamentMetadata: vi.fn(),
  onAddTournamentMatch: vi.fn(),
  onUpdateTournamentMatch: vi.fn(),
  onDeleteTournamentMatch: vi.fn(),
  onDeleteTournament: vi.fn(),
  refetchPlayers: vi.fn(),
  refetchTournaments: vi.fn(),
};

describe("Academy — Setor/Posição, Scroll estável, Retorno ao jogador e Toast único", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("Item 3: permite alterar livremente Setor e Posição em PlayerForm sem resetar para initialData", async () => {
    const onSubmitData = vi.fn().mockResolvedValue(undefined);

    render(
      <MemoryRouter>
        <AcademyContext.Provider value={mockContextValue as never}>
          <PlayerForm
            texts={TEXTS}
            initialData={{
              ...cubarsi,
              evolutionDate: "15/08",
            }}
            isEvolution={true}
            onSubmitData={onSubmitData}
          />
        </AcademyContext.Provider>
      </MemoryRouter>,
    );

    const [sectorTrigger, posTrigger] = screen.getAllByRole("combobox");
    fireEvent.mouseDown(sectorTrigger);
    fireEvent.mouseDown(screen.getByText("Meia"));

    expect(sectorTrigger.textContent).toBe("Meia");

    // Posição é atualizada para as opções do setor Meia e pode ser trocada para MC
    fireEvent.mouseDown(posTrigger);
    fireEvent.mouseDown(screen.getByText("MC"));
    expect(posTrigger.textContent).toBe("MC");

    fireEvent.submit(document.querySelector("form")!);

    await waitFor(() => {
      expect(onSubmitData).toHaveBeenCalledWith(
        expect.objectContaining({
          sector: "Meia",
          position: "MC",
        }),
      );
    });
  });

  it("Item 6: atualizar selectedTournament com nova referência não dispara novo scroll em useEntityWorkspace e voltar rola para o card da partida", () => {
    vi.useFakeTimers();
    const scrollToSpy = vi.fn();
    window.scrollTo = scrollToSpy;

    const match1 = {
      id: "m1",
      date: "10/08",
      opponentTeam: "Real Madrid B",
      result: "Vitória" as const,
      userGoals: 3,
      opponentGoals: 1,
      status: "FINISHED" as const,
      lineup: [],
      playerStats: [],
    };
    const match2 = {
      ...match1,
      id: "m2",
      opponentTeam: "Valencia Mestalla",
    };
    const match3 = {
      ...match1,
      id: "m3",
      opponentTeam: "Atlético Madrileño",
    };

    const tournament: AcademyTournaments = {
      id: "copa-la-masia",
      name: "Copa La Masia Juvenil",
      date: "10/08/2025",
      totalMatches: 3,
      matches: [match1, match2, match3],
      tournamentResult: "",
      isChampion: false,
    };

    const { rerender } = render(
      <MemoryRouter>
        <AcademyContext.Provider value={mockContextValue as never}>
          <TournamentWorkspace selectedTournament={tournament} />
        </AcademyContext.Provider>
      </MemoryRouter>,
    );

    act(() => {
      vi.advanceTimersByTime(200);
    });
    scrollToSpy.mockClear();

    // Abrir lista de partidas e entrar na Partida 3
    fireEvent.click(screen.getByText("Ver Partidas"));
    act(() => {
      vi.advanceTimersByTime(200);
    });
    scrollToSpy.mockClear();

    const enterButtons = screen.getAllByRole("button", {
      name: /Gerenciar|Entrar/i,
    });
    fireEvent.click(enterButtons[2]);
    act(() => {
      vi.advanceTimersByTime(200);
    });
    scrollToSpy.mockClear();

    // Nova referência do mesmo torneio (ex.: escalar Lamine Yamal) NÃO deve disparar scrollTo do useEntityWorkspace
    rerender(
      <MemoryRouter>
        <AcademyContext.Provider value={mockContextValue as never}>
          <TournamentWorkspace
            selectedTournament={{
              ...tournament,
              matches: [...tournament.matches],
            }}
          />
        </AcademyContext.Provider>
      </MemoryRouter>,
    );

    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(scrollToSpy).not.toHaveBeenCalled();

    // Voltar para Partidas deve mirar o card #academy-match-card-m3
    const backBtn = screen.getByText("Voltar para Partidas");
    fireEvent.click(backBtn);

    const card3 = document.getElementById("academy-match-card-m3");
    expect(card3).not.toBeNull();
    if (card3) {
      card3.getBoundingClientRect = () =>
        ({ top: 420, left: 0, bottom: 520, right: 300, width: 300, height: 100 }) as DOMRect;
    }

    act(() => {
      vi.advanceTimersByTime(200);
    });

    expect(scrollToSpy).toHaveBeenCalledWith({
      top: 407,
      behavior: "smooth",
    });

    vi.useRealTimers();
  });

  it("Item 7A: clicar em jogador da base no DashboardGrid ativa isFocusedViewActive e voltar restaura scroll no item clicado", () => {
    const scrollToSpy = vi.fn();
    window.scrollTo = scrollToSpy;
    const rafSpy = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((cb: FrameRequestCallback) => {
        cb(0);
        return 1;
      });

    const { result } = renderHook(() => useAcademyViewState(barcaCareer.id));

    render(
      <AcademyPlayersCardContent
        playersAcademy={[cubarsi, bernal, lamine]}
        allPlayersAcademy={[cubarsi, bernal, lamine]}
        playerListMode="academy"
        activeCardIndex={null}
        selectedPlayerId={result.current.selectedPlayerId}
        onPlayerClick={(id) => result.current.playerClick(id)}
        playerSort="overall"
      />,
    );

    const bernalEl = document.getElementById("academy-player-item-bernal-28");
    expect(bernalEl).not.toBeNull();
    bernalEl!.getBoundingClientRect = () =>
      ({ top: 150, left: 0, bottom: 200, right: 300, width: 300, height: 50 }) as DOMRect;

    act(() => {
      result.current.playerClick("bernal-28");
    });

    expect(result.current.selectedPlayerId).toBe("bernal-28");
    expect(result.current.isFocusedViewActive).toBe(true);

    // Simula lista rolada para baixo ao fechar
    bernalEl!.getBoundingClientRect = () =>
      ({ top: 650, left: 0, bottom: 700, right: 300, width: 300, height: 50 }) as DOMRect;

    act(() => {
      result.current.back();
    });

    expect(result.current.selectedPlayerId).toBeNull();
    expect(scrollToSpy).toHaveBeenCalledWith({
      top: 500,
      behavior: "smooth",
    });

    rafSpy.mockRestore();
  });

  it("Item 8: salvar evolução ou edição em usePlayerEditor exibe apenas 1 toast.success", async () => {
    const toastSpy = vi.spyOn(toast, "success").mockImplementation(() => "");
    const onUpdatePlayer = vi.fn().mockImplementation(async () => {
      toast.success("Jogador atualizado com sucesso!");
    });

    const { result } = renderHook(
      () =>
        usePlayerEditor({
          player: lamine,
          career: barcaCareer,
          seasonId: "season-1",
          onUpdatePlayer,
        }),
      {
        wrapper: ({ children }) => (
          <AcademyContext.Provider value={mockContextValue as never}>
            {children}
          </AcademyContext.Provider>
        ),
      },
    );

    await act(async () => {
      await result.current.handleUpdate({
        ...lamine,
        overall: 84,
        evolutionDate: "20/08",
      });
    });

    expect(onUpdatePlayer).toHaveBeenCalledTimes(1);
    expect(toastSpy).toHaveBeenCalledTimes(1);
  });
});
