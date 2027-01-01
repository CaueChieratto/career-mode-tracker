# Remediação das Vulnerabilidades D36 no Upload de Imagens — Fase D37

**Branch / HEAD:** `main` @ `d0614fc`  
**Escopo:** Fechamento de todas as vulnerabilidades internas identificadas na auditoria independente D36 (`F-02`, `F-03`, `F-05`, `F-06`, `F-07`, `F-08`), preservação explícita do bloqueio de produção para `F-01` (`firestore.rules`) e `F-04` (credenciais/serviços externos), com bateria adversarial de 33 cenários, integração no Firebase Emulator e documentação técnica.

---

## 1. Mapeamento dos Achados D36 (F-01 a F-08)

| ID | Severidade D36 | Causa Raiz | Correção Implementada na D37 | Situação Pós-D37 |
| :-: | :-: | :--- | :--- | :--- |
| **F-01** | **CRÍTICO** *(Bloqueador Externo)* | `firestore.rules` reais ausentes em `firebase.json`, permitindo gravação direta via REST/SDK | Mantido bloqueio obrigatório em `release-preflight.mjs --mode=production`; nenhuma regra inventada ou promovida de `firestore.test.rules` | **BLOQUEADOR EXTERNO PENDENTE** |
| **F-02** | **ALTO** | `ENABLE_APP_CHECK_ENFORCEMENT` opt-in e não exigido pelo `release-preflight` de produção | Preflight `--mode=production` agora bloqueia se `ENABLE_APP_CHECK_ENFORCEMENT !== "true"`, se houver divergência com `functions/.env.<projectId>` ou falha na inspeção real de runtime de `functions/lib/index.js` nas 5 callables | **CORRIGIDO NO REPOSITÓRIO** *(requer provisionamento externo Console + `VITE_FIREBASE_APPCHECK_SITE_KEY` + `ENABLE_APP_CHECK_ENFORCEMENT="true"`)* |
| **F-03** | **ALTO** | `detectImageFormatFromBuffer` checava apenas cabeçalho/512 B sem limites JPEG/WEBP ou reencode | Substituído por decodificação real com `sharp` (`validateAndNormalizeImageBuffer`), limites `4096x4096` e `16.777.216` pixels para todos os formatos, varredura de trailers/políglotas em todo o `Buffer` e reencode limpo sem metadados | **CORRIGIDO** *(validação externa real com conta Cloudinary permanece dependente de `F-04`)* |
| **F-04** | **ALTO** *(Não Verificado / Externo)* | Secrets/env vars externos ausentes e API HTTP real da Cloudinary não verificada em produção | Preflight bloqueia se secrets, `CLOUDINARY_*` ou `VITE_CLOUDINARY_CLOUD_NAME` estiverem ausentes/desalinhados | **BLOQUEADOR EXTERNO PENDENTE** |
| **F-05** | **MODERADO** | `.replace(/\s+/g, "")` executado antes da checagem de tamanho bruto; `verifyCareerOwnership` e decode antes do rate limit; `inFlight` sem lease ID | `decodeAndValidateImageBase64` valida tamanho bruto e rejeita whitespace ANTES de regex/Buffer; `rateLimiter.acquire` agora executa ANTES de `verifyCareerOwnership` e decode; cada slot usa `leaseId` único em `activeLeases` | **CORRIGIDO** |
| **F-06** | **MODERADO** | `expiresAtMs` salvo como `number`, incompatível com Firestore TTL nativo (`Timestamp`) | Campo `expiresAt` gravado com `Timestamp.fromMillis(...)`; expiração lógica de leases (`45s`) e janelas (`60s`) não depende de TTL em background | **CORRIGIDO NO CÓDIGO** *(TTL automático em background no banco só ocorre se política for configurada no Console GCP sobre `expiresAt`)* |
| **F-07** | **MODERADO** | `OWNED_CLOUDINARY_BADGE_PATH_RE` aceitava qualquer `cloudName`; `isNewUpload: false` aceitava `http://` e qualquer host HTTPS; consumidores omitiam `purpose`/`careerId` | `EditCareerModal` envia `{ purpose: "careerBadge", careerId }`; `EditTeamsService` envia `{ purpose: "editTeamsBadge", careerId }`; `CloudinaryService` proíbe omissão silenciosa para `clubBadge`; `validateBadgePersistenceUrl` exige `cloudName` configurado, `allowedPurposes` por pasta, bloqueia `http://` e restringe `isNewUpload: false` a hosts HTTPS confiáveis | **CORRIGIDO** |
| **F-08** | **BAIXO** | Cópia extra em `new Uint8Array(buffer)`; validação frouxa de extensão na resposta upstream; arquivos órfãos sem compensação | Removida cópia `new Uint8Array(buffer)` antes do `Blob`; `validateCloudinaryUpstreamResponse` exige `cloudName`, HTTPS e extensão final exata; `unique_filename: "false"` alinhado com `public_id` determinístico; adicionada callable `cleanupFailedBadgeUpload` e compensação não mascaradora nos consumidores | **CORRIGIDO** *(cenários de fechamento abrupto de aba antes da compensação continuam sujeitos a reconciliação offline futura)* |

