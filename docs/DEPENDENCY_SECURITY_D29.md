# Segurança de Dependências de Desenvolvimento — Fase D29

**Projeto:** Career Mode Tracker  
**Branch / HEAD de referência:** `main` @ `d0614fc`  
**Status das vulnerabilidades por escopo após D29:**
- **Raiz (`npm audit --omit=dev` — produção):** **`0` vulnerabilidades**
- **Raiz (`npm audit` — com `devDependencies`):** **`0` vulnerabilidades** *(reduzido de `11`)*
- **`functions/` (`npm audit` e `npm audit --omit=dev`):** **`0` vulnerabilidades**
- **`tests/emulator-tools/` (`npm audit` — exclusivo de emulação local/CI):** **`15` vulnerabilidades (`14 moderate, 1 high`)** *(status histórico ao fim da D29; posteriormente eliminadas na Fase D30 — ver [EMULATOR_TOOLING_SECURITY_D30.md](./EMULATOR_TOOLING_SECURITY_D30.md))*

---

## 1. Resumo Comparativo (Inicial vs. Final)

| Escopo | Comando | Antes (D29) | Depois (D29) | Delta |
| --- | --- | --- | --- | --- |
| Raiz (produção) | `npm audit --omit=dev` | `0` | **`0`** | Mantido limpo |
| Raiz (total) | `npm audit` | `11` (`6 moderate, 2 high, 3 critical`) | **`0`** | **`-11` (`100%` zerado)** |
| `functions/` (produção) | `npm --prefix functions audit --omit=dev` | `0` | **`0`** | Mantido limpo |
| `functions/` (total) | `npm --prefix functions audit` | `0` | **`0`** | Mantido limpo |
| `tests/emulator-tools/` (tooling dev/CI) | `npm --prefix tests/emulator-tools audit` | `15` (`14 moderate, 1 high`) | **`15`** (`14 moderate, 1 high`) | Mantido (bloqueio Java 25) |

---

## 2. Diagnóstico Completo por Pacote e Caminhos de Dependência

### 2.1. Dependências da Raiz (Resolvidas nesta Fase)

| Pacote Vulnerável | Advisories | Severidade | Caminho Original na Árvore | Versão Anterior | Ação / Versão Final | Risco no Contexto |
| --- | --- | --- | --- | --- | --- | --- |
| `tinypool <= 2.1.1` | `GHSA-5gmw-xhrv-c9v3`, `GHSA-85c8-ppgw-ccpr` | **Critical** | `vitest@3.2.7` → `tinypool` | `vitest@3.2.7` | **Eliminado** via `vitest@^5.1.2` (`5.1.2` remove `tinypool`) | Execução apenas local/CI em workers de teste |
| `parse5 7.0.0 - 8.1.0` | `GHSA-wp8c-jm64-5g84` | **High** | `jsdom@26.1.0` → `parse5` | `jsdom@26.1.0` | **Eliminado** via `jsdom@^29.1.1` (`29.1.1`) | Parser HTML usado apenas em testes JSDOM |
| `@vitest/mocker <= 4.1.11` | `GHSA-82fw-gwwq-j7x9`, `GHSA-qxg6-89mg-rqv8` | **Moderate** | `vitest@3.2.7` → `@vitest/mocker` | `3.2.7` | **Atualizado** via `vitest@^5.1.2` (`@vitest/mocker@5.1.2`) | Servidor/runner de testes local |
| `esbuild <= 0.24.2` | `GHSA-67mh-4wv8-2f99` | **Moderate** | `vite@5.4.21` → `esbuild` | `vite@5.4.21` | **Atualizado** via `vite@^6.4.6` (`6.4.6` usa `esbuild@^0.25.0`) | Dev server local/CI |
| `glob 9.0.0 - 13.0.7` | `GHSA-3g3m-2fjr-6pw4` | **Moderate** | `@vitest/coverage-v8@3.2.7` → `test-exclude` → `glob` | `3.2.7` | **Eliminado** via `@vitest/coverage-v8@^5.1.2` (`5.1.2` remove `test-exclude`/`glob`) | Cobertura de testes dev/CI |
| `minimatch 7.0.0 - 11.0.7` | `GHSA-g3hv-75wg-m249`, `GHSA-c859-jr93-m5j4` | **Moderate** | `@vitest/coverage-v8@3.2.7` → `test-exclude` / `glob` → `minimatch` | `3.2.7` | **Eliminado** via `@vitest/coverage-v8@^5.1.2` | Cobertura de testes dev/CI |

