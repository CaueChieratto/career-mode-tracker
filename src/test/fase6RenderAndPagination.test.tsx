// @vitest-environment jsdom
import React, { Profiler } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { Career } from "../common/interfaces/Career";
import type { ClubData } from "../common/interfaces/club/clubData";
import type { Match } from "../common/interfaces/Match";
import { NavigationSessionStore } from "../common/services/NavigationSessionStore";

const profilerCounts = vi.hoisted(() => ({
  matchCardRenders: 0,
  careerCardRenders: 0,
}));

vi.mock(
  "../layout/SectionView/features/ClubTabs/AllMatchesTab/components/MatchCard",
  async () => {
    const ReactModule = await import("react");
    const actual = await vi.importActual<
      typeof import("../layout/SectionView/features/ClubTabs/AllMatchesTab/components/MatchCard")
    >(
      "../layout/SectionView/features/ClubTabs/AllMatchesTab/components/MatchCard",
    );
    const ActualMatchCard = actual.MatchCard as unknown as {
      $$typeof?: symbol;
      type?: React.ComponentType<React.ComponentProps<typeof actual.MatchCard>>;
    } & React.ComponentType<React.ComponentProps<typeof actual.MatchCard>>;

    const Inner = ActualMatchCard.type ?? ActualMatchCard;
    const ProfiledInner = (
      props: React.ComponentProps<typeof actual.MatchCard>,
    ) => (
      <Profiler
        id={`MatchCard-${props.match.matchesId}`}
        onRender={() => {
          profilerCounts.matchCardRenders += 1;
        }}
      >
        <Inner {...props} />
      </Profiler>
    );

    return {
      ...actual,
      MatchCard: ActualMatchCard.type
        ? ReactModule.memo(ProfiledInner)
        : ProfiledInner,
    };
  },
);

vi.mock("../pages/CareersPage/components/CareerCard", async () => {
  const ReactModule = await import("react");
  const actual = await vi.importActual<
    typeof import("../pages/CareersPage/components/CareerCard")
  >("../pages/CareersPage/components/CareerCard");
  const ActualCareerCard = actual.default as unknown as {
    $$typeof?: symbol;
    type?: React.ComponentType<React.ComponentProps<typeof actual.default>>;
  } & React.ComponentType<React.ComponentProps<typeof actual.default>>;

  const Inner = ActualCareerCard.type ?? ActualCareerCard;
  const ProfiledInner = (
    props: React.ComponentProps<typeof actual.default>,
  ) => (
    <Profiler
      id={`CareerCard-${props.career.id}`}
      onRender={() => {
        profilerCounts.careerCardRenders += 1;
      }}
    >
      <Inner {...props} />
    </Profiler>
  );

  return {
    ...actual,
    default: ActualCareerCard.type
      ? ReactModule.memo(ProfiledInner)
      : ProfiledInner,
  };
});

const mockCareersState = vi.hoisted(() => ({
  careers: [] as Career[],
  isLoading: false,
}));

vi.mock("../common/hooks/Career/UseCareer", () => ({
  useCareers: () => ({
    careers: mockCareersState.careers,
    isLoading: mockCareersState.isLoading,
    error: null,
    refresh: vi.fn(),
  }),
}));

vi.mock("../common/constants/ModalManager", () => ({
  default: ({ activeModal }: { activeModal: string }) => (
    <div data-testid="modal-manager">{activeModal}</div>
  ),
}));

vi.mock("../ui/BottomMenu", () => ({
  default: () => <div data-testid="bottom-menu" />,
}));

vi.mock("../common/services/Firebase", () => ({
  auth: { currentUser: { uid: "test-barca-uid" } },
  db: {},
}));

vi.mock("../common/services/ServiceClubBadges", () => ({
  ServiceClubBadges: {
    getAllBadges: vi.fn().mockResolvedValue([]),
  },
}));

vi.mock("../common/hooks/Seasons/UseSeasonTheme", () => ({
  useSeasonTheme: () => ({
    colors: ["#004D98", "#A50044"],
    isDark: false,
  }),
}));

import { AllMatchesTab } from "../layout/SectionView/features/ClubTabs/AllMatchesTab";
import CareersPage from "../pages/CareersPage";

function buildBarcaMatches(
  count: number,
  status: "SCHEDULED" | "FINISHED" = "SCHEDULED",
  prefix = "match",
): Match[] {
  return Array.from({ length: count }, (_, idx) => {
    const num = idx + 1;
    const day = String((idx % 28) + 1).padStart(2, "0");
    const month = idx < 28 ? "09" : "10";
    return {
      matchesId: `${prefix}-${num}`,
      date: `${day}/${month}/2025`,
      league: "LaLiga",
      homeTeam: num % 2 === 1 ? "FC Barcelona" : `Adversário ${num}`,
      awayTeam: num % 2 === 1 ? `Adversário ${num}` : "FC Barcelona",
      homeGoals: status === "FINISHED" ? 3 : 0,
      awayGoals: status === "FINISHED" ? 1 : 0,
      result: "D",
      status,
      playerStats: [],
    };
  });
}

function buildBarcaSeason(matchCount: number): ClubData {
  return {
    id: "season-2025",
    seasonNumber: 1,
    matches: buildBarcaMatches(matchCount),
    players: [],
    table: [],
  };
}

