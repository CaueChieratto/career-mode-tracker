# Prontidão de Release e Auditoria Pós-Migração — Fase D27

**Projeto:** Career Mode Tracker  
**Branch / HEAD de referência:** `main` @ `d0614fc`  
**Parecer objetivo:** **PRONTO NO REPOSITÓRIO / NÃO APROVADO PARA DEPLOY EM PRODUÇÃO** (aguardando exclusivamente pré-requisitos externos do ambiente Firebase/produção)

---

## 1. Resumo Executivo e Integridade do Repositório

- Todas as `190` entradas preexistentes no working tree (D1–D26) foram integralmente preservadas sem `commit`, `push`, `merge`, `deploy` ou alteração de projetos remotos Firebase.
- **Alterações e adições da Fase D27 (`7` novos arquivos + ajustes pontuais de hardening/observabilidade):**
  - `tests/integration/java-runtime.mjs`, `tests/integration/prepare-emulators.mjs`, `tests/integration/run-emulators.mjs` (Frente A)
  - `.github/workflows/ci.yml` (Frente B)
  - Atualização sem breaking changes de devDependencies (`npm audit fix`) na raiz e em `tests/emulator-tools/` (`package-lock.json` / `tests/emulator-tools/package-lock.json`) (Frente C)
  - `scripts/release-preflight.mjs` e scripts `"release:preflight"` / `"rules:verify"` em `package.json` (Frentes D e E)
  - `tests/integration/firestoreAuthorizationMatrix.ts`, `tests/integration/firestore-rules-matrix.test.ts` e `scripts/verify-firestore-rules.mjs` (Frente E)
  - `functions/src/deleteCareer.ts`, `functions/src/footballDataCatalog.ts`, `functions/src/sharedClubCatalog.ts`, `src/common/services/CloudinaryService/index.ts` (Frente G)
  - `src/test/releaseEngineeringD27.test.ts` e `docs/RELEASE_READINESS_D27.md` (Frentes D, E, G e H)

---

## 2. Auditoria Independente das Fases D24–D26

Inspeção direta do código-fonte real (`functions/src/*.ts`, `src/common/contexts/AuthContext/index.tsx`, `src/components/RequireAuth/index.tsx`, `src/common/services/Auth/sessionCleanup.ts`, `src/common/services/Firebase/*.ts`, `src/common/services/CloudinaryService/index.ts`, `src/common/helpers/Deleters/index.ts`, `src/common/utils/firestoreRetry.ts`, `src/components/ErrorBoundary/index.tsx`, `src/common/services/GlobalErrorHandler/index.ts`, `tests/integration/network-guard.cjs`):

- **Cloud Functions (`firebase-admin@^14.7.0`, `firebase-functions@^7.4.1`, Node 22):**
  - Imports modulares (`firebase-admin/app`, `firebase-admin/firestore`), `firebase-functions/v1` e `defineSecret("FOOTBALL_DATA_API_TOKEN")`, `0` usos de `functions.config()`.
  - `deleteCareerRecursive`: valida `context.auth.uid`, rejeita arrays, IDs > `128` caracteres, caracteres de controle ASCII, `/`, `\`, `.` e `..`; executa `recursiveDelete` estritamente em `users/${uid}/careers/${careerId}`.
  - `getFootballDataTeamsCatalog`: exige `context.auth.uid`, `SHARED_CATALOG_UID` e `callerUid === expectedUid` (`permission-denied` para usuários comuns); URL fixa (`https://api.football-data.org/v4/teams?limit=500`), timeout `10_000 ms`, cache TTL `30 min` e deduplicação concorrente.
  - `getSharedClubCatalog`: autenticado, consulta Admin SDK e projeta apenas `{ name, badge, colors }`, sanitizando esquemas de URL (`javascript:`, `data:text/html`, `data:image/svg+xml`, `//`).
