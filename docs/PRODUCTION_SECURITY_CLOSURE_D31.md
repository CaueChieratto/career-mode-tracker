# Fechamento das Pendências de Segurança e Preparação para Produção — Fase D31

**Branch:** `main`  
**HEAD de referência:** `d0614fc`  
**Escopo:** Auditoria independente de segurança/liberação nas 8 frentes de produção, correção das falhas locais reproduzíveis sem credenciais externas, validação ponta a ponta e consolidação de bloqueadores/dependências externas.

---

## 1. Resumo Executivo

Todas as pendências resolvíveis localmente dentro do repositório — incluindo bugs em guarda de privilégio na interface (`CareersPage`), incompatibilidades reais de `scripts/verify-firestore-rules.mjs --emulator` no Windows/Firebase CLI (`firebase-tools@16.0.1` + Java 25 LTS + paths relativos + BOM UTF-8), endurecimento de detecção de vazamento de secrets no `release-preflight.mjs` e auditoria zero-vulnerabilidades nos três escopos npm (`raiz`, `functions/` e `tests/emulator-tools/`) — foram corrigidas e validadas por testes e execuções reais.

O projeto **permanece bloqueado para deploy direto em produção** até o provisionamento manual das configurações externas sob controle do mantenedor (`firestore.rules` reais exportadas do Firebase Console, `FOOTBALL_DATA_API_TOKEN` no Secret Manager, `SHARED_CATALOG_UID` no ambiente das Cloud Functions, variáveis públicas de produção incluindo `VITE_FIREBASE_APPCHECK_SITE_KEY` e ativação do App Check no Console).

---

## 2. Matriz Consolidada das 8 Áreas Auditadas

