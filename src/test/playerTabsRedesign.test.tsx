// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import InfoPlayerTab from "../layout/SectionView/features/PlayerTabs/InfoPlayerTab";
import ContractPlayerTab from "../layout/SectionView/features/PlayerTabs/ContractPlayerTab";
import PlayerDetailedStatsTab from "../layout/SectionView/features/PlayerTabs/PlayerDetailedStatsTab";
import { AllMatchesTab } from "../layout/SectionView/features/ClubTabs/AllMatchesTab";
import { getSeasonTabsConfig } from "../common/config/seasonTabsConfig";
import type { Career } from "../common/interfaces/Career";
import type { ClubData } from "../common/interfaces/club/clubData";
import type { Players } from "../common/interfaces/playersInfo/players";

vi.mock("../common/hooks/Seasons/UseSeasonTheme", () => ({
  useSeasonTheme: () => ({
    clubColor: "#004d98",
    clubColors: ["#004d98", "#a50044"],
  }),
}));

vi.mock("../components/LazyFlag", () => ({
  default: ({ code }: { code: string }) => (
    <span data-testid={`flag-${code}`}>{code}</span>
  ),
}));

const pedriPlayer: Players = {
  id: "pedri_8",
  name: "Pedri González",
  nation: "Espanha",
  age: 22,
  birthDate: "25/11/2002",
  height: "174",
  weight: "64",
  position: "MC",
  sector: "Meio-Campo",
  shirtNumber: "8",
  overall: 89,
  potential: 93,
  ballonDor: 1,
  buy: true,
  captain: true,
  captainRank: 2,
  sell: false,
  salary: 220000,
  playerValue: 110000000,
  contractTime: 4,
  contractUntil: "2029",
  squadRole: "Crucial",
  contractDetails: {
    weeklyWage: 220000,
    durationYears: 4,
    releaseClause: 1000000000,
    signingBonus: 5000000,
    squadRole: "Crucial",
  },
  contract: [
    {
      fromClub: "Las Palmas",
      leftClub: "",
      buyValue: 20000000,
      sellValue: 0,
      dataArrival: new Date("2020-08-01"),
    },
    {
      fromClub: "FC Barcelona",
      leftClub: "",
      buyValue: 0,
      sellValue: 0,
      dataArrival: new Date("2025-02-15"),
      isRenewal: true,
      salary: 220000,
      previousSalary: 140000,
      contractTime: 4,
      previousContractTime: 2,
      contractUntil: "2029",
      previousContractUntil: "2027",
      signingBonus: "5000000",
      releaseClause: "1000000000",
    },
  ],
  statsLeagues: [
    {
      leagueName: "La Liga",
      leagueImage: "laliga.png",
      stats: {
        games: 30,
        goals: 8,
        assists: 12,
        minutesPlayed: 2550,
        cleanSheets: 0,
        defenses: 0,
        rating: 8.1,
      },
    },
  ],
};

const barcaSeason: ClubData = {
  id: "season_2025",
  seasonNumber: 1,
  players: [pedriPlayer],
  leagues: [],
  matches: [
    {
      matchesId: "m1",
      league: "La Liga",
      homeTeam: "FC Barcelona",
      awayTeam: "Valencia",
      homeScore: 3,
      awayScore: 1,
      date: "18/08/25",
      status: "FINISHED",
      result: "V",
      playerStats: [
        {
          playerId: "pedri_8",
          minutesPlayed: 90,
          rating: 8.2,
          goals: 0,
          defenses: 0,
          assists: 1,
          distanceKm: 11.2,
          yellowCard: false,
          redCard: false,
        },
      ],
    },
    {
      matchesId: "m2",
      league: "La Liga",
      homeTeam: "FC Barcelona",
      awayTeam: "Sevilla",
      homeScore: 2,
      awayScore: 0,
      date: "21/10/25",
      status: "FINISHED",
      result: "V",
      playerStats: [
        {
          playerId: "pedri_8",
          minutesPlayed: 80,
          rating: 7.9,
          goals: 1,
          defenses: 0,
          assists: 0,
          distanceKm: 10.4,
          yellowCard: false,
          redCard: false,
        },
      ],
    },
    {
      matchesId: "m3",
      league: "La Liga",
      homeTeam: "FC Barcelona",
      awayTeam: "Girona",
      homeScore: 4,
      awayScore: 1,
      date: "15/09/25",
      status: "FINISHED",
      result: "V",
      // Pedri did not play (0 minutes), only another player played
      playerStats: [
        {
          playerId: "yamal_19",
          minutesPlayed: 90,
          rating: 8.5,
          goals: 1,
          defenses: 0,
          assists: 1,
          distanceKm: 10.1,
          yellowCard: false,
          redCard: false,
        },
      ],
    },
  ],
};

