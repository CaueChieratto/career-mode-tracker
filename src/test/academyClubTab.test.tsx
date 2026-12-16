// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { NavigateFunction } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSeasonTabsConfig } from "../common/config/seasonTabsConfig";
import { Buttons } from "../common/elements/Buttons";
import { AcademyPlayers, AcademyTournaments } from "../common/interfaces/AcademyData";
import { Career } from "../common/interfaces/Career";
import { ClubData } from "../common/interfaces/club/clubData";
import { Players } from "../common/interfaces/playersInfo/players";
import { PlayersCrudService } from "../common/services/ServicePlayers/PlayersCrudService";
import { AcademyTab } from "../layout/SectionView/features/ClubTabs/AcademyTab";
import { AcademyService } from "../pages/Academy/layouts/AcademyContent/services/AcademyService";

vi.mock("react-router-dom", async () => {
  const actual =
    await vi.importActual<typeof import("react-router-dom")>(
      "react-router-dom",
    );
  return {
    ...actual,
    useLocation: () => ({ pathname: "/Career/fcb-1/Season/s-1" }),
  };
});

vi.mock("../common/utils/Copy", () => ({
  Copy: vi.fn().mockResolvedValue(true),
}));

vi.mock("../pages/Academy/layouts/AcademyContent/services/AcademyService", () => ({
  AcademyService: {
    getPlayersAcademy: vi.fn(),
    getTournamentsAcademy: vi.fn(),
  },
}));

vi.mock("../common/services/ServicePlayers/PlayersCrudService", () => ({
  PlayersCrudService: {
    getPlayersBySeason: vi.fn().mockResolvedValue([]),
  },
}));

const makeMainPlayer = (
  overrides: Partial<Players> & Pick<Players, "id" | "name" | "shirtNumber">,
): Players => ({
  nation: "Espanha",
  age: 17,
  position: "PD",
  sector: "Ataque",
  overall: 78,
  height: "180",
  weight: "72",
  salary: 0,
  playerValue: 0,
  buy: false,
  sell: false,
  loan: false,
  incomingLoan: false,
  captain: false,
  contractTime: 0,
  contract: [],
  statsLeagues: [],
  ballonDor: 0,
  isAcademy: true,
  ...overrides,
});

const season1: ClubData = {
  id: "s-1",
  seasonNumber: 1,
  teams: [
    {
      name: "Ajax Sub-19",
      badge: "https://example.com/ajax.png",
    },
  ],
  players: [
    makeMainPlayer({
      id: "academy-ap-1",
      name: "Lamine Yamal",
      shirtNumber: "27",
      academyData: {
        id: "ap-1",
        name: "Lamine Yamal",
        nationality: "Espanha",
        age: 17,
        height: 180,
        weight: 72,
        sector: "Ataque",
        position: "PD",
        overall: 78,
        potential: "91-94",
        annotations: "",
        arrivalDate: "2024-08-01",
        status: "promoted",
        evolutionHistory: [],
      },
    }),
    makeMainPlayer({
      id: "academy-ap-new",
      name: "Pau Cubarsí",
      shirtNumber: "33",
      position: "ZAG",
    }),
    makeMainPlayer({
      id: "academy-ap-old",
      name: "Gavi",
      shirtNumber: "6",
      position: "MC",
    }),
    makeMainPlayer({
      id: "academy-ap-no-num",
      name: "Marc Guiu",
      shirtNumber: "",
      position: "ATA",
    }),
  ],
};

const season2: ClubData = {
  id: "s-2",
  seasonNumber: 2,
  players: [
    makeMainPlayer({
      id: "academy-ap-3",
      name: "Pau Cubarsí",
      shirtNumber: "2",
      position: "ZAG",
    }),
  ],
};

const mockCareer: Career = {
  id: "fcb-1",
  clubName: "FC Barcelona",
  managerName: "Hansi Flick",
  nation: "Espanha",
  teamBadge: "",
  trophies: [],
  createdAt: new Date("2025-07-01"),
  colorsTeams: ["#004d98", "#a50044"],
  clubData: [season1, season2],
  academy: {
    name: "La Masia",
    nickname: "La Masia",
    tournament: "La Masia Youth Cup",
  },
};

