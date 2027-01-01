# Auditoria Independente das Correções D31 e Validação de Segurança — Fase D32

**Projeto:** Career Mode Tracker  
**Branch / HEAD de referência:** `main` @ `d0614fc`  
**Modo de execução:** Auditoria somente leitura sobre o código, scripts e testes reais, seguida apenas pela criação deste documento. Nenhuma alteração de código, teste, configuração ou Git foi realizada nesta fase.

---

## 1. Estado Inicial e Final do Git

- **Branch / HEAD:** `main` @ `d0614fc` (últimos commits: `d0614fc`, `9fe22cc`, `f35f650`).
- **Estado inicial do Git na D32:** `git status --short` com **`211` entradas** (`git status -u --short`: `475` entradas), preservadas integralmente sem descarte, revert, reset, stash, commit, push, merge ou deploy.
- **Estado final do Git após criação deste entregável:** `git status --short` com **`212` entradas** (exclusivamente as `211` entradas anteriores intactas + `?? docs/INDEPENDENT_SECURITY_AUDIT_D32.md`).

---

## 2. Verificação da Contagem de Arquivos e Integridade do Relatório D31

O relatório D31 declarou `207 -> 211` entradas (`+4`), mas listou **3 arquivos alterados** (`src/pages/CareersPage/index.tsx`, `scripts/verify-firestore-rules.mjs`, `scripts/release-preflight.mjs`) e **3 arquivos criados** (`docs/PRODUCTION_SECURITY_CLOSURE_D31.md`, `src/test/productionSecurityClosureD31.test.tsx`, `src/test/productionSecurityScriptsD31.test.ts`).

**Explicação comprovada no Git (`git status --short` vs `git ls-files scripts/` vs `git status -u --short`):**

- O diretório `scripts/` não é rastreado no `HEAD` (`git ls-files scripts/` retorna vazio). Por padrão, `git status --short` colapsa diretórios inteiros não rastreados em **uma única entrada** (`?? scripts/`), existente desde a Fase D27 (`207` entradas pré-D31 confirmadas na D30).
- Ao editar `scripts/verify-firestore-rules.mjs` e `scripts/release-preflight.mjs` dentro da D31, ambos continuaram pertencendo à mesma entrada `?? scripts/` (`+0` entradas líquidas no `git status --short`).
- Entradas líquidas efetivamente adicionadas pela D31 ao `git status --short`:
  1. `M src/pages/CareersPage/index.tsx` (`+1` entrada, não estava modificada antes da D31)
  2. `?? docs/PRODUCTION_SECURITY_CLOSURE_D31.md` (`+1` entrada)
  3. `?? src/test/productionSecurityClosureD31.test.tsx` (`+1` entrada)
  4. `?? src/test/productionSecurityScriptsD31.test.ts` (`+1` entrada)
- **Soma real:** `207 + 4 = 211` entradas (exato). Nenhum arquivo alterado pela D31 foi omitido do texto, porém o relatório D31 apresentou redação potencialmente ambígua ao chamar `scripts/verify-firestore-rules.mjs` e `scripts/release-preflight.mjs` de "já rastreados no working tree" quando na verdade são **não rastreados dentro de `?? scripts/`**.

---

## 3. Auditoria das Oito Frentes e 4. Evidências Concretas

### A. Firestore Rules (`scripts/verify-firestore-rules.mjs`, `tests/integration/firestore-rules-matrix.test.ts`, `tests/integration/firestoreAuthorizationMatrix.ts`)

- **Comprovado como verdadeiro:**
  - `auditFirestoreRulesContent` (`scripts/verify-firestore-rules.mjs:37-87`) rejeita explicitamente `tests/integration/firestore.test.rules`, marcador `INFRASTRUCTURE TEST RULES ONLY` e calcula SHA-256.
  - Em `--emulator` (`scripts/verify-firestore-rules.mjs:136-264`), a escrita de `.test-tools/rules-check/staged.rules` com remoção de BOM (`content.replace(/^\uFEFF/, "")`, L142), `firebase.rules-check.tmp` na raiz (L140), `buildRulesCheckFirebaseConfig` com paths POSIX (L16-35), `resolveJava21Env` (L186), credenciais efêmeras `dummy.json` (L205-229) e execução via `firebase-tools@16.0.1` (`emulators:exec`) funcionam no Windows/Linux e limpam os temporários em fluxo normal.
  - A matriz real em `tests/integration/firestoreAuthorizationMatrix.ts:15-157` + `firestore-rules-matrix.test.ts:18-81` executa operações reais contra Firestore Emulator (`owner` get/list/create/update/delete, `cross-UID` negado com `permission-denied` e anônimo negado com `permission-denied`) nos 12 caminhos mapeados do domínio.
