// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { onAuthStateChanged, signInWithEmailAndPassword } from "firebase/auth";
import { AuthProvider } from "../common/contexts/AuthContext";
import { RequireAuth } from "../components/RequireAuth";
import ErrorBoundary from "../components/ErrorBoundary";
import Login from "../ui/Login";
import { shouldInitializeAppCheck } from "../common/services/Firebase/emulatorGuard";
import { validateImageFile } from "../common/validators";
import { handleDeleteCareerRecursiveRequest } from "../../functions/src/deleteCareer";
import { extractSharedClubCatalogFromCareers } from "../../functions/src/sharedClubCatalog";
import {
  fetchFootballDataTeamsCatalog,
  resetFootballDataCatalogCacheForTest,
} from "../../functions/src/footballDataCatalog";
import { MatchHeader } from "../layout/SectionView/features/ClubTabs/AllMatchesTab/components/MatchCard/components/MatchHeader";
import MatchStatsCard from "../layout/SectionView/features/ClubTabs/GeneralTab/components/MatchStatsCard";
import { StatCard as BestPlayerStatCard } from "../layout/SectionView/features/ClubTabs/BestPlayersTab/components/StatCard";
import SeasonRow from "../layout/SectionView/features/PlayerTabs/components/SeasonRow";
import { StatCard as AcademyStatCard } from "../pages/Academy/layouts/AcademyContent/components/Player/components/PlayerPerformance/components/StatCard";
import TransferInfo from "../layout/SectionView/features/ClubTabs/FinanceTab/components/TransfersCardSummary/components/TransferInfo";
import { EntityActionLink } from "../pages/Academy/layouts/AcademyContent/components/EntityActionLink";
import { MatchBody } from "../layout/SectionView/features/ClubTabs/AllMatchesTab/components/MatchCard/components/MatchBody";
import { FeedItemModal } from "../pages/Academy/layouts/AcademyContent/components/FeedItem/components/FeedItemModal";
import { career, match, player, season } from "./factories/domain";

const mockNavigate = vi.fn();
const mockToastError = vi.fn();
const mockOnAddBadge = vi.fn();

