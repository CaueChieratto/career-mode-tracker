// @vitest-environment jsdom
import React from "react";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  cleanup,
  act,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { Match as MatchPage } from "../pages/Match";
import { useMatchData } from "../pages/Match/hooks/useMatchData";
import { Career } from "../common/interfaces/Career";
import { ClubData } from "../common/interfaces/club/clubData";
import { Match } from "../common/interfaces/Match";
import { ServiceMatches } from "../common/services/ServiceMatches";
import * as useCareerHook from "../common/hooks/Career/UseCareer";

vi.mock("swiper/react", () => ({
  Swiper: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="swiper">{children}</div>
  ),
  SwiperSlide: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="swiper-slide">{children}</div>
  ),
}));

vi.mock("../contexts/SeasonThemeContext", () => ({
  SeasonThemeProvider: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="season-theme-provider">{children}</div>
  ),
  useSeasonTheme: () => ({ clubColor: "#004d98", darkClubColor: "#a50044" }),
}));

vi.mock("../components/HeaderSeason", () => ({
  default: ({
    titleTextMatch,
    match,
  }: {
    titleTextMatch?: string;
    match?: Match;
  }) => (
    <header data-testid="header-season">
      <span>{titleTextMatch}</span>
      <span data-testid="match-score">
        {match?.homeScore ?? 0}-{match?.awayScore ?? 0}
      </span>
      <span data-testid="match-possession">
        {match?.homePossession ?? "-"}
      </span>
      <span data-testid="match-formation">
        {match?.lineup?.formation ?? "-"}
      </span>
      <span data-testid="match-player-stats-count">
        {match?.playerStats?.length ?? 0}
      </span>
    </header>
  ),
}));

vi.mock("../ui/Navbar", () => ({
  default: () => <nav data-testid="navbar" />,
}));

vi.mock("../ui/BottomMenu", () => ({
  default: () => <footer data-testid="bottom-menu" />,
}));

vi.mock("../components/Load", () => ({
  default: () => <div data-testid="load-spinner">Carregando...</div>,
}));

