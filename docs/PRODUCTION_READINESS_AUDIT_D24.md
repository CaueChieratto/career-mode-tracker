# Auditoria de Segurança, Dependências e Prontidão para Produção — Fase D24

**Projeto:** Career Mode Tracker  
**Branch / HEAD de referência:** `main` @ `d0614fc`  
**Status de liberação em produção:** **NÃO LIBERADO PARA PRODUÇÃO (bloqueado por pendências externas obrigatórias: `firestore.rules` reais, secrets/parâmetros de produção, App Check e execução remota do CI)**

---

## 1. Resumo Executivo

A Fase D24 realizou a auditoria integrada de segurança, dependências, autenticação/autorização, modelo de dados do Firestore, Firebase App Check, proteção de credenciais, pipeline de CI e revisão das alterações acumuladas das fases D16–D23:

- **Estabilidade preservada integralmente:** 2 rodadas unitárias (`1.847/1.847`), 2 rodadas de integração no Emulator (`254/254`), E2E Playwright (`3/3`), `typecheck`, `typecheck:tests`, `lint` (`0` erros) e builds (`vite` e `functions`) aprovados após todas as alterações.
- **Vulnerabilidades:** Frontend possui **`0` vulnerabilidades** (`npm audit --omit=dev`). Em `functions/`, permanecem **`8` vulnerabilidades moderadas** associadas à cadeia transitiva `uuid <11.1.1` (`GHSA-w5hq-g745-h8pq`), após comprovação empírica de que o upgrade para `firebase-admin@^14.7.0` + `firebase-functions@^7.4.1` exige `firebase-tools >= 15.0.0` + **Java >= 21**, incompatível com o runtime portátil local `.test-tools/java/jre17` (`17.0.11`) e o Java 8 do host.
- **Endurecimentos implementados no repositório:** inicialização opt-in segura de Firebase App Check no frontend (`VITE_FIREBASE_APPCHECK_SITE_KEY`, desativada em Emulator/sem chave), endurecimento do `.github/workflows/ci.yml` (`timeout-minutes`, pré-verificação explícita dos Emulators, verificação de portas livres no E2E e upload de logs de falha) e atualização documental da matriz de compatibilidade das Cloud Functions.

---

## 2. Vulnerabilidades Encontradas, Investigação e Decisões (Frente A)

### 2.1. Auditoria Root (Frontend / Tooling)
- `npm audit --omit=dev` na raiz: **`0` vulnerabilidades** (`found 0 vulnerabilities`).

### 2.2. Auditoria `functions/` (`uuid <11.1.1` — `GHSA-w5hq-g745-h8pq`)
- **Estado atual (`functions/package.json`):** `firebase-admin@^13.10.0`, `firebase-functions@^6.6.0`.
- **`cd functions && npm audit` / `npm audit --omit=dev`:** **`8` vulnerabilidades moderadas** (`0` críticas, `0` altas), todas ligadas à mesma cadeia transitiva:
  - `firebase-admin@13.10.0` → `@google-cloud/firestore@7.11.6` → `google-gax@4.6.1` → `uuid@9.0.1`
  - `firebase-admin@13.10.0` → `@google-cloud/storage@7.22.0` → `gaxios@6.7.1` / `teeny-request@9.0.0` / `retry-request@7.0.2` → `uuid@9.0.1`
