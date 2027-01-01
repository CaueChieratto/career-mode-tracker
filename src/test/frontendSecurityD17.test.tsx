// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
} from "firebase/auth";
import { AuthService } from "../common/services/Auth/AuthService";
import { AuthProvider } from "../common/contexts/AuthContext";
import { RequireAuth } from "../components/RequireAuth";
import Login from "../ui/Login";
import BottomMenu from "../ui/BottomMenu";
import { ErrorBoundary } from "../components/ErrorBoundary";
import {
  validateImageFile,
  validateImageFileContent,
} from "../common/validators";
import { CloudinaryService } from "../common/services/CloudinaryService";
import { ThemeProvider } from "../contexts/LightThemeContext";

const mockNavigate = vi.fn();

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

vi.mock("../common/services/Firebase", () => ({
  auth: { currentUser: null },
  db: {},
  functions: {},
}));

vi.mock("../common/services/ToastService", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  },
}));

describe("Fase D17 — Segurança do Frontend, Upload, Resiliência e Acessibilidade", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  describe("Autenticação, Logout e Proteção de Rotas", () => {
    it("login e register não gravam localStorage('isLoggedIn') e removem chave legada", async () => {
      localStorage.setItem("isLoggedIn", "true");
      vi.mocked(signInWithEmailAndPassword).mockResolvedValue({
        user: { uid: "u-1" },
      } as never);
      vi.mocked(createUserWithEmailAndPassword).mockResolvedValue({
        user: { uid: "u-2" },
      } as never);

      await AuthService.login("fc@barcelona.com", "123456");
      expect(localStorage.getItem("isLoggedIn")).toBeNull();

      localStorage.setItem("isLoggedIn", "true");
      await AuthService.register("fc@barcelona.com", "123456");
      expect(localStorage.getItem("isLoggedIn")).toBeNull();
    });

    it("logout chama signOut do Firebase e preserva preferência de tema", async () => {
      localStorage.setItem("theme", "dark");
      localStorage.setItem("isLoggedIn", "true");
      vi.mocked(signOut).mockResolvedValue(undefined);

      await AuthService.logout();

      expect(signOut).toHaveBeenCalledTimes(1);
      expect(localStorage.getItem("isLoggedIn")).toBeNull();
      expect(localStorage.getItem("theme")).toBe("dark");
      const { clearGettersCache } = await import("../common/helpers/Getters");
      const { ServiceClubBadges } = await import(
        "../common/services/ServiceClubBadges"
      );
      const { FootballDataService } = await import(
        "../common/services/FootballDataService"
      );
      const { ServiceFinance } = await import(
        "../common/services/ServiceFinance"
      );
      expect(clearGettersCache).toHaveBeenCalled();
      expect(ServiceClubBadges.clearCache).toHaveBeenCalled();
      expect(FootballDataService.clearCache).toHaveBeenCalled();
      expect(ServiceFinance.clearCache).toHaveBeenCalled();
    });

    it("Login usa type='password' e ignora localStorage('isLoggedIn') sem sessão Firebase real", () => {
      localStorage.setItem("isLoggedIn", "true");
      vi.mocked(onAuthStateChanged).mockImplementation((_auth, cb) => {
        if (typeof cb === "function") cb(null);
        return () => {};
      });

      render(
        <MemoryRouter>
          <AuthProvider>
            <Login />
          </AuthProvider>
        </MemoryRouter>,
      );

      const passwordInput = screen.getByPlaceholderText("Senha");
      expect(passwordInput.getAttribute("type")).toBe("password");
      expect(mockNavigate).not.toHaveBeenCalledWith(
        "/CareersPage",
        expect.anything(),
      );
    });

    it("RequireAuth redireciona usuário não autenticado para '/' e libera autenticado", () => {
      vi.mocked(onAuthStateChanged).mockImplementation((_auth, cb) => {
        if (typeof cb === "function") cb(null);
        return () => {};
      });

      const { unmount } = render(
        <MemoryRouter initialEntries={["/CareersPage"]}>
          <AuthProvider>
            <Routes>
              <Route path="/" element={<div>Tela Inicial</div>} />
              <Route
                path="/CareersPage"
                element={
                  <RequireAuth>
                    <div>Área Privada</div>
                  </RequireAuth>
                }
              />
            </Routes>
          </AuthProvider>
        </MemoryRouter>,
      );

      expect(screen.getByText("Tela Inicial")).toBeTruthy();
      expect(screen.queryByText("Área Privada")).toBeNull();
      unmount();

      vi.mocked(onAuthStateChanged).mockImplementation((_auth, cb) => {
        if (typeof cb === "function") cb({ uid: "user-fcb" } as never);
        return () => {};
      });

      render(
        <MemoryRouter initialEntries={["/CareersPage"]}>
          <AuthProvider>
            <Routes>
              <Route path="/" element={<div>Tela Inicial</div>} />
              <Route
                path="/CareersPage"
                element={
                  <RequireAuth>
                    <div>Área Privada</div>
                  </RequireAuth>
                }
              />
            </Routes>
          </AuthProvider>
        </MemoryRouter>,
      );

      expect(screen.getByText("Área Privada")).toBeTruthy();
    });
  });

  describe("Validação de Upload de Imagem e CloudinaryService", () => {
    it("aceita PNG válido com magic bytes reais", async () => {
      const pngBytes = new Uint8Array([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
      ]);
      const file = new File([pngBytes], "escudo.png", { type: "image/png" });

      expect(validateImageFile(file, { required: true }).valid).toBe(true);
      expect((await validateImageFileContent(file)).valid).toBe(true);
    });

    it("rejeita arquivo com MIME forjado, extensão incompatível ou vazio", async () => {
      const htmlSpoof = new File(["<script>alert(1)</script>"], "escudo.png", {
        type: "image/png",
      });
      const contentRes = await validateImageFileContent(htmlSpoof);
      expect(contentRes.valid).toBe(false);

      const badExt = new File(["abc"], "payload.html", { type: "image/png" });
      expect(validateImageFile(badExt, { required: true }).valid).toBe(false);

      const emptyFile = new File([], "vazio.png", { type: "image/png" });
      expect(validateImageFile(emptyFile, { required: true }).valid).toBe(
        false,
      );
    });

    it("CloudinaryService bloqueia upload de arquivo forjado antes de chamar fetch", async () => {
      vi.stubEnv("VITE_CLOUDINARY_CLOUD_NAME", "demo-cloud");
      vi.stubEnv("VITE_CLOUDINARY_UPLOAD_PRESET", "demo-preset");
      const fetchSpy = vi.spyOn(globalThis, "fetch");

      const spoofed = new File(["not-a-real-png"], "fake.png", {
        type: "image/png",
      });

      await expect(CloudinaryService.uploadImage(spoofed)).rejects.toThrow(
        /conteúdo do arquivo/i,
      );
      expect(fetchSpy).not.toHaveBeenCalled();
    });
  });

  describe("ErrorBoundary e Acessibilidade", () => {
    it("ErrorBoundary captura falha na árvore e exibe fallback seguro sem vazar detalhes internos", () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const BrokenChild = () => {
        throw new Error("Erro interno secreto XYZ_TOKEN");
      };

      render(
        <ErrorBoundary areaName="teste">
          <BrokenChild />
        </ErrorBoundary>,
      );

      expect(screen.getByRole("alert")).toBeTruthy();
      expect(screen.getByText("Algo deu errado")).toBeTruthy();
      expect(screen.queryByText(/XYZ_TOKEN/)).toBeNull();
      expect(
        screen.getByRole("button", { name: "Recarregar página" }),
      ).toBeTruthy();
    });

    it("BottomMenu usa botões semânticos acessíveis e exibe logout apenas em /CareersPage", async () => {
      vi.mocked(onAuthStateChanged).mockImplementation((_auth, cb) => {
        if (typeof cb === "function") cb({ uid: "user-fcb" } as never);
        return () => {};
      });
      vi.mocked(signOut).mockResolvedValue(undefined);

      const { unmount } = render(
        <MemoryRouter initialEntries={["/CareersPage"]}>
          <AuthProvider>
            <ThemeProvider>
              <BottomMenu />
            </ThemeProvider>
          </AuthProvider>
        </MemoryRouter>,
      );

      expect(
        screen.getByRole("button", { name: /ativar modo/i }),
      ).toBeTruthy();
      expect(
        screen.getByRole("button", { name: "Abrir tutorial" }),
      ).toBeTruthy();

      const logoutBtn = screen.getByRole("button", { name: "Sair da conta" });
      fireEvent.click(logoutBtn);

      await waitFor(() => {
        expect(signOut).toHaveBeenCalledTimes(1);
        expect(mockNavigate).toHaveBeenCalledWith("/", { replace: true });
      });

      unmount();

      for (const route of [
        "/",
        "/Career/career-1/Season/season-1",
        "/Career/career-1/Geral",
        "/Career/career-1/Academy",
        "/CareerGroup/group-1/Geral",
        "/CareersPage/detalhes",
        "/tutorial",
      ]) {
        const rendered = render(
          <MemoryRouter initialEntries={[route]}>
            <AuthProvider>
              <ThemeProvider>
                <BottomMenu />
              </ThemeProvider>
            </AuthProvider>
          </MemoryRouter>,
        );
        expect(screen.queryByRole("button", { name: "Sair da conta" })).toBeNull();
        expect(
          screen.getByRole("button", { name: "Abrir tutorial" }),
        ).toBeTruthy();
        rendered.unmount();
      }
    });
  });
});