| Área | Achado / Item | Classificação | Detalhe Técnico e Evidência |
| :--- | :--- | :--- | :--- |
| **1. Firestore Security Rules** | Ausência das regras reais de produção exportadas e declaradas em `firebase.json` | **Bloqueador de produção** | `firebase.json` declara apenas `functions`; `firestore.rules` real não foi exportado do Firebase Console. `release:preflight -- --mode=production` falha fechado em `(firestore-rules-production)`. Proibido fabricar regras ou usar `tests/integration/firestore.test.rules`. |
| **1. Firestore Security Rules** | `scripts/verify-firestore-rules.mjs --emulator` quebrava com Java de sistema antigo, config fora de `rootDir`, paths Windows e BOM UTF-8 | **Resolvida no código** | Corrigido em `scripts/verify-firestore-rules.mjs` (`buildRulesCheckFirebaseConfig` com caminhos POSIX relativos a `rootDir`, cópia temporária em `.test-tools/rules-check/staged.rules`, remoção de `\uFEFF`, integração com `resolveJava21Env` e credenciais efêmeras no Emulator). |
| **1. Firestore Security Rules** | Validação automática da matriz de isolamento por UID | **Resolvida por teste/validação** | `npm run rules:verify -- --rules=tests/integration/firestore.test.rules` falha fechado (SHA-256 + detecção de marcador sintético). Execução `--emulator` com regra estrita temporária aprova 12/12 cenários de `firestore-rules-matrix.test.ts`; `productionSecurityScriptsD31.test.ts` cobre `buildRulesCheckFirebaseConfig`. |
| **2. Football Data API** | Token isolado no backend (`getFootballDataTeamsCatalog`) via `defineSecret("FOOTBALL_DATA_API_TOKEN")` | **Resolvida por teste/validação** | Frontend (`FootballDataService`) não lê mais token nem URL direta; `footballDataCatalog.ts` valida auth (`unauthenticated`), `SHARED_CATALOG_UID` (`failed-precondition`), `callerUid === expectedUid` (`permission-denied`), URL fixa, timeout `10s`, cache TTL `30m` e sanitização de erros HTTP. |
| **2. Football Data API** | Proteção `VITE_FOOTBALL_DATA_API_TOKEN` no ambiente e no bundle | **Resolvida no código** | `release:preflight` bloqueia `VITE_FOOTBALL_DATA_API_TOKEN` no ambiente e no `dist/assets/*.js`. |
| **2. Football Data API** | Provisionamento/rotação de `FOOTBALL_DATA_API_TOKEN` no Google Cloud Secret Manager | **Bloqueador de produção** | Depende de execução pelo mantenedor via `firebase functions:secrets:set FOOTBALL_DATA_API_TOKEN` (e `PREFLIGHT_FOOTBALL_DATA_SECRET_READY=true` no preflight de release). |
| **3. Autenticação e Autorização** | Guarda booleana frágil em `CareersPage` (`currentUserId === VITE_SPECIAL_USER_ID` quando ambos `undefined`) | **Resolvida no código** | Corrigido em `src/pages/CareersPage/index.tsx`: exige `Boolean(currentUserId && specialUserId && currentUserId === specialUserId)`. Coberto por `src/test/productionSecurityClosureD31.test.tsx`. |
| **3. Autenticação e Autorização** | Fluxo `AuthContext` / `RequireAuth` / `Login` / `EditTeams` / limpeza de sessão | **Resolvida por teste/validação** | Fonte única `onAuthStateChanged`; chave legada `isLoggedIn` apenas removida em `sessionCleanup.ts` / `AuthService`; caches (`Getters`, `ServiceClubBadges`, `ServiceFinance`, `FootballDataService`, `NavigationSessionStore`) limpos em logout/troca de UID; `EditTeamsService` restrito a `users/${user.uid}/careers`. |
| **3. Autenticação e Autorização** | Definição de `SHARED_CATALOG_UID` em `functions/.env.<projectId>` (ou ambiente de deploy) | **Bloqueador de produção** | `release:preflight -- --mode=production` reprova quando ausente ou igual ao fixture de emulador (`emulator-fixture-b`). |
| **4. Firebase App Check** | Separação Emulator vs Produção e fallback seguro quando site key ausente | **Resolvida por teste/validação** | `shouldInitializeAppCheck` nunca ativa no Emulator/ambientes sem `window` e carrega `firebase/app-check` dinamicamente (`ReCaptchaV3Provider`) apenas com `VITE_FIREBASE_APPCHECK_SITE_KEY` não vazia. `release:preflight -- --mode=production` bloqueia se a variável estiver ausente. |
| **4. Firebase App Check** | Provisionamento de `VITE_FIREBASE_APPCHECK_SITE_KEY`, registro reCAPTCHA v3 no Firebase Console e futuro `enforceAppCheck: true` nas callables | **Dependente de configuração externa** | Ativar `enforceAppCheck: true` no código antes do registro no Firebase Console e provisionamento da site key quebraria chamadas legítimas de produção e emulação sem token debug. |
| **5. Cloud Functions** | Região, timeout, memória, `maxInstances`, validação de payload e logs estruturados | **Resolvida por teste/validação** | `getSharedClubCatalog`, `getFootballDataTeamsCatalog` e `deleteCareerRecursive` declaram `region("us-central1")`, `timeoutSeconds` (`30s`/`20s`/`120s`), `memory: "256MiB"`, `maxInstances` (`20`/`10`/`10`), validação estrita de `auth.uid` e `careerId`, e logs estruturados sem segredos. |
| **6. Upload Cloudinary** | Validação MIME, extensão, tamanho (`5 MB`), magic bytes (`PNG/JPEG/WEBP`), timeout (`20s`) e `secure_url` HTTPS | **Resolvida por teste/validação** | `CloudinaryService.uploadImage` aplica `validateImageFile` + `validateImageFileContent` antes do `POST`; todos os fluxos de UI (`AddBadgeClub`, `EditCareerModal`, `EditTeams`) convergem para ele; nenhum secret Cloudinary é usado no frontend (`upload_preset` unsigned). |
| **6. Upload Cloudinary** | Bloqueio preventivo caso `VITE_CLOUDINARY_API_SECRET` ou chave privada apareça em env/`dist/` | **Resolvida no código** | `scripts/release-preflight.mjs` passou a rejeitar `VITE_CLOUDINARY_API_SECRET` no env e `CLOUDINARY_API_SECRET` / `VITE_CLOUDINARY_API_SECRET` / `BEGIN PRIVATE KEY` em `dist/assets/*.js`. Validado em `productionSecurityScriptsD31.test.ts`. |
| **6. Upload Cloudinary** | Limitação arquitetural de `upload_preset` unsigned no cliente (sem proxy assinado backend) | **Risco aceito** | Upload direto por `VITE_CLOUDINARY_CLOUD_NAME` e `VITE_CLOUDINARY_UPLOAD_PRESET` públicos não expõe `API_SECRET`, mas depende das políticas/restrições configuradas no próprio preset no painel Cloudinary. |
| **7. Erros e Observabilidade** | `ErrorBoundary`, `GlobalErrorHandler`, `ToastService` e higiene de logs | **Resolvida por teste/validação** | `src/App.tsx` e `src/main.tsx` isolam erros com recuperação amigável; varredura em `src/` confirma ausência de logging de tokens, senhas ou `PROTECTED_USER_UID`. |
| **8. CI, Dependências e Scripts** | Zero vulnerabilidades npm (`raiz`, `functions/`, `tests/emulator-tools/`), Node 22, Java 25 LTS e `.github/workflows/ci.yml` | **Resolvida por teste/validação** | `npm audit` e `npm audit --omit=dev` com `0` vulnerabilidades nos três pacotes; `npm ci` validado nos três diretórios; workflow GitHub Actions alinhado com Node 22, Temurin 25, `release:preflight -- --mode=test/--mode=emulator` e Playwright E2E. |
| **8. CI, Dependências e Scripts** | Execução remota do GitHub Actions e variáveis/secrets do ambiente de hospedagem (Vercel / Firebase) | **Dependente de configuração externa** | Execução remota no GitHub e configuração das env vars no provedor ocorrem apenas fora do workspace local no momento do push/deploy. |