function buildBarcaCareer(id: string, matchCount = 5): Career {
  const season = buildBarcaSeason(matchCount);
  return {
    id,
    clubName: `FC Barcelona ${id}`,
    managerName: "Hansi Flick",
    createdAt: new Date("2025-07-01T00:00:00Z"),
    teamBadge: "https://example.com/barca.png",
    nation: "Spain",
    colorsTeams: ["#004D98", "#A50044"],
    trophies: [],
    clubData: [season],
  };
}

describe("Fase 6 — F-03 (AllMatchesTab) e F-09 (CareersPage + React.memo)", () => {
  beforeEach(() => {
    cleanup();
    profilerCounts.matchCardRenders = 0;
    profilerCounts.careerCardRenders = 0;
    sessionStorage.clear();
    localStorage.clear();
    NavigationSessionStore.consumeClickAnchor("all_matches");
  });

  it("pagina em 30 cards e evita re-renderizações de MatchCard no re-render do pai", () => {
    const career = buildBarcaCareer("barca-1", 45);
    const season = career.clubData[0];

    const { rerender, container } = render(
      <MemoryRouter initialEntries={["/Season/barca-1"]}>
        <AllMatchesTab season={season} career={career} />
      </MemoryRouter>,
    );

    const initialRenders = profilerCounts.matchCardRenders;
    expect(initialRenders).toBe(30);
    expect(container.querySelectorAll('[id^="match-card-"]').length).toBe(30);
    expect(screen.getByText("Mostrar mais partidas (15)")).toBeTruthy();

    profilerCounts.matchCardRenders = 0;

    rerender(
      <MemoryRouter initialEntries={["/Season/barca-1"]}>
        <AllMatchesTab season={season} career={career} />
      </MemoryRouter>,
    );

    const rerenderCount = profilerCounts.matchCardRenders;
    console.log(
      `[PROFILER][AllMatchesTab] initial=${initialRenders}, parentRerender=${rerenderCount}`,
    );
    expect(rerenderCount).toBe(0);

    fireEvent.click(screen.getByText("Mostrar mais partidas (15)"));
    expect(container.querySelectorAll('[id^="match-card-"]').length).toBe(45);
    expect(screen.queryByText(/Mostrar mais partidas/)).toBeNull();
  });

  it("expande automaticamente paginação quando há âncora pendente além dos 30 primeiros cards", async () => {
    const career = buildBarcaCareer("barca-anchor", 45);
    const season = career.clubData[0];
    const scrollIntoViewMock = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoViewMock;

    NavigationSessionStore.saveClickAnchor("all_matches", {
      scrollY: 1200,
      anchorSelector: "#match-card-match-42",
      updatedAt: Date.now(),
    });

    const { container } = render(
      <MemoryRouter initialEntries={["/Season/barca-anchor"]}>
        <AllMatchesTab season={season} career={career} />
      </MemoryRouter>,
    );

    expect(container.querySelector("#match-card-match-42")).not.toBeNull();
    expect(container.querySelectorAll('[id^="match-card-"]').length).toBe(45);

    await waitFor(() => {
      expect(scrollIntoViewMock).toHaveBeenCalled();
    });
  });

  it("preserva ordenação e filtro por mês com paginação no /Geral", () => {
    const season1: ClubData = {
      id: "s1",
      seasonNumber: 1,
      matches: buildBarcaMatches(20, "FINISHED", "s1-match"),
      players: [],
      table: [],
    };
    const season2: ClubData = {
      id: "s2",
      seasonNumber: 2,
      matches: buildBarcaMatches(20, "FINISHED", "s2-match"),
      players: [],
      table: [],
    };
    const career: Career = {
      ...buildBarcaCareer("barca-geral", 0),
      clubData: [season1, season2],
    };

    localStorage.setItem("matchActiveTab_geral", "FINISHED");

    const { container } = render(
      <MemoryRouter initialEntries={["/Geral/barca-geral"]}>
        <AllMatchesTab season={season2} career={career} />
      </MemoryRouter>,
    );

    expect(container.querySelectorAll('[id^="match-card-"]').length).toBe(30);
    expect(screen.getByText("Mostrar mais partidas (10)")).toBeTruthy();

    fireEvent.click(screen.getByText("Mostrar mais partidas (10)"));
    expect(container.querySelectorAll('[id^="match-card-"]').length).toBe(40);
  });

  it("evita re-renderizações de CareerCard na CareersPage ao abrir modal", () => {
    mockCareersState.careers = Array.from({ length: 6 }, (_, i) =>
      buildBarcaCareer(`c-${i + 1}`, 2),
    );

    render(
      <MemoryRouter initialEntries={["/"]}>
        <CareersPage />
      </MemoryRouter>,
    );

    const initialRenders = profilerCounts.careerCardRenders;
    expect(initialRenders).toBe(6);

    profilerCounts.careerCardRenders = 0;
    fireEvent.click(screen.getByText("Nova Carreira"));

    const rerenderCount = profilerCounts.careerCardRenders;
    console.log(
      `[PROFILER][CareersPage] initial=${initialRenders}, onOpenModalRerender=${rerenderCount}`,
    );
    expect(rerenderCount).toBe(0);
  });
});
