// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "../contexts/LightThemeContext";
import type { Career } from "../common/interfaces/Career";
import { career } from "./factories/domain";

const mockAuthState = vi.hoisted(() => ({
  currentUser: null as { uid: string } | null,
}));

const mockCareers = vi.hoisted(() => ({
  careers: [] as Career[],
}));

vi.mock("../common/services/Firebase", () => ({
  auth: mockAuthState,
  db: {},
  functions: {},
}));

vi.mock("../common/hooks/Career/UseCareer", () => ({
  useCareers: () => ({
    careers: mockCareers.careers,
    loading: false,
    error: null,
  }),
}));

vi.mock("../common/constants/ModalManager", () => ({
  default: () => null,
}));

vi.mock("../pages/CareersPage/components/CareerCard", () => ({
  default: ({ career: c }: { career: Career }) => (
    <div data-testid={`career-card-${c.id}`}>{c.clubName}</div>
  ),
}));

vi.mock("../pages/CareersPage/components/CareerGroupCard", () => ({
  CareerGroupCard: () => null,
}));

import CareersPage from "../pages/CareersPage";

describe("Fase D31 — Segurança de UI e Isolamento de Privilégios", () => {
  beforeEach(() => {
    mockAuthState.currentUser = null;
    mockCareers.careers = [career({ id: "fcb-1", clubName: "FC Barcelona" })];
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
  });

  it("CareersPage não exibe 'Editar Times' quando auth.currentUser e VITE_SPECIAL_USER_ID estão indefinidos ou vazios", () => {
    mockAuthState.currentUser = null;
    vi.stubEnv("VITE_SPECIAL_USER_ID", "");

    render(
      <ThemeProvider>
        <MemoryRouter>
          <CareersPage />
        </MemoryRouter>
      </ThemeProvider>,
    );

    expect(screen.getByText("Nova Carreira")).toBeTruthy();
    expect(screen.queryByText("Editar Times")).toBeNull();
  });

  it("CareersPage exibe 'Editar Times' exclusivamente quando auth.currentUser.uid corresponde a VITE_SPECIAL_USER_ID", () => {
    vi.stubEnv("VITE_SPECIAL_USER_ID", "special-barca-curator");

    mockAuthState.currentUser = { uid: "regular-user-1" };
    const { rerender } = render(
      <ThemeProvider>
        <MemoryRouter>
          <CareersPage />
        </MemoryRouter>
      </ThemeProvider>,
    );
    expect(screen.queryByText("Editar Times")).toBeNull();

    mockAuthState.currentUser = { uid: "special-barca-curator" };
    rerender(
      <ThemeProvider>
        <MemoryRouter>
          <CareersPage />
        </MemoryRouter>
      </ThemeProvider>,
    );
    expect(screen.getByText("Editar Times")).toBeTruthy();
  });
});