- **Teste empírico de compatibilidade realizado na D24:**
  1. Em ambiente isolado e em teste controlado de `functions/`: `firebase-admin@^14.7.0` + `firebase-functions@^7.4.1` compilam `functions/src` com saída `0` (`tsc`) e eliminam integralmente a vulnerabilidade (`found 0 vulnerabilities`).
  2. `firebase-functions@6.6.0` restringe `peerDependencies` a `firebase-admin` `^11.10.0 || ^12.0.0 || ^13.0.0` (impedindo `firebase-admin@^14` isolado).
  3. `firebase-functions@7.4.1` lança erro explícito ao invocar `functions.config()`, quebrando `firebase-tools@14.12.0` (`tests/emulator-tools`), cuja função `initializeFunctionsConfigHelper()` chama `localFunctionsModule.config()` na inicialização do Functions Emulator.
  4. Teste de atualização de `tests/emulator-tools` mostrou:
     - `firebase-tools@14.16.0`..`14.27.0` mantêm `initializeFunctionsConfigHelper=True` (incompatível com `firebase-functions@7`).
     - `firebase-tools@15.0.0`..`15.40.0` removem `initializeFunctionsConfigHelper`, porém impõem `MIN_SUPPORTED_JAVA_MAJOR_VERSION = 21`.
     - `firebase-tools@16.0.1` (testado no Emulator) abortou com erro explícito: `firebase-tools no longer supports Java version before 25`.
     - O runtime Java portátil do projeto (`.test-tools/java/jre17`) é **OpenJDK 17.0.11**, e o host possui apenas **Java 1.8.0_51** (sem JDK 21+ instalado).
- **Exposição efetiva do código:** As Cloud Functions exportadas (`getSharedClubCatalog`, `getFootballDataTeamsCatalog`, `deleteCareerRecursive`) não utilizam `@google-cloud/storage` nem invocam `uuid.v3/v5/v6` com buffer externo.
- **Decisão:** Mantida a versão estável e compatível (`firebase-admin@^13.10.0`, `firebase-functions@^6.6.0`, `firebase-tools@14.12.0`). Não foi aplicado `overrides` de major em `uuid` para evitar risco de quebra CJS em pacotes Google (`gaxios`, `google-gax`, `teeny-request`).
- **Caminho mínimo seguro para zerar `uuid`:** Provisionar **Java >= 21** no ambiente local/portátil + atualizar `tests/emulator-tools` para `firebase-tools@^15.40.0` + atualizar `functions/` para `firebase-admin@^14.7.0` e `firebase-functions@^7.4.1`.

---

## 3. Auditoria de Autenticação e Autorização (Frente B)

### 3.1. Rotas e Sessão Frontend
- **Rotas públicas (`src/App.tsx`):** `/` (`Welcome`), `/tutorial` (`Tutorial`).
- **Rotas privadas protegidas por `<RequireAuth>`:** `/CareersPage`, `/Career/:careerId/Academy`, `/Career/:careerId/Geral`, `/Career/:careerId/Season/:seasonId`, `/CareerGroup/:groupId/Geral`, `/Career/:careerId/Season/:seasonId/Compare`, `/Career/:careerId/Geral/Compare`, `/Career/:careerId/Geral/Player/:playerId/Compare`, `/Career/:careerId/Season/:seasonId/Match/:matchesId`.
- **Estado de sessão (`src/common/contexts/AuthContext/index.tsx`):** Única fonte de verdade via `onAuthStateChanged(auth)`; `RequireAuth` exibe `<Load />` durante `authLoading` e redireciona usuários não autenticados para `/`. `localStorage("isLoggedIn")` foi completamente eliminado em D17 e é removido defensivamente no login, cadastro e logout.
- **Logout e isolamento de sessão (`AuthService.logout` + `clearSessionCaches`):** Invoca `signOut(auth)` e limpa `Getters`, `ServiceClubBadges`, `ServiceFinance`, `FootballDataService` e `NavigationSessionStore`, preservando preferências de tema. Trocas de UID em `AuthContext` e `Getters` também invalidam caches em memória (`hydratedCareerIds.clear()` adicionado na D23).

