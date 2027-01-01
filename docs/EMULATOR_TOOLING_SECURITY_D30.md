# Eliminação do Risco Residual no Firebase Emulator Tooling — Fase D30

**Projeto:** Career Mode Tracker  
**Branch / HEAD de referência:** `main` @ `d0614fc`  
**Resultado nos três escopos (`npm audit` e `npm audit --omit=dev`):**
- **Raiz (`npm audit` e `npm audit --omit=dev`):** **`0` vulnerabilidades**
- **`functions/` (`npm audit` e `npm audit --omit=dev`):** **`0` vulnerabilidades**
- **`tests/emulator-tools/` (`npm audit`):** **`0` vulnerabilidades** *(eliminadas todas as `15`: `14 moderate, 1 high`)*

---

## 1. Os 15 Achados Originais e Destino Individual

Estado inicial em `tests/emulator-tools/` (`firebase-tools@15.40.0`): **`15` achados (`14 moderate, 1 high`)**.

| # | Pacote | Severidade | Advisories / Via | Origem Direta / Cadeia | Destino na D30 | Versão Final |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `tar <= 8.2.0` (`7.5.24`) | **High** | `33` advisories de symlink/PAX/zip-slip (`GHSA-25mm-r35j-6hgm` a `GHSA-q375-c72j-q2hj`) | `firebase-tools@15.40.0` → `tar@^7.5.21` | **Corrigido** via `firebase-tools@16.0.1` | `tar@8.2.3` |
| 2 | `@opentelemetry/core < 2.8.0` (`1.30.1`) | **Moderate** | `GHSA-8988-4f7v-96qf` | `firebase-tools@15.40.0` → `@google-cloud/pubsub@5.3.1` → `@opentelemetry/core` | **Eliminado** via `firebase-tools@16.0.1` (`pubsub@^6.4.1`) | Removido/corrigido |
| 3 | `@google-cloud/pubsub 5.1.0 - 6.0.0` | **Moderate** | via `@opentelemetry/core` | `firebase-tools@15.40.0` | **Eliminado** via `firebase-tools@16.0.1` | `>= 6.4.1` |
| 4 | `uuid < 11.1.1` (`9.0.1`) | **Moderate** | `GHSA-w5hq-g745-h8pq` | `firebase-tools@15.40.0` → `gaxios@6.7.1` / `google-gax` → `uuid` | **Eliminado** via `firebase-tools@16.0.1` (`gaxios@^8.3.3`) | Removido de `gaxios` |
| 5 | `gaxios 6.4.0 - 6.7.1 \|\| 7.1.3` | **Moderate** | via `rimraf`, `uuid` | `firebase-tools@15.40.0` | **Eliminado** via `firebase-tools@16.0.1` | `>= 8.3.3` |
| 6 | `gcp-metadata 8.1.3 - 8.1.4` | **Moderate** | via `gaxios` | `google-gax` → `gaxios` | **Eliminado** via `firebase-tools@16.0.1` | Atualizado/removido |
| 7 | `google-gax 5.0.5 - 5.0.8` | **Moderate** | via `rimraf` | `firebase-tools@15.40.0` | **Eliminado** via `firebase-tools@16.0.1` | Atualizado/removido |
| 8 | `rimraf 4.2.0 - 6.1.1` | **Moderate** | via `glob` | `gaxios@6.7.1` / `google-gax` → `rimraf` | **Eliminado** via `firebase-tools@16.0.1` | Removido |
| 9 | `glob 9.0.0 - 13.0.7` (`10.5.0`) | **Moderate** | `GHSA-3g3m-2fjr-6pw4` | `archiver-utils@^5.0.1` e `exegesis@^4.2.0` → `glob@^10` | **Corrigido** via `overrides` escopado (`^14.0.6`) em `archiver-utils` e `exegesis` | `glob@14.0.9` |
| 10 | `minimatch 7.0.0 - 11.0.7` | **Moderate** | `GHSA-g3hv-75wg-m249`, `GHSA-c859-jr93-m5j4` | `glob@10.5.0` → `minimatch` | **Corrigido** via `glob@14.0.9` | `minimatch@11.0.31` |
| 11 | `archiver-utils >= 5.0.1` | **Moderate** | via `glob` | `archiver@7.0.1` | **Corrigido** (usa `glob@14.0.9` com `glob.sync`) | `archiver-utils@5.0.2` (`glob@14.0.9`) |
| 12 | `archiver 7.0.0 - 7.0.1` | **Moderate** | via `archiver-utils`, `zip-stream` | `firebase-tools` | **Corrigido** via `glob@14.0.9` | `archiver@7.0.1` (`glob@14.0.9`) |
| 13 | `zip-stream 6.0.0 - 6.0.1` | **Moderate** | via `archiver-utils` | `archiver@7.0.1` | **Corrigido** via `glob@14.0.9` | `zip-stream` (`glob@14.0.9`) |
| 14 | `exegesis >= 4.1.2` | **Moderate** | via `glob` | `firebase-tools` | **Corrigido** via `glob@14.0.9` (testado `require('exegesis').compileApi`) | `exegesis@4.3.0` (`glob@14.0.9`) |
| 15 | `firebase-tools >= 13.11.3` | **Moderate** | agregado das cadeias acima | `tests/emulator-tools/package.json` | **Corrigido** | `firebase-tools@16.0.1` |