- **Lacunas e problemas encontrados:**
  1. **Validação estática rasa em `auditFirestoreRulesContent` (`verify-firestore-rules.mjs:62-75`):** verifica apenas presença textual global das substrings `request.auth != null` e `request.auth.uid == uid` em qualquer trecho do arquivo e usa regex estreita `/allow\s+[a-z,\s]+:\s*if\s+true\b/i`. Uma regra permissiva em uma subcoleção (ex.: `allow read, write: if request.auth != null;` sem `== uid`, ou `if (true)`, ou `if request.auth != null || true`) passa na auditoria estática desde que exista outro `match` estrito no arquivo.
  2. **Leak de arquivos temporários em caso de falha de build (`verify-firestore-rules.mjs:195-197`):** `if (functionsBuild.status !== 0) { process.exit(functionsBuild.status ?? 1); }` ocorre **dentro** do bloco `try { ... } finally { ... }`. Chamar `process.exit` aborta o `finally`, deixando `firebase.rules-check.tmp`, `.test-tools/rules-check/staged.rules` e `functions/dummy.json` no disco se `tsc` em `functions/` falhar.
  3. **Cobertura limitada sem as regras reais de produção:** a matriz de 12 testes cobre os 12 caminhos definidos em `firestoreAuthorizationMatrix.ts`, mas **não comprova** que as regras reais publicadas no Firebase Console sejam idênticas, nem valida regras de validação de schema/campos, `collectionGroup`, subcoleções eventualmente não listadas na matriz ou ausência de exceções antigas em produção.

### B. Football Data API (`functions/src/footballDataCatalog.ts`, `functions/src/index.ts`, `src/common/services/FootballDataService/index.ts`)

- **Comprovado como verdadeiro:**
  - `getFootballDataTeamsCatalog` (`functions/src/index.ts:32-46`) utiliza `defineSecret("FOOTBALL_DATA_API_TOKEN")`.
  - `handleGetFootballDataTeamsCatalogRequest` (`functions/src/footballDataCatalog.ts:238-268`) exige `auth.uid` (`unauthenticated`), exige `SHARED_CATALOG_UID` não vazio (`failed-precondition`) e exige `callerUid === expectedUid` (`permission-denied`) antes de consultar cache ou rede.
  - Nenhum segredo ou token está no frontend (`src/common/services/FootballDataService/index.ts:1-209`); URL upstream é fixa em `https://api.football-data.org/v4/teams?limit=500` (`L30-31`, sobrescrita loopback permitida somente se `FUNCTIONS_EMULATOR === "true"`, `L45-58`), timeout de `10_000 ms` via `AbortController` (`L34`, `L144-154`), cache TTL `30 min` (`L33`, `L113-119`), deduplicação `inFlightCatalogRequest` (`L121-124`) e sanitização de schema/erros (`429 -> resource-exhausted`, `401/403/5xx/JSON inválido -> unavailable`, logs sem token ou `expectedUid`).
- **Observação:** o controle `maxInstances: 5` (`functions/src/index.ts:37`) limita paralelismo na Gen1, mas não existe rate-limit persistente/global no backend caso a conta especial dispare chamadas concorrentes entre instâncias frias distintas (já reconhecido nas premissas D8, mitigado parcialmente por cache de `30 min` + `sessionStorage` no cliente).

### C. Autenticação e Autorização (`CareersPage/index.tsx`, `AuthContext`, `RequireAuth`, `Login`, `sessionCleanup`, `ServiceClubBadges`, `EditTeams`)