const barcaCareer: Career = {
  id: "career_fcb",
  clubName: "FC Barcelona",
  managerName: "Hansi Flick",
  createdAt: new Date("2025-07-01"),
  teamBadge: "barca.png",
  nation: "Espanha",
  currency: "EUR",
  colorsTeams: ["#004d98", "#a50044"],
  trophies: [],
  clubData: [barcaSeason],
};

describe("PlayerTabs Redesign & Contrato Tab", () => {
  afterEach(() => {
    cleanup();
  });
  it("getSeasonTabsConfig inclui a aba Contrato apenas para jogador", () => {
    const playerTabs = getSeasonTabsConfig(
      barcaCareer,
      barcaSeason.id,
      vi.fn(),
      true,
      false,
      pedriPlayer,
    );
    const clubTabs = getSeasonTabsConfig(
      barcaCareer,
      barcaSeason.id,
      vi.fn(),
      false,
      false,
    );

    expect(playerTabs.map((t) => t.title)).toContain("Contrato");
    expect(clubTabs.map((t) => t.title)).not.toContain("Contrato");
  });

  it("InfoPlayerTab exibe card único com OVR/POT, bandeira sem nome do país, capitão condicional, projeção financeira e valor de venda", () => {
    render(
      <MemoryRouter initialEntries={["/Career/career_fcb/season_2025/Player/pedri_8"]}>
        <InfoPlayerTab
          player={pedriPlayer}
          career={barcaCareer}
          season={barcaSeason}
        />
      </MemoryRouter>,
    );

    expect(screen.getByTestId("player-single-card")).toBeTruthy();
    expect(screen.getByText("Pedri González")).toBeTruthy();
    expect(screen.getByTestId("player-hero-overall").textContent).toContain("89");
    expect(screen.getByTestId("player-hero-potential").textContent).toContain("89 / 93");
    expect(screen.getByTestId("flag-ESPANHA")).toBeTruthy();
    expect(screen.queryByText("Espanha")).toBeNull();
    expect(screen.getByText("1,74 m")).toBeTruthy();
    expect(screen.getByText("64 kg")).toBeTruthy();
    expect(screen.getByText("22 anos")).toBeTruthy();
    expect(screen.getByTestId("player-captain-badge").textContent).toContain("2º Capitão");
    expect(screen.queryByTestId("player-academy-badge")).toBeNull();
    expect(screen.getByTestId("player-financial-projection")).toBeTruthy();
    expect(screen.getByText("Salário Semanal")).toBeTruthy();
    expect(screen.getByText("Média Anual")).toBeTruthy();
    expect(screen.getByText("Garantido")).toBeTruthy();
    expect(screen.getByText("Potencial")).toBeTruthy();
    expect(screen.queryByTestId("player-sell-value")).toBeNull();
    expect(screen.getByTestId("player-contract-summary")).toBeTruthy();
    expect(screen.getByText("Valor pago")).toBeTruthy();
    expect(screen.getByText("Ingressou")).toBeTruthy();
    expect(screen.getByText("Termina")).toBeTruthy();
  });

  it("InfoPlayerTab exibe Valor pago como Empréstimo para emprestados e Valor de mercado para base", () => {
    const loanCancelo: Players = {
      ...pedriPlayer,
      id: "cancelo_2",
      name: "João Cancelo",
      captain: false,
      incomingLoan: true,
      contract: [
        {
          fromClub: "Manchester City",
          leftClub: "",
          buyValue: 0,
          sellValue: 0,
          isLoan: true,
          loanDuration: 1,
          dataArrival: new Date("2025-08-01"),
        },
      ],
    };

    const { unmount } = render(
      <MemoryRouter initialEntries={["/Career/career_fcb/season_2025/Player/cancelo_2"]}>
        <InfoPlayerTab player={loanCancelo} career={barcaCareer} season={barcaSeason} />
      </MemoryRouter>,
    );

    expect(screen.getByText("Valor pago")).toBeTruthy();
    expect(screen.getByTestId("player-contract-right-value").textContent).toBe("Empréstimo");
    unmount();

    const academyYamal: Players = {
      ...pedriPlayer,
      id: "yamal_19",
      name: "Lamine Yamal",
      captain: false,
      isAcademy: true,
      academyNickname: "La Masia",
      playerValue: 150000000,
      contract: [
        {
          fromClub: "Base",
          leftClub: "",
          buyValue: 0,
          sellValue: 0,
          dataArrival: new Date("2023-07-01"),
        },
      ],
    };

    render(
      <MemoryRouter initialEntries={["/Career/career_fcb/season_2025/Player/yamal_19"]}>
        <InfoPlayerTab player={academyYamal} career={barcaCareer} season={barcaSeason} />
      </MemoryRouter>,
    );

    expect(screen.getByText("Valor de mercado")).toBeTruthy();
    expect(screen.getByTestId("player-contract-right-value").textContent).toContain("150");
  });

  it("InfoPlayerTab calcula barras de progresso distintas para contratos de 9 meses vs 3 anos e 9 meses", () => {
    const seasonInOct: ClubData = {
      ...barcaSeason,
      matches: [
        {
          matchesId: "m_oct",
          league: "La Liga",
          homeTeam: "FC Barcelona",
          awayTeam: "Sevilla",
          homeScore: 2,
          awayScore: 0,
          date: "21/10/25",
          status: "FINISHED",
          result: "V",
          playerStats: [],
        },
      ],
    };

    const shortContractPlayer: Players = {
      ...pedriPlayer,
      id: "short_1",
      contractTime: 1,
      contractUntil: undefined,
      contract: [
        {
          fromClub: "Valencia",
          leftClub: "",
          buyValue: 10000000,
          sellValue: 0,
          dataArrival: new Date("2025-07-01"),
        },
      ],
    };

    const longContractPlayer: Players = {
      ...pedriPlayer,
      id: "long_4",
      contractTime: 4,
      contractUntil: undefined,
      contract: [
        {
          fromClub: "Valencia",
          leftClub: "",
          buyValue: 10000000,
          sellValue: 0,
          dataArrival: new Date("2025-07-01"),
        },
      ],
    };

    const { container: c1, unmount: u1 } = render(
      <MemoryRouter initialEntries={["/Career/career_fcb/season_2025/Player/short_1"]}>
        <InfoPlayerTab player={shortContractPlayer} career={barcaCareer} season={seasonInOct} />
      </MemoryRouter>,
    );
    const shortFill = c1.querySelector("[data-testid='player-contract-summary'] div[style*='width']") as HTMLElement;
    const shortWidth = parseInt(shortFill.style.width, 10);
    u1();

    const { container: c2 } = render(
      <MemoryRouter initialEntries={["/Career/career_fcb/season_2025/Player/long_4"]}>
        <InfoPlayerTab player={longContractPlayer} career={barcaCareer} season={seasonInOct} />
      </MemoryRouter>,
    );
    const longFill = c2.querySelector("[data-testid='player-contract-summary'] div[style*='width']") as HTMLElement;
    const longWidth = parseInt(longFill.style.width, 10);

    expect(shortWidth).toBeGreaterThan(longWidth);
  });

  it("InfoPlayerTab exibe card de heatmap mensal com CustomSelect (Nota média, Gols, Assistências, Minutos jogados) sem lesão/compartilhar", () => {
    render(
      <MemoryRouter initialEntries={["/Career/career_fcb/season_2025/Player/pedri_8"]}>
        <InfoPlayerTab player={pedriPlayer} career={barcaCareer} season={barcaSeason} />
      </MemoryRouter>,
    );

    const heatmap = screen.getByTestId("player-monthly-heatmap");
    expect(heatmap).toBeTruthy();
    expect(screen.getByText("Temporada 1")).toBeTruthy();
    expect(screen.getByText("Nota média")).toBeTruthy();
    expect(screen.queryByText(/Sofascore/i)).toBeNull();
    expect(screen.queryByText(/lesão/i)).toBeNull();
    expect(screen.queryByText(/Compartilhar/i)).toBeNull();

    const metricTrigger = screen.getByText("Nota");
    fireEvent.mouseDown(metricTrigger);
    fireEvent.mouseDown(screen.getByText("Minutos jogados"));
    fireEvent.click(screen.getByText("Minutos jogados"));
    expect(screen.getByText("Total")).toBeTruthy();
    expect(screen.getByText("170")).toBeTruthy();
  });

  it("InfoPlayerTab exibe opção Defesas para goleiro e ícone de banco quando não entrou", () => {
    const gkPlayer: Players = {
      ...pedriPlayer,
      id: "ter_stegen_1",
      name: "Marc-André ter Stegen",
      position: "GOL",
      sector: "Goleiro",
    };

    const gkSeason: ClubData = {
      ...barcaSeason,
      players: [gkPlayer],
      matches: [
        {
          matchesId: "m_gk1",
          league: "La Liga",
          homeTeam: "FC Barcelona",
          awayTeam: "Valencia",
          homeScore: 2,
          awayScore: 0,
          date: "18/08/25",
          status: "FINISHED",
          result: "V",
          playerStats: [
            {
              playerId: "ter_stegen_1",
              minutesPlayed: 90,
              rating: 8.1,
              goals: 0,
              defenses: 5,
              assists: 0,
              distanceKm: 4.1,
              yellowCard: false,
              redCard: false,
            },
          ],
        },
        {
          matchesId: "m_gk2",
          league: "La Liga",
          homeTeam: "FC Barcelona",
          awayTeam: "Sevilla",
          homeScore: 1,
          awayScore: 0,
          date: "25/08/25",
          status: "FINISHED",
          result: "V",
          playerStats: [],
          lineup: {
            formation: "4-3-3",
            goalkeeper: { slotId: "gk", playerId: "pena_13", playerName: "Iñaki Peña" },
            lines: [],
            bench: [
              { slotId: "b1", playerId: "ter_stegen_1", playerName: "Marc-André ter Stegen" },
            ],
          },
        },
      ],
    };

    const gkCareer: Career = {
      ...barcaCareer,
      clubData: [gkSeason],
    };

    render(
      <MemoryRouter initialEntries={["/Career/career_fcb/season_2025/Player/ter_stegen_1"]}>
        <InfoPlayerTab player={gkPlayer} career={gkCareer} season={gkSeason} />
      </MemoryRouter>,
    );

    expect(screen.getByTestId("heatmap-bench-cell")).toBeTruthy();
    const trigger = screen.getByText("Nota");
    fireEvent.mouseDown(trigger);
    expect(screen.getByText("Defesas")).toBeTruthy();
    expect(screen.queryByText("Gols")).toBeNull();
  });

  it("InfoPlayerTab exibe academyNickname para jogador da base, oculta capitão quando falso e exibe valor da venda quando vendido", () => {
    const soldYamal: Players = {
      ...pedriPlayer,
      id: "yamal_19",
      name: "Lamine Yamal",
      captain: false,
      captainRank: undefined,
      isAcademy: true,
      academyNickname: "La Masia",
      sell: true,
      contract: [
        {
          fromClub: "Base",
          leftClub: "PSG",
          buyValue: 0,
          sellValue: 200000000,
          dataArrival: new Date("2023-07-01"),
          dataExit: new Date("2026-07-01"),
        },
      ],
    };

    render(
      <MemoryRouter initialEntries={["/Career/career_fcb/Geral/Player/yamal_19"]}>
        <InfoPlayerTab player={soldYamal} career={barcaCareer} notSeason />
      </MemoryRouter>,
    );

    expect(screen.queryByTestId("player-captain-badge")).toBeNull();
    expect(screen.getByTestId("player-academy-badge").textContent).toBe("La Masia");
    expect(screen.getByTestId("player-sell-value")).toBeTruthy();
  });

  it("ContractPlayerTab exibe Projeção & Extrato do Vínculo detalhada, sem Status no Elenco, e histórico completo", () => {
    const pedriWithClauses: Players = {
      ...pedriPlayer,
      contractDetails: {
        ...pedriPlayer.contractDetails!,
        wageAdjustment: {
          enabled: true,
          percentage: 10,
          direction: "Aumentar",
          targetObjective: "Campeão da La Liga",
          applied: false,
        },
        performanceBonuses: [
          {
            id: "b1",
            direction: "payable",
            category: "performance",
            name: "10 Assistências",
            value: 1000000,
            status: "pending",
            bonusOrigin: "player",
          },
        ],
      },
    };

    const clausesSeason: ClubData = {
      ...barcaSeason,
      id: "season_clauses",
      players: [pedriWithClauses],
    };
    const clausesCareer: Career = {
      ...barcaCareer,
      clubData: [clausesSeason],
    };

    render(
      <MemoryRouter initialEntries={["/Career/career_fcb/season_clauses/Player/pedri_8"]}>
        <ContractPlayerTab
          player={pedriWithClauses}
          career={clausesCareer}
          season={clausesSeason}
        />
      </MemoryRouter>,
    );

    expect(screen.getByTestId("current-contract-card")).toBeTruthy();
    expect(screen.getByText("Projeção & Extrato do Vínculo")).toBeTruthy();
    expect(screen.getByTestId("contract-composition-bar")).toBeTruthy();
    expect(screen.getByTestId("contract-detailed-projection")).toBeTruthy();
    expect(screen.getByText("Média Anual")).toBeTruthy();
    expect(screen.getByText("Garantido")).toBeTruthy();
    expect(screen.getByText("Potencial Máximo")).toBeTruthy();
    expect(screen.getByTestId("contract-wage-adjustment")).toBeTruthy();
    expect(screen.getByText("+10%")).toBeTruthy();
    expect(screen.queryByText(/±/)).toBeNull();
    expect(screen.getByTestId("contract-athlete-bonuses")).toBeTruthy();
    expect(screen.getByText("10 Assistências")).toBeTruthy();
    expect(screen.queryByText(/Status no elenco/i)).toBeNull();
    expect(screen.getByTestId("transfer-timeline-card")).toBeTruthy();
    expect(screen.getByText("Renovação de Contrato")).toBeTruthy();
    expect(screen.getByText("Compra do Jogador")).toBeTruthy();
    expect(screen.getByText(/Las Palmas/)).toBeTruthy();
    expect(screen.getByText(/2027 → 2029/)).toBeTruthy();
  });

  it("PlayerDetailedStatsTab exibe destaques no topo e accordions expansíveis com tabela multi-coluna", () => {
    const seasonWithoutMatches: ClubData = {
      ...barcaSeason,
      matches: [],
    };
    render(
      <MemoryRouter initialEntries={["/Career/career_fcb/season_2025/Player/pedri_8"]}>
        <PlayerDetailedStatsTab
          player={pedriPlayer}
          career={barcaCareer}
          season={seasonWithoutMatches}
        />
      </MemoryRouter>,
    );

    expect(screen.getByTestId("player-detailed-stats")).toBeTruthy();
    expect(screen.getByText("Nota Média")).toBeTruthy();
    expect(screen.getByText("Jogos")).toBeTruthy();
    expect(screen.getByText("Minutos")).toBeTruthy();
    expect(screen.getByTestId("stats-accordion-ataque")).toBeTruthy();
    expect(screen.getAllByText("Gols").length).toBeGreaterThan(1);

    const criacaoAccordion = screen.getByTestId("stats-accordion-criacao");
    const criacaoBtn = criacaoAccordion.querySelector("button")!;
    expect(screen.queryByText("Assistências")).toBeNull();
    fireEvent.click(criacaoBtn);
    expect(screen.getByText("Assistências")).toBeTruthy();
  });

  it("AllMatchesTab no modo jogador filtra o CustomSelect de meses exclusivamente para os meses em que o jogador atuou", () => {
    render(
      <MemoryRouter initialEntries={["/Career/career_fcb/season_2025/Player/pedri_8"]}>
        <AllMatchesTab
          season={barcaSeason}
          career={barcaCareer}
          player={pedriPlayer}
        />
      </MemoryRouter>,
    );

    // Pedri played in Agosto (m1) and Outubro (m2), NOT Setembro (m3)
    const selectTrigger = screen.getByText("Tudo");
    fireEvent.mouseDown(selectTrigger);

    expect(screen.getByText("Agosto")).toBeTruthy();
    expect(screen.getByText("Outubro")).toBeTruthy();
    expect(screen.queryByText("Setembro")).toBeNull();
    expect(screen.queryByText("Janeiro")).toBeNull();
  });
});
