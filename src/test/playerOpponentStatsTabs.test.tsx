// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import SeasonsPlayerTab from "../layout/SectionView/features/PlayerTabs/SeasonsPlayerTab";
import TotalPlayerTab from "../layout/SectionView/features/PlayerTabs/TotalPlayerTab";
import { aggregatePlayerOpponentStats } from "../layout/SectionView/features/PlayerTabs/helpers/aggregatePlayerOpponentStats";
import { ClubData } from "../common/interfaces/club/clubData";
import {
  career,
  season,
  player,
  match,
  stat,
  leagueStats,
} from "./factories/domain";

vi.mock("../common/services/Firebase", () => ({
  auth: { currentUser: { uid: "user_barca_123" } },
  db: {},
}));

const emptyToasts: unknown[] = [];

vi.mock("../common/services/ToastService", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  },
  toastStore: {
    subscribe: vi.fn(() => vi.fn()),
    getSnapshot: vi.fn(() => emptyToasts),
  },
}));

vi.mock("../common/hooks/Seasons/UseSeasonTheme", () => ({
  useSeasonTheme: () => ({
    clubColor: "#004d98",
    activeStyle: {
      color: "#ffffff",
      darkClubColor: "#a50044",
      backgroundColor: "#004d98",
      primaryColor: "#004d98",
    },
  }),
}));

