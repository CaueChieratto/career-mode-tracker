# Auditoria Independente de Segurança Pós-D43 — Fase D44 (READ-ONLY)

**Data:** 2026-12-30  
**Branch / HEAD:** `main` @ `d0614fc`  
**Escopo:** Auditoria técnica independente, estritamente em modo leitura (`READ-ONLY`), das implementações e testes introduzidos na Fase D43 em resposta aos achados `D42-N1`, `D42-N2` e `D42-N3`.

---

## 1. Resumo Executivo

As implementações da Fase D43 avançaram substancialmente no fechamento das lacunas estruturais apontadas em [INDEPENDENT_SECURITY_AUDIT_D42.md](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/docs/INDEPENDENT_SECURITY_AUDIT_D42.md):

- **`D42-N1` (Reconciliação automática e semântica de falha):** Foi corrigida a semântica enganosa de erro em `handleUploadBadgeImageRequest` (distinguindo `"compensated"`, `"compensation_failed"` e `"unknown"`), adicionada a recuperação durável (`reconcilePendingBadgeUploads` e `reconcileOrphanBadgeReceiptsScheduled` com `maxInstances: 1`, `region("us-central1")` e `defineSecret`) com backoff exponencial (`30s..15min`) e limite de `5` tentativas, além da correção crítica `return await executeReceiptCleanupForPublicId(...)` em `handleCleanupFailedBadgeUploadRequest`. Entretanto, a auditoria identificou **1 defeito/risco moderado confirmado (`D44-N1`)**: `listRecoverableReceipts` utiliza janela fixa `.where("state", "in", recoverableStates).limit(limit * 2)` (`50` documentos) sem cursor (`startAfter`) nem filtro para recibos esgotados (`recoveryAttempts >= 5`, que permanecem no estado `"cleanup_failed"`), permitindo **starvation/sombreamento permanente** de novos órfãos recuperáveis caso um usuário acumule 50 recibos esgotados/em backoff ou os primeiros UIDs consumam o lote.
- **`D42-N2` (Aborto em perda de lease e heartbeat):** `withFirestoreRetry` passou a verificar `beforeAttempt` antes da tentativa inicial e antes das retentativas, abortando imediatamente ao detectar `PersistenceLeaseLostError`; `CloudinaryService` protege sessões fechadas com `tracked.closed` e propaga erros de commit; e os fluxos `CareerBadgeService`, `ServiceCareer` e `EditTeamsService` encerram o timer no `finally`. Permanece uma corrida de cancelamento rara se `begin` estiver em voo durante `stop`/`cleanup` e uma perda de token em `finally` de `commitBadgePersistenceByUrl` sob falha transitória de `commit` (**`D44-N2`**), além da limitação arquitetural intrínseca de que a guarda no cliente não torna atômica a escrita `updateDoc` já em voo no Firestore.
- **`D42-N3` (Manifesto SHA-256 e preflight `.env`):** `functions/lib/build-manifest.json` passou a validar hashes SHA-256 de `.ts`, `.js` e `.js.map`, bloqueando adulterações mesmo com `mtime` falsificado, `.js` órfãos e spoofing por comentários. Todavia, a auditoria e sonda em diretório temporário (`cmt-d44-probe.mjs`) comprovaram lacunas na classificação de chaves sensíveis em `functions/.env` para variantes como `ENCRYPTION_KEY`, `PASSPHRASE` e `PRIVATEKEY` (**`D44-N3`**), bem como na cobertura parcial de retorno `HttpsError` de `completeUpload` sem `details.compensationStatus` (**`D44-N4`**) e na possibilidade teórica de regenerar manualmente o manifesto sem recompilar com `tsc` (**`D44-N5`**).

---

## 2. Veredicto

**NÃO APROVADO PARA PRODUÇÃO.**

*(Motivos: existência de **1 achado moderado interno (`D44-N1`)** e **3 achados baixos internos (`D44-N2`, `D44-N3`, `D44-N4`)**, ausência de comprovação em rede distribuída real para corrida simultânea entre duas instâncias reconciliadoras/Cloudinary real, somados aos **10 bloqueadores externos de infraestrutura/deploy** confirmados pelo `release:preflight -- --mode=production`.)*

---

## 3. Branch, HEAD e Contagem Git

- **Branch:** `main`
- **HEAD:** `d0614fc`
- **Contagem inicial em `git status --short` antes da D44:** `237` entradas
- **Contagem final em `git status --short` após a D44:** `238` entradas (`237` preexistentes + exclusivamente `docs/INDEPENDENT_SECURITY_AUDIT_D44.md`)

---

## 4. Confirmação de Preservação das Entradas Anteriores

Todas as `237` entradas preexistentes no working tree foram integralmente preservadas:
- Zero edições em código de produção, testes existentes, `package.json`, `package-lock.json`, `functions/`, scripts ou configurações Firebase.
- [INDEPENDENT_SECURITY_AUDIT_D42.md](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/docs/INDEPENDENT_SECURITY_AUDIT_D42.md) e [SECURITY_REMEDIATION_D43.md](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/docs/SECURITY_REMEDIATION_D43.md) mantidos intactos.
- Nenhum `commit`, `push`, `merge`, `deploy` ou alteração em serviços remotos foi executado.

---

## 5. Situação Individual de D42-N1, D42-N2 e D42-N3

