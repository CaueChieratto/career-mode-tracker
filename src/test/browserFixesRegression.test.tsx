// @vitest-environment jsdom
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi, beforeEach } from "vitest";
import { cleanup, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import Login from "../ui/Login";
import { AuthService } from "../common/services/Auth/AuthService";

const { mockNavigate, mockToast } = vi.hoisted(() => ({
  mockNavigate: vi.fn(),
  mockToast: {
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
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

vi.mock("../common/services/Auth/AuthService", () => ({
  AuthService: {
    login: vi.fn(),
    register: vi.fn(),
  },
}));

vi.mock("../common/contexts/AuthContext", () => ({
  useOptionalAuth: () => ({ user: null, authLoading: false }),
}));

vi.mock("../common/services/ToastService", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../common/services/ToastService")>();
  return {
    ...actual,
    toast: mockToast,
  };
});

describe("Regressões reportadas no navegador (UI)", () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("3. Focus visual em inputs", () => {
    it("remove outline azul global de input/select/textarea mantendo focus-visible em controles interativos", () => {
      const css = fs.readFileSync(
        path.resolve(process.cwd(), "src/index.css"),
        "utf8",
      );
      expect(css).not.toContain("input:focus-visible");
      expect(css).not.toContain("select:focus-visible");
      expect(css).not.toContain("textarea:focus-visible");
      expect(css).toContain("button:focus-visible");
      expect(css).toContain("a:focus-visible");
      expect(css).toContain('[role="button"]:focus-visible');
    });
  });

  describe("5. Tela de Login: visibilidade da senha e loading isolado dos botões", () => {
    it("alterna visibilidade da senha preservando o valor digitado e atributos de acessibilidade", () => {
      render(
        <MemoryRouter>
          <Login />
        </MemoryRouter>,
      );

      const passwordInput = screen.getByPlaceholderText(
        "Senha",
      ) as HTMLInputElement;
      const toggleBtn = screen.getByRole("button", { name: "Mostrar senha" });

      fireEvent.change(passwordInput, { target: { value: "ForcaBarca123" } });
      expect(passwordInput.type).toBe("password");
      expect(passwordInput.value).toBe("ForcaBarca123");
      expect(toggleBtn.getAttribute("aria-pressed")).toBe("false");

      fireEvent.click(toggleBtn);
      expect(passwordInput.type).toBe("text");
      expect(passwordInput.value).toBe("ForcaBarca123");
      expect(
        screen.getByRole("button", { name: "Ocultar senha" }).getAttribute(
          "aria-pressed",
        ),
      ).toBe("true");

      fireEvent.click(screen.getByRole("button", { name: "Ocultar senha" }));
      expect(passwordInput.type).toBe("password");
      expect(passwordInput.value).toBe("ForcaBarca123");
    });

    it("isola o estado de carregamento entre os botões Entrar e Criar Conta", async () => {
      let resolveLogin!: () => void;
      vi.mocked(AuthService.login).mockImplementationOnce(
        () =>
          new Promise<never>((resolve) => {
            resolveLogin = () => resolve(undefined as never);
          }),
      );

      const { unmount } = render(
        <MemoryRouter>
          <Login />
        </MemoryRouter>,
      );

      fireEvent.change(screen.getByPlaceholderText("Email"), {
        target: { value: "hansi@fcb.cat" },
      });
      fireEvent.change(screen.getByPlaceholderText("Senha"), {
        target: { value: "123456" },
      });

      const loginBtn = screen.getByRole("button", {
        name: "Entrar",
      }) as HTMLButtonElement;
      const registerBtn = screen.getByRole("button", {
        name: "Criar Conta",
      }) as HTMLButtonElement;

      fireEvent.click(loginBtn);

      expect(loginBtn.textContent).toBe("Entrando...");
      expect(registerBtn.textContent).toBe("Criar Conta");
      expect(loginBtn.disabled).toBe(true);
      expect(registerBtn.disabled).toBe(true);

      resolveLogin();
      await waitFor(() => {
        expect(mockNavigate).toHaveBeenCalledWith("/CareersPage");
      });

      unmount();

      let resolveRegister!: () => void;
      vi.mocked(AuthService.register).mockImplementationOnce(
        () =>
          new Promise<never>((resolve) => {
            resolveRegister = () => resolve(undefined as never);
          }),
      );

      render(
        <MemoryRouter>
          <Login />
        </MemoryRouter>,
      );

      fireEvent.change(screen.getByPlaceholderText("Email"), {
        target: { value: "pedri@fcb.cat" },
      });
      fireEvent.change(screen.getByPlaceholderText("Senha"), {
        target: { value: "123456" },
      });

      const loginBtn2 = screen.getByRole("button", {
        name: "Entrar",
      }) as HTMLButtonElement;
      const registerBtn2 = screen.getByRole("button", {
        name: "Criar Conta",
      }) as HTMLButtonElement;

      fireEvent.click(registerBtn2);

      expect(registerBtn2.textContent).toBe("Criando...");
      expect(loginBtn2.textContent).toBe("Entrar");
      expect(loginBtn2.disabled).toBe(true);
      expect(registerBtn2.disabled).toBe(true);

      resolveRegister();
      await waitFor(() => {
        expect(mockNavigate).toHaveBeenCalledTimes(2);
      });
    });
  });
});