---

## 2. Arquitetura de Validação, Transporte e Memória (D37.1, D37.2, D37.7)

### Três Camadas de Limite
1. **Bytes Decodificados (`CLOUDINARY_MAX_IMAGE_SIZE_BYTES`):** `5 MiB` (`5.242.880` bytes), medidos diretamente no servidor antes e depois do reencode `sharp`.
2. **Base64 Estrito (`CLOUDINARY_MAX_BASE64_CHARS`):** `Math.ceil(5.242.880 / 3) * 4 = 6.990.508` caracteres (`~6,67 MiB`). Strings maiores ou contendo qualquer caractere de whitespace são rejeitadas **em O(1) antes de qualquer `.replace()` ou `Buffer.from()`**.
3. **Transporte HTTP Callable (GCF Gen1):** limite da plataforma de `10 MB` (`~3,3 MiB` de margem sobre `6.990.630` bytes de JSON típico no pior caso válido). Emulador local aceita até `32mb`. O limite gerenciado de `10 MB` em produção permanece não verificável sem deploy real.

### Fluxo de Memória e Estimativa no Pior Cenário (`512MB`, `timeoutSeconds: 30`, `maxInstances: 10`)
`sharp.cache(false)` desativa retenção entre chamadas em instâncias quentes. O fluxo atual descarta `rawBuffer = null` imediatamente após `validateAndNormalizeImageBuffer` gerar `cleanBuffer`, passa `cleanBuffer` diretamente ao `Blob` sem clonar via `new Uint8Array(buffer)`, e processa 1 requisição simultânea por instância Gen1 (`concurrency = 1`).  
- **Estimativa por requisição de `5 MiB`:** runtime Node/Admin/libvips (`~130–190 MB`) + JSON string (`~6,7 MB`) + `rawBuffer` (`5 MB`, liberado pós-reencode) + janela de pixels decodificados `sharp` (limitada no máximo a `4096x4096x4 = 67 MB` descomprimido; imagens maiores falham antes da alocação completa) + `cleanBuffer` (`<= 5 MB`) + `Blob`/`FormData` (`~5–10 MB`) ≈ **`~215–285 MB`**, dentro do teto de `512 MB`.  
- **Múltiplos usuários / concorrência:** `maxInstances: 10` e limite por usuário de `2` simultâneas garantem isolamento por UID; entretanto, `10` usuários legítimos enviando payloads próximos de `5 MiB` com latência upstream próxima de `20s` ainda saturam o teto global de `10` instâncias (mantido sem aumento até observação em telemetria de produção).

---

## 3. Ordem de Execução, Rate Limiting e Matriz de Finalidades (D37.3, D37.4)

### Ordem no Handler `uploadBadgeImage` (`functions/src/cloudinaryUpload.ts`)
1. Autenticação (`context.auth?.uid` → `unauthenticated`).
2. Validação estrutural de chaves permitidas, `purpose`, coerência prévia de `careerId`, e checagem O(1) de tamanho máximo de `imageBase64` (`<= 6.990.508` chars) + config Cloudinary.
3. **Aquisição transacional do rate limit distribuído (`rateLimiter.acquire(uid, nowMs)` → `leaseId`)** sobre `_rateLimits/cloudinaryUpload/users/{safeUid}` (**fail-closed**: falha do Firestore aborta com `unavailable` antes de ler carreiras ou decodificar imagem).
4. Bloco `try / finally`:
   - `verifyCareerOwnership` para `careerBadge`, `teamBadge` e `editTeamsBadge` (`permission-denied` libera o `leaseId`).
   - `decodeAndValidateImageBase64` + `validateAndNormalizeImageBuffer` (`sharp` reencode sem metadados) + coerência MIME/extensão.
   - Upload multipart server-to-server à Cloudinary (`20s` timeout) + `validateCloudinaryUpstreamResponse`.
   - `finally`: `rateLimiter.release(uid, leaseId, now())` remove **apenas o próprio `leaseId`** de `activeLeases`. Leases órfãos expiram deterministicamente após `45s` dentro das próprias transações (`pruneActiveLeases`), sem depender de TTL em background.

### Matriz Finalidade × Contexto × Autorização × Pasta × Persistência