- **Autenticação, Isolamento e Resiliência Frontend:**
  - `AuthContext` usa exclusivamente `onAuthStateChanged(auth)`, limpando caches (`clearSessionCaches`) em logout e troca direta de UID.
  - `<RequireAuth>` bloqueia todas as rotas privadas até conclusão de `authLoading`.
  - `emulatorGuard.ts` impede conexão com `127.0.0.1` fora de hosts locais (`shouldConnectEmulator`) e ativa Firebase App Check apenas em produção com `VITE_FIREBASE_APPCHECK_SITE_KEY` explícita (`shouldInitializeAppCheck`).
  - `ErrorBoundary` (root e por rota em `App.tsx`) + `registerGlobalErrorHandlers()` isolam falhas sem expor stack traces ou segredos ao usuário.
  - `CloudinaryService` valida MIME/extensão, teto de tamanho e *magic bytes*, aplicando timeout de `20_000 ms`.
- **Lacunas encontradas e corrigidas na D27:**
  1. `prepare-emulators.mjs` e `run-emulators.mjs` não falhavam de forma explícita nem validavam formalmente Java >= `21` entre plataformas (`java-runtime.mjs` criado).
  2. `.github/workflows/ci.yml` não declarava `permissions: contents: read` nem cache multi-lockfile para `functions/` e `tests/emulator-tools/`.
  3. Ausência de `release:preflight` automatizado distinguindo `dev`, `test`, `emulator` e `production`.
  4. `functions/src/deleteCareer.ts` imprimia `uid` em `console.log` bruto e as demais callables não registravam falhas upstream em `functions.logger` estruturado.

---

## 3. Melhorias Implementadas (Frentes A–G)

### Frente A — Reprodutibilidade Multiplataforma e Runtime Java 21
- Criado `tests/integration/java-runtime.mjs` com detecção multiplataforma (`Windows`/`Linux`/`macOS`), prioridade para `.test-tools/java/jre21`, inspeção da versão major mínima (`>= 21`) e orientações claras quando Java < 21 está presente (ex.: Java 8/17).
- `tests/integration/prepare-emulators.mjs` valida checksum SHA-256 do Firestore Emulator `1.22.0` e exige Java `>= 21` (suportando `--install-java` em Windows x64 com Eclipse Temurin `21.0.13.1+2` LTS e verificação SHA-256, mantendo `.test-tools/` fora do Git).
- `tests/integration/run-emulators.mjs` resolve `JAVA_HOME`/`PATH` via `resolveJava21Env` antes de invocar `firebase-tools@15.40.0`.

### Frente B — Pipeline CI (`.github/workflows/ci.yml`)
- Adicionado `permissions: contents: read` (menor privilégio).
- Configurado `cache-dependency-path` cobrindo `package-lock.json`, `functions/package-lock.json` e `tests/emulator-tools/package-lock.json` conforme cada job.
- Adicionada execução de `npm run release:preflight -- --mode=test` no job `frontend-quality` e `npm run release:preflight -- --mode=emulator` nos jobs `integration-emulators` e `e2e-playwright`, mantendo `npm audit --omit=dev` (e `npm audit` em `functions/`), `timeout-minutes`, upload de traces/logs em falha e limpeza de processos em `if: always()`.

### Frente C — Auditoria e Correção Segura de Dependências (Sem `--force` ou Overrides)
- **Root (`npm audit --omit=dev`):** **`0` vulnerabilidades** (produção limpa).
- **Root (`npm audit`, incluindo `devDependencies`):** reduzido de `23` para **`11` vulnerabilidades (`6 moderate, 2 high, 3 critical`)** via `npm audit fix` sem `--force` (atualizando `@playwright/test@1.66.1`, `eslint@9.39.5`, `typescript-eslint@8.79.0`, `@vitejs/plugin-react@4.7.0`, `@eslint/plugin-kit`, `brace-expansion`). As `11` restantes residem exclusivamente em tooling dev com quebra de major (`vitest@5`, `vite@8`, `jsdom@31`) e **não** integram o bundle publicado (`dist/`).
- **`functions/` (`npm audit` e `npm audit --omit=dev`):** **`0` vulnerabilidades** (`uuid` completamente removido de `functions/`).
- **`tests/emulator-tools/` (`npm audit`, tooling exclusivo de emulação local/CI):** reduzido de `19` para **`15` vulnerabilidades (`14 moderate, 1 high`)** via `npm audit fix` sem `--force` (`qs`, `semver`, `fast-uri`, `@grpc/grpc-js` atualizados mantendo `firebase-tools@15.40.0`; `tar`/`glob`/`minimatch`/`uuid`/`@opentelemetry/core` dependem de `firebase-tools@16.0.1`, que exige Java >= `25`).

