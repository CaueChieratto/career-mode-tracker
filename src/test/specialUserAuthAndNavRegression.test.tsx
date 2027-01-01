// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import sharp from "sharp";
import { deleteApp } from "firebase-admin/app";
import { ApiError } from "../../api/_lib/errors";
import {
  getFirebaseAdminApp,
  hasFullFirebaseAdminCredentials,
  isVercelRuntimeEnvironment,
  resetFirebaseAdminForTest,
} from "../../api/_lib/firebaseAdmin";
import { deleteCareerViaUserTokenRest } from "../../api/_lib/deleteCareer";
import { authenticateApiRequest } from "../../api/_lib/security";
import { createDeleteCareerRoute } from "../../api/delete-career";
import { createFootballDataCatalogRoute } from "../../api/football-data-catalog";
import { createUploadBadgeImageRoute } from "../../api/upload-badge-image";
import { resetFootballDataCatalogCacheForTest } from "../../api/_lib/footballDataCatalog";
import { auth } from "../common/services/Firebase";
import {
  BackendApiError,
  invokeVercelApi,
  setVercelApiTestTransport,
} from "../common/services/VercelApiClient";
import { getSeasonTabsConfig } from "../common/config/seasonTabsConfig";
import { ServiceMatches } from "../common/services/ServiceMatches";
import { AcademyService } from "../pages/Academy/layouts/AcademyContent/services/AcademyService";
import { AcademyContentHeader } from "../pages/Academy/layouts/AcademyContent/ui/AcademyContentHeader";
import { AcademyContext } from "../pages/Academy/layouts/contexts/AcademyContext";
import { useAcademyTournaments } from "../pages/Academy/layouts/AcademyContent/hooks/useAcademyTournaments";
import { useMatchData } from "../pages/Match/hooks/useMatchData";
import * as useSeasonDataHook from "../common/hooks/Seasons/UseSeasonData";
import { career, match, season } from "./factories/domain";

const { mockNavigate, mockGetDocs } = vi.hoisted(() => ({
  mockNavigate: vi.fn(),
  mockGetDocs: vi.fn(),
}));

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

vi.mock("firebase/firestore", async (importOriginal) => {
  const actual = await importOriginal<typeof import("firebase/firestore")>();
  return {
    ...actual,
    getDocs: (...args: unknown[]) => mockGetDocs(...args),
  };
});

async function makeTinyPngBase64(): Promise<string> {
  const buf = await sharp({
    create: {
      width: 8,
      height: 8,
      channels: 4,
      background: { r: 0, g: 77, b: 152, alpha: 1 },
    },
  })
    .png()
    .toBuffer();
  return buf.toString("base64");
}

function makeAuthDeps(options: {
  specialUid?: string;
  verifyToken: (token: string) => Promise<{ uid?: string }>;
}) {
  return {
    env: {
      NODE_ENV: "production",
      VERCEL_ENV: "production",
      ALLOWED_ORIGINS: "https://carrer-mode-tracker.vercel.app",
      ENABLE_APP_CHECK_ENFORCEMENT: "true",
    },
    verifyAppCheckToken: async (token: string) => {
      if (token !== "valid-appcheck") {
        throw Object.assign(new Error("bad appcheck"), {
          code: "appCheck/fetch-status-error",
        });
      }
      return { appId: "1:1:web:1" };
    },
    verifyIdToken: options.verifyToken,
  };
}

