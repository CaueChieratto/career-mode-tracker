// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ModalManager from "../common/constants/ModalManager";
import { ModalType } from "../common/types/enums/ModalType";
import { ThemeProvider } from "../contexts/LightThemeContext";
import { ToastProvider } from "../contexts/ToastContext";
import { career, season } from "./factories/domain";

vi.mock("../common/services/Firebase", () => ({
  auth: { currentUser: { uid: "test-user-uid" } },
  db: {},
}));

vi.mock("firebase/firestore", async () => {
  const actual =
    await vi.importActual<typeof import("firebase/firestore")>(
      "firebase/firestore",
    );
  return {
    ...actual,
    collection: vi.fn((_db, path: string) => ({ path })),
    doc: vi.fn((_db, path: string, id?: string) => ({
      path: id ? `${path}/${id}` : path,
    })),
    getDocs: vi.fn().mockResolvedValue({ docs: [], empty: true }),
    getDoc: vi.fn().mockResolvedValue({ exists: () => false, data: () => null }),
  };
});

describe("Fase 2 - Lazy loading dos 5 modais do ModalManager (F-06)", () => {
  const barcaCareer = career({
    id: "career-fcb",
    clubName: "FC Barcelona",
    managerName: "Hansi Flick",
    nation: "Espanha",
    colorsTeams: ["#004d98", "#a50044"],
    trophies: [{ leagueName: "LaLiga", seasons: ["2024/25"], leagueImage: "/images/trophies/spain/laliga.png" }],
  });

  const barcaSeason = season({
    id: "season-1",
    seasonNumber: 1,
  });

  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    if (!globalThis.URL.createObjectURL) {
      globalThis.URL.createObjectURL = vi.fn().mockReturnValue("blob:fake");
    }
    if (!globalThis.URL.revokeObjectURL) {
      globalThis.URL.revokeObjectURL = vi.fn();
    }
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const renderWithProviders = (ui: React.ReactElement) =>
    render(
      <ThemeProvider>
        <ToastProvider>
          <MemoryRouter>{ui}</MemoryRouter>
        </ToastProvider>
      </ThemeProvider>,
    );

  it("carrega e fecha EditCareerModal (NEW_CAREER) via React.lazy", async () => {
    const onClose = vi.fn();
    const { container } = renderWithProviders(
      <ModalManager
        activeModal={ModalType.NEW_CAREER}
        selectedCareer={barcaCareer}
        setSelectedCareer={vi.fn()}
        onClose={onClose}
        saveClick={0}
      />,
    );

    expect(await screen.findByText("Adicionar Carreira")).toBeTruthy();
    expect(await screen.findByPlaceholderText(/FC Barcelona/i)).toBeTruthy();

    const closeIcon = container.querySelector("header svg");
    expect(closeIcon).toBeTruthy();
    fireEvent.click(closeIcon!);
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("carrega EditTeams (EDIT_TEAMS) via React.lazy", async () => {
    renderWithProviders(
      <ModalManager
        activeModal={ModalType.EDIT_TEAMS}
        selectedCareer={barcaCareer}
        setSelectedCareer={vi.fn()}
        onClose={vi.fn()}
        saveClick={0}
      />,
    );

    expect(await screen.findByText("Editar Times")).toBeTruthy();
  });

  it("carrega TrophiesPanel (SLIDE_UP_PANEL) via React.lazy", async () => {
    renderWithProviders(
      <ModalManager
        activeModal={ModalType.SLIDE_UP_PANEL}
        selectedCareer={barcaCareer}
        setSelectedCareer={vi.fn()}
        onClose={vi.fn()}
        saveClick={0}
      />,
    );

    expect(await screen.findByText(/LaLiga/i)).toBeTruthy();
  });

  it("carrega SeasonConfigs (SEASON_CONFIGS) e executa navegacao", async () => {
    const onNavigateSeason = vi.fn();
    const onClose = vi.fn();
    renderWithProviders(
      <ModalManager
        activeModal={ModalType.SEASON_CONFIGS}
        selectedCareer={barcaCareer}
        setSelectedCareer={vi.fn()}
        selectedSeason={barcaSeason}
        career={barcaCareer}
        onClose={onClose}
        onNavigateSeason={onNavigateSeason}
        saveClick={0}
      />,
    );

    expect(await screen.findByText("Temporada 1")).toBeTruthy();
    expect(await screen.findByText("Selecionar")).toBeTruthy();
    expect(await screen.findByText("Ligas")).toBeTruthy();
    expect(await screen.findByText("Moeda")).toBeTruthy();
  });

  it("carrega AddBadgeClub (ADD_BADGE_CLUB) via React.lazy", async () => {
    renderWithProviders(
      <ModalManager
        activeModal={ModalType.ADD_BADGE_CLUB}
        selectedCareer={barcaCareer}
        setSelectedCareer={vi.fn()}
        selectedSeason={barcaSeason}
        career={barcaCareer}
        teamName="FC Barcelona"
        onClose={vi.fn()}
        saveClick={0}
      />,
    );

    expect(await screen.findByText("Adicione o escudo")).toBeTruthy();
    expect(await screen.findByText(/FC Barcelona/i)).toBeTruthy();
  });
});
