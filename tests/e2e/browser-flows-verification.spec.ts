import { test, expect, type Page } from "@playwright/test";

// PNG 1x1 válido (#004d98) para testar upload real em memória via /api/upload-badge-image
const TINY_VALID_PNG_BUFFER = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

async function goToLoginSlide(page: Page) {
  await page.goto("/");
  await page.waitForSelector("#email", { state: "attached" });
  const swiper = page.locator(".swiper").first();
  const box = await swiper.boundingBox();
  if (box) {
    for (let i = 0; i < 4; i++) {
      if (await page.locator("#email").isVisible()) break;
      await page.mouse.move(box.x + box.width * 0.85, box.y + box.height * 0.5);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.15, box.y + box.height * 0.5, {
        steps: 8,
      });
      await page.mouse.up();
      await page.waitForTimeout(250);
    }
  }
  await expect(page.locator("#email")).toBeVisible();
}

test.describe("Validação Completa no Navegador Real (Fluxos 1–11)", () => {
  test("executa todos os fluxos de UI, API local (/api/*), idade pela data da carreira, foco e logout", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const apiRequests: Array<{ url: string; method: string; status: number }> =
      [];
    const cloudFunctionCalls: string[] = [];

    page.on("response", (response) => {
      const url = response.url();
      if (url.includes("cloudfunctions.net")) {
        cloudFunctionCalls.push(url);
      }
      if (url.includes("/api/")) {
        apiRequests.push({
          url,
          method: response.request().method(),
          status: response.status(),
        });
      }
    });

    page.on("requestfailed", (req) => {
      const url = req.url();
      if (url.includes("cloudfunctions.net")) {
        cloudFunctionCalls.push(url);
      }
    });

    const email = `fcb-browser-${Date.now()}@barcelona.test`;
    const password = "Barca2026!";

    // Fluxos 7, 9, 10: Foco em inputs/botões, Olho da senha e Botões isolados Entrar/Criar Conta
    await goToLoginSlide(page);

    // Fluxo 7: Input foco com mouse e teclado sem outline azul; botão mantém focus-visible no teclado
    const emailInput = page.locator("#email");
    await emailInput.click();
    const inputMouseOutline = await emailInput.evaluate((el) => {
      const style = window.getComputedStyle(el);
      return { outlineStyle: style.outlineStyle, outlineColor: style.outlineColor };
    });
    expect(inputMouseOutline.outlineColor).not.toBe("rgb(79, 140, 255)");

    await page.keyboard.press("Tab");
    const pwdInput = page.locator("#password");
    await expect(pwdInput).toBeFocused();
    const inputKeyboardOutline = await pwdInput.evaluate((el) => {
      const style = window.getComputedStyle(el);
      return { outlineStyle: style.outlineStyle, outlineColor: style.outlineColor };
    });
    expect(inputKeyboardOutline.outlineColor).not.toBe("rgb(79, 140, 255)");

    await page.keyboard.press("Tab");
    const toggleBtn = page.getByRole("button", { name: "Mostrar senha" });
    await expect(toggleBtn).toBeFocused();
    const btnFocusStyle = await toggleBtn.evaluate((el) => {
      const style = window.getComputedStyle(el);
      return { outlineStyle: style.outlineStyle, outlineColor: style.outlineColor };
    });
    expect(btnFocusStyle.outlineStyle).toBe("solid");
    expect(btnFocusStyle.outlineColor).toBe("rgb(79, 140, 255)");

    // Fluxo 9: Mostrar e ocultar senha preservando valor
    await emailInput.fill(email);
    await pwdInput.fill(password);
    expect(await pwdInput.getAttribute("type")).toBe("password");
    await toggleBtn.click();
    await expect(pwdInput).toHaveAttribute("type", "text");
    await expect(pwdInput).toHaveValue(password);
    const hideBtn = page.getByRole("button", { name: "Ocultar senha" });
    await expect(hideBtn).toHaveAttribute("aria-pressed", "true");
    await hideBtn.click();
    await expect(pwdInput).toHaveAttribute("type", "password");
    await expect(pwdInput).toHaveValue(password);

    // Fluxo 10 (Parte 1): Criar Conta altera somente Criar Conta para "Criando..."
    let releaseSignup!: () => void;
    const signupGate = new Promise<void>((resolve) => {
      releaseSignup = resolve;
    });
    let interceptSignupOnce = true;
    await page.route("**/identitytoolkit.googleapis.com/**", async (route) => {
      if (interceptSignupOnce && route.request().url().includes("signUp")) {
        interceptSignupOnce = false;
        await signupGate;
      }
      await route.continue();
    });

    const createBtn = page.getByRole("button", { name: "Criar Conta" });
    await createBtn.click();
    await expect(page.getByRole("button", { name: "Criando..." })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Entrar" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Entrar" })).toBeVisible();
    releaseSignup();

    await expect(page).toHaveURL(/\/CareersPage$/);

    // Fluxo 11 (Parte 1): Logout visível em /CareersPage e oculto em /tutorial
    await expect(page.getByRole("button", { name: "Sair da conta" })).toBeVisible();
    await page.getByRole("button", { name: "Abrir tutorial" }).click();
    await expect(page).toHaveURL(/\/tutorial$/);
    await expect(page.getByRole("button", { name: "Sair da conta" })).toHaveCount(0);
    await page.goBack();
    await expect(page).toHaveURL(/\/CareersPage$/);
    await expect(page.getByRole("button", { name: "Sair da conta" })).toBeVisible();

    // Fluxo 4 (Gating): Editar Times não aparece para usuário comum no Emulator
    await expect(page.getByRole("button", { name: "Editar Times" })).toHaveCount(0);

    // Verificar também endpoint local /api/football-data-catalog via fetch autenticado no navegador
    const footballDataProbe = await page.evaluate(async () => {
      const idb = await new Promise<string>((resolve) => {
        const req = indexedDB.open("firebaseLocalStorageDb");
        req.onsuccess = () => {
          const tx = req.result.transaction("firebaseLocalStorage", "readonly");
          const store = tx.objectStore("firebaseLocalStorage");
          const getAll = store.getAll();
          getAll.onsuccess = () => {
            const first = (getAll.result || [])[0] as
              | { value?: { stsTokenManager?: { accessToken?: string } } }
              | undefined;
            resolve(first?.value?.stsTokenManager?.accessToken || "");
          };
          getAll.onerror = () => resolve("");
        };
        req.onerror = () => resolve("");
      });
      const res = await fetch("/api/football-data-catalog", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(idb ? { Authorization: `Bearer ${idb}` } : {}),
        },
        body: "{}",
      });
      return { status: res.status, body: await res.text() };
    });
    expect(footballDataProbe.status).not.toBe(404);
    expect([401, 403, 412]).toContain(footballDataProbe.status);

    // Criar carreira FC Barcelona com data 01/07/2026
    await page.getByRole("button", { name: "Nova Carreira" }).click();
    await page.locator('input[name="club"]').fill("FC Barcelona");
    await page.locator('input[name="nation"]').fill("Espanha");
    await page.locator("#manager").fill("Hansi Flick");
    await page.locator("#createdAt").fill("01072026");
    await page.getByRole("button", { name: "Salvar" }).click();

    await expect(page.getByText("FC Barcelona")).toBeVisible();

    // Fluxo 5: Tentar upload real de badge na carreira ("Editar Clube") -> /api/upload-badge-image
    await page.locator('[class*="icon_container"]').first().click();
    await expect(page.getByText("Editar Clube")).toBeVisible();
    await page.locator("#img").setInputFiles({
      name: "barca-badge.png",
      mimeType: "image/png",
      buffer: TINY_VALID_PNG_BUFFER,
    });
    await page.getByRole("button", { name: "Salvar" }).click();
    await expect
      .poll(() =>
        apiRequests.some((r) => r.url.includes("/api/upload-badge-image")),
      )
      .toBeTruthy();
    const uploadCall = apiRequests.find((r) =>
      r.url.includes("/api/upload-badge-image"),
    );
    expect(uploadCall?.status).not.toBe(404);
    // Fechar modal Editar Clube se permaneceu aberto por ausência de credenciais Cloudinary locais
    const closeBtn = page.locator("header button, [class*='icon']").filter({ hasText: "" }).first();
    if (await page.getByText("Editar Clube").isVisible()) {
      await page.mouse.click(5, 5);
      await page.waitForTimeout(350);
    }
    void closeBtn;

    // Entrar na carreira -> Adicionar Temporada 1
    await page.getByRole("button", { name: "Entrar" }).first().click();
    await expect(page.getByText("Selecionar temporadas")).toBeVisible();
    await page.getByRole("button", { name: "Adicionar Temporada" }).click();
    await expect(page.getByText("Temporada 2026/27")).toBeVisible();

    // Abrir configs da Temporada 1, selecionar LaLiga
    await page.getByText("Temporada 2026/27").click();
    await expect(page.getByRole("heading", { name: "Temporada 1" })).toBeVisible();
    await page.getByRole("button", { name: "Selecionar Ligas" }).click();
    await expect(page.getByRole("heading", { name: "Selecionar Ligas" })).toBeVisible();
    await page.getByText(/Buscar e adicionar liga/i).click();
    await page.getByText("LaLiga").first().click();
    await page.getByRole("button", { name: /Confirmar/i }).click();
    await expect(
      page.getByRole("button", { name: "Entrar na Temporada" }),
    ).toBeVisible();

    // Recarregar para garantir hidratação real do Firestore e testar loading do modal (Fluxo 8)
    await page.reload();
    await expect(page).toHaveURL(/\/CareersPage$/);
    await page.getByText("Temporada 2026/27").click();

    let releaseHydration!: () => void;
    const hydrationGate = new Promise<void>((resolve) => {
      releaseHydration = resolve;
    });
    let holdHydrationOnce = true;
    await page.route("**/127.0.0.1:8089/**", async (route) => {
      if (holdHydrationOnce && route.request().url().includes("RunQuery")) {
        holdHydrationOnce = false;
        await hydrationGate;
      }
      await route.continue();
    });

    // Fluxo 8: Entrar na temporada navega imediatamente para a rota sem bloquear no modal,
    // finalizando a hidratação na tela de destino quando o Firestore responde.
    await page.getByRole("button", { name: "Entrar na Temporada" }).click();
    await expect(page).toHaveURL(/\/Career\/[^/]+\/Season\/[^/]+$/);
    releaseHydration();
    await expect(page.getByRole("button", { name: /Adicionar jogador/i }).first()).toBeVisible();

    // Fluxo 11 (Parte 2): Logout oculto em /Career/.../Season/...
    await expect(page.getByRole("button", { name: "Sair da conta" })).toHaveCount(0);

    // Fluxo 6: Adicionar jogador Lamine Yamal (nascido em 13/07/2007) -> 18 anos com carreira em 01/07/2026
    await page.getByRole("button", { name: /Adicionar jogador/i }).first().click();
    await expect(page.getByRole("heading", { name: "Adicionar Jogador" })).toBeVisible();
    await page.getByText("Elenco").last().click();
    await page.locator("button", { hasText: "Adicionar Elenco" }).click();
    await page.locator("#playerName").fill("Lamine Yamal");
    await page.locator('input[name="nation"]').fill("ESP");
    await page.locator("#overall").fill("87");
    await page.locator("#birthDate").fill("13072007");
    await page.getByText("Selecione...").first().click();
    await page.getByText("Ataque").first().click();
    await page.getByText("Adicionar Jogador").last().click();
    await expect(page.getByText("Lamine Yamal")).toBeVisible();
    await expect(page.getByText(/18\s*anos/i).first()).toBeVisible();

    // Fluxo 2 & 3: Enviar proposta de renovação + abrir tela de cláusulas -> /api/shared-club-catalog
    await page.locator('[id^="player-row-"]').first().click();
    await page.getByText("Renovar").last().click();
    await page
      .locator("button", { hasText: "Enviar Proposta de Renovação" })
      .click();
    await expect(page.getByText(/Cláusulas|Renovação|Proposta/i).first()).toBeVisible();
    await expect
      .poll(() =>
        apiRequests.some((r) => r.url.includes("/api/shared-club-catalog")),
      )
      .toBeTruthy();

    // Voltar para /CareersPage, alterar ano da carreira para 01/07/2028 e conferir idade recalculada (20 anos)
    await page.goto("/CareersPage");
    await expect(page).toHaveURL(/\/CareersPage$/);
    await page.locator('[class*="icon_container"]').first().click();
    await expect(page.getByText("Editar Clube")).toBeVisible();
    await page.locator("#createdAt").fill("");
    await page.locator("#createdAt").pressSequentially("01072028");
    await expect(page.locator("#createdAt")).toHaveAttribute(
      "aria-valuetext",
      "01/07/2028",
    );
    await page.getByRole("button", { name: "Salvar" }).click();
    await expect(page.locator("footer").getByText("01/07/2028")).toBeVisible();
    await expect(page.getByText("Editar Clube")).toHaveCount(0);

    await page.getByRole("button", { name: "Entrar" }).first().click();
    await page.getByText("Temporada 2028/29").click();
    await page.getByRole("button", { name: "Entrar na Temporada" }).click();
    await expect(page).toHaveURL(/\/Career\/[^/]+\/Season\/[^/]+$/);
    await expect(page.getByText(/20\s*anos/i).first()).toBeVisible();

    // Conferir InfoPlayerTab (Visualizar) também exibe 20 anos pela data da carreira
    await page.locator('[id^="player-row-"]').first().click();
    await page.getByText("Visualizar").last().click();
    await page.locator("button", { hasText: "Entrar na Visualização" }).click();
    await expect(page.getByText("20 anos")).toBeVisible();

    // Fluxo 11 (Parte 3): /Career/.../Geral oculta logout
    await page.goto("/CareersPage");
    await page.getByRole("button", { name: "Entrar" }).first().click();
    await page.getByText("Geral").click();
    await page.getByText("Clube").click();
    await page.getByRole("button", { name: "Entrar no Clube" }).click();
    await expect(page).toHaveURL(/\/Career\/[^/]+\/Geral$/);
    await expect(page.getByRole("button", { name: "Sair da conta" })).toHaveCount(0);

    // Fluxo 1: Excluir carreira -> POST /api/delete-career status 200
    await page.goto("/CareersPage");
    await page.getByRole("button", { name: "Excluir" }).first().click();
    await page.getByRole("button", { name: /Apagar|Confirmar|Excluir/i }).last().click();
    await expect
      .poll(() =>
        apiRequests.find((r) => r.url.includes("/api/delete-career"))?.status,
      )
      .toBe(200);
    await expect(page.getByText("Nenhuma carreira encontrada")).toBeVisible();

    // Fluxo 10 (Parte 2) & 11: Fazer logout em /CareersPage e testar loading isolado de "Entrar"
    await page.getByRole("button", { name: "Sair da conta" }).click();
    await expect(page).toHaveURL(/\/$/);
    await goToLoginSlide(page);

    let releaseSignIn!: () => void;
    const signInGate = new Promise<void>((resolve) => {
      releaseSignIn = resolve;
    });
    let interceptSignInOnce = true;
    await page.route("**/identitytoolkit.googleapis.com/**", async (route) => {
      if (
        interceptSignInOnce &&
        route.request().url().includes("signInWithPassword")
      ) {
        interceptSignInOnce = false;
        await signInGate;
      }
      await route.continue();
    });

    await page.locator("#email").fill(email);
    await page.locator("#password").fill(password);
    await page.getByRole("button", { name: "Entrar" }).click();
    await expect(page.getByRole("button", { name: "Entrando..." })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Criar Conta" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Criar Conta" })).toBeVisible();
    releaseSignIn();

    await expect(page).toHaveURL(/\/CareersPage$/);
    expect(cloudFunctionCalls).toEqual([]);

    console.log("BROWSER_API_REQUESTS=" + JSON.stringify(apiRequests));
    console.log("FOOTBALL_DATA_PROBE=" + JSON.stringify(footballDataProbe));
  });
});