### Frente D — Preflight Automatizado (`scripts/release-preflight.mjs`)
- Script `npm run release:preflight -- --mode=<dev|test|emulator|production>` valida:
  - Runtime Node.js e `functions/package.json` (`engines.node: "22"`).
  - Ausência de `VITE_FOOTBALL_DATA_API_TOKEN` no ambiente e de identificadores/segredos em `dist/assets/*.js`.
  - Contratos das Cloud Functions em `us-central1`, `defineSecret("FOOTBALL_DATA_API_TOKEN")` e ausência de `functions.config()`.
  - Isolamento estrito entre modo `production` e flags/hosts de Emulator.
  - Em `--mode=production`, **falha fechado (`exit 1`)** acusando os 4 bloqueadores externos pendentes no momento (`firestore.rules` ausente/não declarado em `firebase.json`, variáveis `VITE_FIREBASE_*` + `VITE_FIREBASE_APPCHECK_SITE_KEY`, `SHARED_CATALOG_UID` de produção e provisionamento de `FOOTBALL_DATA_API_TOKEN` no Secret Manager).

### Frente E — Matriz de Autorização Firestore e Validação Parametrizada
- Criada `tests/integration/firestoreAuthorizationMatrix.ts` cobrindo as **12 famílias de caminhos Firestore** do projeto (`careers`, `finance/categories`, `seasons`, `players`, `matches`, `playerStats`, `table`, `academyPlayers`, `academyTournaments`, `proposals`, `finance/report`, `careerGroups`).
- Criada suíte executável `tests/integration/firestore-rules-matrix.test.ts` validando operações permitidas do proprietário e negação cruzada (`permission-denied`) entre UID distinto e usuário não autenticado.
- Criado `scripts/verify-firestore-rules.mjs` (`npm run rules:verify -- --rules=<arquivo> [--emulator]`): recusa explicitamente o ruleset sintético `tests/integration/firestore.test.rules`, detecta regras permissivas `if true` e valida `request.auth.uid == uid`, permitindo testar imediatamente as regras reais exportadas do Firebase Console contra o Emulator antes do deploy.

### Frente F & G — Secrets, App Check e Observabilidade
- Confirmada varredura de `dist/assets` (`30` arquivos JS): `0` referências a `VITE_FOOTBALL_DATA_API_TOKEN`, `FOOTBALL_DATA_API_TOKEN` ou UIDs protegidos.
- Logs de Cloud Functions migrados para `functions.logger` estruturado com campo `operation`, removendo `uid` bruto dos logs de `deleteCareerRecursive` e registrando falhas upstream (`status`, `errorName`) sem expor tokens ou headers em `footballDataCatalog.ts` e `sharedClubCatalog.ts`.
- `CloudinaryService.uploadImage` passou a registrar contexto seguro (`operation`, `status`/`timeoutMs`) antes de propagar erro amigável ao usuário.

---

## 4. Simulação de Release em Ambiente Limpo e Validações (Frente H)

Todas as execuções abaixo ocorreram **após a última alteração de código**:

