# Operação e Segurança das Cloud Functions

## 1. Stack e Versões

- **Runtime:** Node.js `22` (`functions/package.json` → `"engines": { "node": "22" }`) e **Java 25 LTS** para emulação local/CI (`firebase-tools@16.0.1`, atualizado na Fase D30)
- **`firebase-admin`:** `^14.7.0` (APIs modulares `firebase-admin/app` e `firebase-admin/firestore`)
- **`firebase-functions`:** `^7.4.1` (contratos v1 preservados via `firebase-functions/v1` e Secrets via `firebase-functions/params`)
- **Migração D26 / D30:** `functions/` utiliza `firebase-admin@^14.7.0` + `firebase-functions@^7.4.1` (`0` vulnerabilidades e `0` usos de `functions.config()`); na D30, a emulação foi atualizada para `firebase-tools@16.0.1` + JRE portátil **Java 25 LTS** (`.test-tools/java/jre25`), zerando todas as vulnerabilidades também em `tests/emulator-tools/`.

## 2. Funções Exportadas (`us-central1`)

| Função | Timeout | Memória | `maxInstances` | Autorização |
| :--- | :--- | :--- | :--- | :--- |
| `getSharedClubCatalog` | `30s` | `256MB` | `10` | Qualquer usuário autenticado (`context.auth`) |
| `getFootballDataTeamsCatalog` | `30s` | `256MB` | `5` | Exclusivo para `context.auth.uid === SHARED_CATALOG_UID` |
| `deleteCareerRecursive` | `120s` | `512MB` | `10` | Exclusivo para o proprietário (`context.auth.uid`) |
| `uploadBadgeImage` | `30s` | `512MB` | `10` | Usuário autenticado (`context.auth`), rate limit distribuído com lease ID (`_rateLimits/cloudinaryUpload/users/{uid}`) antes de operações custosas, propriedade de carreira (`careerBadge`, `teamBadge`, `editTeamsBadge`), parsers estruturais estritos (PNG/JPEG/WEBP), `sharp({ animated: true })` (`pages <= 1`, reencode multipass garantido `<= 5 MiB`, `4096x4096`), registro de recibo (`_uploadReceipts/cloudinaryBadge/users/{safeUid}/items/{receiptId}`) em `pending_persistence` e validação estrita da resposta Cloudinary |
| `confirmBadgePersistence` | `30s` | `256MB` | `10` | Usuário autenticado (`context.auth`), coordenação anti-TOCTOU de recibo (`phase: "begin" | "commit"` com `persistenceToken`) impedindo limpeza concorrente durante persistência no Firestore |
| `cleanupFailedBadgeUpload` | `30s` | `256MB` | `10` | Usuário autenticado (`context.auth`), rate limit distribuído (`_rateLimits/cloudinaryCleanup/users/{uid}`, `15/min`, `2` simultâneos), validação estrita de `publicId` + `imageUrl`, coordenação via `_uploadReceipts` (lease/lock contra `persisting` e `cleaning_in_progress`), idempotência (`deleted` / `already_cleaned` / `not_found`) e varredura fail-closed de referências ativas em `career.teamBadge`, `clubData[].teams[].badge`, `clubData[].table[].badge`, `seasons/*/table/*.badge` e `careerGroups/*.careers[].teamBadge` |

## 3. Secrets e Variáveis de Ambiente

- **`FOOTBALL_DATA_API_TOKEN`** (Google Cloud Secret Manager via `defineSecret`):
  - **Emulator local:** configurar em `functions/.secret.local` (ignorado pelo Git via `.secret*`).
  - **Produção:** rotacionar o token antigo e gravar o novo com:
    `firebase functions:secrets:set FOOTBALL_DATA_API_TOKEN`
- **`CLOUDINARY_API_SECRET`** (Google Cloud Secret Manager via `defineSecret`):
  - **Emulator local (testes automatizados):** `tests/integration/run-emulators.mjs` define credenciais sintéticas apenas no processo de teste (`CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`).
  - **Produção:** configurar via:
    `firebase functions:secrets:set CLOUDINARY_API_SECRET`
  - **`CLOUDINARY_CLOUD_NAME` e `CLOUDINARY_API_KEY`:** configurar em `functions/.env.<projectId>` (gitignored) ou ambiente de deploy das Cloud Functions.
- **`SHARED_CATALOG_UID`** (`process.env.SHARED_CATALOG_UID`):
  - **Emulator local (testes automatizados):** `tests/integration/run-emulators.mjs` define `SHARED_CATALOG_UID="emulator-fixture-b"` apenas no processo de teste.
  - **Emulator manual:** definir em `functions/.env.local` (ignorado pelo Git).
  - **Produção:** definir em `functions/.env.<projectId>` antes do deploy (sem versionar UIDs reais no Git).

## 4. Ordem de Deploy e Pendências do Mantenedor

1. Exportar, auditar e versionar `firestore.rules` reais a partir do Firebase Console.
2. Rotacionar os segredos externos e configurá-los no Secret Manager:
   - `firebase functions:secrets:set FOOTBALL_DATA_API_TOKEN`
   - `firebase functions:secrets:set CLOUDINARY_API_SECRET`
3. Configurar `SHARED_CATALOG_UID`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` e `ENABLE_APP_CHECK_ENFORCEMENT="true"` obrigatoriamente em `functions/.env.<projectId>` (ou `functions/.env`); variáveis definidas apenas no shell não são enviadas pelo Firebase CLI e são rejeitadas pelo `release-preflight.mjs --mode=production`.
4. Publicar as Cloud Functions (`firebase deploy --only functions`) e as regras (`firebase deploy --only firestore:rules`) antes de publicar o frontend.
5. **App Check (`ENABLE_APP_CHECK_ENFORCEMENT`):** todas as 6 callables (`getSharedClubCatalog`, `getFootballDataTeamsCatalog`, `deleteCareerRecursive`, `uploadBadgeImage`, `confirmBadgePersistence`, `cleanupFailedBadgeUpload`) leem `enforceAppCheck: process.env.ENABLE_APP_CHECK_ENFORCEMENT === "true"`. Em produção, `scripts/release-preflight.mjs --mode=production` valida `.env.<projectId>`, confere `functions/lib/index.js` atualizado (incluindo exports e `mtime`) e bloqueia o deploy caso falte qualquer variável/arquivo obrigatório; permanece desativado apenas em dev/test/emulator até o provisionamento externo de `VITE_FIREBASE_APPCHECK_SITE_KEY` e reCAPTCHA v3 no Console.
6. **Destino Cloudinary no Frontend:** configurar `VITE_CLOUDINARY_CLOUD_NAME` alinhado a `CLOUDINARY_CLOUD_NAME` (exigido pelo `release-preflight.mjs --mode=production` para validação estrita em `validateBadgePersistenceUrl`).
