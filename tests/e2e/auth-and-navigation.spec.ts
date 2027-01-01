import { test, expect, Page } from "@playwright/test";

async function goToLoginSlide(page: Page) {
  await page.goto("/");
  await page.waitForSelector("#email", { state: "attached" });
  const swiper = page.locator(".swiper").first();
  const box = await swiper.boundingBox();
  if (box) {
    for (let i = 0; i < 4; i++) {
      const emailVisible = await page.locator("#email").isVisible();
      if (emailVisible) break;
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

test.describe("Fluxos E2E Essenciais (Emulators)", () => {
  test("bloqueia acesso não autenticado a rotas privadas e redireciona para '/'", async ({
    page,
  }) => {
    await page.goto("/CareersPage");
    await expect(page).toHaveURL(/\/$/);

    await page.goto("/Career/fc-barcelona/Geral");
    await expect(page).toHaveURL(/\/$/);
  });

  test("login inválido exibe erro sem autenticar", async ({ page }) => {
    await goToLoginSlide(page);

    await page.fill("#email", "nao-existe@barcelona.test");
    await page.fill("#password", "SenhaIncorreta123");
    await page.getByRole("button", { name: "Entrar" }).click();

    await expect(
      page.getByText(/E-mail ou senha incorretos|Erro de autenticação/i),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/$/);
  });

  test("cadastro/login válido acessa rotas privadas, navega para tutorial e logout bloqueia retorno", async ({
    page,
  }) => {
    const uniqueEmail = `fcb-e2e-${Date.now()}@barcelona.test`;
    await goToLoginSlide(page);

    await page.fill("#email", uniqueEmail);
    await page.fill("#password", "Barca2026!");
    await page.getByRole("button", { name: "Criar Conta" }).click();

    await expect(page).toHaveURL(/\/CareersPage$/);
    await expect(page.getByText("Nenhuma carreira encontrada")).toBeVisible();

    await page.getByRole("button", { name: "Abrir tutorial" }).click();
    await expect(page).toHaveURL(/\/tutorial$/);

    await page.goBack();
    await expect(page).toHaveURL(/\/CareersPage$/);

    await page.getByRole("button", { name: "Sair da conta" }).click();
    await expect(page).toHaveURL(/\/$/);

    await page.goto("/CareersPage");
    await expect(page).toHaveURL(/\/$/);
  });
});