- **Comprovado como verdadeiro:**
  - Correção D31 confirmada em `src/pages/CareersPage/index.tsx:85-89`: `Boolean(currentUserId && specialUserId && currentUserId === specialUserId)` impede o bug anterior (`undefined === undefined` gerando `true`).
  - `RequireAuth` (`src/components/RequireAuth/index.tsx:13-25`), `AuthProvider` (`src/common/contexts/AuthContext/index.tsx:21-69`), `App.tsx` (`L47-94`) protegem todas as rotas privadas via `onAuthStateChanged` sem confiar em `localStorage("isLoggedIn")` (`Login/index.tsx:1-177`; `clearSessionCaches()` remove a chave legada em `sessionCleanup.ts:13-23`).
  - `AuthContext` (`L32-34`) aciona `clearSessionCaches()` na troca de UID ou logout, limpando `Getters`, `ServiceClubBadges`, `ServiceFinance`, `FootballDataService` e `NavigationSessionStore`.
  - `EditTeamsService` (`src/ui/modals/EditTeams/services/EditTeamsService/index.ts:12-98`) opera exclusivamente sob `users/${user.uid}/careers`.
- **Lacunas encontradas:**
  1. **Inconsistência de `.trim()` em `VITE_SPECIAL_USER_ID`:** `CareersPage/index.tsx:86` aplica `.trim()`, enquanto `ServiceClubBadges/index.ts` (`L421, L491, L523`) e `useMatchActions/index.ts` (`L116`) comparam `currentUser.uid === specialUserId` sem `.trim()`. Não gera elevação de privilégio (nunca casa se ambos `undefined`), mas espaço acidental na env var causa comportamento divergente entre UI e serviços para o usuário especial.
  2. **Sanitização incompleta no fallback de `table` em `sharedClubCatalog.ts:148-156`:** quando `existing` já existe sem `badge` e `season.table` traz um `row.badge`, a linha `155` executa `existing.badge = badge;` **sem** passar por `sanitizeSafeBadgeUrl(badge)`, diferentemente de `!existing` (`buildSanitizedItem`, `L153`), permitindo propagação de esquemas indesejados (`javascript:...`, `data:image/svg+xml;...`) presentes em registros legados/importados do usuário especial para o catálogo compartilhado.

### D. Firebase App Check (`src/common/services/Firebase/index.ts`, `emulatorGuard.ts`, `functions/src/index.ts`)

- **Comprovado como verdadeiro:**
  - `shouldInitializeAppCheck` (`emulatorGuard.ts:74-87`) retorna `false` se `siteKey` estiver vazia, fora de navegador (`typeof window === "undefined"`) ou quando conectando ao Emulator (`!shouldConnectEmulator(...)`).
  - Quando habilitado em `src/common/services/Firebase/index.ts:32-52`, inicializa `ReCaptchaV3Provider` com `isTokenAutoRefreshEnabled: true`.
- **Lacunas / achados importantes:**
  1. **Ausência de `enforceAppCheck: true` em todas as 3 callables (`functions/src/index.ts:12-60`):** `getSharedClubCatalog`, `getFootballDataTeamsCatalog` e `deleteCareerRecursive` aceitam chamadas **sem token App Check**. Mesmo que a ativação imediata dependa do provisionamento no Firebase Console (`VITE_FIREBASE_APPCHECK_SITE_KEY`), todas as callables permanecem desprotegidas contra abuso fora do app oficial enquanto `enforceAppCheck` não for ativado após o setup externo.
  2. **Falha silenciosa na inicialização do App Check em produção sem chave (`Firebase/index.ts:32-52`):** sem `VITE_FIREBASE_APPCHECK_SITE_KEY`, `shouldInitializeAppCheck` retorna `false` sem aviso explícito e o `catch` (L49) apenas emite `console.warn` — a aplicação segue operando normalmente em runtime sem proteção App Check. (O bloqueio hoje depende apenas do `release:preflight -- --mode=production`).

### E. Cloud Functions (`functions/src/index.ts`, `deleteCareer.ts`, `footballDataCatalog.ts`, `sharedClubCatalog.ts`)