---

## 3. Correções Aplicadas na Fase D31

1. **`src/pages/CareersPage/index.tsx`**
   - Substituído `auth.currentUser?.uid === import.meta.env.VITE_SPECIAL_USER_ID` por guarda explícita exigindo `Boolean(currentUserId && specialUserId && currentUserId === specialUserId)`, evitando falso positivo quando ambos estão `undefined` ou vazios.
2. **`scripts/verify-firestore-rules.mjs`**
   - Extraído `buildRulesCheckFirebaseConfig` usando caminhos POSIX relativos ao `rootDir`.
   - Em `--emulator`: remoção automática de UTF-8 BOM (`\uFEFF`) em `.test-tools/rules-check/staged.rules`, arquivo temporário `firebase.rules-check.tmp` no `rootDir` (exigência do Firebase CLI `projectDir`), uso de `resolveJava21Env` (Java 25 LTS portátil no Windows ou `JAVA_HOME`/`PATH` no Linux), remoção de variáveis ambiente conflituosas, build prévio de `functions/`, credencial efêmera `dummy.json` e `network-guard.cjs`, com limpeza em `finally`.
3. **`scripts/release-preflight.mjs`**
   - Ampliação da verificação `no-vite-football-token` e `dist-no-secret-leak` para detectar também `VITE_CLOUDINARY_API_SECRET`, `CLOUDINARY_API_SECRET` e `BEGIN PRIVATE KEY`.
4. **Testes adicionados na D31**
   - `src/test/productionSecurityClosureD31.test.tsx`: regressão da guarda `isSpecialUser` em `CareersPage`.
   - `src/test/productionSecurityScriptsD31.test.ts`: validação de `buildRulesCheckFirebaseConfig` e endurecimento do `evaluateReleasePreflight`.

---

## 4. Checklist Objetivo para Liberação de Produção (Ações Externas do Mantenedor)

Antes de criar commit e executar deploy:

1. **Exportar regras reais do Firestore:** obter no Firebase Console do projeto `career-mode-tracker-30015` o ruleset publicado, salvar em `firestore.rules`, declarar `"firestore": { "rules": "firestore.rules" }` em `firebase.json` e validar com `npm run rules:verify -- --rules=firestore.rules --emulator`.
2. **Provisionar secrets e parâmetros das Cloud Functions:**
   - Rotacionar e registrar o token no Secret Manager: `firebase functions:secrets:set FOOTBALL_DATA_API_TOKEN`.
   - Definir `SHARED_CATALOG_UID` em `functions/.env.<projectId>` (gitignored) ou variáveis de ambiente de deploy.
3. **Configurar variáveis públicas de build de produção e App Check:**
   - Garantir `VITE_USE_FIREBASE_EMULATOR="false"` e todas as chaves `VITE_FIREBASE_*` + `VITE_FIREBASE_APPCHECK_SITE_KEY` no provedor de build/hosting (ex.: Vercel), com provedor reCAPTCHA v3 habilitado no Firebase Console.
   - Após confirmar cliente + Console ativos, avaliar habilitar `enforceAppCheck: true` nas callables de `functions/src/index.ts`.
4. **Executar validação final de release antes do deploy:**
   - `PREFLIGHT_FOOTBALL_DATA_SECRET_READY=true npm run release:preflight -- --mode=production` (exige código de saída `0`).