### 2.2. Dependências de `functions/`
- **`0` vulnerabilidades** tanto em `npm audit` quanto em `npm audit --omit=dev`. Nenhuma alteração necessária nem aplicada em `functions/package.json` ou `functions/package-lock.json`.

### 2.3. Dependências de `tests/emulator-tools/` (Não Corrigidas — Motivo Técnico)
- **`firebase-tools@15.40.0`** (dependência exclusiva do runner dos Emulators em `tests/emulator-tools/`, fora do bundle `dist/` e de `functions/`):
  - **`tar <= 8.2.0` (`high` — `33` advisories de extração/symlink/PAX em `tar@7.5.24`):** embora o relatório resumido do `npm audit` exiba `fix available via npm audit fix`, `tests/emulator-tools/node_modules/firebase-tools/package.json` declara explicitamente `"tar": "^7.5.21"` em `dependencies` e `"tar": "^7.5.21"` em `overrides`, impedindo o resolvedor semver de avançar para `tar >= 8.3.0` sem quebrar a versão major de `firebase-tools`.
  - **`@opentelemetry/core < 2.8.0` (`moderate` — `GHSA-8988-4f7v-96qf`, `@1.30.1` via `@google-cloud/pubsub@5.3.1`):** exige `firebase-tools@16.0.1` (`isSemVerMajor: true`).
  - **`glob 9.0.0 - 13.0.7` (`moderate`, `@10.5.0`) e `minimatch 7.0.0 - 11.0.7` (`moderate`):** via `exegesis@4.3.0` / `archiver-utils` / `rimraf`; exigem `firebase-tools@16.0.1` (`isSemVerMajor: true`).
  - **`uuid < 11.1.1` (`moderate` — `GHSA-w5hq-g745-h8pq`, `@9.0.1` via `gaxios@6.7.1`):** exige `firebase-tools@16.0.1` (`isSemVerMajor: true`).
- **Impedimento comprovado para `firebase-tools@16.0.1`:** na D24/D26 foi verificado empiricamente que `firebase-tools@16.0.1` aborta imediatamente caso o runtime seja anterior ao **Java 25**, enquanto todo o ambiente local (`.test-tools/java/jre21`) e a CI (`.github/workflows/ci.yml` com `actions/setup-java@v4`, `java-version: "21"`) utilizam **Java 21 LTS**. Não foi aplicado `--force` nem `overrides` artificiais.

---

## 3. Atualizações Realizadas e Adaptações Necessárias

### 3.1. Upgrades coordenados na raiz (`package.json` e `package-lock.json`)
- **`vite`:** `^5.4.8` (`5.4.21`) → **`^6.4.6`** (`6.4.6`). Preferida sobre `vite@8.x` para evitar troca de bundler (`Rollup` → `Rolldown`) mantendo compatibilidade plena com `@vitejs/plugin-react@4.7.0` (`peerDependencies.vite: "^4.2.0 || ^5.0.0 || ^6.0.0 || ^7.0.0"`), `vitest@5.1.2` (`"^6.4.0 || ^7.0.0 || ^8.0.0"`) e `manualChunks` em `vite.config.ts`.
- **`vitest` e `@vitest/coverage-v8`:** `3.2.7` → **`^5.1.2`** (`5.1.2`), eliminando `tinypool`, `test-exclude`, `glob`, `minimatch` e atualizando `@vitest/mocker`. Requer Node `^22.12.0 || ^24.0.0 || >=26.0.0` (compatível com CI `node-version: "22"` e ambiente local `v24.20.0`).
- **`jsdom`:** `26.1.0` → **`^29.1.1`** (`29.1.1`). *Decisão técnica documentada:* testamos inicialmente `jsdom@^31.3.0`, que quebrou internamente em `URL.createObjectURL(file)` (`TypeError: Vitest cannot read the bytes of a jsdom Blob` em `vitest@5.1.2`); `jsdom@^29.1.1` fica fora da faixa vulnerável (`20.0.0 - 27.0.0`), preserva compatibilidade binária total com `vitest@5.1.2` (`Blob`/File/URL) e suporta Node `>= 22.13.0`.