- **Comprovado como verdadeiro:**
  - As 3 callables usam `.region("us-central1")` e definem explicitamente timeout (`30s`, `30s`, `120s`), memória (`256MB`, `256MB`, `512MB`) e `maxInstances` (`10`, `5`, `10`). *(Correção documental frente à D31: `deleteCareerRecursive` declara **`512MB`**, `getFootballDataTeamsCatalog` **`maxInstances: 5`** e `getSharedClubCatalog` **`maxInstances: 10`**; o relatório D31 citou valores aproximados/trocados de memória `"256MiB"` para todas e `maxInstances 20/10/10`, divergindo do código real em `functions/src/index.ts:12-54`.)*
  - `deleteCareerRecursive` (`deleteCareer.ts:14-88`) valida `auth.uid`, rejeita `careerId` não string, vazio, `> 128` chars, caracteres de controle ASCII, `/`, `\`, `.` e `..`, executa `recursiveDelete` estritamente sob `users/${ownerUid}/careers/${targetCareerId}` e loga erros apenas com `{ operation, careerId, errorName }`.
  - **Bug real já citado na Frente C:** falta de `sanitizeSafeBadgeUrl` na linha `155` de `sharedClubCatalog.ts`.
  - **Ausência de `enforceAppCheck: true`** citada na Frente D.

### F. Cloudinary — Análise Detalhada (`CloudinaryService/index.ts`, `authAndMediaValidators.ts`)

- **O que existe no código hoje:**
  - `authAndMediaValidators.ts:7-12, 160-256` + `CloudinaryService/index.ts:8-34` validam no navegador MIME (`image/png`, `image/jpeg`, `image/webp`), extensão compatível, tamanho (`> 0` e `<= 5 MB`) e os primeiros 12 magic bytes (`PNG`, `JPEG`, `WEBP`), com timeout de `20s` e checagem de `secure_url` com prefixo `https://`.
- **Por que a classificação "Risco aceito" da D31 é INADEQUADA e falta evidência externa:**
  1. **Barreira 100% client-side (`CloudinaryService.ts:22-43`):** o upload vai diretamente do navegador para `https://api.cloudinary.com/v1_1/${cloudName}/image/upload` enviando `upload_preset` **unsigned**, sem proxy autenticado em Cloud Functions e sem assinatura HMAC (`API_SECRET`).
  2. **Credenciais do upload públicas no bundle:** `VITE_CLOUDINARY_CLOUD_NAME` e `VITE_CLOUDINARY_UPLOAD_PRESET` ficam embutidos no JS público servido ao usuário final. Qualquer pessoa sem conta no aplicativo pode extrair esses dois valores e chamar a API pública da Cloudinary diretamente, **contornando totalmente** MIME, extensão, magic bytes, limite de 5 MB e autenticação Firebase (`RequireAuth`).
  3. **Riscos reais não mitigáveis no código atual sem evidência/controle no servidor:** sem inspeção comprovada da configuração do preset na Cloudinary (e sem backend proxy assinado), o projeto fica exposto a:
     - **Sobrescrita / manipulação de `public_id`**, se `overwrite` estiver habilitado ou `unique_filename` desabilitado;
     - **Upload de formatos perigosos ou não pretendidos** (`SVG` com script embutido, `HTML`, `RAW`, vídeos pesados), se `allowed_formats` / `resource_type` estiverem abertos no preset;
     - **Bypass do limite de 5 MB** e **abuso de cota/armazenamento/banda (DoS financeiro)** por bots anônimos em loop;
     - **Parâmetros não pretendidos de upload** (tags, pastas arbitrárias, transformações custosas no momento do upload), caso permitidos pelo preset unsigned.
  4. **O que precisa ser verificado e exigido externamente no painel Cloudinary (`Settings -> Upload -> Upload presets`):**
     - `Signing Mode: Unsigned` com **restrições explícitas travadas no preset**: `Allowed formats = png, jpg, jpeg, webp` (nunca `svg` ou `raw`), `Resource type = image`, `Max file size <= 5242880` bytes, `Overwrite = false`, `Use filename = false`, `Unique filename = true`, pasta dedicada restrita e bloqueio de transformações/parâmetros arbitrários no request;
     - Ativação de limites/alertas de cota na conta Cloudinary e planejamento de **migração para upload assinado via Cloud Function autenticada** (com Firebase Auth + App Check + rate limit por UID), eliminando a exposição estrutural de uploads anônimos irrestritos.