---

## 2. Investigação Técnica de Java, Node, CLI e Emulators

1. **Requisito real de Java no `firebase-tools@16.0.1` e nos Emulators:**
   - Em `firebase-tools@16.0.1` (`lib/emulator/commandUtils.js:479`), `MIN_SUPPORTED_JAVA_MAJOR_VERSION` subiu para **`25`**.
   - As notas oficiais de lançamento do `firebase-tools@16.0.0` confirmam que o próprio **Firestore Emulator foi atualizado para `v1.23.0`** e que **a versão mínima exigida de JRE pelo próprio emulador passou a ser Java 25** (não é possível manter Java 21 para o Firestore Emulator `v1.23.0` com `firebase-tools@16.0.1`).
   - O Auth Emulator e o Functions Emulator são implementados em Node.js dentro de `firebase-tools` (compatíveis com Node `>= 22.0.0 || >= 24.0.0`, CI em Node `22` e ambiente local `v24.20.0`).
   - **Eclipse Temurin 25 LTS** (`jdk-25.0.5.1+2`, JRE x64 oficial da Adoptium para Windows e Linux, e suportado nativamente em `actions/setup-java@v4` com `java-version: "25"`) executa sem warnings o Firestore Emulator `v1.23.0`, Auth Emulator e Functions Emulator.
2. **Alcançabilidade no contexto do projeto e upstream `overrides` do Firebase CLI:**
   - Testado `firebase-tools@16.0.1` isoladamente: eliminou `tar` (`High`) e `8` moderados (`15 → 7 moderate`).
   - Os `7 moderate` restantes decorriam exclusivamente de `archiver-utils` e `exegesis` exigirem `glob@^10` (`minimatch < 11.0.8`). Inspeção do próprio `firebase-tools@16.0.1/package.json` mostrou que o time do Firebase **já declara** `"overrides": { "glob": "^14.0.6" }` em seu repositório (regra ignorada pelo npm quando `firebase-tools` é instalado como dependência).
   - Verificado diretamente: `glob@14.0.9` mantém `require("glob").sync` (usado por `archiver-utils/file.js:65`) e `exegesis.compileApi` carrega normalmente, com `npm audit` retornando **`found 0 vulnerabilities`**.
3. **Alternativas avaliadas e comparação:**
   - **Alternativa 1 (Permanecer em `firebase-tools@15.40.0`):** mantém `15` achados (incluindo `tar <= 8.2.0` `High` com `^7.5.21` em `overrides` internos) e aviso de depreciação do Java 21. **Descartada.**
   - **Alternativa 2 (Binário standalone oficial `firebase-tools-win.exe` / `firebase-tools-linux`):** arquivos binários de ~310–330 MB por SO, sem integração limpa com `NODE_OPTIONS=--require tests/integration/network-guard.cjs`, sem checksums SHA-256 simples por plataforma em um manifesto único e apenas ocultam o `node_modules` embutido da inspeção do `npm audit`. **Descartada.**
   - **Alternativa 3 (Adotada — `firebase-tools@16.0.1` + `overrides` escopado para `archiver-utils`/`exegesis` → `glob@^14.0.6` + Eclipse Temurin Java 25 LTS):** elimina `100%` dos `15` achados (`0 vulnerabilities`), atualiza Firestore Emulator para `v1.23.0`, remove o warning de Java `< 25`, preserva `npm ci`, `network-guard.cjs`, verificação SHA-256 de JAR/JRE e compatibilidade com Node `22`/`24` e GitHub Actions.