### 3.2. Backend (Cloud Functions) e Controle `VITE_SPECIAL_USER_ID`
- **`deleteCareerRecursive` (`functions/src/deleteCareer.ts`):**
  - Exige `context.auth.uid` (rejeita com `unauthenticated` quando ausente).
  - Valida `careerId` (`string` não vazia, máx. `128` chars, bloqueia `/`, `\`, `.` e `..`).
  - Executa `recursiveDelete` exclusivamente sobre `users/${uid}/careers/${careerId}` usando `context.auth.uid`, ignorando qualquer `uid`/`userId` no payload.
  - `deleteCareerFromFirestore` (`src/common/helpers/Deleters/index.ts`) não possui fallback para deleção client-side em produção (`VITE_ALLOW_REAL_MANUAL_DELETE` é inerte em código de produção).
- **`getFootballDataTeamsCatalog` (`functions/src/footballDataCatalog.ts`):**
  - Exige `context.auth.uid` (`unauthenticated` se ausente).
  - Exige `process.env.SHARED_CATALOG_UID` configurado (`failed-precondition` se ausente).
  - Valida no servidor `callerUid === expectedUid` (`permission-denied` para usuários comuns) antes de consultar cache ou API externa.
  - Endpoint e cabeçalhos são fixos no servidor (`https://api.football-data.org/v4/teams?limit=500`), sem aceitar URLs/parâmetros externos.
- **`getSharedClubCatalog` (`functions/src/sharedClubCatalog.ts`):**
  - Exige `context.auth` (`unauthenticated` se ausente).
  - Lê carreiras da conta configurada em `process.env.SHARED_CATALOG_UID` via Admin SDK e projeta **apenas** `{ name, badge, colors }`, descartando dados privados (jogadores, finanças, salários, técnico, IDs).
- **Uso de `VITE_SPECIAL_USER_ID` no frontend:**
  - `CareersPage` exibe o botão `Editar Times` apenas visualmente; `EditTeamsService` lê e escreve exclusivamente em `users/${user.uid}/careers` do usuário autenticado.
  - `ServiceClubBadges` e `useMatchActions` utilizam `VITE_SPECIAL_USER_ID` apenas para roteamento entre `getFootballDataTeamsCatalog` (que valida UID especial no servidor) e `getSharedClubCatalog`.
  - **Resultado:** Nenhuma autorização crítica depende de `localStorage` ou variáveis `VITE_*`.

---

## 4. Mapeamento de Coleções e Requisitos de Regras Firestore (Frente C)

> **Importante:** `tests/integration/firestore.test.rules` existe apenas para os testes no Emulator e **não** deve ser implantado em produção. As regras reais de produção não estão versionadas no repositório (`firebase.json` declara apenas `functions`).

### 4.1. Inventário Completo de Caminhos Lidos/Escritos pelo Frontend e Functions

| Caminho Firestore | Operações do Cliente (Web SDK) | Operações Admin SDK (Functions) | Requisito de Autorização |
| --- | --- | --- | --- |
| `users/{uid}/careers/{careerId}` | `get`, `list`, `create`, `update` (`auth.currentUser.uid == uid`); metadados, troféus, `groupId`, `opponentPlayers` | `get`/`list` em `SHARED_CATALOG_UID` (`getSharedClubCatalog`); `recursiveDelete` do proprietário (`deleteCareerRecursive`) | Somente `request.auth != null && request.auth.uid == uid` (exclusão total preferencialmente via backend/regras restritivas) |
| `users/{uid}/careers/{careerId}/finance/categories` | `get`, `set` (`auth.currentUser.uid == uid`) | `recursiveDelete` na exclusão da carreira | Somente `request.auth != null && request.auth.uid == uid` |
| `users/{uid}/careers/{careerId}/seasons/{seasonId}` | `get`, `list`, `create`, `update`, `delete` (`auth.currentUser.uid == uid`) | `recursiveDelete` | Somente `request.auth != null && request.auth.uid == uid` |
| `.../seasons/{seasonId}/players/{playerId}` | `get`, `list`, `create`, `update`, `delete` (`auth.currentUser.uid == uid`) | `recursiveDelete` | Somente `request.auth != null && request.auth.uid == uid` |
| `.../seasons/{seasonId}/matches/{matchId}` | `get`, `list`, `create`, `update`, `delete` (`auth.currentUser.uid == uid`) | `recursiveDelete` | Somente `request.auth != null && request.auth.uid == uid` |
| `.../seasons/{seasonId}/matches/{matchId}/playerStats/{playerId}` | `get`, `list`, `create`, `update`, `delete` (`auth.currentUser.uid == uid`) | `recursiveDelete` | Somente `request.auth != null && request.auth.uid == uid` |
| `.../seasons/{seasonId}/table/{teamId}` | `get`, `list`, `create`, `update`, `delete` (`auth.currentUser.uid == uid`) | `recursiveDelete` | Somente `request.auth != null && request.auth.uid == uid` |
| `.../seasons/{seasonId}/academyPlayers/{academyPlayerId}` | `get`, `list`, `create`, `update`, `delete` (`auth.currentUser.uid == uid`) | `recursiveDelete` | Somente `request.auth != null && request.auth.uid == uid` |
| `.../seasons/{seasonId}/academyTournaments/{tournamentId}` | `get`, `list`, `create`, `update`, `delete` (`auth.currentUser.uid == uid`) | `recursiveDelete` | Somente `request.auth != null && request.auth.uid == uid` |
| `.../seasons/{seasonId}/proposals/{proposalId}` | `get`, `list`, `create`, `update`, `delete`, `onSnapshot` (`auth.currentUser.uid == uid`) | `recursiveDelete` | Somente `request.auth != null && request.auth.uid == uid` |
| `.../seasons/{seasonId}/finance/report` | `get`, `set` (`auth.currentUser.uid == uid`) | `recursiveDelete` | Somente `request.auth != null && request.auth.uid == uid` |
| `users/{uid}/careerGroups/{groupId}` | `get`, `create`, `update`, `delete` (`auth.currentUser.uid == uid`) | — | Somente `request.auth != null && request.auth.uid == uid` |

### 4.2. Verificação de Leituras Cruzadas e Permissões Amplas
- O frontend **não realiza mais** leituras diretas a `users/{specialUserId}/careers` (migradas na D12 para a callable autenticada `getSharedClubCatalog` com Admin SDK).
- Nenhuma operação legítima do frontend exige permissão global (`allow read: if true` ou leitura irrestrita entre UIDs diferentes). Regras restritivas por `request.auth != null && request.auth.uid == uid` cobrem todo o aplicativo atual.

### 4.3. Procedimento Técnico para Obter e Comparar as Regras Reais do Firebase
1. No ambiente autenticado do mantenedor com acesso ao projeto de produção (`firebase login`):
   - `firebase use <PROJECT_ID_PRODUCAO>`
   - Exportar as regras ativas do ruleset publicado via Console Firebase (*Firestore Database → Rules*) ou API `firebaserules.googleapis.com` para um arquivo local revisado.
2. Verificar manualmente que:
   - Existe bloqueio explícito para qualquer leitura/escrita fora de `request.auth != null && request.auth.uid == uid`.
   - Não existe exceção legada permitindo leitura direta de `users/{specialUserId}/careers` por terceiros (agora servida via `getSharedClubCatalog`).
   - Todos os subcaminhos listados na Seção 4.1 (`finance/categories`, `finance/report`, `proposals`, `careerGroups`, `academyPlayers`, `academyTournaments`, `table`, `matches`, `playerStats`, `players`, `seasons`) estão contemplados.
3. Versionar o `firestore.rules` validado no repositório, declarar `"firestore": { "rules": "firestore.rules" }` em `firebase.json` e publicar apenas após validação em ambiente seguro.

---

## 5. Situação do Firebase App Check (Frente D)

- **Implementação adicionada no frontend (`src/common/services/Firebase/index.ts` e `src/vite-env.d.ts`):**
  - Variável opcional `VITE_FIREBASE_APPCHECK_SITE_KEY`.
  - Quando `!shouldConnectEmulator()`, `VITE_FIREBASE_APPCHECK_SITE_KEY` estiver configurada e `typeof window !== "undefined"`, a aplicação carrega dinamicamente `firebase/app-check` e inicializa `initializeAppCheck(app, { provider: new ReCaptchaV3Provider(appCheckSiteKey), isTokenAutoRefreshEnabled: true })`.
  - **Preservação local/testes:** No Emulator, em testes unitários, em testes de integração/E2E e quando a chave não está definida, App Check não é inicializado e o chunk `vendor-firebase` não cresce no carregamento padrão.
- **Backend (`functions/src/index.ts`):** Enforcement (`enforceAppCheck: true`) permanece intencionalmente desativado até que o App Check esteja registrado e verificado no Console Firebase e nos fluxos de produção, evitando bloquear usuários legítimos ou os testes de Emulator.
- **Passos necessários no Firebase Console antes de ativar enforcement:**
  1. Registrar o provedor reCAPTCHA v3 no Firebase Console → App Check para o Web App de produção e obter a Site Key pública (`VITE_FIREBASE_APPCHECK_SITE_KEY`).
  2. Configurar `VITE_FIREBASE_APPCHECK_SITE_KEY` nas variáveis de build de produção e publicar o frontend.
  3. Monitorar métricas de requisições verificadas vs não verificadas no Firebase Console antes de habilitar enforcement no Firestore e `enforceAppCheck: true` nas Cloud Functions.

---

## 6. Auditoria de Credenciais e Serviços Externos (Frente E)

- **Football Data API (`FootballDataService` e `functions/src/footballDataCatalog.ts`):**
  - Auditoria no bundle de produção gerado (`dist/assets/*.js`) confirmou **`0` ocorrências** de `FOOTBALL_DATA_API_TOKEN`, `football-data.org/v4/teams`, `X-Auth-Token` e `VITE_FOOTBALL_DATA`.
  - Todas as consultas externas passam pela callable autenticada `getFootballDataTeamsCatalog` com token injetado exclusivamente via Google Cloud Secret Manager (`defineSecret("FOOTBALL_DATA_API_TOKEN")`).
- **Configuração `SHARED_CATALOG_UID`:** Lida no backend via `process.env.SHARED_CATALOG_UID` sem valor real hardcoded em arquivos versionados.
- **Variáveis `VITE_*`:** Apenas configurações públicas Firebase Web SDK (`API_KEY`, `AUTH_DOMAIN`, `PROJECT_ID`, `STORAGE_BUCKET`, `MESSAGING_SENDER_ID`, `APP_ID`, `MEASUREMENT_ID`), Cloudinary (`VITE_CLOUDINARY_CLOUD_NAME`, `VITE_CLOUDINARY_UPLOAD_PRESET` — unsigned preset restrito por validação MIME + *magic bytes* + limite 5 MB em `CloudinaryService`), `VITE_SPECIAL_USER_ID` (controle exclusivamente visual/roteamento), `VITE_USE_FIREBASE_EMULATOR` (protegida por `emulatorGuard` fail-closed em hosts remotos), `VITE_ALLOW_REAL_MANUAL_DELETE` (sem efeito em runtime) e a nova chave pública opcional `VITE_FIREBASE_APPCHECK_SITE_KEY`.
- **Logs e variáveis ignoradas:** `.gitignore` protege `.env`, `.env.*`, `*.local`, `.secret*`, `functions/.env*`, `dummy.json` e chaves privadas. Logs de serviços e `GlobalErrorHandler` não imprimem tokens, senhas ou UIDs protegidos de teste (`PROTECTED_USER_UID`).
- **Credenciais para rotação externa:** Rotacionar o token antigo da Football Data API no provedor (`football-data.org`) caso tenha existido em bundles/ambientes anteriores ao proxy D8 e cadastrar o novo token via `firebase functions:secrets:set FOOTBALL_DATA_API_TOKEN`.

---

## 7. Auditoria de CI e Qualidade de Publicação (Frente F)

- **Arquivo auditado e endurecido:** `.github/workflows/ci.yml`.
- **Conformidades verificadas:** Uso consistente de `npm ci` (raiz, `functions/` e `tests/emulator-tools/`), Node 22, Java 21 (Temurin nos jobs com Emulator), isolamento estrito de variáveis `demo-career-tracker-integration` / loopback e execução completa de `typecheck`, `typecheck:tests`, `lint`, `build`, `test:run`, `test:integration`, `test:e2e` e `npm audit --omit=dev`.
- **Melhorias aplicadas na D24:**
  - `timeout-minutes` adicionado a todos os jobs (`frontend-quality: 20`, `functions-quality: 10`, `integration-emulators: 25`, `e2e-playwright: 20`).
  - Execução explícita de `node tests/integration/prepare-emulators.mjs` antes dos testes em `integration-emulators` e `e2e-playwright`.
  - Verificação de portas livres (`8089`, `9098`, `5002`) estendida ao job `e2e-playwright`.
  - Upload de logs de falha (`firestore-debug.log`, `firebase-debug.log`) adicionado em `integration-emulators` e incluído em `e2e-playwright` (`if: failure()`, `if-no-files-found: ignore`).
- **Diferenciação Local vs Remoto:**
  - O workflow `.github/workflows/ci.yml` **não foi executado remotamente** no GitHub Actions porque não houve commit/push.
  - Em execução remota, o passo `Audit functions production dependencies` (`npm audit --omit=dev` em `functions-quality`) **falhará** com código de saída diferente de zero enquanto as `8` vulnerabilidades moderadas de `uuid <11.1.1` permanecerem sem o upgrade coordenado (`Java >= 21` local + `firebase-tools@^15.40.0` + `firebase-admin@^14.7.0` + `firebase-functions@^7.4.1`). Optou-se intencionalmente por **não** enfraquecer o check do CI.

---

## 8. Auditoria de Segurança e Regressão das Fases D16–D23 (Frente G)

Revisão consolidada das frentes modificadas entre D16 e D23:
- **Autenticação (`AuthContext`, `RequireAuth`, `AuthService`, `Login`, `BottomMenu`):** Sem loops ou vazamento de estado de sessão.
- **Firebase & `emulatorGuard`:** Fail-closed fora de `localhost`; App Check opt-in mantém comportamento local/Emulator intacto.
- **Cloud Functions (`deleteCareerRecursive`, `getFootballDataTeamsCatalog`, `getSharedClubCatalog`):** Autorização server-side estrita, validação de `careerId`, sanitização de catálogo e timeouts preservados.
- **Cache e Isolamento de Sessão (`Getters`, `ServiceFinance`, `sessionCleanup`):** Chaves isoladas por UID e limpeza na troca de sessão confirmadas.
- **Persistência de Partidas & Financeiro (`ServiceLineup`, `ServiceMatches`, `ServiceTable`, `ServiceProposals`, `ServiceFinance`):** Separação batch zero-read vs transação autoritativa (`saveLineupTransactional` / `savePlayerStatsToSubcollection`) e liquidação financeira sem regressões nas 2 rodadas completas das suítes.

---

## 9. Resultados das Validações Executadas (D24)

| # | Comando | Resultado Observado | Comparação com D23 |
| --- | --- | --- | --- |
| 1 | `npm run typecheck` | Código `0` | Mantido (`0` erros) |
| 2 | `npm run typecheck:tests` | Código `0` | Mantido (`0` erros) |
| 3 | `npm run lint` | `0 errors, 8 warnings` pré-existentes | Mantido |
| 4 | `npm run build` | `✓ built in 23.23s` (`vendor-firebase`: `767.09 kB` / `193.31 kB` gzip) | Mantido (sem inflar chunk principal) |
| 5 | `cd functions && npm run build` | Código `0` | Mantido |
| 6a | `npm run test:run` (Rodada 1) | `204` arquivos, `1.847/1.847` testes aprovados (`311.42s`) | Idêntico (`1.847/1.847`) |
| 6b | `npm run test:run` (Rodada 2) | `204` arquivos, `1.847/1.847` testes aprovados (`320.74s`) | Idêntico (determinístico) |
| 7a | `npm run test:integration` (Rodada 1) | `32` arquivos, `254/254` testes aprovados (`225.66s`) | Idêntico (`254/254`) |
| 7b | `npm run test:integration` (Rodada 2) | `32` arquivos, `254/254` testes aprovados (`211.39s`) | Idêntico (determinístico) |
| 8 | `npm run test:e2e` | `3/3` testes aprovados (`24.0s`) | Idêntico (`3/3`) |
| 9 | `cd functions && npm audit` | `8 moderate` (`uuid <11.1.1`, `GHSA-w5hq-g745-h8pq`), `0 critical`, `0 high` | Sem críticos/altos |
| 10 | `cd functions && npm audit --omit=dev` | `8 moderate` (`uuid <11.1.1`, `GHSA-w5hq-g745-h8pq`), `0 critical`, `0 high` | Sem críticos/altos |

---

## 10. Classificação das Pendências e Checklist para Produção

| Item / Pendência | Classificação | Detalhamento |
| --- | --- | --- |
| Proteção de rotas privadas, remoção de `isLoggedIn`, limpeza de caches e isolamento de sessão | **Resolvida no repositório** | `AuthContext`, `RequireAuth`, `AuthService`, `clearSessionCaches`, `Getters` validados em unitários, integração e E2E |
| Proxy backend Football Data API e catálogo compartilhado sanitizado | **Resolvida no repositório** | `getFootballDataTeamsCatalog` (`SHARED_CATALOG_UID` no servidor) e `getSharedClubCatalog`, `0` referências secretas em `dist/` |
| Exclusão recursiva exclusiva no backend | **Resolvida no repositório** | `deleteCareerRecursive` com validação de `careerId` e `context.auth.uid` |
| Inicialização opt-in de App Check no frontend | **Resolvida no repositório** | Suporte condicional a `VITE_FIREBASE_APPCHECK_SITE_KEY` fora do Emulator |
| Endurecimento do workflow CI local (`.github/workflows/ci.yml`) | **Resolvida no repositório** | Timeouts, pré-verificação de emulators/portas e artefatos de log |
| Recuperar, auditar, versionar e publicar `firestore.rules` reais de produção | **Depende de Firebase Console** | Regras atuais não estão versionadas; exige exportação autenticada e validação antes do deploy |
| Configurar `VITE_FIREBASE_APPCHECK_SITE_KEY`, ativar provedor reCAPTCHA v3 e habilitar enforcement gradual | **Depende de Firebase Console** | Habilitar somente após publicação do frontend com a Site Key |
| Rotacionar e configurar `FOOTBALL_DATA_API_TOKEN` no Secret Manager e definir `SHARED_CATALOG_UID` em `functions/.env.<projectId>` | **Depende de credenciais ou secrets** | Não versionar valores reais no Git; configurar via Firebase CLI / GCP antes do deploy |
| Atualizar ambiente local para Java >= 21 (`tests/emulator-tools` para `firebase-tools@^15.40.0`) para permitir `firebase-admin@^14.7.0` + `firebase-functions@^7.4.1` (`uuid`) | **Exige decisão externa** | Bloqueado no ambiente local pela presença de `jre17` / Java 8; impacto direto no passo `npm audit --omit=dev` de `functions-quality` |
| Executar e validar pipeline no GitHub Actions após commit/push autorizados e publicar release em produção | **Depende de execução remota** | Nenhuma operação de `git commit`, `push`, `merge` ou `deploy` executada |
