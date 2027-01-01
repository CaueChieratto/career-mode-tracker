# Remediação de Segurança e Proteção de Uploads — Fase D33

**Branch / HEAD:** `main` @ `d0614fc`  
**Escopo:** Resolução técnica dos achados apontados pela auditoria independente D32, migração do upload Cloudinary para fluxo assinado pelo backend (Cloud Functions + Secret Manager) e validação completa após as últimas alterações.

---

## 1. Achados D32 Corrigidos e Endurecidos

| Achado D32 | Solução Implementada | Arquivos Principais |
| :--- | :--- | :--- |
| Bypass de `sanitizeSafeBadgeUrl` no fallback `season.table` + brechas de controle/protocolo (`data:`, `java\tscript:`) | `sanitizeSafeBadgeUrl` exportado, reforçado contra caracteres de controle ASCII, `data:`, `javascript:`, `vbscript:`, `//` e credenciais em URL; aplicado em `careerData.teamBadge`, `season.teams` e `season.table` (inclusive fallback quando `existing.badge` está vazio). | `functions/src/sharedClubCatalog.ts` |
| Auditoria estática rasa por substrings globais e `process.exit` dentro de `try/finally` em `verify-firestore-rules.mjs` | Extração estrutural com rastreamento de blocos `match ... { ... }` e curingas (`{database}`, `{uid}`, `{rest=**}`); rejeição de `rules_version != '2'`, `\|\| true`, subcoleções permissivas em arquivo misto e helpers não comprováveis (`valid: false, conclusive: false`). Extraído `runRulesVerifyCli` eliminando `process.exit` dentro de `try/finally`. | `scripts/verify-firestore-rules.mjs` |
| Brechas no `release:preflight --mode=production` (`dist/assets` opcional, strings demo/emulator no bundle e Cloudinary) | `dist/assets` obrigatório em produção; varredura de segredos e strings de Emulator/demo no bundle; tree-shaking de `connect*Emulator` via `import.meta.env.VITE_USE_FIREBASE_EMULATOR === "true"` em `Firebase/index.ts`; validação de backend assinado Cloudinary (`CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `PREFLIGHT_CLOUDINARY_SECRET_READY`) e bloqueio de `VITE_CLOUDINARY_UPLOAD_PRESET` unsigned em produção. | `scripts/release-preflight.mjs`, `src/common/services/Firebase/index.ts` |
| Divergência de `.trim()` em `VITE_SPECIAL_USER_ID` | Criado helper fail-closed centralizado (`isSpecialUserUid` / `getNormalizedSpecialUserId`) rejeitando `undefined`, `""` e somente espaços. Aplicado em `CareersPage`, `ServiceClubBadges` e `useMatchActions`. | `src/common/services/Auth/specialUser.ts` |
| Upload Cloudinary 100% client-side com `upload_preset` unsigned público | Migrado para fluxo em duas etapas com assinatura temporária SHA-1 no backend (`createCloudinaryUploadSignature` + `defineSecret("CLOUDINARY_API_SECRET")`). | `functions/src/cloudinaryUpload.ts`, `functions/src/index.ts`, `src/common/services/CloudinaryService/index.ts` |
| Falha silenciosa de App Check em produção e ausência de gancho observável em `ErrorBoundary` / `GlobalErrorHandler` | Diagnóstico explícito no console em builds de produção sem `VITE_FIREBASE_APPCHECK_SITE_KEY`; remoção de `error.message` bruto do log em `ErrorBoundary` e exposição de hook opcional `setGlobalErrorReporter` em `GlobalErrorHandler` sem adicionar dependências externas. | `src/common/services/Firebase/index.ts`, `src/components/ErrorBoundary/index.tsx`, `src/common/services/GlobalErrorHandler/index.ts` |

---

## 2. Arquitetura do Upload Cloudinary (Antes vs Depois)

### Antes (D17–D32)
- O cliente lia `VITE_CLOUDINARY_CLOUD_NAME` e `VITE_CLOUDINARY_UPLOAD_PRESET` públicos do bundle e executava `POST` direto para `/v1_1/<cloud>/image/upload`.
- Embora MIME, extensão, tamanho (`5 MB`) e magic bytes fossem validados no navegador, qualquer script externo podia reutilizar o preset público contornando todas as checagens e a autenticação Firebase.

### Depois (D33 — Fluxo Autenticado e Assinado pelo Backend)
1. **Pré-validação no cliente (`CloudinaryService.uploadImage`):** executa `validateImageFile` (MIME, extensão, `0 < size <= 5 MB`) e `validateImageFileContent` (magic bytes reais `PNG`, `JPEG`, `WEBP`) antes de qualquer rede.
2. **Solicitação autenticada ao backend (`httpsCallable(..., "createCloudinaryUploadSignature")`):** envia apenas `{ purpose, fileSizeBytes, mimeType, fileExtension }`.
3. **Validação e assinatura no servidor (`functions/src/cloudinaryUpload.ts`):**
   - Exige `context.auth?.uid` (`unauthenticated` caso contrário).
   - Rejeita estritamente qualquer campo extra fora da allowlist (bloqueando tentativas de alterar `folder`, `public_id`, `overwrite`, `upload_preset`, `signature`, `timestamp`, `transformation` etc. com `invalid-argument`).
   - Valida `purpose` (`clubBadge | careerBadge | teamBadge`), `mimeType` (`image/png | image/jpeg | image/webp`), coerência de `fileExtension` (rejeitando `svg`/`html`) e tamanho (`1 .. 5.242.880` bytes).
   - Aplica throttling auxiliar por instância (`20` requisições / `60s` por UID, combinado a `maxInstances: 10`).
   - Define parâmetros imutáveis no servidor:
     - `allowed_formats: "png,jpg,jpeg,webp"` (aplicado diretamente nos servidores da Cloudinary ao verificar a assinatura)
     - `folder: "cmt/users/<uid>/badges"` (isolado por usuário)
     - `public_id: "badge_<uuid>"` (opaco, impedindo colisão/escolha de nome)
     - `overwrite: "false"` e `unique_filename: "true"`
     - `timestamp` (validade lógica client-side de `300s`; Cloudinary rejeita automaticamente timestamps com mais de `1h`).
   - Calcula a assinatura oficial SHA-1 usando `node:crypto` com `CLOUDINARY_API_SECRET` obtido via `defineSecret("CLOUDINARY_API_SECRET")` do Secret Manager, sem retornar ou registrar o secret.
4. **Envio direto assinado (`fetch`):** o cliente valida `expiresAt`, formato da assinatura (40 hex) e `uploadUrl`, envia `FormData` com `api_key`, `signature` e os parâmetros exatos assinados (sem `upload_preset`), valida resposta HTTP e `secure_url` HTTPS.
5. **Compatibilidade:** a assinatura pública `CloudinaryService.uploadImage(file, options?)` e as URLs HTTPS salvas no Firestore foram preservadas integralmente para `AddBadgeClub`, `EditCareerModal`, `EditTeams` e dados históricos.

---

## 3. Barreiras Efetivas vs Limitações Residuais Conhecidas

- **Garantido no servidor e na Cloudinary:** autenticação Firebase obrigatória para gerar assinatura, parâmetros travados criptograficamente por SHA-1, isolamento por `cmt/users/<uid>/badges`, `overwrite: "false"`, `public_id` aleatório e rejeição server-side na Cloudinary de formatos fora de `png,jpg,jpeg,webp` (incluindo `svg`/executáveis).
- **Limitação explícita da API REST da Cloudinary sobre limite de bytes:** a API de upload da Cloudinary e seus presets não suportam um parâmetro assinado `max_file_size`; o limite de `5 MB` é imposto hoje no navegador (`CloudinaryService` + `authAndMediaValidators`) **e** na emissão da assinatura (`createCloudinaryUploadSignature`), enquanto o limite duro no servidor da Cloudinary corresponde ao teto da conta (tipicamente `10 MB` para imagens no plano padrão). Caso seja necessário bloqueio criptográfico estrito em `5 MB` contra reuso abusivo de uma assinatura recém-emitida por um usuário autenticado, a evolução futura recomendada é proxy binário via Cloud Function.
- **App Check:** inicialização no cliente diferenciada de *enforcement* no backend (`enforceAppCheck: true` nas 4 callables `getSharedClubCatalog`, `getFootballDataTeamsCatalog`, `deleteCareerRecursive` e `createCloudinaryUploadSignature` permanece desabilitado no código até a criação externa de `VITE_FIREBASE_APPCHECK_SITE_KEY` e ativação no Firebase Console).

---

## 4. Configurações Externas Necessárias Antes do Deploy em Produção

1. **Firestore Security Rules:** exportar as regras reais do Firebase Console (`career-mode-tracker-30015`) para `firestore.rules`, declarar em `firebase.json` e validar com `npm run rules:verify -- --rules=firestore.rules --emulator`.
2. **Google Cloud Secret Manager:**
   - `firebase functions:secrets:set FOOTBALL_DATA_API_TOKEN`
   - `firebase functions:secrets:set CLOUDINARY_API_SECRET`
3. **Variáveis de ambiente das Cloud Functions (`functions/.env.<projectId>`):**
   - `SHARED_CATALOG_UID=<uid-real-da-conta-catalogo>`
   - `CLOUDINARY_CLOUD_NAME=<cloud-name-de-producao>`
   - `CLOUDINARY_API_KEY=<api-key-da-conta-cloudinary>`
4. **Painel Cloudinary:** verificar cotas/alertas da conta; como não se usa mais preset unsigned para o app, remover/desativar presets unsigned legados que não sejam necessários.
5. **Firebase Console & Build de Produção:** configurar `VITE_FIREBASE_*` + `VITE_FIREBASE_APPCHECK_SITE_KEY` (reCAPTCHA v3) e `VITE_USE_FIREBASE_EMULATOR="false"`, desativar `VITE_CLOUDINARY_UPLOAD_PRESET` e validar via `npm run release:preflight -- --mode=production` com `PREFLIGHT_FOOTBALL_DATA_SECRET_READY=true` e `PREFLIGHT_CLOUDINARY_SECRET_READY=true`. Após confirmar App Check ativo no cliente, habilitar `enforceAppCheck: true` nas 4 callables de `functions/src/index.ts`.
6. **Observabilidade:** `GlobalErrorHandler` já expõe `setGlobalErrorReporter(...)` para conectar futuramente um coletor centralizado (sem dependência adicionada nesta etapa).

---

## 5. Arquivos Criados e Modificados na D33

- **Criados:**
  - `functions/src/cloudinaryUpload.ts`
  - `src/common/services/Auth/specialUser.ts`
  - `src/test/securityRemediationD33.test.ts`
  - `src/test/cloudinaryServiceD33.test.tsx`
  - `tests/integration/cloudinary-upload.test.ts`
  - `docs/SECURITY_REMEDIATION_D33.md`
- **Modificados:**
  - `functions/src/sharedClubCatalog.ts`
  - `functions/src/index.ts`
  - `src/common/services/CloudinaryService/index.ts`
  - `src/common/services/Firebase/index.ts`
  - `src/common/services/ServiceClubBadges/index.ts`
  - `src/layout/SectionView/features/ClubTabs/AllMatchesTab/views/AddMatches/hooks/useMatchActions/index.ts`
  - `src/pages/CareersPage/index.tsx`
  - `src/components/ErrorBoundary/index.tsx`
  - `src/common/services/GlobalErrorHandler/index.ts`
  - `scripts/verify-firestore-rules.mjs`
  - `scripts/release-preflight.mjs`
  - `tests/integration/run-emulators.mjs`
  - `docs/CLOUD_FUNCTIONS.md`

---

## 6. Validações Executadas na D33 e Estado de Prontidão

Todas as verificações abaixo foram executadas integralmente após a última edição de código e testes:

| Validação | Resultado | Escopo / Evidência Direta |
| :--- | :--- | :--- |
| `npm audit` e `npm audit --omit=dev` (raiz, `functions/`, `tests/emulator-tools/`) | **Aprovado (`0`)** | `found 0 vulnerabilities` nos 3 escopos |
| `npm run typecheck` e `npm run typecheck:tests` | **Aprovado (`0`)** | `tsc -b` e `tsc -p tsconfig.test.json --noEmit` sem erros |
| `npm run lint` | **Aprovado (`0`)** | `0` erros, `8` warnings preexistentes |
| `npm run build` e `npm --prefix functions run build` | **Aprovado (`0`)** | Compilações frontend e Functions sem erros |
| Testes de segurança direcionados (`7` arquivos D33/D31/D27/D17/Catalog) | **Aprovado (`0`)** | **`7/7` arquivos, `36/36` testes aprovados** |
| `npm run test:run` (suíte unitária completa) | **Aprovado (`0`)** | **`212/212` arquivos, `1884/1884` testes aprovados** |
| `npm run test:integration` (Firebase Emulators) | **Aprovado (`0`)** | **`34/34` arquivos, `269/269` testes aprovados** (inclui `cloudinary-upload.test.ts` com `3/3`) |
| `npm run test:e2e` (Playwright + Emulators) | **Aprovado (`0`)** | **`3/3` testes aprovados** (`19.9s`) |
| `npm run release:preflight -- --mode=emulator` | **Aprovado (`0`)** | `[Release Preflight] APROVADO para modo "emulator"` |
| `npm run release:preflight -- --mode=production` | **Reprovado (`1` — esperado)** | Falhou fechado com **`5` bloqueadores externos** enquanto as configurações de produção estão pendentes |

*Nota sobre `npm ci`:* nenhuma dependência ou lockfile (`package.json`, `package-lock.json`, `functions/package.json`, `tests/emulator-tools/package.json`) foi alterada na D33.

- **Estado final do Git:** `main` @ `d0614fc`, `218` entradas no `git status --short` (`212` preservadas + `6` novos arquivos da D33).
- **Parecer de prontidão para produção:** **AINDA NÃO APROVADO PARA DEPLOY**, exclusivamente pelos bloqueadores externos de infraestrutura e segredos listados na seção 4 (`firestore.rules` reais, secrets `FOOTBALL_DATA_API_TOKEN` e `CLOUDINARY_API_SECRET` no Secret Manager, variáveis `SHARED_CATALOG_UID`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `VITE_FIREBASE_*` + `VITE_FIREBASE_APPCHECK_SITE_KEY` e ativação posterior de `enforceAppCheck: true`).