vi.mock("react-router-dom", async () => {
  const actual =
    await vi.importActual<typeof import("react-router-dom")>(
      "react-router-dom",
    );
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

vi.mock("firebase/auth", () => ({
  signInWithEmailAndPassword: vi.fn(),
  createUserWithEmailAndPassword: vi.fn(),
  signOut: vi.fn(),
  onAuthStateChanged: vi.fn(),
}));

vi.mock("../common/services/Firebase", () => ({
  auth: { currentUser: null },
  db: {},
  functions: {},
}));

vi.mock("../common/helpers/Getters", () => ({
  clearGettersCache: vi.fn(),
}));

vi.mock("../common/services/ServiceClubBadges", () => ({
  ServiceClubBadges: { clearCache: vi.fn() },
}));

vi.mock("../common/services/FootballDataService", () => ({
  FootballDataService: { clearCache: vi.fn() },
}));

vi.mock("../common/services/ServiceFinance", () => ({
  ServiceFinance: { clearCache: vi.fn() },
}));

vi.mock("../common/services/ToastService", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../common/services/ToastService")>();
  return {
    ...actual,
    toast: {
      ...actual.toast,
      success: vi.fn(),
      error: (...args: unknown[]) => mockToastError(...args),
      warning: vi.fn(),
      info: vi.fn(),
    },
  };
});

vi.mock(
  "../layout/SectionView/features/ClubTabs/AllMatchesTab/contexts/MatchesContext",
  () => ({
    useMatchesContext: () => ({
      isGeralPage: false,
      onAddBadge: mockOnAddBadge,
    }),
  }),
);

vi.mock(
  "../pages/Academy/layouts/contexts/AcademyContext/hooks/useAcademyContext",
  () => ({
    useAcademyContext: () => ({
      allCareers: [],
      career: { id: "c1", clubName: "FC Barcelona", teamBadge: "" },
      setEditingEvolutionEvent: vi.fn(),
      playerClick: vi.fn(),
      setActiveCardIndex: vi.fn(),
      isGeral: false,
      allPlayersAcademy: [],
    }),
  }),
);

describe("Fase D25 — Remediação de Segurança, Resiliência e Acessibilidade", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetFootballDataCatalogCacheForTest();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("Frente A — Sessão, Troca de Conta e Tratamento de Erros de Auth", () => {
    it("troca de UID e expiração de sessão limpam caches automaticamente e bloqueiam rotas privadas", async () => {
      let authCallback: ((user: { uid: string } | null) => void) | undefined;
      vi.mocked(onAuthStateChanged).mockImplementation((_auth, cb) => {
        authCallback = cb as typeof authCallback;
        if (typeof cb === "function") cb({ uid: "uid-barca-1" } as never);
        return () => {};
      });

      render(
        <MemoryRouter initialEntries={["/CareersPage"]}>
          <AuthProvider>
            <Routes>
              <Route path="/" element={<div>Login Público</div>} />
              <Route
                path="/CareersPage"
                element={
                  <RequireAuth>
                    <div>Painel Privado</div>
                  </RequireAuth>
                }
              />
            </Routes>
          </AuthProvider>
        </MemoryRouter>,
      );

      expect(screen.getByText("Painel Privado")).toBeTruthy();

      const { clearGettersCache } = await import("../common/helpers/Getters");
      const { ServiceFinance } = await import(
        "../common/services/ServiceFinance"
      );

      // Troca direta de conta sem logout explícito
      act(() => {
        authCallback?.({ uid: "uid-barca-2" });
      });

      expect(clearGettersCache).toHaveBeenCalledTimes(1);
      expect(ServiceFinance.clearCache).toHaveBeenCalledTimes(1);
      expect(screen.getByText("Painel Privado")).toBeTruthy();

      // Expiração de sessão
      act(() => {
        authCallback?.(null);
      });

      expect(clearGettersCache).toHaveBeenCalledTimes(2);
      expect(screen.getByText("Login Público")).toBeTruthy();
      expect(screen.queryByText("Painel Privado")).toBeNull();
    });

    it("Login exibe mensagens padronizadas para invalid-credential e too-many-requests", async () => {
      vi.mocked(onAuthStateChanged).mockImplementation((_auth, cb) => {
        if (typeof cb === "function") cb(null);
        return () => {};
      });

      vi.mocked(signInWithEmailAndPassword)
        .mockRejectedValueOnce({ code: "auth/invalid-credential" })
        .mockRejectedValueOnce({ code: "auth/too-many-requests" });

      render(
        <MemoryRouter>
          <AuthProvider>
            <Login />
          </AuthProvider>
        </MemoryRouter>,
      );

      fireEvent.change(screen.getByPlaceholderText("Email"), {
        target: { value: "fc@barcelona.com" },
      });
      fireEvent.change(screen.getByPlaceholderText("Senha"), {
        target: { value: "123456" },
      });

      fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
      await vi.waitFor(() => {
        expect(mockToastError).toHaveBeenCalledWith(
          "E-mail ou senha incorretos.",
        );
      });

      fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
      await vi.waitFor(() => {
        expect(mockToastError).toHaveBeenCalledWith(
          "Muitas tentativas seguidas. Aguarde alguns instantes e tente novamente.",
        );
      });
    });
  });

  describe("Frente B — Upload e Validação no Backend", () => {
    it("rejeita payloads de array e caracteres de controle em deleteCareerRecursive", async () => {
      const deletePath = vi.fn();

      await expect(
        handleDeleteCareerRecursiveRequest({
          auth: { uid: "uid-a" },
          data: ["c1"],
          deletePath,
        }),
      ).rejects.toMatchObject({ code: "invalid-argument" });

      await expect(
        handleDeleteCareerRecursiveRequest({
          auth: { uid: "uid-a" },
          data: { careerId: "c1\x00evil" },
          deletePath,
        }),
      ).rejects.toMatchObject({ code: "invalid-argument" });

      expect(deletePath).not.toHaveBeenCalled();
    });

    it("sanitiza esquemas perigosos de badge no catálogo compartilhado e no proxy Football Data", async () => {
      const catalog = extractSharedClubCatalogFromCareers([
        {
          clubName: "FC Barcelona",
          teamBadge: "javascript:alert(1)",
          colorsTeams: ["#004d98", "#a50044"],
          clubData: [
            {
              id: "s1",
              teams: [
                {
                  name: "Girona FC",
                  badge: "data:text/html,<script>alert(1)</script>",
                },
                {
                  name: "Real Betis",
                  badge: "https://crests.football-data.org/90.png",
                },
              ],
            },
          ],
        },
      ]);

      expect(catalog["fc barcelona"].badge).toBe("");
      expect(catalog["girona fc"].badge).toBe("");
      expect(catalog["real betis"].badge).toBe(
        "https://crests.football-data.org/90.png",
      );

      const result = await fetchFootballDataTeamsCatalog({
        apiToken: "secret-token",
        fetcher: async () => ({
          ok: true,
          status: 200,
          json: async () => ({
            teams: [
              {
                id: 81,
                name: "FC Barcelona",
                crest: "javascript:alert(1)",
              },
            ],
          }),
        }),
      });

      expect(result.teams[0].crest).toBeNull();
    });

    it("validateImageFile rejeita arquivo com size NaN", () => {
      const malformedFile = {
        name: "escudo.png",
        type: "image/png",
        size: Number.NaN,
      } as unknown as File;
      expect(validateImageFile(malformedFile, { required: true }).valid).toBe(
        false,
      );
    });
  });

  describe("Frente C — Recuperação do ErrorBoundary", () => {
    it("ErrorBoundary permite tentar novamente e recuperar sem reload", () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      let shouldThrow = true;

      const RecoverableChild = () => {
        if (shouldThrow) {
          throw new Error("Falha transitória");
        }
        return <div>Conteúdo Recuperado</div>;
      };

      render(
        <ErrorBoundary areaName="route">
          <RecoverableChild />
        </ErrorBoundary>,
      );

      expect(screen.getByRole("alert")).toBeTruthy();
      shouldThrow = false;
      fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
      expect(screen.getByText("Conteúdo Recuperado")).toBeTruthy();
    });
  });

  describe("Frente E — App Check Opt-In", () => {
    it("nunca ativa App Check em Emulator ou sem siteKey e ativa apenas em produção", () => {
      expect(shouldInitializeAppCheck("true", "site-key-123", "localhost")).toBe(
        false,
      );
      expect(shouldInitializeAppCheck("false", "", "app.web.app")).toBe(false);
      expect(shouldInitializeAppCheck("false", "   ", "app.web.app")).toBe(false);
      expect(
        shouldInitializeAppCheck("false", "site-key-123", "app.web.app"),
      ).toBe(true);
    });
  });

  describe("Frente F — Semântica e Navegação por Teclado", () => {
    it("componentes de ação expõem botões semânticos e suporte a Enter/Space", () => {
      const onCopyMatch = vi.fn();
      const onEditMatch = vi.fn();
      const onOpenAcademyStat = vi.fn();
      const onOpenTransferInfo = vi.fn();
      const onSelectAction = vi.fn();
      const onOpenMatchBody = vi.fn();
      const s = season({
        id: "s1",
        seasonNumber: 1,
        matches: [
          match({
            matchesId: "m1",
            status: "FINISHED",
            homeTeam: "FC Barcelona",
            awayTeam: "Girona FC",
            homeScore: 2,
            awayScore: 1,
            homePossession: 62,
            awayPossession: 38,
          }),
        ],
      });
      const c = career({ id: "c1", clubName: "FC Barcelona", clubData: [s] });

      render(
        <MemoryRouter>
          <div>
            <MatchHeader
              leagueName="LaLiga"
              match={s.matches![0]}
              onClick={onCopyMatch}
              onEdit={onEditMatch}
            />
            <MatchStatsCard season={s} career={c} />
            <BestPlayerStatCard
              id="goals"
              title="Artilharia"
              tabs={[{ id: "totals", label: "Total", key: "goals" }]}
              data={[]}
            />
            <SeasonRow
              seasonString="2026/27"
              player={player()}
              onClickCopy={vi.fn()}
            />
            <AcademyStatCard
              icon={<span>★</span>}
              value={5}
              label="Gols"
              onClick={onOpenAcademyStat}
            />
            <TransferInfo
              title="Chegadas"
              color="#004d98"
              players={["Pedri"]}
              onClick={onOpenTransferInfo}
            />
            <EntityActionLink
              activeComponent={null}
              setActiveComponent={vi.fn()}
              actions={[{ id: "a1", label: "Promover", onClick: onSelectAction }]}
            />
            <MatchBody
              match={s.matches![0]}
              onClick={onOpenMatchBody}
              homeBadge=""
              awayBadge=""
            />
          </div>
        </MemoryRouter>,
      );

      expect(
        screen.getByRole("button", { name: "Copiar estatísticas da equipe" }),
      ).toBeTruthy();

      fireEvent.click(screen.getByRole("button", { name: "Copiar partida" }));
      fireEvent.click(screen.getByRole("button", { name: "Editar partida" }));
      expect(onCopyMatch).toHaveBeenCalledTimes(1);
      expect(onEditMatch).toHaveBeenCalledTimes(1);

      expect(
        screen.getByRole("button", { name: "Copiar estatísticas de Artilharia" }),
      ).toBeTruthy();
      expect(
        screen.getByRole("button", { name: "Copiar estatísticas de 2026/27" }),
      ).toBeTruthy();

      fireEvent.keyDown(
        screen.getByRole("button", { name: "Gols: 5" }),
        { key: "Enter" },
      );
      expect(onOpenAcademyStat).toHaveBeenCalledTimes(1);

      fireEvent.keyDown(screen.getByRole("button", { name: "Chegadas" }), {
        key: " ",
      });
      expect(onOpenTransferInfo).toHaveBeenCalledTimes(1);

      fireEvent.keyDown(screen.getByText("Promover").closest("[role='button']")!, {
        key: "Enter",
      });
      expect(onSelectAction).toHaveBeenCalledTimes(1);

      fireEvent.keyDown(
        screen.getByRole("button", { name: "FC Barcelona x Girona FC" }),
        { key: "Enter" },
      );
      expect(onOpenMatchBody).toHaveBeenCalledTimes(1);

      fireEvent.keyDown(
        screen.getByRole("button", {
          name: "Adicionar escudo de FC Barcelona",
        }),
        { key: "Enter" },
      );
      expect(mockOnAddBadge).toHaveBeenCalledWith("FC Barcelona");
    });

    it("FeedItemModal expõe diálogo acessível e fecha ao pressionar Escape", () => {
      const onClose = vi.fn();

      render(
        <FeedItemModal
          eventId="evt-1"
          title="Lamine Yamal"
          subtitle="Evolução de Overall"
          time="10/08/2026"
          type="generic"
          clubName="FC Barcelona"
          onClose={onClose}
        />,
      );

      const dialog = screen.getByRole("dialog");
      expect(dialog.getAttribute("aria-modal")).toBe("true");
      fireEvent.keyDown(window, { key: "Escape" });
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });
});