| Achado D42 | Situação Pós-D43 | Evidência Direta e Ressalvas |
| --- | --- | --- |
| **D42-N1** (Recuperação automática e mensagem de compensação) | **PARCIALMENTE RESOLVIDO (Ressalva Moderada D44-N1 + Baixa D44-N4)** | Fluxos principais (`reconcilePendingBadgeUploads`, `reconcileOrphanBadgeReceiptsScheduled`, backoff `30s..15min`, teto `5`, semântica `"compensation_failed"`/`"unknown"` em `cloudinaryUpload.ts` L2302–L2395 e L2782–L3182) estão implementados e testados em Emulator. Contudo, `listRecoverableReceipts` (L1294–L1342) sofre starvation/sombreamento por `.limit(limit * 2)` sem cursor ou filtro para recibos esgotados (`D44-N1`), e `receiptCommitError instanceof HttpsError` não anexa `compensationStatus` (`D44-N4`). |
| **D42-N2** (Aborto em perda de lease e heartbeat) | **RESOLVIDO COM RESSALVA BAIXA (D44-N2)** | `withFirestoreRetry` (`src/common/utils/firestoreRetry.ts` L122–L164) aborta na perda de lease sem retentar; `CareerBadgeService`, `ServiceCareer` e `EditTeamsService` garantem parada em `finally`; `tracked.closed` bloqueia callbacks tardios de `renew`. Resta corrida rara de cancelamento durante `begin` em voo e limpeza de token no `finally` de `commitBadgePersistenceByUrl` (`D44-N2`), além da janela não atômica entre cliente e servidor inerente ao `updateDoc`. |
| **D42-N3** (Manifesto SHA-256 e `functions/.env`) | **RESOLVIDO COM RESSALVA BAIXA (D44-N3 + Informativa D44-N5)** | `generateFunctionsBuildManifest` (`scripts/generate-functions-build-manifest.mjs`) e `release-preflight.mjs` (L415–L535) detectam adulterações de `.ts`, `.js` e `.js.map` mesmo com `mtime` falsificado, `.js` órfãos e comment-spoof, além de checarem `reconcilePendingBadgeUploads`. Permanece lacuna na regex de chaves sensíveis em `functions/.env` para termos sem separador (`ENCRYPTION_KEY`, `PASSPHRASE`, `PRIVATEKEY` — `D44-N3`) e possibilidade de regenerar manifesto manualmente sobre `.js` obsoleto (`D44-N5`). |

---

## 6. Auditoria da Reconciliação Automática (`D42-N1`)