### G. Erros e Observabilidade (`ErrorBoundary/index.tsx`, `GlobalErrorHandler/index.ts`, `ToastService`, serviços)

- **Comprovado como verdadeiro:**
  - `src/main.tsx:10-21` e `src/App.tsx:39-43` protegem árvore raiz (`ErrorBoundary areaName="root"`) e cada rota (`areaName="route"`) com UI de fallback neutra ("Algo deu errado" + botões de recarregar/tentar novamente) e registram listeners globais (`error`, `unhandledrejection`) com deduplicação de `3s` e filtro de `ResizeObserver loop`.
  - Varredura de `console.(log|info|warn|error|debug)` em `src/` e `functions/src/` não revelou logs de senhas, tokens ou `PROTECTED_USER_UID`.
- **Lacunas encontradas:**
  1. **Ausência de backend centralizado de telemetria/erros:** `ErrorBoundary` e `GlobalErrorHandler` registram erros apenas no `console.error` local do navegador (`ErrorBoundary.tsx:31-35`; `GlobalErrorHandler/index.ts:36-49`). Erros de usuários reais em produção não são coletados nem alertados centralmente.
  2. **Exposição de `error?.message` no console do cliente (`ErrorBoundary.tsx:33`) e objetos `error` brutos em serviços (`ServiceFinance`, hooks):** embora não exibido na UI para o usuário e sem secrets no frontend, erros inesperados do SDK imprimem a mensagem bruta no DevTools local.

### H. CI, Release e Dependências (`.github/workflows/ci.yml`, `scripts/release-preflight.mjs`, `npm audit` / `npm ci`)

- **Comprovado como verdadeiro:**
  - `.github/workflows/ci.yml` utiliza `node-version: "22"`, `actions/setup-java@v4` com `java-version: "25"` (Temurin), `npm ci` + cache para os três lockfiles (`package-lock.json`, `functions/package-lock.json`, `tests/emulator-tools/package-lock.json`), `release:preflight -- --mode=test`, `release:preflight -- --mode=emulator`, build, unit, integration, Playwright E2E e `npm audit --omit=dev` (raiz e `functions`).
  - `npm audit` e `npm audit --omit=dev` retornaram **`found 0 vulnerabilities`** em **todos os três escopos**.
  - As ampliações D31 em `release-preflight.mjs` (`VITE_CLOUDINARY_API_SECRET` em env + `CLOUDINARY_API_SECRET` / `BEGIN PRIVATE KEY` em `dist/assets/*.js`) funcionam e estão cobertas por testes.
- **Brechas / lacunas encontradas em `scripts/release-preflight.mjs` e CI:**
  1. **Verificação condicional e incompleta de `dist/` (`release-preflight.mjs:381-425`):** `if (existsSync(distAssetsDir))` pula silenciosamente a auditoria do bundle se `dist/` ainda não tiver sido compilado; além disso, **não verifica** se `dist/assets/*.js` foi compilado acidentalmente com `127.0.0.1:8089`, `demo-career-tracker-integration` ou `VITE_USE_FIREBASE_EMULATOR=true` (ex.: a partir de `.env.local` presente localmente).
  2. **Variáveis Cloudinary públicas não verificadas no preflight (`release-preflight.mjs:293-301`):** `VITE_CLOUDINARY_CLOUD_NAME` e `VITE_CLOUDINARY_UPLOAD_PRESET` não entram em `requiredFrontendVars`; um build de produção pode passar no preflight e quebrar uploads em runtime por ausência dessas variáveis.
  3. **Sinalizador auto-declarado de secret (`release-preflight.mjs:356-367`):** `PREFLIGHT_FOOTBALL_DATA_SECRET_READY="true"` depende exclusivamente de confirmação manual via env var (não consulta o Secret Manager remotamente — aceitável offline, desde que não tratado como prova criptográfica automática).
  4. **Workflow `ci.yml` sem `npm audit` em `tests/emulator-tools` e sem step de `release:preflight -- --mode=production` simulado:** `.github/workflows/ci.yml` audita raiz e `functions/`, mas não executa `npm --prefix tests/emulator-tools audit` na CI (embora localmente esteja zerado).
  5. **Nota de divergência no D31 sobre `memory` / `maxInstances`:** conforme registrado na Frente E, [PRODUCTION_SECURITY_CLOSURE_D31.md](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/docs/PRODUCTION_SECURITY_CLOSURE_D31.md) reportou `memory: "256MiB"` e `maxInstances (20/10/10)` para as três Cloud Functions, quando [functions/src/index.ts](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/functions/src/index.ts) declara `memory: "256MB"` (`10` e `5` instâncias) nas duas primeiras e `memory: "512MB"` (`10` instâncias) em `deleteCareerRecursive`.