const promotedYamal: AcademyPlayers = {
  id: "ap-1",
  name: "Lamine Yamal",
  nationality: "Espanha",
  age: 17,
  shirtNumber: 19,
  height: 180,
  weight: 72,
  sector: "Ataque",
  position: "PD",
  overall: 78,
  potential: "91-94",
  annotations: "Canhoto agudo no 1v1, pronto para minutos na La Liga.",
  arrivalDate: "2024-08-01",
  exitDate: "14/01/2025",
  status: "promoted",
  evolutionHistory: [],
};

const stillInAcademy: AcademyPlayers = {
  ...promotedYamal,
  id: "ap-2",
  name: "Toni Fernández",
  status: "academy",
  annotations: "Ainda em desenvolvimento na base.",
};

const promotedCubarsi: AcademyPlayers = {
  ...promotedYamal,
  id: "ap-3",
  name: "Pau Cubarsí",
  shirtNumber: 2,
  sector: "Defesa",
  position: "ZAG",
  overall: 74,
  potential: "88-92",
  annotations: "Saída de bola limpa quebrando linhas.",
  exitDate: "03/09/2025",
  status: "promoted",
};

const youthCup: AcademyTournaments = {
  id: "t-1",
  name: "La Masia Youth Cup",
  date: "2025-07-10",
  totalMatches: 2,
  tournamentResult: "Campeão",
  isChampion: true,
  matches: [
    {
      id: "m-1",
      date: "2025-07-10",
      opponentTeam: "Ajax Sub-19",
      userGoals: 2,
      opponentGoals: 0,
      lineup: [
        {
          playerId: "ap-1",
          playerName: "Lamine Yamal",
          goals: 1,
          assists: 1,
          rating: 8.5,
        },
      ],
    },
    {
      id: "m-2",
      date: "2025-07-12",
      opponentTeam: "Real Madrid Sub-19",
      userGoals: 3,
      opponentGoals: 1,
      lineup: [
        {
          playerId: "ap-1",
          playerName: "Lamine Yamal",
          goals: 2,
          assists: 0,
          rating: 9.0,
        },
        {
          playerId: "ap-3",
          playerName: "Pau Cubarsí",
          goals: 0,
          assists: 0,
          rating: 7.9,
        },
      ],
    },
  ],
};