---

## 3. Alterações Realizadas

- **`tests/emulator-tools/package.json` e `package-lock.json`:** atualizado `"firebase-tools": "16.0.1"` e adicionado `"overrides"` escopado (`"archiver-utils": { "glob": "^14.0.6" }`, `"exegesis": { "glob": "^14.0.6" }`), espelhando o override oficial do `firebase-tools`.
- **`tests/integration/java-runtime.mjs` e `tests/integration/prepare-emulators.mjs`:** atualizado requisito mínimo para `MIN_JAVA_MAJOR = 25`, pacote portátil `OpenJDK25U-jre_x64_windows_hotspot_25.0.5.1_2.zip` (SHA-256 `3260a1b9899f30ac80d737daafc053042c525249f52d066101fbf81d78d73f25`) em `.test-tools/java/jre25` e erro explícito `JAVA_25_REQUIRED`.
- **`tests/performance/run.mjs`:** passou a utilizar `resolveJavaEnv` de `tests/integration/java-runtime.mjs` para selecionar Java 25 com segurança.
- **`.github/workflows/ci.yml`:** atualizado `java-version: "25"` (Temurin) nos jobs `integration-emulators` e `e2e-playwright`.
- **`scripts/release-preflight.mjs` e `src/test/releaseEngineeringD27.test.ts`:** alinhados para exigir Java `>= 25` e `firebase-tools@16.0.1`.
- **`.test-tools/` (não versionado no Git):** baixados e verificados por SHA-256 o JRE Temurin `25.0.5.1+2-LTS` e `cloud-firestore-emulator-v1.23.0.jar`.

---

## 4. Resultados das Validações (Pós-Alterações)

| Validação | Resultado | Observação |
| --- | --- | --- |
| `npm ci` (raiz) | **Aprovado (`0`)** | `386` pacotes |
| `npm --prefix tests/emulator-tools ci` | **Aprovado (`0`)** | `552` pacotes |
| `npm audit` / `npm audit --omit=dev` (raiz) | **Aprovado (`0`)** | **`found 0 vulnerabilities`** |
| `npm --prefix functions audit` / `--omit=dev` | **Aprovado (`0`)** | **`found 0 vulnerabilities`** |
| `npm --prefix tests/emulator-tools audit` | **Aprovado (`0`)** | **`found 0 vulnerabilities`** |
| `npm run test:emulators:prepare` | **Aprovado (`0`)** | `Firestore Emulator 1.23.0` + `Java 25 (portable)` |
| `npm run release:preflight -- --mode=emulator` | **Aprovado (`0`)** | `emulator-java-25` aprovado |
| `npm run typecheck` e `npm run typecheck:tests` | **Aprovado (`0`)** | `0` erros |
| `npm run lint` | **Aprovado (`0`)** | `0` erros, `8` warnings preexistentes |
| `npm run build` | **Aprovado (`0`)** | `✓ built in 14.32s` |
| `npm --prefix functions run build` | **Aprovado (`0`)** | `0` erros |
| `npx vitest run src/test/releaseEngineeringD27.test.ts` | **Aprovado (`0`)** | `6/6` testes aprovados |
| `npm run test:integration` | **Aprovado (`0`)** | `33` arquivos, `266/266` testes aprovados (`213.90s`) — inicialização e shutdown limpos sem warnings |
| `npm run test:e2e` | **Aprovado (`0`)** | `3/3` testes Playwright aprovados (`25.3s`) |

---

## 5. Riscos Residuais e Impacto na CI / Ambiente Local

- **Vulnerabilidades conhecidas (`npm audit`):** **`0`** em raiz, `functions/` e `tests/emulator-tools/`.
- **Impacto operacional:** desenvolvedores locais e pipelines CI agora utilizam **Java 25 LTS** (provisionável no Windows x64 via `node tests/integration/prepare-emulators.mjs --install-java` e automaticamente na CI via `actions/setup-java@v4` com `java-version: "25"`).
- **Manutenção futura:** o override escopado (`archiver-utils` / `exegesis` → `glob@^14.0.6`) deve ser removido quando esses pacotes atualizarem a faixa de `glob` diretamente no `firebase-tools`.