| Consumidor | `purpose` | `careerId` | Autorização Backend | Pasta na Cloudinary | Validação na Persistência |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `EditCareerModal` (`useCareerModalActions` → `ServiceCareer.editCareer`) | `careerBadge` | `selectedCareer.id` (obrigatório) | Dono em `users/{uid}/careers/{careerId}` | `cmt/users/{uid}/careers/` | `allowedPurposes: ["careerBadge"]` |
| `AddBadgeClub` (`useAddBadge` → `CareerBadgeService.updateTeamBadge`) | `teamBadge` | `careerId` (obrigatório) | Dono em `users/{uid}/careers/{careerId}` | `cmt/users/{uid}/teams/` | `allowedPurposes: ["teamBadge"]` |
| `EditTeams` (`EditTeamsService.processTeamAction`) | `editTeamsBadge` | `matchingCareerIds[0]` (obrigatório) | Dono em `users/{uid}/careers/{careerId}` | `cmt/users/{uid}/edit-teams/` | `allowedPurposes: ["editTeamsBadge"]` |
| Chamadores genéricos sem vínculo de carreira *(nenhum fluxo UI atual usa sem carreira)* | `clubBadge` | **Proibido** (`invalid-argument` se informado) | UID autenticado + rate limit | `cmt/users/{uid}/badges/` | Bloqueado nos fluxos de carreira/equipe (`allowedPurposes`) |

---

## 4. Compensação de Órfãos (`cleanupFailedBadgeUpload`, D37.8) e Limitações

- **Estratégia implementada:** quando `CloudinaryService.uploadImage` conclui mas `CareerBadgeService`, `SaveEditClub`/`ServiceCareer.editCareer` ou `EditTeamsService` falham ao gravar no Firestore, o bloco `catch` aciona `CloudinaryService.cleanupFailedUploadByUrl(url)` → callable `cleanupFailedBadgeUpload({ publicId })`.
- **Salvaguardas contra exclusão destrutiva:**
  1. Aceita **exclusivamente** `publicId` no padrão `^cmt/users/{safeUid}/(?:badges|careers|teams|edit-teams)/badge_[a-zA-Z0-9_-]{4,128}$` do próprio usuário autenticado (`permission-denied` para URLs legadas, terceiros ou outros padrões).
  2. Consulta `users/{uid}/careers` via Admin SDK antes de acionar `/image/destroy`: se o `publicId` estiver referenciado em `teamBadge` ou `clubData[].teams[].badge`, **recusa a exclusão** (`failed-precondition`).
  3. Falhas na compensação são registradas em `console.warn` sem mascarar o erro original do Firestore.
- **Risco residual:** caso o navegador perca conectividade ou seja fechado após o upload Cloudinary e antes da compensação (ou a própria chamada de limpeza falhe), o arquivo permanece órfão até eventual rotina agendada de reconciliação em lote (`users/*/careers` vs ativos `cmt/users/*/badge_*`).

---

## 5. Bloqueador `firestore.rules` (F-01), App Check e Dependências Externas

- **Situação de F-01 (`firestore.rules`):** **PERMANECE BLOQUEADOR CRÍTICO EXTERNO.** As regras reais de produção ainda não foram exportadas do Firebase Console (`career-mode-tracker-30015`). Embora `assertValidBadgePersistenceUrl` proteja os serviços de aplicação no cliente, gravações diretas via Firestore REST API / SDK usando credenciais de usuário autenticado só ficarão bloqueadas no servidor quando `firestore.rules` reais incorporarem restrição equivalente de esquema/URL. `tests/integration/firestore.test.rules` NÃO foi alterada nem promovida para produção.
- **Situação real do App Check:**
  - Código das 5 callables lê `process.env.ENABLE_APP_CHECK_ENFORCEMENT === "true"`.
  - No Emulator e em dev/test, permanece desativado para permitir testes automatizados sem reCAPTCHA v3 real.
  - Em `scripts/release-preflight.mjs --mode=production`, a publicação agora é **bloqueada** (`prod-appcheck-enforcement`) caso `ENABLE_APP_CHECK_ENFORCEMENT !== "true"`, caso haja divergência com `functions/.env.<projectId>`, ou caso o runtime compilado em `functions/lib/index.js` não rejeite chamadas sem App Check com `401 Unauthenticated`.

