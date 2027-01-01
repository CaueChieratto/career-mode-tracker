# Qualidade, Auditoria Pós-D17, CI e Testes E2E — Fase D18

Este documento consolida a auditoria independente pós-D17, a investigação das falhas nas suítes completas, a pipeline de CI automatizada, a camada inicial de testes E2E com Playwright e a revisão de dependências e riscos residuais.

---

## 1. Auditoria Independente Pós-D17

- **Autenticação e sessão:**
  - Confirmada remoção completa de `localStorage("isLoggedIn")` como fonte de verdade em `AuthService` e `Login`.
  - `AuthContext` (`onAuthStateChanged`) e `RequireAuth` protegem todas as rotas privadas (`/CareersPage`, `/Career/:careerId/*`, `/CareerGroup/:groupId/Geral`), exibem `<Load />` durante o carregamento inicial e limpam caches em memória (`clearSessionCaches`) na troca de usuário ou logout.
  - `BottomMenu` expõe logout autenticado via `AuthService.logout()` (`signOut`).
- **Exclusão de carreiras:**
  - Confirmado que não existem chamadas residuais a `deleteCareerClientTree` na árvore de produção `src/`.
  - **Correção aplicada na D18:** Em `src/common/helpers/Deleters/index.ts`, `deleteCareerFromFirestore` passou a preservar a propriedade `code` no `Error` lançado ao mapear erros da Cloud Function `deleteCareerRecursive`. A perda do campo `code` havia causado a 48ª falha de integração (`tests/integration/deletion.test.ts` — `[B12] falha da Cloud Function: rejeita sem executar deleção client-side`).
- **Uploads (Cloudinary):**
  - Todos os 3 consumidores (`useAddBadge`, `useCareerModalActions`, `EditTeamsService`) passam por `CloudinaryService.uploadImage`, protegido por `validateImageFile` (MIME, extensão, tamanho máximo 5 MB) e `validateImageFileContent` (*magic bytes* PNG/JPEG/WEBP) antes do `fetch`, com timeout de 20s via `AbortController`.
- **Resiliência e Acessibilidade:**
  - `ErrorBoundary` global em `src/main.tsx` e `registerGlobalErrorHandlers()` operam sem vazar stack traces ou credenciais.
  - `lang="pt-BR"`, `:focus-visible`, botões semânticos em `BottomMenu` e suporte de teclado em `Card`, `Statistic`, `CardsModal`, `GroupHeader` e `EmptySlotRow` verificados.

---

## 2. Investigação das Falhas nas Suítes Completas

| Suíte | Baseline Anterior | D17 | D18 | Observação |
| --- | --- | --- | --- | --- |
| Unitários (`npm run test:run`) | 44 falhas | 45 falhas (antes do ajuste final em `DeleteConfirmModal`) | 44 falhas preexistentes (a validar na execução final) | A 45ª falha era `modalLifecycleFeedback.test.tsx`, corrigida na D17 e validada com 5/5. |
| Integração (`npm run test:integration`) | 47 falhas | 48 falhas | 47 falhas esperadas (após correção de `.code` em `Deleters/index.ts`) | A 48ª falha era `[B12] falha da Cloud Function` em `deletion.test.ts`, causada pela remoção de `error.code`. |

---

## 3. Pipeline de CI Automatizada

Implementada em `.github/workflows/ci.yml` com três jobs principais:
1. **`frontend-quality`:** `npm ci`, `typecheck`, `typecheck:tests`, `lint`, `build`, `test:run` e `npm audit --omit=dev`.
2. **`functions-quality`:** `npm ci`, `npm run build` e `npm audit --omit=dev` em `functions/`.
3. **`integration-emulators`:** configura Node 22, Java 21 (Temurin), `firebase-tools`, valida portas livres (`8089`, `9098`, `5002`), executa `npm run test:integration` exclusivamente com projeto `demo-career-tracker-integration` e encerra processos residuais em `if: always()`.

Nenhuma secret real é exposta e não há deploy automático configurado.

---

## 4. Testes E2E Essenciais (Playwright)

- **Configuração:** `playwright.config.ts` (viewport mobile `390x844`, `Pixel 7`, servidor Vite em modo emulador na porta `4173`).
- **Executor:** `npm run test:e2e` (`node tests/integration/run-emulators.mjs --e2e`), reutilizando os emuladores locais isolados (`auth`, `firestore`, `functions`).
- **Cenários cobertos em `tests/e2e/auth-and-navigation.spec.ts`:**
  1. Bloqueio de rotas privadas sem autenticação (`/CareersPage`, `/Career/fc-barcelona/Geral` -> `/`).
  2. Login inválido com exibição de erro e permanência em `/`.
  3. Cadastro/login válido, acesso a `/CareersPage`, navegação para `/tutorial`, retorno e logout bloqueando acesso subsequente a `/CareersPage`.

---

## 5. Dependências, Cobertura e Riscos Residuais

- **Vulnerabilidades em `functions/`:** Permanecem exclusivamente 9 vulnerabilidades moderadas transitivas em `uuid <11.1.1` (cadeia `firebase-admin@13.10.0` -> `@google-cloud/firestore` / `@google-cloud/storage` -> `gaxios` / `google-gax` / `teeny-request` e `firebase-functions`). A atualização automática exigiria `firebase-admin@14.7.0` (*breaking change* / `--force`), mantida fora de escopo para preservar compatibilidade atual.
- **Thresholds de cobertura:** Não foram impostos thresholds globais artificiais em `vitest.config.ts` devido à presença de código legado sem cobertura e às 44 falhas unitárias preexistentes.
- **Pendências operacionais externas (fora de código):**
  - Versionamento e publicação de `firestore.rules` reais de produção.
  - Rotação do antigo token da Football Data API e configuração dos parâmetros `FOOTBALL_DATA_API_TOKEN` e `SHARED_CATALOG_UID` no ambiente Firebase de produção.
  - Adoção futura de Firebase App Check após configuração no Console Firebase.

---

## 6. Checklist da Fase D18

| Atividade | Status |
| --- | --- |
| Preservação integral do repositório e alterações anteriores | Concluído |
| Auditoria independente pós-D17 | Concluído |
| Correção da regressão de integração `[B12]` (`error.code` em `Deleters`) | Concluído |
| Pipeline de CI em `.github/workflows/ci.yml` | Concluído |
| Camada E2E essencial com Playwright + Emulators | Concluído |
| Revisão de dependências (`uuid`) e riscos residuais | Concluído |
| Documentação `docs/QUALITY_AND_CI_D18.md` | Concluído |
| Validações finais completas após a última alteração | Em execução |

---

## 7. Como Executar Localmente

```bash
npm run typecheck
npm run typecheck:tests
npm run lint
npm run build
npm run test:run
npm run test:integration
npm run test:e2e
cd functions && npm run build && npm audit --omit=dev
```