| Verificação | Resultado | Observação |
| --- | --- | --- |
| `npm ci` (raiz) | **Aprovado (`0`)** | `439` pacotes reinstalados (após encerrar processo órfão `vite.js` PID `15168` que bloqueava `esbuild.exe` no Windows) |
| `npm --prefix functions ci` + `npm run build` | **Aprovado (`0`)** | `211` pacotes instalados; `tsc` sem erros |
| `npm --prefix tests/emulator-tools ci` | **Aprovado (`0`)** | `630` pacotes instalados |
| `npm run test:emulators:prepare` | **Aprovado (`0`)** | Firestore Emulator `1.22.0` + Java `21` portátil verificados |
| `npm run release:preflight -- --mode=test` | **Aprovado (`0`)** | Passou (aprovado para ambiente test/CI) |
| `npm run release:preflight -- --mode=emulator` | **Aprovado (`0`)** | Passou (`Java 21`, JAR e loopback validados) |
| `npm run release:preflight -- --mode=production` | **Reprovado esperado (`1`)** | Falhou fechado reportando os `4` bloqueadores externos de produção |
| `npm run rules:verify -- --rules=tests/integration/firestore.test.rules` | **Reprovado esperado (`1`)** | Rejeitou o ruleset sintético como regras de produção |
| `npm run typecheck` | **Aprovado (`0`)** | `tsc -b` sem erros |
| `npm run typecheck:tests` | **Aprovado (`0`)** | `tsc -p tsconfig.test.json --noEmit` sem erros |
| `npm run lint` | **Aprovado (`0`)** | `eslint .` (`0` erros, `8` warnings preexistentes) |
| `npm run build` | **Aprovado (`0`)** | `✓ built in 18.61s` (`dist/` gerada e validada) |
| `npm run test:run` (Rodada 1) | **Aprovado (`0`)** | `207` arquivos, `1.864/1.864` testes aprovados (`267.44s`) |
| `npm run test:run` (Rodada 2 — determinismo) | **Aprovado (`0`)** | `207` arquivos, `1.864/1.864` testes aprovados (`453.48s`) |
| `npm run test:integration` (Rodada 1) | **Aprovado (`0`)** | `33` arquivos, `266/266` testes aprovados (`227.90s`) |
| `npm run test:integration` (Rodada 2 — determinismo) | **Aprovado (`0`)** | `33` arquivos, `266/266` testes aprovados (`305.68s`) |
| `npm run test:e2e` | **Aprovado (`0`)** | `3/3` testes E2E Playwright aprovados (`54.7s`, Chromium `161.0.8219.4` / `@playwright/test@1.66.1`) |
| `npm audit --omit=dev` (raiz) | **Aprovado (`0`)** | `0` vulnerabilidades |
| `cd functions && npm audit` / `--omit=dev` | **Aprovado (`0`)** | `0` vulnerabilidades em ambas |

---

## 5. Runbook e Pré-Requisitos Obrigatórios para Deploy em Produção

**Status atual:** **NÃO APROVADO PARA DEPLOY** até conclusão dos passos manuais externos abaixo (ordem obrigatória):

1. **Exportar, auditar e versionar `firestore.rules` reais:**
   - Exportar o ruleset ativo do projeto `career-mode-tracker-30015` via Firebase Console ou API autenticada.
   - Validar localmente com a suíte e auditoria:
     `npm run rules:verify -- --rules=firestore.rules --emulator`
   - Versionar `firestore.rules` na raiz e declarar `"firestore": { "rules": "firestore.rules" }` em `firebase.json`.
2. **Rotacionar e provisionar segredos de backend:**
   - Gerar novo token na Football Data API (substituindo o token legado anteriormente exposto em `VITE_*`) e gravá-lo no Secret Manager:
     `firebase functions:secrets:set FOOTBALL_DATA_API_TOKEN`
   - Configurar `SHARED_CATALOG_UID` em `functions/.env.career-mode-tracker-30015` (sem versionar UID real no repositório).
3. **Publicar Backend e Regras antes do Frontend:**
   - `firebase deploy --only firestore:rules,functions`
4. **Configurar ambiente de Frontend e App Check:**
   - Definir `VITE_USE_FIREBASE_EMULATOR=false`, variáveis públicas `VITE_FIREBASE_*` reais e `VITE_FIREBASE_APPCHECK_SITE_KEY` (reCAPTCHA v3 no Firebase Console) no provedor de build/deploy.
   - Garantir que `VITE_FOOTBALL_DATA_API_TOKEN` **nunca** exista no provedor de build.
5. **Executar Gate Final de Preflight e CI:**
   - Executar `npm run release:preflight -- --mode=production` com as variáveis do ambiente alvo e `PREFLIGHT_FOOTBALL_DATA_SECRET_READY=true`.
   - Publicar o frontend somente após aprovação verde no GitHub Actions (`CI — Quality & Security Checks`).
6. **Ativação gradual de Enforcement do App Check:**
   - Monitorar tráfego no Firebase Console após o deploy do frontend e ativar enforcement somente quando os clientes atualizados estiverem ativos.