### Checklist Obrigatório para Produção
1. Exportar `firestore.rules` reais do Console Firebase, adicionar validação de URL de escudos para `careers` e aprovar `npm run rules:verify -- --rules=firestore.rules --emulator`.
2. Provisionar Secrets no Secret Manager: `FOOTBALL_DATA_API_TOKEN` e `CLOUDINARY_API_SECRET`.
3. Criar `functions/.env.<projectId>` com `SHARED_CATALOG_UID`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` e `ENABLE_APP_CHECK_ENFORCEMENT="true"`.
4. Provisionar variáveis de produção no Hosting/Vite (`VITE_FIREBASE_*`, `VITE_FIREBASE_APPCHECK_SITE_KEY`, `VITE_CLOUDINARY_CLOUD_NAME` igual ao backend, `VITE_USE_FIREBASE_EMULATOR="false"`, sem `VITE_CLOUDINARY_UPLOAD_PRESET`).
5. Executar `npm run build` com env de produção e aprovar `npm run release:preflight -- --mode=production` com saída `0`.
6. Desativar presets unsigned antigos no painel Cloudinary, configurar política TTL opcional em `_rateLimits/**/expiresAt` no Console Firestore e validar upload + compensação E2E contra conta Cloudinary de staging/produção (**NÃO VERIFICADO** até o provisionamento externo).

---

## 6. Arquivos Criados/Modificados e Dependências Adicionadas

- **Dependência adicionada em `functions/`:** `sharp@^0.35.6` (`functions/package.json`, `functions/package-lock.json` — `0` vulnerabilidades em `npm audit` e `npm audit --omit=dev`).
- **Backend (`functions/`):** [functions/src/cloudinaryUpload.ts](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/functions/src/cloudinaryUpload.ts), [functions/src/index.ts](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/functions/src/index.ts).
- **Frontend (`src/`):** [authAndMediaValidators.ts](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/common/validators/authAndMediaValidators.ts), [CloudinaryService/index.ts](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/common/services/CloudinaryService/index.ts), [useAddBadge/index.ts](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/ui/modals/AddBadgeClub/hooks/useAddBadge/index.ts), [CareerBadgeService/index.ts](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/ui/modals/AddBadgeClub/services/CareerBadgeService/index.ts), [useCareerModalActions/index.ts](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/ui/modals/EditCareerModal/hooks/useCareerModalActions/index.ts), [ServiceCareer/index.ts](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/common/services/ServiceCareer/index.ts), [EditTeamsService/index.ts](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/ui/modals/EditTeams/services/EditTeamsService/index.ts).
- **Preflight (`scripts/`):** [release-preflight.mjs](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/scripts/release-preflight.mjs).
- **Testes (`src/test/` e `tests/integration/`):** [securityRemediationD37.test.ts](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/test/securityRemediationD37.test.ts) (novo — 33 cenários em 9 grupos), [securityRemediationD35.test.ts](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/test/securityRemediationD35.test.ts), [securityRemediationD33.test.ts](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/test/securityRemediationD33.test.ts), [cloudinaryServiceD33.test.tsx](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/test/cloudinaryServiceD33.test.tsx), [clubBadgesAndCareerModal.test.tsx](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/test/clubBadgesAndCareerModal.test.tsx), [cloudinary-upload.test.ts](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/tests/integration/cloudinary-upload.test.ts).
- **Documentação (`docs/`):** [CLOUD_FUNCTIONS.md](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/docs/CLOUD_FUNCTIONS.md), [SECURITY_REMEDIATION_D37.md](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/docs/SECURITY_REMEDIATION_D37.md).

---

## 7. Validações Executadas (Pós-Edição Final)

| Verificação | Comando | Resultado Observado |
| :--- | :--- | :--- |
| Build Cloud Functions | `npm --prefix functions run build` | Código `0` (aprovado) |
| Typecheck App | `npm run typecheck` (`tsc -b`) | Código `0` (aprovado) |
| Typecheck Testes | `npm run typecheck:tests` (`tsc -p tsconfig.test.json --noEmit`) | Código `0` (aprovado) |
| Lint | `npm run lint` (`eslint .`) | Código `0` (`0` erros, `8` warnings preexistentes) |
| Build Produção | `npm run build` (`tsc -b && vite build`) | Código `0` (`1.532` módulos) |
| Auditoria npm | `npm audit --omit=dev`, `npm --prefix functions audit`, `npm --prefix functions audit --omit=dev` | Código `0` (`found 0 vulnerabilities` nos 3 comandos) |
| Preflight (`emulator`) | `npm run release:preflight -- --mode=emulator` | Código `0` (**APROVADO**; warning esperado de `firestore.rules` ausente) |
| Preflight (`production`) | `npm run release:preflight -- --mode=production` | Código `1` (**REPROVADO — 8 bloqueios externos esperados**, incluindo `firestore-rules-production`, `prod-appcheck-enforcement` e `prod-cloudinary-frontend`) |
| Testes Direcionados Segurança/Upload/Validadores | `npx vitest run` (`12` arquivos incluindo `securityRemediationD37.test.ts`) | Código `0` (`12/12` arquivos, `103/103` testes aprovados em `19,20s`) |
| Suíte Unitária Completa | `npm run test:run` | Código `0` (`214/214` arquivos, `1.898/1.898` testes aprovados em `267,74s`) |
| Suíte de Integração Completa (Emulators) | `npm run test:integration` | Código `0` (`34/34` arquivos, `269/269` testes aprovados em `218,98s`) |