### 3.2. Ajustes pontuais de compatibilidade em testes (zero mudança em produção)
- **`src/test/useCareers.test.ts`:** ajustado `makeUnsub()` para `vi.fn<() => void>()`, atendendo à tipagem mais estrita de `vi.fn()` no `@vitest/spy@5.1.2` (evitando erro `TS2345` com `Unsubscribe | undefined`).
- **`src/test/debouncedAutosaveFeedback.test.tsx`:** adicionado `mockReset()` explícito nos espiões `ServiceSeasons.updateSeasonCaptains` e `ServiceSeasons.updateSeasonLeagues` no `beforeEach` (no Vitest 5, `vi.clearAllMocks()` limpa apenas chamadas sem descartar filas `mockResolvedValueOnce` não consumidas de testes anteriores).
- **`src/test/fase6RenderAndPagination.test.tsx`:** adicionado `cleanup()` no `beforeEach` (sem `globals: true`, a limpeza explícita evita interferência de montagens anteriores em `document.body`).
- **`src/test/allScreensTypeNumber.test.tsx`:** adicionado `unmount*()` explícito entre montagens sequenciais de `<AcademyFormRenderer />` no mesmo `it(...)` que reutilizam `#date`.

---

## 4. Riscos Residuais

- **Raiz e `functions/`:** nenhum achado aberto no `npm audit` e `npm audit --omit=dev`.
- **`tests/emulator-tools/`:** permanecem `15` advisories (`14 moderate, 1 high`) em `firebase-tools@15.40.0`, mitigados pelos seguintes fatores ambientais:
  1. `tests/emulator-tools/` **não é empacotado** em `dist/`, **não é implantado** em Cloud Functions e **não** processa entradas ou arquivos `.tar` de usuários externos.
  2. Todos os testes do Emulator rodam sob `tests/integration/network-guard.cjs` (bloqueio de rede externa) e `prepare-emulators.mjs` verifica checksum SHA-256 oficial do Firestore Emulator JAR antes da execução.

---

## 5. Resultados das Validações (Pós-Alterações)

| Validação | Resultado | Detalhes |
| --- | --- | --- |
| `npm ci` (raiz) | **Aprovado (`0`)** | `386` pacotes instalados |
| `npm --prefix functions ci` | **Aprovado (`0`)** | `211` pacotes instalados |
| `npm --prefix tests/emulator-tools ci` | **Aprovado (`0`)** | `630` pacotes instalados |
| `npm audit` (raiz) | **Aprovado (`0`)** | **`found 0 vulnerabilities`** |
| `npm audit --omit=dev` (raiz) | **Aprovado (`0`)** | **`found 0 vulnerabilities`** |
| `npm --prefix functions audit` / `--omit=dev` | **Aprovado (`0`)** | **`found 0 vulnerabilities`** |
| `npm --prefix tests/emulator-tools audit` | **`15` achados (`1`)** | `14 moderate, 1 high` (bloqueados por `firebase-tools@16.0.1` → Java 25) |
| `npm run typecheck` | **Aprovado (`0`)** | `tsc -b` |
| `npm run typecheck:tests` | **Aprovado (`0`)** | `tsc -p tsconfig.test.json --noEmit` |
| `npm run lint` | **Aprovado (`0`)** | `0` erros, `8` warnings preexistentes |
| `npm run build` (`vite v6.4.6`) | **Aprovado (`0`)** | `✓ built in 14.56s` |
| `npm --prefix functions run build` | **Aprovado (`0`)** | `tsc` sem erros |
| `npm run test:run` (Rodada 1 — Vitest 5.1.2) | **Aprovado (`0`)** | `208` arquivos, `1.867/1.867` testes (`306.31s`) |
| `npm run test:run` (Rodada 2 — determinismo) | **Aprovado (`0`)** | `208` arquivos, `1.867/1.867` testes (`280.34s`) |
| `npm run test:integration` | **Aprovado (`0`)** | `33` arquivos, `266/266` testes (`211.96s`) |
| `npm run test:e2e` | **Aprovado (`0`)** | `3/3` testes Playwright (`28.7s`) |

---

## 6. Recomendações Futuras

1. **Quando adotar Java 25+ no ambiente e na CI (`.github/workflows/ci.yml`):** atualizar `tests/emulator-tools/package.json` para `firebase-tools >= 16.0.1` e validar `prepare-emulators.mjs` + `run-emulators.mjs` para zerar as `15` vulnerabilidades do runner local/CI de emulação.
2. **Migração futura para `vite@8` + `@vitejs/plugin-react@6`:** planejar em etapa dedicada quando desejar adotar Rolldown/Oxc, preservando validação completa de chunking (`manualChunks`) e bundle size.
