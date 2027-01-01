# Remediação Definitiva de Upload Cloudinary e Fechamento D34 — Fase D35

**Branch / HEAD:** `main` @ `d0614fc`  
**Escopo:** Substituição integral do fluxo de assinatura entregue ao navegador por proxy server-to-server autenticado (`uploadBadgeImage`) com medição real de bytes e validação binária no backend, rate limiting distribuído por transação Firestore, integridade de URLs persistidas e correção dos achados residuais da auditoria D34.

---

## 1. Evolução Arquitetural do Upload (D17 → D33 → D35)

| Aspecto | D17–D32 (Anterior) | D33 (Assinatura no Navegador) | D35 (Proxy Autenticado no Backend) |
| :--- | :--- | :--- | :--- |
| Transporte do arquivo | Browser → Cloudinary (`upload_preset` unsigned) | Browser → Cloudinary (assinatura SHA-1 por JSON) | Browser → Cloud Function `uploadBadgeImage` → Cloudinary server-to-server |
| Medição do limite `5 MB` | Apenas `file.size` no navegador | Apenas `fileSizeBytes` declarado pelo cliente em JSON | **Buffer binário real medido no servidor** (`Buffer.byteLength`, com bloqueio prévio no tamanho base64 e no Buffer) |
| Magic bytes / conteúdo | Navegador apenas | Navegador apenas | **Navegador + servidor (`detectImageFormatFromBuffer`)** rejeitando SVG, HTML, MZ/ELF/PK, falsos PNG/JPEG/WEBP |
| Assinatura / credenciais | `cloud_name` + preset público | `apiKey` + `signature` enviados ao cliente (validade real 1h na Cloudinary) | **100% restritos ao servidor** (`defineSecret("CLOUDINARY_API_SECRET")`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`) |
| Rate limiting | Inexistente | Memória local por instância (`maxInstances: 10`) | **Transação Firestore distribuída** em `_rateLimits/cloudinaryUpload/users/{uid}` (10 req/min e máx. 2 simultâneas, **fail-closed**) |

### Justificativa da Escolha Arquitetural (`uploadBadgeImage` via Callable `onCall`)
- **Compatibilidade com limites da plataforma:** Firebase Cloud Functions Gen1 possui limite de payload HTTP de `10 MB`. Uma imagem de até `5 MB` (`5.242.880` bytes) codificada em Base64 resulta em no máximo `6.990.508` caracteres (~`6,67 MB`), operando com margem segura abaixo dos `10 MB` e sem risco de esgotamento de memória em instância `512MB`.
- **Proteção de entrada:** `decodeAndValidateImageBase64` rejeita previamente strings acima de `6.990.508` caracteres antes de alocar `Buffer` e confirma exatamente `1 <= buffer.length <= 5.242.880` antes de inspecionar magic bytes ou contatar a Cloudinary.
- **Autenticação, App Check e Emulator nativos:** `https.onCall` integra nativamente `context.auth`, suporte futuro via `ENABLE_APP_CHECK_ENFORCEMENT="true"` e o Functions Emulator em `127.0.0.1:5002`.

---

## 2. Fluxo Completo de Upload, Autorização e Rate Limiting

1. **Cliente (`CloudinaryService.uploadImage`):**
   - Valida no navegador `validateImageFile` (MIME, extensão, `0 < size <= 5 MB`) e `validateImageFileContent` (magic bytes), exigindo `auth.currentUser`.
   - Converte os bytes em Base64 em blocos (`chunked`) e chama `uploadBadgeImage` enviando apenas `{ imageBase64, purpose, careerId?, claimedMimeType, claimedExtension }`.
2. **Backend (`functions/src/cloudinaryUpload.ts` → `handleUploadBadgeImageRequest`):**
   - Exige `context.auth?.uid` (`unauthenticated` caso contrário).
   - Rejeita qualquer chave não autorizada (como `folder`, `public_id`, `overwrite`, `fileSizeBytes`, `allowed_formats`).
   - Quando `purpose` é `careerBadge` ou `teamBadge`, exige `careerId` válido e confirma existência/propriedade sob `users/{uid}/careers/{careerId}` via Admin SDK (`permission-denied` caso não pertença ao usuário).
   - Decodifica Base64 e valida **bytes reais** `1 .. 5.242.880` e **estrutura binária real** (`PNG` + chunk `IHDR`, `JPEG` SOI+marcador, `WEBP` `RIFF....WEBP`), bloqueando SVG/XML/HTML/script e executáveis (`MZ`, `ELF`, `#!`, `PK`). Rejeita também se `claimedMimeType` ou `claimedExtension` não corresponderem ao formato real detectado nos bytes.
   - **Rate limiter distribuído (`createFirestoreDistributedRateLimiter`):** executa `runTransaction` em `_rateLimits/cloudinaryUpload/users/{uid}` (coleção administrativa inacessível aos clientes pelas Firestore Rules):
     - Máximo por janela: `10` envios / `60s`.
     - Máximo simultâneo (`inFlight`): `2` envios concorrentes por UID (com TTL de recuperação automática `45s` para locks órfãos e `expiresAtMs` de `24h` por registro).
     - Em `finally`, decrementa `inFlight` com segurança.
     - Se o mecanismo de rate limiting falhar (Firestore indisponível), aborta com `unavailable` (**fail-closed** — nunca libera uploads ilimitados).
   - **Upload server-to-server assinado:** define exclusivamente no servidor `folder` (`cmt/users/{uid}/careers | teams | badges`), `public_id` (`badge_<uuid>`), `overwrite: "false"`, `unique_filename: "true"`, `allowed_formats: "png,jpg,jpeg,webp"`, assina com SHA-1 (`signCloudinaryParams`) e executa `POST` com timeout de `20s`.
   - **Validação estrita da resposta Cloudinary (`validateCloudinaryUpstreamResponse`):** verifica `https://`, host `res.cloudinary.com`, prefixo `/{cloudName}/image/upload/`, `resource_type === "image"`, `format` coerente, `bytes <= 5 MB` e `public_id === expectedFullPublicId` antes de retornar `{ secureUrl, publicId, format, bytes }`.
   - O fluxo anterior de assinatura entregue ao cliente (`createCloudinaryUploadSignature`) foi **completamente removido**.

---

## 3. Integridade das Gravações no Firestore e Compatibilidade Histórica

- Adicionado `validateBadgePersistenceUrl` / `assertValidBadgePersistenceUrl` em `src/common/validators/authAndMediaValidators.ts`:
  - Bloqueia sempre `javascript:`, `data:`, `vbscript:`, caracteres de controle, `//` e credenciais embutidas na URL.
  - Para **novos envios** (`isNewUpload: true` em `CloudinaryService.uploadImage`, `CareerBadgeService.updateTeamBadge`, `ServiceCareer.editCareer` quando `fileDataUrl` é informado, e `EditTeamsService.processTeamAction` com `team.file`), exige URL HTTPS `res.cloudinary.com` sob `/cmt/users/{uid}/(badges|careers|teams)/badge_<id>`.
  - Para **dados históricos** (`isNewUpload: false` em `ServiceCareer.saveCareer` ou edição apenas de nome sem novo arquivo em `EditTeamsService`), preserva compatibilidade com `https://crests.football-data.org/...`, URLs Cloudinary legadas e caminhos locais relativos.
- **Dependência explícita das Firestore Rules:** a validação no cliente protege os serviços da aplicação; a recusa contra gravações diretas via API REST do Firestore usando token de usuário autenticado continua exigindo que as regras reais publicadas em produção (`firestore.rules`, ainda não exportadas no repositório) incorporem validação equivalente no documento de destino.

---

## 4. Correções dos Achados Adicionais D34

- **4.1 `scripts/verify-firestore-rules.mjs`:** exige agora o escopo raiz obrigatório `match /databases/{database}/documents` (`isInsideDatabasesDocumentsRoot` e `extractUsersUidParamFromMatchPaths`), rejeitando regras fora desse bloco mesmo estaticamente, mantendo comportamento fail-closed (`valid: false, conclusive: false`).
- **4.2 `scripts/release-preflight.mjs`:** atualizado para verificar `uploadBadgeImage` (substituindo `createCloudinaryUploadSignature`) e ampliar `forbiddenEmulatorTokens` no scanner de `dist/assets/*.js` para portas/hosts loopback (`127.0.0.1:8089`, `127.0.0.1:9098`, `127.0.0.1:5002`, `localhost:*`, `connect*Emulator`), sem gerar falsos positivos no código legítimo de `emulatorGuard.ts`.
- **4.3 Observabilidade (`ErrorBoundary` + `GlobalErrorHandler`):** `ErrorBoundary.componentDidCatch` agora reporta erros deduplicados ao `observabilityReporter` via `reportObservabilityError({ source: "react.error_boundary", errorName, area })`, sem enviar mensagens brutas/tokens/PII e tolerante a falhas no reporter.
- **4.4 App Check:** as 4 callables (`getSharedClubCatalog`, `getFootballDataTeamsCatalog`, `deleteCareerRecursive`, `uploadBadgeImage`) agora utilizam `enforceAppCheck: process.env.ENABLE_APP_CHECK_ENFORCEMENT === "true"`, permitindo ativação gradual segura somente após o provisionamento externo de `VITE_FIREBASE_APPCHECK_SITE_KEY` + Firebase Console.

---

## 5. Configurações Externas e Limitações Ainda Existentes

- **Configurações externas pendentes antes de produção:**
  1. Exportar `firestore.rules` reais do Firebase Console (`career-mode-tracker-30015`), declarar em `firebase.json` e validar com `npm run rules:verify -- --rules=firestore.rules --emulator`.
  2. Provisionar secrets no Secret Manager: `FOOTBALL_DATA_API_TOKEN` e `CLOUDINARY_API_SECRET`.
  3. Definir em `functions/.env.<projectId>`: `SHARED_CATALOG_UID`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` e, após configurar App Check no Console + cliente (`VITE_FIREBASE_APPCHECK_SITE_KEY`), habilitar `ENABLE_APP_CHECK_ENFORCEMENT="true"`.
  4. Configurar variáveis públicas de produção (`VITE_FIREBASE_*`, `VITE_USE_FIREBASE_EMULATOR="false"`, sem `VITE_CLOUDINARY_UPLOAD_PRESET` unsigned).
  5. Desativar/limpar presets unsigned antigos no painel Cloudinary e validar o envio HTTP real contra a conta Cloudinary de produção (comportamento real da API externa permanece classificado como **NÃO VERIFICADO** até a execução com credenciais reais).

---

## 6. Validações Executadas (Pós-Edição Final)

Todas as checagens abaixo foram executadas após a edição final de código e testes:

| Verificação | Comando | Resultado Observado |
| :--- | :--- | :--- |
| Typecheck (App) | `npm run typecheck` (`tsc -b`) | Código `0` (aprovado) |
| Typecheck (Testes) | `npm run typecheck:tests` (`tsc -p tsconfig.test.json --noEmit`) | Código `0` (aprovado) |
| Lint | `npm run lint` (`eslint .`) | Código `0` (0 erros; 8 warnings preexistentes) |
| Build Cloud Functions | `npm --prefix functions run build` | Código `0` (aprovado) |
| Build Produção Frontend | `npm run build` (`tsc -b && vite build`) | Código `0` (1.532 módulos; chunk `vendor-firebase` 767,64 kB) |
| Auditoria npm (6 escopos) | `npm audit` e `npm audit --omit=dev` na raiz, `functions/` e `tests/emulator-tools/` | Código `0` (`found 0 vulnerabilities` nos 6 comandos) |
| Preflight (`emulator`) | `npm run release:preflight -- --mode=emulator` | Código `0` (**APROVADO**; warning esperado de `firestore.rules` ausente) |
| Preflight (`production`) | `npm run release:preflight -- --mode=production` | Código `1` (**REPROVADO — 6 bloqueios externos esperados**: `firestore-rules-production`, `prod-frontend-env`, `prod-shared-catalog-uid`, `prod-secret-manager`, `prod-cloudinary-backend`, `dist-no-secret-leak`) |
| Suíte Direcionada Segurança Upload/D35 | `npx vitest run src/test/securityRemediationD35.test.ts src/test/securityRemediationD33.test.ts src/test/cloudinaryServiceD33.test.tsx src/test/clubBadgesAndCareerModal.test.tsx` | Código `0` (`4/4` arquivos, `45/45` testes aprovados) |
| Suíte Unitária Completa | `npm run test:run` | Código `0` (`213/213` arquivos, `1.888/1.888` testes aprovados em `261,29s`) |
| Suíte de Integração Completa (Emulators) | `npm run test:integration` | Código `0` (`34/34` arquivos, `269/269` testes aprovados em `222,68s`) |
| Suíte E2E Completa (Playwright + Emulators) | `npm run test:e2e` | Código `0` (`3/3` testes aprovados em `16,7s`) |

---

## 7. Arquivos Criados e Modificados na D35

- **Backend / Cloud Functions:**
  - `functions/src/cloudinaryUpload.ts` (proxy server-to-server `uploadBadgeImage`, validação binária e de payload, rate limiter distribuído Firestore com `runTransaction`, validação estrita de resposta HTTP da Cloudinary)
  - `functions/src/index.ts` (exportação `uploadBadgeImage` com `defineSecret("CLOUDINARY_API_SECRET")`, memória `512MB`, timeout `30s`, App Check via `ENABLE_APP_CHECK_ENFORCEMENT === "true"`)
- **Frontend / Serviços, Validadores e Observabilidade:**
  - `src/common/services/CloudinaryService/index.ts` (upload único via `uploadBadgeImage`, conversão chunked em Base64)
  - `src/common/validators/authAndMediaValidators.ts` (`validateBadgePersistenceUrl`, `assertValidBadgePersistenceUrl`)
  - `src/ui/modals/AddBadgeClub/hooks/useAddBadge/index.ts` (envio de `purpose: "teamBadge"` e `careerId`)
  - `src/ui/modals/AddBadgeClub/services/CareerBadgeService/index.ts` (validação de URL para novo envio)
  - `src/common/services/ServiceCareer/index.ts` (distinção `isNewUpload` entre novo arquivo vs legado)
  - `src/ui/modals/EditTeams/services/EditTeamsService/index.ts` (validação condicional a `hasNewUpload`)
  - `src/common/services/GlobalErrorHandler/index.ts` (`reportObservabilityError` com deduplicação separada)
  - `src/components/ErrorBoundary/index.tsx` (envio sanitizado de falhas capturadas para `reportObservabilityError`)
- **Scripts de Segurança / Preflight:**
  - `scripts/verify-firestore-rules.mjs` (exigência estrutural do escopo raiz `match /databases/{database}/documents`)
  - `scripts/release-preflight.mjs` (checagem de `uploadBadgeImage` e tokens/portas de loopback do Emulator no `dist/assets`)
- **Testes:**
  - `src/test/securityRemediationD35.test.ts` (22 cenários adversariais de upload/validação/rate-limit/rules + observabilidade `ErrorBoundary`)
  - `src/test/securityRemediationD33.test.ts`, `src/test/cloudinaryServiceD33.test.tsx`, `tests/integration/cloudinary-upload.test.ts` (atualizados para `uploadBadgeImage`, escopo raiz em rules e rate limiting distribuído no Firestore Emulator)
- **Documentação:**
  - `docs/CLOUD_FUNCTIONS.md`
  - `docs/SECURITY_REMEDIATION_D35.md`

---

**Estado Git ao final da D35:** branch `main` @ `d0614fc`, `223` entradas em `git status --short` (preservando integralmente as `219` entradas anteriores, sem `git reset`, `git clean`, `git stash`, commit, push ou deploy).