describe("Regressão — Auth 401, Special User, Lentidão e Retorno na Base", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    setVercelApiTestTransport(null);
    resetFootballDataCatalogCacheForTest();
    AcademyService.clearCache();
    (auth as { currentUser: unknown }).currentUser = {
      uid: "test-user",
      getIdToken: async () => "test-id-token",
    };
  });

  afterEach(() => {
    cleanup();
    setVercelApiTestTransport(null);
    AcademyService.clearCache();
  });

  describe("1. Autenticação, erro de infraestrutura vs token e autorização dos 3 endpoints", () => {
    it("rejeita token ausente, inválido, expirado e revogado com 401 unauthenticated", async () => {
      const env = {
        NODE_ENV: "production",
        VERCEL_ENV: "production",
        ENABLE_APP_CHECK_ENFORCEMENT: "false",
      };

      const noHeaderReq = new Request("https://carrer-mode-tracker.vercel.app/api/delete-career", {
        method: "POST",
      });
      await expect(
        authenticateApiRequest(noHeaderReq, {
          env: { NODE_ENV: "test", ENABLE_APP_CHECK_ENFORCEMENT: "false" },
          verifyIdToken: async () => ({ uid: "u1" }),
        }),
      ).rejects.toMatchObject({ code: "unauthenticated", httpStatus: 401 });

      const expiredReq = new Request("https://carrer-mode-tracker.vercel.app/api/delete-career", {
        method: "POST",
        headers: { Authorization: "Bearer expired-token" },
      });
      await expect(
        authenticateApiRequest(expiredReq, {
          env: { NODE_ENV: "test", ENABLE_APP_CHECK_ENFORCEMENT: "false" },
          verifyIdToken: async () => {
            throw Object.assign(new Error("Token expired"), {
              code: "auth/id-token-expired",
            });
          },
        }),
      ).rejects.toMatchObject({ code: "unauthenticated", httpStatus: 401 });

      const revokedReq = new Request("https://carrer-mode-tracker.vercel.app/api/delete-career", {
        method: "POST",
        headers: { Authorization: "Bearer revoked-token" },
      });
      await expect(
        authenticateApiRequest(revokedReq, {
          env: { NODE_ENV: "test", ENABLE_APP_CHECK_ENFORCEMENT: "false" },
          verifyIdToken: async () => {
            throw Object.assign(new Error("Token revoked"), {
              code: "auth/id-token-revoked",
            });
          },
        }),
      ).rejects.toMatchObject({ code: "unauthenticated", httpStatus: 401 });

      const invalidReq = new Request("https://carrer-mode-tracker.vercel.app/api/delete-career", {
        method: "POST",
        headers: { Authorization: "Bearer bad-token" },
      });
      await expect(
        authenticateApiRequest(invalidReq, {
          env: { NODE_ENV: "test", ENABLE_APP_CHECK_ENFORCEMENT: "false" },
          verifyIdToken: async () => {
            throw Object.assign(new Error("Invalid JWT"), {
              code: "auth/argument-error",
            });
          },
        }),
      ).rejects.toMatchObject({ code: "unauthenticated", httpStatus: 401 });
      void env;
    });

    it("NÃO mascara ApiError(failed-precondition) ou falha de credencial Admin SDK como HTTP 401", async () => {
      const req = new Request("http://localhost:5173/api/football-data-catalog", {
        method: "POST",
        headers: { Authorization: "Bearer real-token" },
      });

      await expect(
        authenticateApiRequest(req, {
          env: { NODE_ENV: "development", ENABLE_APP_CHECK_ENFORCEMENT: "false" },
          verifyIdToken: async () => {
            throw new ApiError(
              "failed-precondition",
              "Configuração OIDC/Workload Identity incompleta no servidor.",
            );
          },
        }),
      ).rejects.toMatchObject({ code: "failed-precondition", httpStatus: 412 });

      await expect(
        authenticateApiRequest(req, {
          env: { NODE_ENV: "development", ENABLE_APP_CHECK_ENFORCEMENT: "false" },
          verifyIdToken: async () => {
            throw Object.assign(new Error("Bad credential"), {
              code: "app/invalid-credential",
            });
          },
        }),
      ).rejects.toMatchObject({ code: "unavailable", httpStatus: 503 });
    });

    it("desenvolvimento local sem WIF/ADC inicializa Firebase Auth com projectId sem 412, enquanto Vercel exige WIF", async () => {
      resetFirebaseAdminForTest();
      const prevEnv = { ...process.env };
      try {
        delete process.env.VERCEL;
        delete process.env.VERCEL_ENV;
        delete process.env.FIRESTORE_EMULATOR_HOST;
        delete process.env.FIREBASE_AUTH_EMULATOR_HOST;
        delete process.env.GCP_PROJECT_NUMBER;
        delete process.env.GCP_WORKLOAD_IDENTITY_POOL_ID;
        delete process.env.GCP_WORKLOAD_IDENTITY_PROVIDER_ID;
        delete process.env.GCP_SERVICE_ACCOUNT_EMAIL;
        delete process.env.GOOGLE_APPLICATION_CREDENTIALS;
        process.env.FIREBASE_PROJECT_ID = "career-mode-tracker-30015";

        expect(isVercelRuntimeEnvironment(process.env)).toBe(false);
        expect(hasFullFirebaseAdminCredentials(process.env)).toBe(false);
        const localApp = getFirebaseAdminApp();
        expect(localApp.options.projectId).toBe("career-mode-tracker-30015");

        await deleteApp(localApp);
        resetFirebaseAdminForTest();
        process.env.VERCEL = "1";
        process.env.VERCEL_ENV = "production";
        expect(isVercelRuntimeEnvironment(process.env)).toBe(true);
        expect(getFirebaseAdminApp().options.projectId).toBe(
          "career-mode-tracker-30015",
        );
      } finally {
        resetFirebaseAdminForTest();
        process.env = prevEnv;
      }
    });

    it("deleteCareerViaUserTokenRest exclui subcoleções e documento raiz com token do usuário sem Admin SDK", async () => {
      const deletedDocNames: string[] = [];
      const mockFetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        expect(init?.headers).toMatchObject({
          Authorization: "Bearer user-real-jwt",
        });

        if (url.endsWith("/careers/c1")) {
          return new Response(
            JSON.stringify({
              fields: {
                clubData: {
                  arrayValue: {
                    values: [{ mapValue: { fields: { id: { stringValue: "s1" } } } }],
                  },
                },
              },
            }),
            { status: 200 },
          );
        }
        if (url.includes("/careers/c1/seasons?")) {
          return new Response(
            JSON.stringify({
              documents: [
                {
                  name: "projects/career-mode-tracker-30015/databases/(default)/documents/users/uid-1/careers/c1/seasons/s1",
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (url.includes("/seasons/s1/matches?")) {
          return new Response(
            JSON.stringify({
              documents: [
                {
                  name: "projects/career-mode-tracker-30015/databases/(default)/documents/users/uid-1/careers/c1/seasons/s1/matches/m1",
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (url.includes("/matches/m1/playerStats?")) {
          return new Response(
            JSON.stringify({
              documents: [
                {
                  name: "projects/career-mode-tracker-30015/databases/(default)/documents/users/uid-1/careers/c1/seasons/s1/matches/m1/playerStats/p1",
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (url.endsWith(":commit")) {
          const parsed = JSON.parse(String(init?.body || "{}")) as {
            writes: Array<{ delete: string }>;
          };
          deletedDocNames.push(...parsed.writes.map((w) => w.delete));
          return new Response("{}", { status: 200 });
        }
        return new Response("{}", { status: 200 });
      }) as unknown as typeof fetch;

      await deleteCareerViaUserTokenRest({
        uid: "uid-1",
        careerId: "c1",
        bearerToken: "user-real-jwt",
        projectId: "career-mode-tracker-30015",
        env: {},
        fetcher: mockFetcher,
      });

      expect(deletedDocNames).toEqual([
        "projects/career-mode-tracker-30015/databases/(default)/documents/users/uid-1/careers/c1/seasons/s1/matches/m1/playerStats/p1",
        "projects/career-mode-tracker-30015/databases/(default)/documents/users/uid-1/careers/c1/seasons/s1/matches/m1",
        "projects/career-mode-tracker-30015/databases/(default)/documents/users/uid-1/careers/c1/seasons/s1",
        "projects/career-mode-tracker-30015/databases/(default)/documents/users/uid-1/careers/c1",
      ]);
    });

    it("valida usuário comum vs Special User nos 3 endpoints (/api/delete-career, /api/football-data-catalog, /api/upload-badge-image)", async () => {
      const specialUid = "special-barca-uid";
      const normalUid = "normal-user-uid";

      const authDeps = makeAuthDeps({
        verifyToken: async (token) => {
          if (token === `token-${specialUid}`) return { uid: specialUid };
          if (token === `token-${normalUid}`) return { uid: normalUid };
          throw Object.assign(new Error("invalid"), {
            code: "auth/invalid-id-token",
          });
        },
      });

      const deletePath = vi.fn(async () => {});
      const deleteRoute = createDeleteCareerRoute({ authDeps, deletePath });
      const footballRoute = createFootballDataCatalogRoute({
        authDeps,
        getSpecialUserId: () => specialUid,
        getApiToken: () => "fd-secret",
        fetcher: async () => ({
          ok: true,
          status: 200,
          json: async () => ({
            teams: [
              { id: 81, name: "FC Barcelona", shortName: "Barça", tla: "FCB", crest: "https://example.com/fcb.png" },
            ],
          }),
        }),
      });
      const uploadRoute = createUploadBadgeImageRoute({
        authDeps,
        getCloudinaryConfig: () => ({
          cloudName: "demo-cloud",
          apiKey: "demo-key",
          apiSecret: "demo-secret",
        }),
        rateLimiter: {
          acquire: async () => "lease-1",
          release: async () => {},
        },
        receiptStore: {
          reserveUpload: async () => {},
          completeUpload: async () => {},
          markUploadFailed: async () => {},
          createPending: async () => {},
          beginPersistence: async () => {},
          commitPersistence: async () => {},
          acquireCleanup: async () => ({ outcome: "already_cleaned" }),
          confirmCleanupStillLocked: async () => true,
          markReferenced: async () => {},
          finishCleanup: async () => {},
        },
        verifyCareerOwnership: async () => true,
        fetcher: async () => ({
          ok: true,
          status: 200,
          json: async () => ({
            public_id: `cmt/users/${specialUid}/badges/badge_test`,
            secure_url: `https://res.cloudinary.com/demo-cloud/image/upload/v1/cmt/users/${specialUid}/badges/badge_test.png`,
            format: "png",
            bytes: 120,
            resource_type: "image",
          }),
        }),
        generateId: () => "test",
      });

      const makeReq = (path: string, uid: string, body: unknown) =>
        new Request(`https://carrer-mode-tracker.vercel.app${path}`, {
          method: "POST",
          headers: {
            Origin: "https://carrer-mode-tracker.vercel.app",
            "Content-Type": "application/json",
            Authorization: `Bearer token-${uid}`,
            "X-Firebase-AppCheck": "valid-appcheck",
          },
          body: JSON.stringify(body),
        });

      // Usuário comum: football-data-catalog negado com 403; delete-career permitido na própria carreira
      const normalFdRes = await footballRoute.POST(
        makeReq("/api/football-data-catalog", normalUid, {}),
      );
      expect(normalFdRes.status).toBe(403);

      const normalDelRes = await deleteRoute.POST(
        makeReq("/api/delete-career", normalUid, { careerId: "c-normal" }),
      );
      expect(normalDelRes.status).toBe(200);
      expect(deletePath).toHaveBeenCalledWith(normalUid, "c-normal");

      // Special User: aprovado nos 3 endpoints
      const specialFdRes = await footballRoute.POST(
        makeReq("/api/football-data-catalog", specialUid, {}),
      );
      expect(specialFdRes.status).toBe(200);
      const fdJson = (await specialFdRes.json()) as { teams: Array<{ name: string }> };
      expect(fdJson.teams[0].name).toBe("FC Barcelona");

      const specialDelRes = await deleteRoute.POST(
        makeReq("/api/delete-career", specialUid, { careerId: "c-special" }),
      );
      expect(specialDelRes.status).toBe(200);

      const pngBase64 = await makeTinyPngBase64();
      const specialUploadRes = await uploadRoute.POST(
        makeReq("/api/upload-badge-image", specialUid, {
          purpose: "clubBadge",
          imageBase64: pngBase64,
          claimedMimeType: "image/png",
          claimedExtension: "png",
        }),
      );
      expect(specialUploadRes.status).toBe(200);
    });

    it("VercelApiClient aguarda authStateReady no reload e renova token uma única vez quando 401 ocorre por token expirado", async () => {
      let currentToken = "stale-token";
      const getIdTokenSpy = vi.fn(async (forceRefresh?: boolean) => {
        if (forceRefresh) {
          currentToken = "fresh-token";
        }
        return currentToken;
      });
      const authStateReadySpy = vi.fn(async () => {
        (auth as { currentUser: unknown }).currentUser = {
          uid: "special-uid",
          getIdToken: getIdTokenSpy,
        };
      });

      (auth as { currentUser: unknown; authStateReady?: () => Promise<void> }).currentUser = null;
      (auth as { authStateReady?: () => Promise<void> }).authStateReady = authStateReadySpy;

      const sentAuthHeaders: string[] = [];
      setVercelApiTestTransport(async (_url, init) => {
        const hdrs = new Headers(init.headers);
        sentAuthHeaders.push(hdrs.get("Authorization") || "");
        if (hdrs.get("Authorization") === "Bearer stale-token") {
          return new Response(
            JSON.stringify({
              error: { code: "unauthenticated", message: "Sessão expirada" },
            }),
            { status: 401, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      });

      const result = await invokeVercelApi<{ ok: boolean }>("/api/delete-career", {
        careerId: "c1",
      });
      expect(result).toEqual({ ok: true });
      expect(authStateReadySpy).toHaveBeenCalledTimes(1);
      expect(sentAuthHeaders).toEqual([
        "Bearer stale-token",
        "Bearer fresh-token",
      ]);

      // Se mesmo após forceRefresh retornar 401 sem novo token, propaga BackendApiError(401)
      setVercelApiTestTransport(async () =>
        new Response(
          JSON.stringify({
            error: { code: "unauthenticated", message: "Revogado" },
          }),
          { status: 401, headers: { "Content-Type": "application/json" } },
        ),
      );
      await expect(
        invokeVercelApi("/api/delete-career", { careerId: "c1" }),
      ).rejects.toBeInstanceOf(BackendApiError);
    });
  });

  describe("2. Retorno previsível na Base em 1 clique e limpeza de estado residual", () => {
    it("AcademyContentHeader sai da Base em 1 clique quando em DashboardGrid e faz fallback quando location.key === 'default'", () => {
      const fcbCareer = career({
        id: "fcb-1",
        clubName: "FC Barcelona",
        academy: { name: "La Masia", nickname: "La Masia", tournament: "Copa" },
      });
      localStorage.setItem("@academy_viewState_fcb-1", JSON.stringify({ activeCardIndex: 0 }));

      const backSpy = vi.fn();
      render(
        <MemoryRouter initialEntries={["/Career/fcb-1/Academy"]}>
          <AcademyContext.Provider
            value={
              {
                career: fcbCareer,
                isFocusedViewActive: false,
                back: backSpy,
                isGeral: false,
                seasonId: "s1",
                seasonNumber: 1,
              } as never
            }
          >
            <AcademyContentHeader clubColor="#004d98" darkClubColor="#a50044" />
          </AcademyContext.Provider>
        </MemoryRouter>,
      );

      fireEvent.click(screen.getByRole("button", { name: "Voltar" }));

      expect(backSpy).not.toHaveBeenCalled();
      expect(localStorage.getItem("@academy_viewState_fcb-1")).toBeNull();
      expect(mockNavigate).toHaveBeenCalledTimes(1);
      expect(mockNavigate).toHaveBeenCalledWith("/Career/fcb-1/Season/s1", {
        replace: true,
      });
    });

    it("preserva navegação interna da Base quando isFocusedViewActive é true antes de sair", () => {
      const fcbCareer = career({
        id: "fcb-2",
        clubName: "FC Barcelona",
        academy: { name: "La Masia", nickname: "La Masia", tournament: "Copa" },
      });
      const backSpy = vi.fn();

      render(
        <MemoryRouter initialEntries={["/Career/fcb-2/Academy"]}>
          <AcademyContext.Provider
            value={
              {
                career: fcbCareer,
                isFocusedViewActive: true,
                back: backSpy,
                isGeral: true,
                seasonId: "geral",
              } as never
            }
          >
            <AcademyContentHeader clubColor="#004d98" darkClubColor="#a50044" />
          </AcademyContext.Provider>
        </MemoryRouter>,
      );

      fireEvent.click(screen.getByRole("button", { name: "Voltar" }));
      expect(backSpy).toHaveBeenCalledTimes(1);
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it("seasonTabsConfig limpa @academy_viewState_ ao entrar na Base e envia returnTo", () => {
      const fcbCareer = career({
        id: "fcb-3",
        clubName: "FC Barcelona",
        academy: { name: "La Masia", nickname: "La Masia", tournament: "Copa" },
      });
      localStorage.setItem(
        "@academy_viewState_fcb-3",
        JSON.stringify({ activeCardIndex: 0, selectedPlayerId: "p1" }),
      );

      const tabs = getSeasonTabsConfig(fcbCareer, "s1", mockNavigate, false);
      const baseTab = tabs.find((t) => t.title === "Base");
      expect(baseTab?.action).toBeDefined();

      baseTab!.action!();

      expect(localStorage.getItem("@academy_viewState_fcb-3")).toBeNull();
      expect(mockNavigate).toHaveBeenCalledWith("/Career/fcb-3/Academy", {
        state: expect.objectContaining({
          career: fcbCareer,
          seasonId: "s1",
        }),
      });
    });
  });

  describe("3. Sem consultas duplicadas e isolamento de cache entre usuários e carreiras", () => {
    it("AcademyService cacheia por uid+careerId+seasonId e isola entre usuários e carreiras diferentes", async () => {
      const getPlayersSpy = vi
        .spyOn(AcademyService, "getPlayersAcademy")
        .mockImplementation(async (careerId, seasonId) => [
          {
            id: `${auth.currentUser?.uid}-${careerId}-${seasonId}`,
            name: "Lamine Yamal",
          } as never,
        ]);

      // Usuário A, Carreira 1: segunda chamada reutiliza cache (1 chamada total)
      const a1First = await AcademyService.getCachedPlayersAcademy("c1", "s1");
      const a1Second = await AcademyService.getCachedPlayersAcademy("c1", "s1");
      expect(a1First).toEqual(a1Second);
      expect(getPlayersSpy).toHaveBeenCalledTimes(1);

      // Carreira 2 do Usuário A NÃO reaproveita cache da Carreira 1
      const a2 = await AcademyService.getCachedPlayersAcademy("c2", "s1");
      expect(a2[0].id).toBe("test-user-c2-s1");
      expect(getPlayersSpy).toHaveBeenCalledTimes(2);

      // Troca para Usuário B (Special User) -> cache isolado por UID!
      (auth as { currentUser: unknown }).currentUser = {
        uid: "special-user-b",
        getIdToken: async () => "token-b",
      };
      const b1 = await AcademyService.getCachedPlayersAcademy("c1", "s1");
      expect(b1[0].id).toBe("special-user-b-c1-s1");
      expect(getPlayersSpy).toHaveBeenCalledTimes(3);

      // Invalidação pontual de c1:s1 força nova leitura só de c1:s1
      AcademyService.invalidateSeasonCache("c1", "s1");
      await AcademyService.getCachedPlayersAcademy("c1", "s1");
      expect(getPlayersSpy).toHaveBeenCalledTimes(4);

      getPlayersSpy.mockRestore();
    });

    it("useAcademyTournaments em modo temporada (!isGeral) consulta apenas a temporada atual", async () => {
      const getTournSpy = vi
        .spyOn(AcademyService, "getTournamentsAcademy")
        .mockResolvedValue([]);

      const multiSeasonCareer = career({
        id: "fcb-multi",
        clubData: [
          season({ id: "s1", seasonNumber: 1 }),
          season({ id: "s2", seasonNumber: 2 }),
          season({ id: "s3", seasonNumber: 3 }),
          season({ id: "s4", seasonNumber: 4 }),
        ],
      });

      const { result } = renderHook(() =>
        useAcademyTournaments(multiSeasonCareer, "s2", false),
      );

      await waitFor(() => {
        expect(result.current.isLoadingTournaments).toBe(false);
      });

      expect(getTournSpy).toHaveBeenCalledTimes(1);
      expect(getTournSpy).toHaveBeenCalledWith("fcb-multi", "s2");

      getTournSpy.mockRestore();
    });

    it("useMatchData sincroniza subcoleção sem bloquear renderização inicial quando initialMatch já está disponível", async () => {
      type StatsResult = Awaited<
        ReturnType<typeof ServiceMatches.getMatchPlayerStats>
      >;
      let resolveStats: ((value: StatsResult) => void) | undefined;
      const statsSpy = vi
        .spyOn(ServiceMatches, "getMatchPlayerStats")
        .mockImplementation(
          () =>
            new Promise<StatsResult>((resolve) => {
              resolveStats = resolve;
            }),
        );

      const currentMatch = match({
        matchesId: "m-sync",
        _playerStatsVersion: 1,
        playerStats: [],
      });

      const s1 = season({
        id: "s1",
        matches: [currentMatch],
        players: [],
      });
      const fcbCareer = career({ id: "fcb-1", clubData: [s1] });

      vi.spyOn(useSeasonDataHook, "useSeasonData").mockReturnValue({
        career: fcbCareer,
        season: s1,
        loading: false,
        hydrating: false,
        isSeasonHydrated: true,
      });

      const wrapper = ({
        children,
        initialEntry,
      }: {
        children: React.ReactNode;
        initialEntry: string;
      }) => (
        <MemoryRouter initialEntries={[initialEntry]}>
          <Routes>
            <Route
              path="/Career/:careerId/Season/:seasonId/Match/:matchesId"
              element={children}
            />
          </Routes>
        </MemoryRouter>
      );

      const { result } = renderHook(() => useMatchData(), {
        wrapper: ({ children }) =>
          wrapper({
            children,
            initialEntry: "/Career/fcb-1/Season/s1/Match/m-sync",
          }),
      });

      expect(result.current.match?.matchesId).toBe("m-sync");
      expect(result.current.loading).toBe(false);
      await waitFor(() => expect(statsSpy).toHaveBeenCalledTimes(1));
      expect(statsSpy).toHaveBeenCalledWith("fcb-1", "s1", "m-sync");

      resolveStats?.([]);
      statsSpy.mockRestore();
    });
  });
});