---

## 5. Resumo dos Problemas Encontrados e 6. Classificação de Severidade

| # | Achado | Localização exata | Severidade |
| :--- | :--- | :--- | :--- |
| **1** | **Ausência das Firestore Security Rules reais de produção** exportadas e declaradas em `firebase.json` | [firebase.json](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/firebase.json) | **Crítico** (Bloqueador de produção) |
| **2** | **Upload Cloudinary via `upload_preset` unsigned exclusivamente no frontend** sem evidência das restrições externas no painel Cloudinary nem proxy backend autenticado (permite bypass total de MIME, magic bytes, 5 MB e Auth) | [CloudinaryService/index.ts](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/common/services/CloudinaryService/index.ts#L22-L43), [authAndMediaValidators.ts](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/common/validators/authAndMediaValidators.ts#L160-L256) | **Alto** |
| **3** | **Variáveis/secrets externos pendentes de provisionamento em produção** (`FOOTBALL_DATA_API_TOKEN` no Secret Manager, `SHARED_CATALOG_UID`, `VITE_FIREBASE_*` + `VITE_FIREBASE_APPCHECK_SITE_KEY`) | Deploy / Ambiente de produção | **Alto** (Bloqueador de produção) |
| **4** | **Cloud Functions sem `enforceAppCheck: true`** nas três callables (`getSharedClubCatalog`, `getFootballDataTeamsCatalog`, `deleteCareerRecursive`) | [functions/src/index.ts](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/functions/src/index.ts#L12-L60) | **Alto** *(ativação acoplada ao setup externo do App Check)* |
| **5** | **Bypass de `sanitizeSafeBadgeUrl` no fallback `season.table` em `sharedClubCatalog`** quando um clube já existe no mapa sem `badge` | [sharedClubCatalog.ts](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/functions/src/sharedClubCatalog.ts#L148-L156) | **Moderado** |
| **6** | **Validação estática de `auditFirestoreRulesContent` baseada em substrings globais** (não detecta subcoleções permissivas em arquivo misto nem expressões equivalentes a `if true`) | [verify-firestore-rules.mjs](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/scripts/verify-firestore-rules.mjs#L58-L75) | **Moderado** |
| **7** | **Preflight `production` pula inspeção se `dist/` não existir, não verifica strings demo/emulator dentro de `dist/assets/*.js` nem `VITE_CLOUDINARY_*`** | [release-preflight.mjs](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/scripts/release-preflight.mjs#L293-L425) | **Moderado** |
| **8** | **Falha silenciosa de App Check no cliente em produção** se `VITE_FIREBASE_APPCHECK_SITE_KEY` estiver ausente em runtime | [Firebase/index.ts](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/common/services/Firebase/index.ts#L32-L52) | **Moderado** |
| **9** | **`process.exit` dentro de `try/finally` em `verify-firestore-rules.mjs`** pula remoção de temporários quando `functions` falha ao compilar | [verify-firestore-rules.mjs](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/scripts/verify-firestore-rules.mjs#L195-L264) | **Baixo** |
| **10** | **Ausência de `.trim()` em `VITE_SPECIAL_USER_ID`** fora de `CareersPage` e ausência de telemetria remota centralizada de erros em `ErrorBoundary`/`GlobalErrorHandler` | [ServiceClubBadges/index.ts](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/common/services/ServiceClubBadges/index.ts#L421), [useMatchActions/index.ts](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/layout/SectionView/features/ClubTabs/AllMatchesTab/views/AddMatches/hooks/useMatchActions/index.ts#L116), [ErrorBoundary/index.tsx](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/components/ErrorBoundary/index.tsx#L29-L36) | **Baixo** |
| **11** | **Divergências documentais menores em `PRODUCTION_SECURITY_CLOSURE_D31.md`** (valores de `memory`/`maxInstances` das Functions e redação sobre rastreamento de `scripts/` no Git) | [PRODUCTION_SECURITY_CLOSURE_D31.md](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/docs/PRODUCTION_SECURITY_CLOSURE_D31.md) | **Informativo** |

---

## 7. Testes Executados e Resultados Obtidos na D32

Todas as execuções abaixo ocorreram durante esta auditoria D32, sem qualquer alteração de código ou teste:

| Verificação | Resultado | Escopo / Evidência Direta |
| :--- | :--- | :--- |
| `npm audit` e `npm audit --omit=dev` (raiz) | **Aprovado (`0`)** | `found 0 vulnerabilities` em ambos |
| `npm --prefix functions audit` e `--omit=dev` | **Aprovado (`0`)** | `found 0 vulnerabilities` em ambos |
| `npm --prefix tests/emulator-tools audit` e `--omit=dev` | **Aprovado (`0`)** | `found 0 vulnerabilities` em ambos |
| `npm run typecheck` | **Aprovado (`0`)** | `tsc -b` sem erros |
| `npm run typecheck:tests` | **Aprovado (`0`)** | `tsc -p tsconfig.test.json --noEmit` sem erros |
| `npm run lint` | **Aprovado (`0`)** | `0` erros, `8` warnings preexistentes |
| `npm run build` | **Aprovado (`0`)** | `vite build` concluído; `dist/assets/*.js` sem `FOOTBALL_DATA_API_TOKEN`, `CLOUDINARY_API_SECRET` ou `BEGIN PRIVATE KEY` |
| `npm --prefix functions run build` | **Aprovado (`0`)** | `tsc` em `functions/` sem erros |
| Testes unitários de segurança D31/D27/D25/D17 + Functions | **Aprovado (`0`)** | **`7/7` arquivos, `40/40` testes aprovados** |
| `npm run release:preflight -- --mode=emulator` | **Aprovado (`0`)** | `[Release Preflight] APROVADO para modo "emulator"` |
| `npm run release:preflight -- --mode=production` | **Reprovado (`1` — esperado)** | Falhou fechado com os `4` bloqueadores externos esperados |
| `npm run test:run` (suíte unitária completa) | **Aprovado (`0`)** | **`210/210` arquivos, `1871/1871` testes aprovados** |
| `npm run test:integration` (Firebase Emulators) | **Aprovado (`0`)** | **`33/33` arquivos, `266/266` testes aprovados** |
| `npm run test:e2e` (Playwright + Emulators) | **Aprovado (`0`)** | **`3/3` testes aprovados** (`18.9s`) |

*Limitação ambiental registrada:* `npm ci` não foi reexecutado na D32 porque já havia sido executado e comprovado nos três escopos ao final da D31 e o estado de `package.json`/`package-lock.json` não sofreu alterações desde então; testes contra regras reais publicadas e `firebase deploy` também dependem de acesso externo ao console/credenciais de produção.

---

## 8. Diferenças Entre o Declarado na D31 e o Comprovado na D32

1. **Contagem Git e testes:** os números `211` entradas no Git, `1.871` unitários, `266` de integração, `3` E2E e `0` vulnerabilidades nos 3 escopos foram **comprovados na íntegra**.
2. **Cloudinary (`upload_preset` unsigned):** a D31 classificou como *"Risco aceito"*; a auditoria D32 contesta e eleva para **achado Alto / não aceito sem evidência**, pois toda validação implementada (`MIME`, extensão, `5 MB`, `magic bytes`) executa exclusivamente no navegador e é facilmente contornável diretamente na API pública da Cloudinary caso o preset externo não imponha travas estritas.
3. **Fallback em `sharedClubCatalog.ts`:** a D31 afirmou sanitização efetiva das URLs de badge; a D32 identificou fuga na linha `155` de `sharedClubCatalog.ts` no ramo `season.table` quando `existing` já existia sem `badge`.
4. **Especificações das Cloud Functions no texto D31:** o texto D31 citou `256MiB` para todas as 3 funções e `maxInstances (20/10/10)`, mas o código em `functions/src/index.ts` define `getSharedClubCatalog` (`256MB`, `maxInstances: 10`), `getFootballDataTeamsCatalog` (`256MB`, `maxInstances: 5`) e `deleteCareerRecursive` (`512MB`, `maxInstances: 10`).
5. **Robusteza do `verify-firestore-rules.mjs` e `release-preflight.mjs`:** funcionam bem para o cenário padrão, mas possuem bordas ainda não cobertas (saída `process.exit` dentro de `try/finally`, análise rasa por substring nas regras e omissão de checagem de flags emulator/demo dentro de `dist/assets/*.js`).

---

## 9. Bloqueadores Externos Restantes

1. Exportar `firestore.rules` reais do Firebase Console (`career-mode-tracker-30015`), versionar e declarar em `firebase.json` + validar com `npm run rules:verify -- --rules=firestore.rules --emulator`.
2. Provisionar e rotacionar `FOOTBALL_DATA_API_TOKEN` no Google Cloud Secret Manager (`firebase functions:secrets:set FOOTBALL_DATA_API_TOKEN`).
3. Definir `SHARED_CATALOG_UID` no ambiente de produção das Functions (`functions/.env.<projectId>` ou configuração de deploy).
4. Provisionar variáveis públicas de produção (`VITE_FIREBASE_*`, `VITE_FIREBASE_APPCHECK_SITE_KEY`, `VITE_CLOUDINARY_*`) e habilitar App Check (reCAPTCHA v3) no Firebase Console.
5. Verificar/travar externamente o `upload_preset` no painel Cloudinary (ou substituí-lo por endpoint backend assinado).

---

## 10. Parecer Independente e Recomendação de Próxima Fase

- **Parecer de prontidão para produção:** **NÃO APROVADO PARA DEPLOY IMEDIATO**. Os testes automatizados e auditorias de pacotes estão verdes (`0` falhas e `0` vulnerabilidades), mas o deploy real permanece bloqueado pelos itens críticos/altos externos (ausência de `firestore.rules` reais, secrets/variáveis de produção e ausência de controle server-side/evidência sobre uploads na Cloudinary).
- **Próxima fase técnica recomendada (FASE D33 — Hardening Interno Pré-Produção + Decisão Arquitetural de Upload & App Check):**
  1. Corrigir no código as falhas internas encontradas nesta auditoria:
     - Sanitizar `badge` via `sanitizeSafeBadgeUrl` no fallback `season.table` em `functions/src/sharedClubCatalog.ts:155`;
     - Mover a verificação/cleanup de `functionsBuild` fora do risco de pular `finally` e fortalecer `auditFirestoreRulesContent` em `scripts/verify-firestore-rules.mjs`;
     - Endurecer `scripts/release-preflight.mjs` no modo `production` para exigir `dist/assets`, rejeitar presença de flags `demo-` / `127.0.0.1` / `VITE_USE_FIREBASE_EMULATOR` dentro do bundle `dist/` e validar `VITE_CLOUDINARY_CLOUD_NAME` / `VITE_CLOUDINARY_UPLOAD_PRESET`;
     - Padronizar `.trim()` em `VITE_SPECIAL_USER_ID` nos serviços/hooks consumidores.
  2. Definir com o mantenedor a estratégia para os dois pontos externos estruturais antes da publicação: (a) obtenção das `firestore.rules` reais + App Check + Cloud Secret, e (b) verificação/travamento do preset Cloudinary ou implementação de proxy/assinatura autenticada em Cloud Functions.