describe("Player Tabs: Por Ligas vs Por Oponentes (FC Barcelona)", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  const pedriSeason1 = player({
    id: "p_pedri",
    name: "Pedri",
    position: "MC",
    overall: 89,
    statsLeagues: [
      leagueStats(
        {
          games: 2,
          goals: 2,
          assists: 1,
          rating: 8.5,
        },
        "LaLiga",
      ),
    ],
  });

  const pedriSeason2 = player({
    id: "p_pedri",
    name: "Pedri",
    position: "MC",
    overall: 90,
    statsLeagues: [
      leagueStats(
        {
          games: 1,
          goals: 1,
          assists: 2,
          rating: 9.0,
        },
        "LaLiga",
      ),
    ],
  });

  const pedriTotal = player({
    id: "p_pedri",
    name: "Pedri",
    position: "MC",
    overall: 90,
    statsLeagues: [
      leagueStats(
        {
          games: 3,
          goals: 3,
          assists: 3,
          rating: 8.67,
        },
        "LaLiga",
      ),
    ],
  });

  const matchVsRealMadridS1 = match({
    matchesId: "m_s1_rma",
    homeTeam: "FC Barcelona",
    awayTeam: "Real Madrid",
    league: "LaLiga",
    status: "FINISHED",
    date: "26/10",
    homeScore: 4,
    awayScore: 0,
    result: "V",
    playerStats: [
      stat({
        playerId: "p_pedri",
        minutesPlayed: 90,
        goals: 1,
        assists: 1,
        rating: 9.0,
      }),
    ],
  });

  const matchVsAtleticoS1 = match({
    matchesId: "m_s1_atm",
    homeTeam: "Atlético de Madrid",
    awayTeam: "FC Barcelona",
    league: "LaLiga",
    status: "FINISHED",
    date: "15/12",
    homeScore: 1,
    awayScore: 2,
    result: "V",
    playerStats: [
      stat({
        playerId: "p_pedri",
        minutesPlayed: 80,
        goals: 1,
        assists: 0,
        rating: 8.0,
      }),
    ],
  });

  const scheduledMatchVsSevilla = match({
    matchesId: "m_s1_sev_sched",
    homeTeam: "FC Barcelona",
    awayTeam: "Sevilla FC",
    league: "LaLiga",
    status: "SCHEDULED",
    date: "20/05",
    playerStats: [
      stat({
        playerId: "p_pedri",
        minutesPlayed: 90,
        goals: 2,
        assists: 0,
        rating: 9.5,
      }),
    ],
  });

  const matchVsRealMadridS2 = match({
    matchesId: "m_s2_rma",
    homeTeam: "Real Madrid",
    awayTeam: "FC Barcelona",
    league: "LaLiga",
    status: "FINISHED",
    date: "10/03",
    homeScore: 0,
    awayScore: 2,
    result: "V",
    playerStats: [
      stat({
        playerId: "p_pedri",
        minutesPlayed: 90,
        goals: 1,
        assists: 2,
        rating: 9.0,
      }),
    ],
  });

  const season1: ClubData = season({
    id: "s_1",
    seasonNumber: 1,
    players: [pedriSeason1],
    matches: [matchVsRealMadridS1, matchVsAtleticoS1, scheduledMatchVsSevilla],
    teams: [
      { name: "Real Madrid", badge: "https://example.com/rma.png" },
      { name: "Atlético de Madrid", badge: "https://example.com/atm.png" },
    ],
  });

  const season2: ClubData = season({
    id: "s_2",
    seasonNumber: 2,
    players: [pedriSeason2],
    matches: [matchVsRealMadridS2],
    teams: [],
  });

  const barcaCareer = career({
    id: "c_barca",
    clubName: "FC Barcelona",
    managerName: "Hansi Flick",
    currency: "EUR",
    nation: "ESP",
    teamBadge: "https://example.com/barca.png",
    colorsTeams: ["#004d98", "#a50044"],
    createdAt: new Date("2024-07-01T00:00:00.000Z"),
    clubData: [season1, season2],
    trophies: [
      {
        leagueName: "LaLiga",
        leagueImage: "/images/leagues/spain/laliga.png",
        seasons: ["24/25"],
      },
    ],
  });

  it("aggregatePlayerOpponentStats agrega partidas finalizadas por clube oponente com fallback de badge", () => {
    const geralOpponents = aggregatePlayerOpponentStats(
      [
        { season: season1, career: barcaCareer },
        { season: season2, career: barcaCareer },
      ],
      pedriTotal,
    );

    expect(geralOpponents).toHaveLength(2);

    const realMadrid = geralOpponents.find(
      (o) => o.leagueName === "Real Madrid",
    );
    expect(realMadrid).toBeDefined();
    expect(realMadrid?.leagueImage).toBe("https://example.com/rma.png");
    expect(realMadrid?.stats.games).toBe(2);
    expect(realMadrid?.stats.goals).toBe(2);
    expect(realMadrid?.stats.assists).toBe(3);
    expect(realMadrid?.stats.cleanSheets).toBe(2);
    expect(realMadrid?.stats.rating).toBe(9);

    const atletico = geralOpponents.find(
      (o) => o.leagueName === "Atlético de Madrid",
    );
    expect(atletico).toBeDefined();
    expect(atletico?.leagueImage).toBe("https://example.com/atm.png");
    expect(atletico?.stats.games).toBe(1);
    expect(atletico?.stats.goals).toBe(1);

    expect(
      geralOpponents.find((o) => o.leagueName === "Sevilla FC"),
    ).toBeUndefined();
  });

  it("SeasonsPlayerTab exibe CustomSelect com Por Ligas padrão e alterna para Por Oponentes sem parte expansível (Temporada vs Geral)", () => {
    render(
      <MemoryRouter initialEntries={["/Career/c_barca/Season/s_1/Player/p_pedri"]}>
        <SeasonsPlayerTab
          career={barcaCareer}
          season={season1}
          player={pedriSeason1}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText("Por Ligas")).toBeTruthy();
    expect(screen.queryByText("Real Madrid")).toBeNull();

    // Switch to Por Oponentes
    fireEvent.mouseDown(screen.getByRole("combobox"));
    fireEvent.mouseDown(screen.getByRole("option", { name: "Por Oponentes" }));

    expect(screen.getByText("Real Madrid")).toBeTruthy();
    expect(screen.getByText("Atlético de Madrid")).toBeTruthy();
    // Opponent rows must not have expandable trophy prompt or total calculator row
    fireEvent.click(screen.getByText("Real Madrid"));
    expect(screen.queryByText(/Não ganhou a/i)).toBeNull();
    expect(screen.queryByText(/Nenhum título na temporada/i)).toBeNull();

    // Switch to Geral route -> shows both seasons
    cleanup();
    render(
      <MemoryRouter initialEntries={["/Career/c_barca/Geral/Player/p_pedri"]}>
        <SeasonsPlayerTab career={barcaCareer} player={pedriTotal} />
      </MemoryRouter>,
    );

    fireEvent.mouseDown(screen.getByRole("combobox"));
    fireEvent.mouseDown(screen.getByRole("option", { name: "Por Oponentes" }));

    expect(screen.getByText("24/25")).toBeTruthy();
    expect(screen.getByText("25/26")).toBeTruthy();
    expect(screen.getAllByText("Real Madrid")).toHaveLength(2);
  });

  it("TotalPlayerTab exibe CustomSelect, respeita Temporada vs Geral e mostra badges dos oponentes sem expansão", () => {
    render(
      <MemoryRouter initialEntries={["/Career/c_barca/Season/s_2/Player/p_pedri"]}>
        <TotalPlayerTab
          career={barcaCareer}
          season={season2}
          player={pedriSeason2}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText("Por Ligas")).toBeTruthy();
    expect(screen.queryByText("Total por Oponente")).toBeNull();

    fireEvent.mouseDown(screen.getByRole("combobox"));
    fireEvent.mouseDown(screen.getByRole("option", { name: "Por Oponentes" }));

    expect(screen.getByText("Total por Oponente")).toBeTruthy();
    expect(screen.queryByText("Total")).toBeNull();
    expect(screen.getByText("Real Madrid")).toBeTruthy();
    // Season 2 only had Real Madrid, not Atlético de Madrid
    expect(screen.queryByText("Atlético de Madrid")).toBeNull();

    // Opponent badge resolved from career fallback even when season2.teams is empty
    const rmaImg = screen.getByAltText("Real Madrid") as HTMLImageElement;
    expect(rmaImg.src).toBe("https://example.com/rma.png");

    // Geral route -> aggregates across both seasons
    cleanup();
    render(
      <MemoryRouter initialEntries={["/Career/c_barca/Geral/Player/p_pedri"]}>
        <TotalPlayerTab career={barcaCareer} player={pedriTotal} />
      </MemoryRouter>,
    );

    fireEvent.mouseDown(screen.getByRole("combobox"));
    fireEvent.mouseDown(screen.getByRole("option", { name: "Por Oponentes" }));

    expect(screen.getByText("Total por Oponente")).toBeTruthy();
    expect(screen.queryByText("Total")).toBeNull();
    expect(screen.getByText("Real Madrid")).toBeTruthy();
    expect(screen.getByText("Atlético de Madrid")).toBeTruthy();
  });
});