vi.mock("../components/ContainerButton", () => ({
  default: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));

vi.mock("../pages/Match/components/LineupTab/components/PlayerMatchModal", () => ({
  PlayerMatchModal: () => null,
}));

let latestOnSaved: ((updatedFields: Partial<Match>) => void) | undefined;

vi.mock("../pages/Match/config/matchTabsConfig", () => ({
  getMatchTabsConfig: () => [
    {
      title: "Detalhes",
      component: ({
        match,
        onSaved,
      }: {
        match: Match;
        onSaved?: (updated: Partial<Match>) => void;
      }) => {
        latestOnSaved = onSaved;
        return (
          <div data-testid="match-tab-content">
            <span>Partida: {match.matchesId}</span>
          </div>
        );
      },
    },
  ],
}));

vi.mock("../common/hooks/Modal/UseModalManager", () => ({
  useModalManager: () => ({ activeModal: "NONE" }),
}));

const baseMatch: Match = {
  matchesId: "match-fcb-rma-1",
  homeTeam: "FC Barcelona",
  awayTeam: "Real Madrid",
  homeScore: 2,
  awayScore: 1,
  league: "La Liga",
  date: "10/10/2026",
  status: "FINISHED",
  result: "V",
  homePossession: 58,
  lineup: {
    formation: "4-3-3",
    goalkeeper: { slotId: "gk", playerId: null, playerName: null },
    lines: [],
    bench: [],
  },
  playerStats: [
    {
      playerId: "lamine-yamal",
      name: "Lamine Yamal",
      position: "PD",
      overall: 86,
      goals: 1,
      assists: 1,
      rating: 8.8,
      minutesPlayed: 90,
    } as unknown as NonNullable<Match["playerStats"]>[number],
  ],
};

const createHydratedSeason = (matchOverride: Match = baseMatch): ClubData =>
  ({
    id: "season-1",
    seasonNumber: 1,
    players: [],
    matches: [matchOverride],
  }) as unknown as ClubData;

const createUnhydratedSeason = (): ClubData =>
  ({
    id: "season-1",
    seasonNumber: 1,
  }) as unknown as ClubData;

const createCareer = (
  season: ClubData,
  updatedAt = 1000,
): Career => ({
  id: "career-barca",
  clubName: "FC Barcelona",
  managerName: "Hansi Flick",
  createdAt: new Date("2026-07-01"),
  updatedAt,
  teamBadge: "barca.png",
  nation: "Espanha",
  colorsTeams: [],
  trophies: [],
  clubData: [season],
});

const renderMatchRoute = () =>
  render(
    <MemoryRouter
      initialEntries={["/Career/career-barca/Season/season-1/Match/match-fcb-rma-1"]}
    >
      <Routes>
        <Route
          path="/Career/:careerId/Season/:seasonId/Match/:matchesId"
          element={<MatchPage />}
        />
      </Routes>
    </MemoryRouter>,
  );

describe("Match save & hydration recovery", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    latestOnSaved = undefined;
    vi.spyOn(ServiceMatches, "getMatchPlayerStats").mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
  });

  const runSaveFlowTest = async (
    patch: Partial<Match>,
    assertUpdated: () => void,
  ) => {
    let storeCareers: Career[] = [createCareer(createHydratedSeason(), 1000)];
    let hydrationStatus: "hydrated" | "hydrating" | "unhydrated" = "hydrated";
    let resolveHydration: ((season: ClubData) => void) | null = null;

    const ensureSeasonHydrated = vi.fn().mockImplementation(
      () =>
        new Promise<ClubData>((resolve) => {
          resolveHydration = (hydrated) => {
            hydrationStatus = "hydrated";
            storeCareers = [createCareer(hydrated, 2000)];
            resolve(hydrated);
          };
        }),
    );

    vi.spyOn(useCareerHook, "useCareers").mockImplementation(() => ({
      careers: storeCareers,
      loading: false,
      hydrationByCareer: { "career-barca": { "season-1": hydrationStatus } },
      ensureSeasonHydrated,
    }));

    const { rerender } = renderMatchRoute();

    await waitFor(() => {
      expect(screen.getByTestId("match-tab-content")).toBeTruthy();
    });

    // Simula o salvamento local (onSaved -> updateLocalMatch)
    await act(async () => {
      latestOnSaved?.(patch);
    });

    // Simula o listener onSnapshot disparado após atualização de career.updatedAt no Firestore,
    // entregando a temporada temporariamente desidratada (sem matches/players)
    hydrationStatus = "unhydrated";
    storeCareers = [createCareer(createUnhydratedSeason(), 2000)];

    rerender(
      <MemoryRouter
        initialEntries={[
          "/Career/career-barca/Season/season-1/Match/match-fcb-rma-1",
        ]}
      >
        <Routes>
          <Route
            path="/Career/:careerId/Season/:seasonId/Match/:matchesId"
            element={<MatchPage />}
          />
        </Routes>
      </MemoryRouter>,
    );

    // Durante a desidratação, NÃO pode exibir NotFoundDisplay e deve manter a partida visível
    expect(
      screen.queryByText(
        "Não foi possível encontrar os dados para esta temporada.",
      ),
    ).toBeNull();
    expect(screen.getByTestId("match-tab-content")).toBeTruthy();
    expect(ensureSeasonHydrated).toHaveBeenCalledWith("career-barca", "season-1");

    // Resolve a reidratação com os dados atualizados persistidos
    const updatedMatch: Match = { ...baseMatch, ...patch };
    await act(async () => {
      resolveHydration?.(createHydratedSeason(updatedMatch));
    });

    rerender(
      <MemoryRouter
        initialEntries={[
          "/Career/career-barca/Season/season-1/Match/match-fcb-rma-1",
        ]}
      >
        <Routes>
          <Route
            path="/Career/:careerId/Season/:seasonId/Match/:matchesId"
            element={<MatchPage />}
          />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(
        screen.queryByText(
          "Não foi possível encontrar os dados para esta temporada.",
        ),
      ).toBeNull();
      expect(screen.getByTestId("match-tab-content")).toBeTruthy();
      assertUpdated();
    });
  };

  it("preserva a tela ao salvar detalhes da partida mesmo com desidratação pelo listener", async () => {
    await runSaveFlowTest(
      { homeScore: 4, awayScore: 1 },
      () => {
        expect(screen.getByTestId("match-score").textContent).toBe("4-1");
      },
    );
  });

  it("preserva a tela ao salvar estatísticas da partida mesmo com desidratação pelo listener", async () => {
    await runSaveFlowTest(
      { homePossession: 67 },
      () => {
        expect(screen.getByTestId("match-possession").textContent).toBe("67");
      },
    );
  });

  it("preserva a tela ao salvar escalação mesmo com desidratação pelo listener", async () => {
    await runSaveFlowTest(
      {
        lineup: {
          formation: "4-2-3-1",
          goalkeeper: { slotId: "gk", playerId: null, playerName: null },
          lines: [],
          bench: [],
        },
      },
      () => {
        expect(screen.getByTestId("match-formation").textContent).toBe("4-2-3-1");
      },
    );
  });

  it("preserva a tela ao salvar estatísticas de jogador mesmo com desidratação pelo listener", async () => {
    await runSaveFlowTest(
      {
        playerStats: [
          ...baseMatch.playerStats!,
          {
            playerId: "pedri",
            name: "Pedri",
            position: "MC",
            overall: 88,
            goals: 1,
            assists: 0,
            rating: 8.5,
            minutesPlayed: 90,
          } as unknown as NonNullable<Match["playerStats"]>[number],
        ],
      },
      () => {
        expect(
          screen.getByTestId("match-player-stats-count").textContent,
        ).toBe("2");
      },
    );
  });

  it("recupera corretamente o acesso direto à rota Match após F5 com temporada inicialmente não hidratada", async () => {
    let storeLoading = true;
    let storeCareers: Career[] = [];
    let hydrationStatus: "hydrated" | "hydrating" | "unhydrated" = "unhydrated";
    let resolveHydration: ((season: ClubData) => void) | null = null;

    const ensureSeasonHydrated = vi.fn().mockImplementation(
      () =>
        new Promise<ClubData>((resolve) => {
          resolveHydration = (hydrated) => {
            hydrationStatus = "hydrated";
            storeCareers = [createCareer(hydrated, 1000)];
            resolve(hydrated);
          };
        }),
    );

    vi.spyOn(useCareerHook, "useCareers").mockImplementation(() => ({
      careers: storeCareers,
      loading: storeLoading,
      hydrationByCareer: { "career-barca": { "season-1": hydrationStatus } },
      ensureSeasonHydrated,
    }));

    const { rerender } = renderMatchRoute();

    // 1. Estado inicial de F5 (loading: true) -> Load, sem NotFoundDisplay
    expect(screen.getByTestId("load-spinner")).toBeTruthy();
    expect(
      screen.queryByText(
        "Não foi possível encontrar os dados para esta temporada.",
      ),
    ).toBeNull();

    // 2. Snapshot chega com temporada ainda não hidratada
    storeLoading = false;
    storeCareers = [createCareer(createUnhydratedSeason(), 1000)];

    rerender(
      <MemoryRouter
        initialEntries={[
          "/Career/career-barca/Season/season-1/Match/match-fcb-rma-1",
        ]}
      >
        <Routes>
          <Route
            path="/Career/:careerId/Season/:seasonId/Match/:matchesId"
            element={<MatchPage />}
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(ensureSeasonHydrated).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("load-spinner")).toBeTruthy();
    expect(
      screen.queryByText(
        "Não foi possível encontrar os dados para esta temporada.",
      ),
    ).toBeNull();

    // 3. Hidratação conclui e a partida é exibida
    await act(async () => {
      resolveHydration?.(createHydratedSeason());
    });

    rerender(
      <MemoryRouter
        initialEntries={[
          "/Career/career-barca/Season/season-1/Match/match-fcb-rma-1",
        ]}
      >
        <Routes>
          <Route
            path="/Career/:careerId/Season/:seasonId/Match/:matchesId"
            element={<MatchPage />}
          />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("match-tab-content")).toBeTruthy();
    });
    expect(
      screen.queryByText(
        "Não foi possível encontrar os dados para esta temporada.",
      ),
    ).toBeNull();
  });

  it("exibe NotFoundDisplay quando a temporada está hidratada e a partida realmente não existe", async () => {
    vi.spyOn(useCareerHook, "useCareers").mockReturnValue({
      careers: [createCareer(createHydratedSeason(), 1000)],
      loading: false,
      hydrationByCareer: { "career-barca": { "season-1": "hydrated" } },
      ensureSeasonHydrated: vi.fn(),
    });

    render(
      <MemoryRouter
        initialEntries={[
          "/Career/career-barca/Season/season-1/Match/match-inexistente",
        ]}
      >
        <Routes>
          <Route
            path="/Career/:careerId/Season/:seasonId/Match/:matchesId"
            element={<MatchPage />}
          />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(
        screen.getByText(
          "Não foi possível encontrar os dados para esta temporada.",
        ),
      ).toBeTruthy();
    });
  });

  it("não sobrescreve alterações locais mais recentes de updateLocalMatch quando uma hidratação atrasada resolve", async () => {
    let storeCareers: Career[] = [createCareer(createHydratedSeason(), 1000)];
    let hydrationStatus: "hydrated" | "hydrating" | "unhydrated" = "hydrated";
    let resolveHydration: ((season: ClubData) => void) | null = null;

    const ensureSeasonHydrated = vi.fn().mockImplementation(
      () =>
        new Promise<ClubData>((resolve) => {
          resolveHydration = (hydrated) => {
            hydrationStatus = "hydrated";
            storeCareers = [createCareer(hydrated, 2000)];
            resolve(hydrated);
          };
        }),
    );

    vi.spyOn(useCareerHook, "useCareers").mockImplementation(() => ({
      careers: storeCareers,
      loading: false,
      hydrationByCareer: { "career-barca": { "season-1": hydrationStatus } },
      ensureSeasonHydrated,
    }));

    const { rerender } = renderMatchRoute();

    await waitFor(() => {
      expect(screen.getByTestId("match-tab-content")).toBeTruthy();
    });

    // Primeiro salvamento: posse 62%
    await act(async () => {
      latestOnSaved?.({ homePossession: 62 });
    });

    // Listener entrega snapshot desidratado
    hydrationStatus = "unhydrated";
    storeCareers = [createCareer(createUnhydratedSeason(), 2000)];
    rerender(
      <MemoryRouter
        initialEntries={[
          "/Career/career-barca/Season/season-1/Match/match-fcb-rma-1",
        ]}
      >
        <Routes>
          <Route
            path="/Career/:careerId/Season/:seasonId/Match/:matchesId"
            element={<MatchPage />}
          />
        </Routes>
      </MemoryRouter>,
    );

    // Segundo salvamento local ocorre antes da hidratação resolver: posse 71%
    await act(async () => {
      latestOnSaved?.({ homePossession: 71 });
    });

    // Hidratação atrasada resolve com o valor antigo da primeira gravação (62%)
    await act(async () => {
      resolveHydration?.(
        createHydratedSeason({ ...baseMatch, homePossession: 62 }),
      );
    });

    rerender(
      <MemoryRouter
        initialEntries={[
          "/Career/career-barca/Season/season-1/Match/match-fcb-rma-1",
        ]}
      >
        <Routes>
          <Route
            path="/Career/:careerId/Season/:seasonId/Match/:matchesId"
            element={<MatchPage />}
          />
        </Routes>
      </MemoryRouter>,
    );

    // A alteração local mais recente (71%) deve ser preservada
    await waitFor(() => {
      expect(screen.getByTestId("match-possession").textContent).toBe("71");
    });
  });

  it("evita leituras duplicadas de getMatchPlayerStats quando updateLocalMatch cancela busca em voo", async () => {
    let resolveStats: ((stats: NonNullable<Match["playerStats"]>) => void) | null =
      null;
    vi.spyOn(ServiceMatches, "getMatchPlayerStats").mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveStats = resolve;
        }),
    );

    vi.spyOn(useCareerHook, "useCareers").mockReturnValue({
      careers: [createCareer(createHydratedSeason(), 1000)],
      loading: false,
      hydrationByCareer: { "career-barca": { "season-1": "hydrated" } },
      ensureSeasonHydrated: vi.fn(),
    });

    const Wrapper = () => {
      const data = useMatchData();
      return (
        <div>
          <span data-testid="hook-score">
            {data.match?.homeScore ?? "-"}
          </span>
          <button
            type="button"
            onClick={() => data.updateLocalMatch({ homeScore: 5 })}
          >
            Atualizar
          </button>
        </div>
      );
    };

    render(
      <MemoryRouter
        initialEntries={[
          "/Career/career-barca/Season/season-1/Match/match-fcb-rma-1",
        ]}
      >
        <Routes>
          <Route
            path="/Career/:careerId/Season/:seasonId/Match/:matchesId"
            element={<Wrapper />}
          />
        </Routes>
      </MemoryRouter>,
    );

    // Atualização local acontece enquanto getMatchPlayerStats ainda está em voo
    await act(async () => {
      screen.getByText("Atualizar").click();
    });
    expect(screen.getByTestId("hook-score").textContent).toBe("5");

    // Resposta antiga da subcoleção chega depois e não deve sobrescrever nem quebrar estado
    await act(async () => {
      resolveStats?.([]);
    });
    expect(screen.getByTestId("hook-score").textContent).toBe("5");
  });
});