### 6.1. Diferenciação de Registro da Scheduled Function
1. **Exportada no código:** `export const reconcileOrphanBadgeReceiptsScheduled` está declarada em [functions/src/index.ts](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/functions/src/index.ts#L148-L163) com `.region("us-central1")`, `.runWith({ secrets: [cloudinaryApiSecret], timeoutSeconds: 60, memory: "256MB", maxInstances: 1 })`, `.pubsub.schedule("every 15 minutes").onRun(...)`.
2. **Registrada no build/Emulator local:** Confirmada presença em `functions/lib/index.js` e listagem de definições ao subir o Functions Emulator local (`Loaded functions definitions from source: ..., reconcilePendingBadgeUploads, reconcileOrphanBadgeReceiptsScheduled`; no Emulator local o Firebase CLI registra `"function ignored because the pubsub emulator does not exist or is not running"`).
3. **Agendamento no ambiente remoto:** **NÃO COMPROVADO / INEXISTENTE ATÉ DEPLOY** — a criação do job no Cloud Scheduler e do tópico Pub/Sub ocorre apenas em `firebase deploy`, não executado nesta auditoria.

### 6.2. Limites, Elegibilidade e Falhas
- **Sem estado em memória:** toda elegibilidade usa campos persistidos em Firestore (`state`, `updatedAtMs`, `recoveryAttempts`, `nextRecoveryAtMs`, `persistingLeaseExpiresAtMs`, `cleaningStartedAtMs`, `expiresAtMs`).
- **Isolamento de falhas no lote:** o loop em `handleReconcilePendingBadgeUploadsRequest` ([cloudinaryUpload.ts](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/functions/src/cloudinaryUpload.ts#L3114-L3169)) envolve cada candidato em `try/catch`, contabilizando `referencedPromoted`, `deferred` e `failed` sem abortar o restante do lote (`CLOUDINARY_RECOVERY_BATCH_LIMIT = 25`).
- **Divergência documental pontual:** [SECURITY_REMEDIATION_D43.md](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/docs/SECURITY_REMEDIATION_D43.md) menciona `CLOUDINARY_ABANDONED_PENDING_TTL_MS` (`10m`) para `"upload_started"`, porém o código aplica `CLOUDINARY_RATE_LIMIT_LOCK_TTL_MS` (`45s`, > 2× o timeout de `20s` de upload) em `isReceiptEligibleForRecovery` (L1109) e `acquireCleanup` (L1569), reservando `10m` para `"pending_persistence"` (L1120). A implementação interna é consistente entre si.
- **Lacuna de paginação / starvation:** descrita em **`D44-N1`**.
- **Política de 5 tentativas:** backoff `30s`, `60s`, `120s`, `240s`, `480s` (`~15,5 min` acumulados). Em indisponibilidade externa prolongada (> 20–30 min), as 5 tentativas esgotam rapidamente e o documento permanece em `"cleanup_failed"` sem reativação automática segura nem métrica/alerta de dead-letter (`D44-N1`).

---

## 7. Auditoria de Concorrência, Lease e Segurança da Exclusão

- **Aquisição atômica:** `acquireCleanup` ([cloudinaryUpload.ts](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/functions/src/cloudinaryUpload.ts#L1522-L1605)) executa `db.runTransaction` verificando ownership (`cur.uid === uid && cur.publicId === publicId`), bloqueando `"confirmed"` (`failed-precondition`), `"persisting"` dentro do TTL sem token correspondente (`failed-precondition`), `"cleaning_in_progress"` dentro de `45s` (`aborted`), `"upload_started"`/`"reserved"` dentro de `45s` (`aborted`) e `recoveryAttempts >= 5` (`failed-precondition`).
- **Identificador exclusivo e reconfirmação:** Cada chamada gera `cleanLeaseId = randomUUID()`. Imediatamente antes do POST `/image/destroy`, `confirmCleanupStillLocked` (L1607–L1622 e L2925–L2936) reconfirma em transação que `cur.state === "cleaning_in_progress"` e `cur.cleaningLeaseId === cleanLeaseId`. Tanto `markReferenced` quanto `finishCleanup` só alteram o documento se `cur.cleaningLeaseId === cleanLeaseId`.
- **Varredura fail-closed de referências:** Executada **após** travar o recibo em `"cleaning_in_progress"` via `defaultIsBadgeReferencedInCareers` ([cloudinaryUpload.ts](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/functions/src/cloudinaryUpload.ts#L1882-L1943)), varrendo `careers/*.teamBadge`, `clubData[].teams[].badge`, `clubData[].table[].badge`, subcoleções `seasons/*/table/*` e `careerGroups/*.careers[]`. Falha de leitura lança `HttpsError("unavailable")` (jamais retorna `false`), grava `cleanup_failed` (`firestore_unavailable`) e impede a chamada `/destroy`.
- **Caminho único de upload:** Pesquisa em todo `src/` confirmou que os três fluxos com upload (`useAddBadge` → `CareerBadgeService.updateTeamBadge`, `useCareerModalActions` → `SaveEditClub` → `ServiceCareer.editCareer` e `EditTeamsModal` → `EditTeamsService.processTeamAction`) utilizam `CloudinaryService.uploadImage` e `assertValidBadgePersistenceUrl(..., { isNewUpload: true })`; `ServiceCareer.saveCareer` aceita apenas seleções pré-existentes com `isNewUpload: false`.

---

## 8. Auditoria de Retries e Heartbeat (`D42-N2`)

- **`withFirestoreRetry` ([firestoreRetry.ts](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/common/utils/firestoreRetry.ts#L122-L164)):**
  - `beforeAttempt` executa sincronamente antes da tentativa `0` (L131) e imediatamente após o sleep de backoff (L158) além do topo do `while`, interrompendo instantaneamente via `PersistenceLeaseLostError` (`isLeaseLostError` não entra em retry na L135). Note-se que `beforeAttempt` não é `await`ed (contrato síncrono `() => void`).
  - Códigos transitórios (`unavailable`, `aborted`, `deadline-exceeded`) mantêm backoff exponencial (`maxRetries = 2`); `429`/`resource-exhausted` aciona circuit breaker `markQuotaExceeded`.
- **Limitações cliente vs. servidor:**
  - `assertBadgePersistenceLeaseActive` é uma verificação **em memória no cliente** antes de iniciar `updateDoc`. O timer `setInterval(20_000)` pode sofrer throttling pelo navegador em abas mobile em segundo plano e existe janela HTTP entre o envio de `updateDoc` no cliente e a gravação no servidor durante a qual a lease de `45s` pode expirar. A garantia última anti-exclusão reside na varredura backend `defaultIsBadgeReferencedInCareers`, e **não** em transação cruzada atômica entre `careers` e `_uploadReceipts`.
- **Observações específicas do ciclo do timer:** Ver **`D44-N2`** abaixo (corrida durante `begin` em voo e deleção de `uploadedUrlToSession` no `finally` de `commitBadgePersistenceByUrl`).

---

## 9. Auditoria do Manifesto SHA-256 (`D42-N3`)

- **Geração (`scripts/generate-functions-build-manifest.mjs`):**
  - Invocado ao final de `"build": "tsc && node ../scripts/generate-functions-build-manifest.mjs"` em [functions/package.json](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/functions/package.json#L9-L12) e via `predeploy` em [firebase.json](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/firebase.json#L4-L6).
  - Calcula SHA-256 sobre os bytes reais de todos `.ts` (excluindo `.d.ts`) em `functions/src/`, pares `.js` e `.js.map` em `functions/lib/` (suportando subdiretórios normalizados em POSIX), rejeita `.js` órfãos e ignora `.json` (não se auto-inclui). Symlinks (`entry.isFile() === false`) não são seguidos.
- **Verificação no preflight (`scripts/release-preflight.mjs` L375–L525):**
  - Detecta `.js` órfãos antes mesmo de ler o manifesto, obriga `build-manifest.json` sempre que houver `.js.map` ou `sourceMappingURL=`, exige igualdade exata entre `Object.keys(manifest.files)` e `tsSources` (impedindo path traversal ou chaves extras) e recalcula `srcSha256`, `jsSha256` e `mapSha256` — reprovando alterações em `.ts`, `.js` ou `.js.map` mesmo se `mtime` for forjado.
  - Em modo fallback sem `.js.map`/manifesto (stubs unitários), remove comentários com `stripJsComments` e exige `\bexports.<sym>\b` real.
  - **Limitação inerente:** Conforme reproduzido na sonda (`STALE_BEFORE_REGEN ok=false AFTER_MANUAL_REGEN ok=true`), o manifesto comprova integridade relativa ao momento de geração, mas executar manualmente `generate-functions-build-manifest.mjs` sem rodar `tsc` antes produziria manifesto válido para `.js` defasado (`D44-N5`). Além disso, `.github/workflows/ci.yml` executa `npm run release:preflight -- --mode=test`, mas não exercita `--mode=emulator` ou um check de manifesto no job `functions-quality`.

---

## 10. Auditoria de Ambiente e Secrets (`D42-N3`)

- **Isolamento de ambiente:** A presença isolada de `functions/.env` sem `functions/.env.<projectId>` continua reprovando `prod-functions-env-file`. `.firebaserc` é validado contra `VITE_FIREBASE_PROJECT_ID` e valores demo são bloqueados.
- **Divergência e valores ocultos:** Chaves presentes simultaneamente em `functions/.env` e `functions/.env.<projectId>` com valores divergentes (inclusive por comentário inline não stripado, reproduzido em `INLINE_COMMENT_DIVERGENT`) são reprovadas exibindo somente os nomes das chaves, sem vazar valores.
- **Gap na classificação de segredos extras (`D44-N3`):** A expressão regular em [release-preflight.mjs](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/scripts/release-preflight.mjs#L812-L819) exige delimitador `_` (`(?:^|_)(?:SECRET|TOKEN|PASSWORD|PASS|PRIVATE_KEY|API_KEY|CREDENTIALS?|AUTH_KEY|SIGNING_KEY)(?:$|_)`) e falhou em bloquear `ENCRYPTION_KEY`, `PASSPHRASE` e `PRIVATEKEY` em `functions/.env` durante a sonda real (`cmt-d44-probe.mjs`). Adicionalmente, `parseDotEnvFile` (L104–L118) não interpreta comentários inline após valores sem aspas nem remove explicitamente prefixo `export `, comportamento ligeiramente distinto do parser `dotenv` do Firebase CLI (chaves com `export TOKEN=...` ainda caíram em `secretKeysInGeneric` conforme testado em `EXPORT_SPACE_SECRET`, mas exibiriam `"export <CHAVE>"` ou falhariam em `divergentKeys` se comparadas pelo nome limpo).

---

## 11. Auditoria das Callables, Scheduled Trigger e App Check

| Endpoint | Tipo | Região / Recursos | Auth / Autorização | App Check (`enforceAppCheck`) | Segredos / Rate Limit / Payload |
| --- | --- | --- | --- | --- | --- |
| `getSharedClubCatalog` | `onCall` | `us-central1`, 256MB, 30s | Exige `context.auth` | `enforceAppCheckInProd` (`false` fora de prod com `ENABLE_APP_CHECK_ENFORCEMENT !== "true"`) | Sem secrets privados |
| `getFootballDataTeamsCatalog` | `onCall` | `us-central1`, 256MB, 30s | `context.auth` + UID especial (`SHARED_CATALOG_UID`) | `enforceAppCheckInProd` | `footballDataApiToken` |
| `deleteCareerRecursive` | `onCall` | `us-central1`, 512MB, 120s | Exige `context.auth` + isolamento por UID | `enforceAppCheckInProd` | Sem secrets privados |
| `uploadBadgeImage` | `onCall` | `us-central1`, 512MB, 30s | Exige `context.auth` + dono da carreira (`careerBadge`/`teamBadge`/`editTeamsBadge`) | `enforceAppCheckInProd` | `cloudinaryApiSecret`; rate limit `10/min`, `2` conc.; whitelist estrita |
| `confirmBadgePersistence` | `onCall` | `us-central1`, 256MB, 30s | Exige `context.auth` + dono do recibo + token obrigatório | `enforceAppCheckInProd` | Whitelist (`publicId`, `phase`, `persistenceToken`); limite 4 renews |
| `cleanupFailedBadgeUpload` | `onCall` | `us-central1`, 256MB, 30s | Exige `context.auth` + dono + varredura Firestore | `enforceAppCheckInProd` | `cloudinaryApiSecret`; rate limit `cloudinaryCleanup` (`15/min`, `2` conc.) |
| `reconcilePendingBadgeUploads` | `onCall` | `us-central1`, 256MB, 60s | Exige `context.auth`; escopo estrito `auth.uid`; **rejeita qualquer payload não vazio** | `enforceAppCheckInProd` | `cloudinaryApiSecret`; rate limit `cloudinaryCleanup`; lote `25` |
| `reconcileOrphanBadgeReceiptsScheduled` | `pubsub.schedule` | `us-central1`, 256MB, 60s, `maxInstances: 1` | Trigger interno backend (`mode: "scheduled"`) | N/A (`pubsub` não usa token cliente App Check) | `cloudinaryApiSecret`; usa apenas `Admin SDK` e lote `25` |

*Nota sobre App Check:* `enforceAppCheckInProd` está corretamente conectado no código nas 7 callables (comprovado também via sonda runtime `401 Unauthenticated` no `release-preflight`), mas o **enforcement efetivo em produção depende da configuração externa** de `ENABLE_APP_CHECK_ENFORCEMENT="true"` em `functions/.env.<projectId>` e do provedor reCAPTCHA v3 no console Firebase (`prod-appcheck-enforcement` permanece bloqueado em `--mode=production`).

---

## 12. Auditoria dos Testes (`securityRemediationD43.test.ts` e `cloudinary-upload.test.ts`)

1. **`src/test/securityRemediationD43.test.ts` (`11/11` aprovados em D44):**
   - Cobre semântica `"compensated"`, `"compensation_failed"`, `"unknown"`, reconciliação `user`/`scheduled`, isolamento entre UIDs, backoff + teto de 5 tentativas com relógio controlado, bloqueio em lease ativo, `withFirestoreRetry`, heartbeat com `vi.useFakeTimers()` (`20s`) e callbacks tardios, `CareerBadgeService`/`ServiceCareer`/`EditTeamsService` e `release-preflight` / manifesto SHA-256 (`utimesSync` spoof, `.js` órfão, `.js.map` sem manifesto, comment spoof, segredo em `functions/.env`).
   - **Limitações dos testes unitários:** `createD43StrictReceiptStore` replica em memória a semântica das transações Firestore (não exercita contenção real), e os serviços frontend rodam sobre mocks de `firebase/firestore` e `firebase/functions`. Também não testam regeneração manual de manifesto sobre `.js` obsoleto nem `ENCRYPTION_KEY`/`PASSPHRASE` em `.env`.
2. **`tests/integration/cloudinary-upload.test.ts` (`6/6` aprovados nos Emuladores Firebase reais em D44):**
   - Utiliza **estado persistido real no Firestore Emulator** (`_uploadReceipts` e `users/{uid}/careers/*`), invoca realmente a callable `httpsCallable(functions, "reconcilePendingBadgeUploads")` (validando `{}` e rejeição `functions/invalid-argument` para payload arbitrário), comprova isolamento entre `uidA` e `uidB`, proteção por `defaultIsBadgeReferencedInCareers` e estagnação de `recoveryAttempts` em `5` no Emulator.
   - **Limitações da suíte de integração:** A bateria completa de estados de recuperação (`upload_started`, `compensation_pending`, `cleanup_failed`, loop de backoff) invoca `handleReconcilePendingBadgeUploadsRequest` *in-process* (contra o Firestore Emulator real, mas com `now`/`fetcher` injetados por impossibilidade de avançar relógio real no worker do Emulator ou chamar Cloudinary externa). Além disso, **não há teste de corrida real com duas instâncias simultâneas de reconciliação** (`Promise.all` de dois reconciliadores disputando `cleaning_in_progress`), tampouco há execução do trigger `reconcileOrphanBadgeReceiptsScheduled` via Pub/Sub Emulator nem fluxo headless browser E2E contra Cloudinary real.

---

## 13. Achados D44 Classificados por Severidade

### 13.1. Vulnerabilidades / Defeitos Confirmados

#### `D44-N1` — MODERADA (Herança/Ampliação na D43) — Starvation e retenção silenciosa na query de `listRecoverableReceipts`
- **Arquivo e localização:** `functions/src/cloudinaryUpload.ts`, linhas `1294–1342` (`listRecoverableReceipts`) e `1067–1131` (`isReceiptEligibleForRecovery`).
- **Cenário concreto de falha:**
  1. Quando um recibo atinge `CLOUDINARY_MAX_RECOVERY_ATTEMPTS` (`5`), `finishCleanup` atualiza `state: "cleanup_failed"` e `nextRecoveryAtMs: ...`. Ele **permanece** com `state === "cleanup_failed"`, que pertence ao array `recoverableStates`.
  2. `listRecoverableReceipts` consulta `.where("state", "in", recoverableStates).limit(limit * 2)` (`50` documentos) sem `orderBy`, sem cursor (`startAfter`) e sem filtrar `recoveryAttempts < 5`. Se um usuário acumular `50` recibos antigos em `"cleanup_failed"` (com `recoveryAttempts === 5`) ou em janela de backoff dentro de `_uploadReceipts/.../items`, toda execução futura (manual ou agendada) lerá os mesmos 50 documentos iniciais em ordem lexicográfica de ID e **nunca enxergará o recibo órfão #51 elegível**, deixando-o abandonado até eventual expiração externa.
  3. Analogamente, em `mode: "scheduled"`, `usersRoot.listDocuments()` inicia sempre nos primeiros usuários; somado ao teto acumulado de `~15,5 min` nas 5 tentativas, uma indisponibilidade da Cloudinary > 20–30 minutos esgota permanentemente todas as 5 tentativas sem estado terminal distinto (`"cleanup_exhausted"`) nem canal operacional/observabilidade de reativação.
- **Evidência direta:** Inspeção direta de `functions/src/cloudinaryUpload.ts` linhas `1307–1339` (`where("state", "in", recoverableStates).limit(limit * 2)` sem cursor/ordenamento e presença de `"cleanup_failed"` em `recoverableStates`).
- **Impacto técnico e de segurança:** Vazamento contínuo de órfãos na Cloudinary e negação silenciosa da reconciliação automática após acúmulo de falhas ou instabilidades externas superiores a ~20 minutos.
- **Recomendação objetiva:** Introduzir estado terminal explícito para recibos esgotados (ex.: `"cleanup_exhausted"` fora de `recoverableStates`, mantendo `expiresAt` e log estruturado `ERROR` para alerta/operador) ou paginar com `startAfter` até coletar `limit` itens elegíveis (com teto explícito de páginas lidas por execução); ajustar backoff máximo para janela compatível com indisponibilidades reais (ou cursor por `updatedAtMs`) e manter dead-letter observável.
- **Teste necessário para comprovar correção:** Teste de integração no Firestore Emulator inserindo `55` recibos `"cleanup_failed"` esgotados (`recoveryAttempts = 5`) + `2` recibos `"compensation_pending"` recentes na subcoleção `items` do usuário e comprovando que a reconciliação descobre e limpa os `2` novos recibos dentro do lote.

#### `D44-N2` — BAIXA (Introduzido/Ampliado na D43) — Corrida de cancelamento no `begin` em voo e perda de `persistenceToken` no `finally` de `commitBadgePersistenceByUrl`
- **Arquivo e localização:** `src/common/services/CloudinaryService/index.ts`, linhas `291–354` (`beginBadgePersistenceByUrl`) e `406–464` (`commitBadgePersistenceByUrl`).
- **Cenário concreto de falha:**
  1. Se `stopBadgePersistenceHeartbeat(url)` ou `cleanupFailedUploadByUrl(url)` for chamado enquanto a chamada assíncrona `confirmCallable({ phase: "begin" })` ainda está em voo (`L301–L304`), `tracked.closed` é marcado como `true`, mas quando `confirmCallable` resolve (`L305–L318`), o código não recheca `if (tracked.closed)` antes de iniciar `setInterval(...)`, deixando um timer ativo em sessão já encerrada até completar `4` ciclos (`80s`).
  2. Quando `confirmCallable({ phase: "commit" })` falha por erro transitório de rede (`unavailable`), o `catch` relança o erro corretamente, porém o `finally` executa `uploadedUrlToSession.delete(badgeUrl)` (`L461`). O fluxo chamador (`useAddBadge` / `useCareerModalActions` / `EditTeamsService`) aciona `cleanupFailedUploadByUrl(badgeUrl)`, que então envia `cleanupFailedBadgeUpload` **sem** `persistenceToken`, sendo bloqueado pelo lock `"persisting"` durante `45s` (dependendo do reconciliador agendado depois, embora seguro contra exclusão indevida caso o `updateDoc` já tenha sido gravado).
- **Evidência direta:** Leitura direta de `CloudinaryService/index.ts` L291–L354 e L459–L463.
- **Impacto técnico e de segurança:** Vazamento temporário de timer de renovação em caso raro de cancelamento precoce e atraso de `45s` até reconciliação posterior quando falha somente a confirmação `commit` de um upload cuja escrita falhou/cancelou logo em seguida; sem risco de destruição de ativo referenciado.
- **Recomendação objetiva:** Após `await confirmCallable({ phase: "begin" })`, verificar `if (tracked.closed) return;` antes de criar `setInterval`; no `finally` de `commitBadgePersistenceByUrl`, remover do `Map` somente em sucesso (`commit` confirmado) ou `PersistenceLeaseLostError`, preservando o token em memória até o `catch` externo chamar `cleanupFailedUploadByUrl`.
- **Teste necessário:** Teste unitário com promise pendente para `phase: "begin"` abortada por `stopBadgePersistenceHeartbeat` comprovando `renew` não agendado; e teste simulando `commit` com `functions/unavailable` verificando que `cleanupFailedUploadByUrl` subsequente envia `persistenceToken`.

#### `D44-N3` — BAIXA (Ampliado na D43) — Classificação por regex de `functions/.env` não detecta variantes sem sublinhado (`ENCRYPTION_KEY`, `PASSPHRASE`, `PRIVATEKEY`)
- **Arquivo e localização:** `scripts/release-preflight.mjs`, linhas `104–118` (`parseDotEnvFile`) e `812–819` (`isSecretOrPrivilegedKey`).
- **Cenário concreto de falha:** O arquivo genérico `functions/.env` coexistindo com `functions/.env.<projectId>` permite variáveis como `ENCRYPTION_KEY=...`, `PASSPHRASE=...`, `PRIVATEKEY=...`, `MASTER_KEY=...` ou `APITOKEN=...`, porque a regex exige delimitadores `_` em torno das palavras-chave listadas.
- **Evidência direta:** Reproduzido na sonda read-only `cmt-d44-probe.mjs` (`ENCRYPTION_KEY ok= true`, `PASSPHRASE ok= true`, `PRIVATEKEY ok= true`).
- **Impacto técnico e de segurança:** Risco baixo de segredo operacional com nomenclatura alternativa em `functions/.env` passar despercebido pelo preflight de produção e vazar para outros ambientes/projetos Firebase durante o deploy.
- **Recomendação objetiva:** Ampliar a política em `--mode=production` para bloquear qualquer chave contendo `/(SECRET|TOKEN|PASSWORD|PASSPHRASE|PRIVATE_?KEY|API_?KEY|ENCRYPTION_?KEY|MASTER_?KEY|SIGNING_?KEY|ACCESS_?KEY|CREDENTIALS?|AUTH_?KEY|CERT)/i` (ou adotar allowlist explícita para chaves permitidas em `functions/.env` genérico) e alinhar `parseDotEnvFile` ao tratamento `export `/comentários do `dotenv`.
- **Teste necessário:** Adicionar casos para `ENCRYPTION_KEY`, `PASSPHRASE` e `PRIVATEKEY` em `src/test/securityRemediationD43.test.ts` esperando `ok === false` sem vazar valores.

#### `D44-N4` — BAIXA (Introduzido na D43) — Retorno `HttpsError` de `completeUpload` omite `details.compensationStatus`
- **Arquivo e localização:** `functions/src/cloudinaryUpload.ts`, linhas `2345–2347` e `2385–2387` (`handleUploadBadgeImageRequest`).
- **Cenário concreto de falha:** Se `receiptStore.completeUpload` lançar uma `HttpsError` (ex.: `failed-precondition`), os blocos das linhas `2345` e `2385` relançam `receiptCommitError` diretamente sem incluir `details.compensationStatus` (`"compensated"`, `"compensation_failed"` ou `"unknown"`), impossibilitando o cliente de distinguir se a compensação posterior na Cloudinary foi concluída ou ficou pendente.
- **Evidência direta:** Leitura direta de `functions/src/cloudinaryUpload.ts` L2345–L2387.
- **Impacto técnico e de segurança:** Diagnóstico incompleto no cliente no subcaso específico em que `completeUpload` rejeita com `HttpsError` (em erros genéricos do Firestore o `details.compensationStatus` já é preenchido corretamente).
- **Recomendação objetiva:** Anexar `{ ...(existingDetails), compensationStatus }` ao erro devolvido ao cliente também quando `receiptCommitError` for `HttpsError`.
- **Teste necessário:** Caso unitário simulando `completeUpload` lançando `HttpsError("failed-precondition")` + `/destroy` falho, validando `details.compensationStatus`.

---

### 13.2. Limitações / Riscos Plausíveis Não Comprovados em Execução Completa (`D44-N5` e Gaps Operacionais)

- **`D44-N5` — INFORMATIVA (Limitação inerente do manifesto sidecar):** Reproduzido em `cmt-d44-probe.mjs`: `generate-functions-build-manifest.mjs` depende de ser executado apenas acoplado ao `tsc` (via `npm --prefix functions run build` / `firebase.json predeploy`). Uma execução isolada de `node scripts/generate-functions-build-manifest.mjs` sem recompilar gera manifesto válido apontando para `.js` obsoletos (`STALE_BEFORE_REGEN ok=false`, `AFTER_MANUAL_REGEN ok=true`). Além disso, `.github/workflows/ci.yml` valida `npm run build` em `functions-quality`, mas não executa `release:preflight -- --mode=emulator` ou verificação explícita de manifesto nessa etapa.
- **Corrida simultânea real entre duas instâncias de reconciliação (`Section 2.3` / `Section 8`):** Estruturalmente protegida por transação Firestore (`acquireCleanup` + `confirmCleanupStillLocked` + `cleanLeaseId`) e `maxInstances: 1`, porém **não reproduzida por teste concorrente `Promise.all`** nos Emuladores durante a suíte D43.
- **Janela HTTP in-flight do cliente (`Section 4.3`):** `withFirestoreRetry` fecha loops de retry após perda de lease no cliente, mas não impede que um `updateDoc` já enviado ao Firestore dentro do último segundo da lease seja gravado segundos depois por latência de rede; a proteção anti-destruição depende da rechecagem `defaultIsBadgeReferencedInCareers` no backend.

### 13.3. Limitações de Infraestrutura Externa (`10` Bloqueadores Confirmados no Preflight)

Conforme saída real de `npm run release:preflight -- --mode=production` (`EXIT_PP=1`):
1. `firestore.rules` reais de produção não exportadas e não declaradas em `firebase.json`.
2. `.firebaserc` ausente/não apontado para projeto de produção.
3–4. `functions/.env.<projectId>` e `SHARED_CATALOG_UID` ausentes para deploy.
5–6. Secrets `FOOTBALL_DATA_API_TOKEN` e `CLOUDINARY_API_SECRET` não confirmados no Secret Manager (`PREFLIGHT_*_READY`).
7–8. Variáveis Cloudinary backend/frontend (`CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `VITE_CLOUDINARY_CLOUD_NAME`) ausentes.
9. Variáveis web Firebase e `VITE_FIREBASE_APPCHECK_SITE_KEY` ausentes, e `ENABLE_APP_CHECK_ENFORCEMENT="true"` não configurado em `.env.<projectId>`.
10. Bundle `dist/assets` local atual compilado com `connectFirestoreEmulator` (build dev/emulator).

### 13.4. Pontos Não Auditados / Fora do Alcance Local

- Existência e execução real do job no Cloud Scheduler e tópico Pub/Sub em projeto GCP remoto (função scheduled é ignorada no Emulator CLI local por ausência do emulador Pub/Sub).
- Regras Firestore reais atualmente publicadas no projeto de produção (incluindo bloqueio de acesso direto do cliente a `_uploadReceipts` e `_rateLimits`).
- Integração HTTP real ponta a ponta contra a API da Cloudinary (`upload` / `destroy`) com credenciais válidas de produção.
- Re-execução integral das suítes completas (`217` unit / `34` integration) e E2E Playwright dentro da própria D44 (não reexecutadas do zero na D44 após a execução limpa registrada imediatamente antes no fechamento da D43).

---

## 14. Evidências e Cenários Reproduzíveis

1. **Sonda temporária `%TEMP%\cmt-d44-probe.mjs` (removida ao término):**
   - `ENCRYPTION_KEY=val1` em `functions/.env` → `ok= true` (`D44-N3`)
   - `PASSPHRASE=val2` em `functions/.env` → `ok= true` (`D44-N3`)
   - `PRIVATEKEY=val3` em `functions/.env` → `ok= true` (`D44-N3`)
   - `export CUSTOM_TOKEN=val4` em `functions/.env` → `ok= false` (bloqueado)
   - `ENABLE_APP_CHECK_ENFORCEMENT=true # ok` em `functions/.env` → `ok= false` (divergência detectada)
   - `functions/src/cloudinaryUpload.ts` alterado sem `tsc`: `STALE_BEFORE_REGEN ok= false`, após execução isolada de `generateFunctionsBuildManifest`: `AFTER_MANUAL_REGEN ok= true` (`D44-N5`)
2. **Provas diretas por leitura de código:**
   - [cloudinaryUpload.ts](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/functions/src/cloudinaryUpload.ts#L1294-L1342) (`listRecoverableReceipts` sem `startAfter` / com `"cleanup_failed"` esgotado em `.limit(limit * 2)`)
   - [cloudinaryUpload.ts](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/functions/src/cloudinaryUpload.ts#L2822) (`return await executeReceiptCleanupForPublicId(...)` confirmado correto)
   - [CloudinaryService/index.ts](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/common/services/CloudinaryService/index.ts#L291-L354) (`beginBadgePersistenceByUrl` e `commitBadgePersistenceByUrl` L459–L463)
   - [release-preflight.mjs](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/scripts/release-preflight.mjs#L812-L819) (`isSecretOrPrivilegedKey`)

---

## 15. Testes e Comandos Executados na D44 (Modo Read-Only)

| Verificação | Comando | Resultado Exato | Código |
| --- | --- | --- | --- |
| Baseline Git | `git branch --show-current; git rev-parse --short HEAD; (git status --short).Count` | `main` @ `d0614fc`, `237` entradas pré-D44 (`238` pós-D44) | `0` |
| Sonda Preflight / Manifesto / `.env` | `%TEMP%\cmt-d44-probe.mjs` | Confirmou `D44-N3` e `D44-N5` e detecção de hash obsoleto | `0` |
| Typecheck App | `npm run typecheck` | Aprovado (`0` erros) | `0` |
| Typecheck Testes | `npm run typecheck:tests` | Aprovado (`0` erros) | `0` |
| ESLint (sem autofix) | `npm run lint` | `0` erros, `8` warnings preexistentes | `0` |
| Audits de Produção | `npm audit --omit=dev` e `npm --prefix functions audit --omit=dev` | `found 0 vulnerabilities` em ambos | `0` |
| Release Preflight (Emulator) | `npm run release:preflight -- --mode=emulator` | Aprovado (`9 PASS`, `1 WARN` esperado) | `0` |
| Release Preflight (Production) | `npm run release:preflight -- --mode=production` | Reprovado fail-closed (`10` bloqueadores externos) | `1` |
| Unitários D41/D43/Cloudinary | `npx vitest run src/test/securityRemediationD43.test.ts src/test/securityRemediationD41.test.ts src/test/cloudinaryServiceD33.test.tsx` | **3 arquivos / 24 testes aprovados** (`10.13s`) | `0` |
| Unitários Segurança/Retry/Scripts | `npx vitest run` em 9 arquivos (`D33`, `D35`, `D37`, `D39`, `D31`, `D27`, 3× `QuotaFallback`) | **9 arquivos / 58 testes aprovados** (`8.45s`) | `0` |
| Integração Cloudinary Emulator | `node tests/integration/run-emulators.mjs tests/integration/cloudinary-upload.test.ts` | **1 arquivo / 6 testes aprovados** nos Emuladores reais (`29.86s`) | `0` |

*Observação:* As suítes integrais (`npm run test:run` com `217/217` arquivos / `1.924/1.924` testes e `npm run test:integration` com `34/34` arquivos / `272/272` testes) passaram ao final da D43 sobre a exatamente mesma base de código/testes, não tendo sido reexecutadas por completo nesta fase D44 por economia de ciclo, mantendo-se integralmente válidas e inalteradas.

---

## 16. Limitações da Auditoria

1. **Ausência de ambiente remoto Firebase/GCP e Cloudinary real:** Regras Firestore publicadas em produção, provisionamento de Cloud Scheduler/Pub/Sub remotos, Secret Manager, reCAPTCHA v3 (App Check) e chamadas HTTP reais para upload/exclusão na Cloudinary não puderam ser executados neste ambiente local.
2. **Simulação de passagem de tempo e falhas Cloudinary em testes:** No Emulator local, o trigger agendado `reconcileOrphanBadgeReceiptsScheduled` é ignorado por ausência do emulador Pub/Sub, exigindo validação dos estados de reconciliação/backoff via invocação de `handleReconcilePendingBadgeUploadsRequest` com relógio e `fetcher` injetados contra Firestore Emulator real.
3. **Execução parcial de regressão dentro da D44:** Foram reexecutados na D44 `12` arquivos unitários (`82` testes) + `cloudinary-upload.test.ts` (`6` testes no Emulator), além dos checks estáticos, audits e preflights; a execução integral (`217` unit / `34` integration) imediatamente anterior ocorreu no fechamento da D43 sobre o mesmo código, e testes E2E Playwright / carga concorrente real entre duas instâncias de reconciliação não foram rodados nesta etapa.

---

## 17. Bloqueadores Internos e Externos Restantes

### 17.1. Bloqueador Interno Obrigatório para Liberação
- **`D44-N1` (Moderada):** Eliminar o risco de starvation em `listRecoverableReceipts` separando recibos com tentativas esgotadas (novo estado terminal ou campo indexado) e/ou implementando paginação com cursor `startAfter` e janela de retry compatível com falhas externas prolongadas.

### 17.2. Melhorias Internas Recomendadas (`D44-N2`, `D44-N3`, `D44-N4`, `D44-N5`)
- Tratar cancelamento pós-`begin` em voo e preservar token durante `cleanupFailedUploadByUrl` em `CloudinaryService`.
- Endurecer `isSecretOrPrivilegedKey` e parser `.env` em `scripts/release-preflight.mjs`.
- Preservar `details.compensationStatus` ao relançar `HttpsError` em `handleUploadBadgeImageRequest`.
- Incluir etapa explícita de verificação de preflight/manifesto para Functions no CI.

### 17.3. Bloqueadores Externos (`10` reportados em `--mode=production`)
- Exportar e auditar `firestore.rules` reais, provisionar `.firebaserc`, `functions/.env.<projectId>`, secrets `FOOTBALL_DATA_API_TOKEN` e `CLOUDINARY_API_SECRET`, habilitar App Check enforcement + reCAPTCHA v3, rebuildar `dist/` com env de produção e efetuar deploy de `reconcileOrphanBadgeReceiptsScheduled` para ativar o Cloud Scheduler remoto.

---

## 18. Conclusão sobre a Segurança Efetiva do Protocolo Completo

A arquitetura resultante pós-D43 estabelece proteção forte contra os vetores principais de abuso e perda de consistência: validação binária rigorosa de imagem sem quantização silenciosa de PNG, isolamento estrito por `auth.uid` em uploads, tokens exclusivos de vinculação pré-gravação com renovação controlada, varredura fail-closed em todos os caminhos do Firestore antes de `/destroy`, aborto cooperativo em perda de lease nos retries e verificação criptográfica SHA-256 do artefato compilado das Cloud Functions. Para aprovação final em produção após o provisionamento externo, recomenda-se priorizar o fechamento de **`D44-N1`** (evitando sombreamento de órfãos por acúmulo de falhas esgotadas) e dos ajustes pontuais **`D44-N2`–`D44-N4`**, acompanhados de teste concorrente real para dois reconciliadores no Emulator.