describe("Club AcademyTab (Base) e configuração de abas", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(PlayersCrudService.getPlayersBySeason).mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
  });

  it("posiciona Base à esquerda de Finanças e troca os botões entre Base e Geral", () => {
    const fakeNavigate = vi.fn();
    const tabs = getSeasonTabsConfig(
      mockCareer,
      "s-1",
      fakeNavigate as unknown as NavigateFunction,
      false,
    );

    expect(tabs[0].title).toBe("Base");
    expect(tabs[1].title).toBe("Finanças");
    expect(tabs[2].title).toBe("Elenco");

    expect(tabs[0].actionButton).toBe(Buttons.EnterAcademy);

    const geralTab = tabs.find((t) => t.title === "Geral");
    expect(geralTab?.actionButton).toBe(Buttons.ChangeClubColors);
  });

  it("exibe apenas jogadores promovidos com numeração no time principal, notas fechadas por padrão, botão de copiar e jogadores do torneio", async () => {
    const { Copy } = await import("../common/utils/Copy");
    const promotedWithoutNumber: AcademyPlayers = {
      ...promotedYamal,
      id: "ap-no-num",
      name: "Marc Guiu",
      shirtNumber: 9,
      status: "promoted",
    };

    vi.mocked(AcademyService.getPlayersAcademy).mockResolvedValue([
      promotedYamal,
      stillInAcademy,
      promotedWithoutNumber,
    ]);
    vi.mocked(AcademyService.getTournamentsAcademy).mockResolvedValue([
      youthCup,
    ]);

    render(<AcademyTab season={season1} career={mockCareer} />);

    await waitFor(() => {
      expect(screen.getAllByText("Lamine Yamal").length).toBeGreaterThan(0);
    });

    // Usa o número do time principal (27), não o da base (19)
    expect(screen.getByText("27")).toBeTruthy();
    expect(screen.queryByText("19")).toBeNull();

    // Filtra quem está na base e quem foi promovido sem numeração no time principal
    expect(screen.queryByText("Toni Fernández")).toBeNull();
    expect(screen.queryByText("Marc Guiu")).toBeNull();
    expect(screen.getByText("La Masia")).toBeTruthy();

    // Notas vêm fechadas por padrão
    expect(
      screen.queryByText("Canhoto agudo no 1v1, pronto para minutos na La Liga."),
    ).toBeNull();

    // Abre a nota ao clicar em Ver nota
    fireEvent.click(screen.getByRole("button", { name: /Ver nota/i }));
    expect(
      screen.getByText("Canhoto agudo no 1v1, pronto para minutos na La Liga."),
    ).toBeTruthy();

    // Testa botão Copiar (ícone no header)
    fireEvent.click(
      screen.getByRole("button", { name: /Copiar anotações de Lamine Yamal/i }),
    );
    expect(Copy).toHaveBeenCalledWith(
      "Lamine Yamal (\nCanhoto agudo no 1v1, pronto para minutos na La Liga.\n)",
    );

    // Testa botão Ver stats (estatísticas na base)
    expect(screen.queryByTestId("promoted-player-stats-ap-1")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Ver stats/i }));
    const statsDrawer = screen.getByTestId("promoted-player-stats-ap-1");
    expect(statsDrawer.textContent).toContain("Jogos");
    expect(statsDrawer.textContent).toContain("Gols");
    expect(statsDrawer.textContent).toContain("Assist.");

    expect(screen.getByText("La Masia Youth Cup")).toBeTruthy();
    expect(screen.getByText(/Lamine Yamal, Pau Cubarsí/)).toBeTruthy();

    // Jogos vêm fechados por padrão; abre ao clicar em Ver jogos
    expect(screen.queryByText("vs Ajax Sub-19")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Ver jogos/i }));
    expect(screen.getByText("vs Ajax Sub-19")).toBeTruthy();
    expect(screen.getByAltText("Ajax Sub-19")).toBeTruthy();
    expect(screen.getByText("Lamine Yamal (2)")).toBeTruthy();
    expect(screen.getByText("2 - 0")).toBeTruthy();

    // Testa botão Copiar torneio (usa buildTournamentCopyText com data)
    fireEvent.click(
      screen.getByRole("button", { name: /Copiar torneio La Masia Youth Cup/i }),
    );
    expect(Copy).toHaveBeenCalledWith(
      expect.stringContaining("La Masia Youth Cup dia 10/07/2025 {"),
      "Torneio copiado com sucesso!",
    );
  });

  it("no modo Geral agrupa jogadores e torneios por temporada e permite abrir notas independentemente", async () => {
    const season2Cup: AcademyTournaments = {
      ...youthCup,
      id: "t-2",
      name: "Torneio Juvenil T2",
      date: "2026-07-10",
    };

    vi.mocked(AcademyService.getPlayersAcademy)
      .mockResolvedValueOnce([promotedCubarsi])
      .mockResolvedValueOnce([promotedYamal]);
    vi.mocked(AcademyService.getTournamentsAcademy)
      .mockResolvedValueOnce([season2Cup])
      .mockResolvedValueOnce([youthCup]);

    render(<AcademyTab season={season1} career={mockCareer} notSeason />);

    await waitFor(() => {
      expect(screen.getAllByText("Lamine Yamal").length).toBeGreaterThan(0);
      expect(screen.getByText("Pau Cubarsí")).toBeTruthy();
    });

    expect(screen.getByText("Todas as Temporadas")).toBeTruthy();
    expect(screen.getAllByText("Temporada 1").length).toBe(2);
    expect(screen.getAllByText("Temporada 2").length).toBe(2);

    // Abre as duas notas independentemente
    const verNotaButtons = screen.getAllByRole("button", { name: /Ver nota/i });
    fireEvent.click(verNotaButtons[0]);
    fireEvent.click(verNotaButtons[1]);
    expect(
      screen.getByText("Canhoto agudo no 1v1, pronto para minutos na La Liga."),
    ).toBeTruthy();
    expect(
      screen.getByText("Saída de bola limpa quebrando linhas."),
    ).toBeTruthy();

    // Abre os dois torneios independentemente
    const verJogosButtons = screen.getAllByRole("button", {
      name: /Ver jogos/i,
    });
    fireEvent.click(verJogosButtons[0]);
    fireEvent.click(verJogosButtons[1]);
    expect(screen.getAllByText("vs Ajax Sub-19").length).toBe(2);

    // Fecha o primeiro sem fechar o segundo
    const ocultarJogosButtons = screen.getAllByRole("button", {
      name: /Ocultar jogos/i,
    });
    fireEvent.click(ocultarJogosButtons[0]);
    expect(screen.getAllByText("vs Ajax Sub-19").length).toBe(1);
  });

  it("renderiza anotações em HTML sanitizado (sem tags cruas/estilos colados) e ordena do mais recente para o mais antigo", async () => {
    const olderPlayer: AcademyPlayers = {
      ...promotedYamal,
      id: "ap-old",
      name: "Gavi",
      exitDate: "10/01/2025",
      annotations:
        '<p style="color: rgb(224, 224, 224); font-size: 25px;"><span><b><font size="4">Arquétipo: Xavi</font></b></span></p><p><span><br></span></p><p><span>Meio-campista intenso.</span></p>',
    };

    const newerPlayer: AcademyPlayers = {
      ...promotedCubarsi,
      id: "ap-new",
      name: "Pau Cubarsí",
      exitDate: "15/08/2025",
      annotations: "<p><b>Zagueiro construtor</b></p>",
    };

    const olderTournament: AcademyTournaments = {
      ...youthCup,
      id: "t-old",
      name: "Torneio Antigo",
      date: "10/01/2025",
    };

    const newerTournament: AcademyTournaments = {
      ...youthCup,
      id: "t-new",
      name: "Torneio Recente",
      date: "20/08/2025",
    };

    vi.mocked(AcademyService.getPlayersAcademy).mockResolvedValue([
      olderPlayer,
      newerPlayer,
    ]);
    vi.mocked(AcademyService.getTournamentsAcademy).mockResolvedValue([
      olderTournament,
      newerTournament,
    ]);

    render(<AcademyTab season={season1} career={mockCareer} />);

    await waitFor(() => {
      expect(screen.getByText("Pau Cubarsí")).toBeTruthy();
    });

    const verNotaButtons = screen.getAllByRole("button", { name: /Ver nota/i });
    fireEvent.click(verNotaButtons[0]);
    fireEvent.click(verNotaButtons[1]);

    expect(screen.getByText("Arquétipo: Xavi")).toBeTruthy();
    expect(screen.getByText("Meio-campista intenso.")).toBeTruthy();
    expect(screen.queryByText(/font-size: 25px/)).toBeNull();
    expect(
      screen.getByTestId("promoted-player-card-ap-old").querySelectorAll("p")
        .length,
    ).toBe(3);
    expect(
      screen.getByTestId("promoted-player-card-ap-old").querySelectorAll("br")
        .length,
    ).toBe(0);

    // Verifica ordem decrescente (mais recente primeiro)
    const playerCards = screen.getAllByTestId(/promoted-player-card-/);
    expect(playerCards[0].getAttribute("data-testid")).toBe(
      "promoted-player-card-ap-new",
    );
    expect(playerCards[1].getAttribute("data-testid")).toBe(
      "promoted-player-card-ap-old",
    );

    const tournamentCards = screen.getAllByTestId(/academy-tournament-card-/);
    expect(tournamentCards[0].getAttribute("data-testid")).toBe(
      "academy-tournament-card-t-new",
    );
    expect(tournamentCards[1].getAttribute("data-testid")).toBe(
      "academy-tournament-card-t-old",
    );
  });
});
