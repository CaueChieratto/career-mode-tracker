# FASE D46 — Auditoria Independente das Correções D45 (READ-ONLY)

**Data:** 2026-12-30  
**Branch / HEAD:** `main` @ `d0614fc`  
**Modo de execução:** Estritamente READ-ONLY (nenhum arquivo de código, teste, configuração, dependência ou documentação anterior foi modificado; adicionado exclusivamente este relatório).  
**Status Final:** **NÃO APROVADO PARA PRÓXIMA ETAPA**

---

## 1. Resumo Executivo

A Fase D45 introduziu avanços substantivos em relação aos achados `D44-N1` a `D44-N5`:

- `D44-N1` implementou o estado explícito `cleanup_exhausted` (dead-letter na 5ª falha), paginação com cursor `startAfter` dentro de cada usuário, isolamento individual por candidato no lote (`referencedPromoted`, `deferred`, `failed`), e o fluxo de reativação controlada (`reactivateExhaustedBadgeUploads` + `handleReactivateExhaustedBadgeReceiptsRequest`) com cooldown de 30 minutos e teto de 2 reativações.
- `D44-N2` eliminou o vazamento de timer em cancelamentos durante `beginBadgePersistenceByUrl` em voo (checando `tracked.closed || tracked.sessionSeq !== opSeq || uploadedUrlToSession.get(badgeUrl) !== tracked` após o `await` e antes de iniciar o `setInterval`) e preservou `persistenceToken` no `Map` quando `commitBadgePersistenceByUrl` sofre erro transitório.
- `D44-N3` ampliou `isSecretOrPrivilegedKey` para detectar chaves com ou sem separadores (`PRIVATEKEY`, `ENCRYPTIONKEY`, `PASSPHRASE`, `APIKEY`, `SIGNINGKEY`, `MASTERKEY`, `HMACKEY`, `PASS`/`PWD`, além de `export` e caixa mista), sem expor valores em relatórios.
- `D44-N4` introduziu `isHttpsErrorLike` e `buildCompensationHttpsError`, preservando `code`, `message` e anexando `details.compensationStatus` (`compensated` / `compensation_failed` / `unknown`) com remoção de chaves sensíveis quando `completeUpload` lança `HttpsError`.
- `D44-N5` vinculou a geração de `functions/lib/build-manifest.json` a `npm --prefix functions run build`, integrou verificação `--verify-only` no job `functions-quality` do CI e passou a recompilar `functions/src/*` em diretório temporário com `tsc` para comparar hashes SHA-256 byte a byte dos `.js`.

Apesar dessas melhorias, a auditoria independente identificou **1 achado residual de severidade Média (`D46-N1`)** e **2 achados de severidade Baixa (`D46-N2`, `D46-N3`)**, além de **1 observação informativa (`D46-N4`)** e da manutenção dos bloqueadores externos de ambiente para deploy em produção:

1. **`D46-N1` (Médio — Parcialmente resolvido `D44-N1`):** Em `listRecoverableReceipts` (`mode: "scheduled"`), apesar do comentário e de `perUserRoundCap` limitar *itens coletados* por usuário na rodada, o loop interno de paginação (`pageSize = 50`, `maxScanBudget = 250`) continua consumindo páginas de 50 documentos do primeiro usuário enquanto `collectedFromUserInRound < perUserRoundCap` (caso típico quando há itens `pending_persistence` recentes, `persisting` dentro do lease ou `cleanup_failed` em backoff). Como não existe cursor persistido entre usuários entre execuções agendadas, um único usuário com ≥ 250 documentos inelegíveis em `recoverableStates` (ou 5 usuários com 50 documentos inelegíveis cada) esgota `maxScanBudget = 250` e causa **starvation permanente** de todos os usuários subsequentes em `reconcileOrphanBadgeReceiptsScheduled`. O mesmo padrão sequencial (`limit(50)`, `maxScanBudget = 200`, sem round-robin entre usuários) existe em `reactivateExhaustedReceipts` (`mode: "operator"`).
2. **`D46-N2` (Baixo — Lacuna de proveniência `D44-N5`):** Em `scripts/generate-functions-build-manifest.mjs`, `verifyFunctionsCompiledOutputMatchesTsc` retorna `{ checked: false, reason: "tsc_unavailable" }` silenciosamente se `functions/node_modules/typescript` estiver ausente (embora `typescript` seja `devDependency` em `functions/package.json`). Sonda isolada (`10a`) comprovou que, sem `node_modules/typescript`, é possível adulterar `functions/lib/*.js` mantendo nomes exportados, regenerar `build-manifest.json` (`mode: "structural-verified"`) e obter aprovação de `verifyFunctionsBuildManifest`. Com `typescript` instalado (como no repo local e no CI `functions-quality`), o ataque (`10b`) é bloqueado.
3. **`D46-N3` (Baixo — Contrato pós-falha `D44-N2`):** Chamadores programáticos diretos de `ServiceCareer.editCareer` e `CareerBadgeService.updateTeamBadge` fora dos hooks de modal não chamam `cleanupFailedUploadByUrl` em erro transitório de `commitBadgePersistenceByUrl` (mantendo a entrada encerrada em `uploadedUrlToSession` até evicção FIFO no limite de 100 entradas); nos fluxos de UI, se a escrita no Firestore já tiver ocorrido e o `commit` falhar transitoriamente sem retry de `commit`, o fluxo entra em `catch`, aciona `cleanupFailedUploadByUrl` (o servidor protege o ativo referenciado promovendo-o a `confirmed` sem deletá-lo), mas a UI exibe erro mesmo com a URL salva.

---

## 2. Preservação do Repositório e Estado do Git

Estado inicial verificado antes de criar este relatório:
- Branch: `main`
- HEAD: `d0614fc`
- Contagem inicial de entradas (`git status --short`): **240** (`159` modificados, `0` adicionados, `1` deletado, `80` não rastreados).
- Verificação intermediária pós-builds, preflights e testes unitários/emulador: exatamente **240** entradas preservadas (`functions/lib/` e `dist/` permanecem ignorados em `.gitignore`).
- Nenhum arquivo preexistente foi revertido, editado ou reformatado.

---

## 3. Auditoria de `D44-N1` — Recuperação de Recibos, Backoff, Dead-Letter e Reativação

### 3.1. Pontos Confirmados como Corretos e Seguros
- **Transição para dead-letter (`cleanup_exhausted`):** Em [functions/src/cloudinaryUpload.ts](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/functions/src/cloudinaryUpload.ts#L1890-L1940) (`finishCleanup`) e `markCompensated`, na 5ª falha (`nextAttempts >= CLOUDINARY_MAX_RECOVERY_ATTEMPTS`, onde `CLOUDINARY_MAX_RECOVERY_ATTEMPTS = 5`), o recibo é atualizado atomicamente em `runTransaction` para `state: "cleanup_exhausted"`, `nextRecoveryAtMs: null`, `cleanupExhaustedAtMs: nowMs`, com log `functions.logger.error` contendo apenas `{ operation, purpose, recoveryAttempts, lastRecoveryErrorCode }` (sem `uid` ou `publicId`).
- **Exclusão da fila automática:** Documentos com `state: "cleanup_exhausted"` ficam fora de `recoverableStates` em `listRecoverableReceipts` ([cloudinaryUpload.ts](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/functions/src/cloudinaryUpload.ts#L1360-L1370)) e falham em `isReceiptEligibleForRecovery`, impedindo retry infinito na execução agendada de 15 minutos (`reconcileOrphanBadgeReceiptsScheduled`).
- **Reativação controlada (`handleReactivateExhaustedBadgeReceiptsRequest` e `reactivateExhaustedBadgeUploads`):**
  - Callable exportada em [functions/src/index.ts](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/functions/src/index.ts#L145-L162) com `region("us-central1")` e `enforceAppCheck: enforceAppCheckInProd`.
  - Modo `"user"` exige autenticação, rejeita payload não vazio com `invalid-argument` ([cloudinaryUpload.ts](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/functions/src/cloudinaryUpload.ts#L3512-L3531)), escopa `uid` a `context.auth.uid` e aplica rate limiter distribuído `cloudinaryCleanup` (`maxConcurrent: 2`, `maxPerWindow: 15`).
  - `reactivateExhaustedReceipts` ([cloudinaryUpload.ts](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/functions/src/cloudinaryUpload.ts#L1450-L1560)) revalida dentro de `db.runTransaction` posse (`cur.uid !== uid`), estado dead-letter, cooldown (`nowMs - exhaustedSince < cooldownMs`, padrão 30 min) e teto (`prevReactivations >= maxReactivations`, padrão 2), reiniciando para `state: "compensation_pending"`, `recoveryAttempts: 0`, `nextRecoveryAtMs: nowMs`, `cleanupExhaustedAtMs: null` e incrementando `reactivationCount`. A reativação não destrói diretamente no Cloudinary; ela recoloca na fila que ainda verifica `isBadgeStillReferenced` antes do `/destroy`.
- **Isolamento de falhas no lote (`handleReconcilePendingBadgeUploadsRequest`):** Cada candidato é processado em `try/catch` isolado ([cloudinaryUpload.ts](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/functions/src/cloudinaryUpload.ts#L3440-L3480)), contabilizando `failed-precondition` como `referencedPromoted`, `aborted` como `deferred` e demais erros como `failed`, sem abortar os demais recibos elegíveis do lote.

### 3.2. Achado Identificado (`D46-N1` — Médio)
- **Starvation multi-usuário por consumo desigual de `maxScanBudget` em `listRecoverableReceipts` e `reactivateExhaustedReceipts`:**
  - Em [functions/src/cloudinaryUpload.ts](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/functions/src/cloudinaryUpload.ts#L1372-L1445):
    - `targetUserRefs = await usersRoot.listDocuments()` retorna usuários em ordem determinística de ID de documento em toda execução `"scheduled"`, sem cursor persistido entre execuções.
    - `maxScanBudget = Math.max(limit * 10, CLOUDINARY_RECOVERY_MAX_SCAN_DOCS)` (= `250` para `limit = 25`), `pageSize = Math.min(Math.max(limit * 2, 50), 100)` (= `50`).
    - O laço interno para um único usuário continua executando páginas de `50` leituras enquanto `collectedFromUserInRound < perUserRoundCap` e `totalScannedDocs < maxScanBudget`. Quando o primeiro usuário possui `250` recibos não elegíveis que satisfazem `where("state", "in", recoverableStates)` (por exemplo, uploads recentes `pending_persistence` abaixo de 10 min, `persisting` dentro de lease ou `cleanup_failed` em janela de backoff), `collectedFromUserInRound` permanece `< perUserRoundCap` e **toda a cota de varredura (`250` documentos) é consumida no primeiro usuário na Rodada 1**, antes mesmo de o segundo usuário ser consultado. Mesmo com < 50 docs não elegíveis por usuário, 5 usuários × 50 docs = `250`, deixando do 6º usuário em diante permanentemente sem varredura no scheduler.
  - Problema análogo ocorre em `reactivateExhaustedReceipts` ([cloudinaryUpload.ts](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/functions/src/cloudinaryUpload.ts#L1469-L1510)): em `mode: "operator"` (`uid` omitido), o loop sequencial usa `.limit(50)` e `maxScanBudget = Math.max(limit * 8, 200)` sem alternância round-robin entre usuários nem orçamento por usuário.

**Status de `D44-N1`:** **Parcialmente resolvido** (`D46-N1` Médio).

---

## 4. Auditoria de `D44-N2` — Heartbeat, Cancelamento Tardia de `begin` e Retry de `commit`

### 4.1. Fluxo Inspecionado em [CloudinaryService/index.ts](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/common/services/CloudinaryService/index.ts#L66-L565)
- **Corrida de `beginBadgePersistenceByUrl` vs `stopBadgePersistenceHeartbeat` / `cleanupFailedUploadByUrl`:**
  - `beginBadgePersistenceByUrl` incrementa `sessionSeq`, zera `closed = false`, executa `await confirmCallable({ phase: "begin" })` e revalida `tracked.closed || tracked.sessionSeq !== opSeq || uploadedUrlToSession.get(badgeUrl) !== tracked` antes de gravar `tracked.persistenceToken` e antes de chamar `setInterval` ([L285-L370](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/common/services/CloudinaryService/index.ts#L285-L370)).
  - Se cancelado em voo, lança `PersistenceLeaseLostError` e **não** inicia o timer de heartbeat. Caso o `begin` tenha sido concluído no servidor antes da desconexão local, o recibo fica no estado `"persisting"` com TTL limitado a `45s` (`CLOUDINARY_PERSISTING_LOCK_TTL_MS`), após o qual o scheduler/usuário pode reconciliar se não estiver referenciado.
- **Guarda `committing` e erro transitório em `commitBadgePersistenceByUrl`:**
  - `tracked.committing = true` evita duplo `commit` simultâneo ([L444-L455](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/common/services/CloudinaryService/index.ts#L444-L455)).
  - `shouldDeleteSession` passa a `true` em sucesso, `PersistenceLeaseLostError` ou erros terminais (`failed-precondition`, `aborted`, `invalid-argument`, `permission-denied`). Em erros transitórios (`unavailable` etc.), `tracked` e `persistenceToken` são mantidos no `Map` permitindo retry de `commitBadgePersistenceByUrl` ou envio do token em `cleanupFailedUploadByUrl`, onde o `finally` remove a URL do `Map` mesmo se a callable de limpeza falhar ([L495-L565](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/common/services/CloudinaryService/index.ts#L495-L565)).
- **Resiliência `withFirestoreRetry`:** Confirmado em [src/common/utils/firestoreRetry.ts](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/common/utils/firestoreRetry.ts#L120-L164) que `beforeAttempt` é chamado antes de cada tentativa e imediatamente após o backoff de retry, e `isLeaseLostError` aborta sem retries.

### 4.2. Achado Identificado (`D46-N3` — Baixo)
- **Retenção residual no `Map` para chamadores programáticos diretos e conflito UX em `commit` pós-gravação:**
  - Nos fluxos de UI ([useAddBadge/index.ts](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/ui/modals/AddBadgeClub/hooks/useAddBadge/index.ts#L50-L85), [useCareerModalActions/index.ts](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/ui/modals/EditCareerModal/hooks/useCareerModalActions/index.ts#L180-L220), [EditTeamsService/index.ts](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/ui/modals/EditTeams/services/EditTeamsService/index.ts#L138-L164)), erros disparam `cleanupFailedUploadByUrl`, limpando `uploadedUrlToSession`.
  - Contudo, [ServiceCareer.editCareer](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/common/services/ServiceCareer/index.ts#L120-L162) e [CareerBadgeService.updateTeamBadge](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/ui/modals/AddBadgeClub/services/CareerBadgeService/index.ts#L69-L94) só executam `stopBadgePersistenceHeartbeat` no `finally` sem chamar `cleanupFailedUploadByUrl`. Assim, um chamador direto fora dos hooks de UI que receba falha transitória de `commitBadgePersistenceByUrl` manterá a entrada fechada em `uploadedUrlToSession` até evicção FIFO no limite de `100` entradas (`MAX_TRACKED_UPLOAD_URLS`).
  - Adicionalmente, se a escrita no Firestore tiver sucesso e apenas `commitBadgePersistenceByUrl` falhar transitoriamente (sem retry automático no cliente), o fluxo aciona `cleanupFailedUploadByUrl` (seguro porque o backend promove o recibo referenciado para `confirmed` e não exclui a imagem), mas a UI relata falha ao usuário apesar de os dados já estarem persistidos no Firestore.

**Status de `D44-N2`:** **Resolvido com observação residual menor** (`D46-N3` Baixo).

---

## 5. Auditoria de `D44-N3` — Detecção de Secrets e Chaves Privilegiadas em `.env`

Inspeção de `parseDotEnvFile` e `isSecretOrPrivilegedKey` em [scripts/release-preflight.mjs](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/scripts/release-preflight.mjs#L128-L198) e sonda isolada executada via `node` em diretório temporário:

- **Variantes comprovadamente bloqueadas (`true`) pela sonda D46:**
  `PRIVATEKEY`, `PRIVATE_KEY`, `PRIVATE-KEY`, `privateKey`, `jwtPrivateKey`, `ENCRYPTIONKEY`, `ENCRYPTION_KEY`, `ENCRYPTION-KEY`, `PASSPHRASE`, `DB_PASSPHRASE`, `APIKEY`, `API_KEY`, `API-KEY`, `THIRD_PARTY_APIKEY`, `ACCESS_TOKEN`, `ACCESSTOKEN`, `AUTH_TOKEN`, `SERVICE_ACCOUNT`, `SERVICEACCOUNT`, `CLIENT_SECRET`, `CLIENTSECRET`, `WEBHOOK_SECRET`, `SIGNINGKEY`, `SIGNING_KEY`, `MASTERKEY`, `MASTER_KEY`, `DATABASE_PASSWORD`, `ADMIN_PASS`, `APP_PWD`, `export SECRET_VAL`, `  export   private_token  `, `CREDENTIAL_JSON`, `JWT_CREDENTIAL`, `CLIENT_KEY`, `CLIENTKEY`, `SESSION_KEY`, `BEARER_AUTH`.
- **Variáveis públicas preservadas sem falso positivo (`false`):**
  `PUBLIC_KEY`, `API_PUBLIC_URL`, `LOG_LEVEL`, `APP_THEME_KEY`, `PRIMARY_KEY_ID`.
- **Parsing de arquivo `.env`:** Sonda com `export encryptionKey = "<valor>" # inline comment` e `empty_secret=` reprovou em `prod-functions-env-file` listando as chaves sem vazar `<valor>` (`leaked: false`).
- **Fronteira informativa (`D46-N4`):** Detecção é baseada em nome de chave (adequada ao escopo Firebase Cloud Functions), portanto eventuais URIs com credenciais embutidas em chaves não-padrão (ex.: `DATABASE_URL`) não seriam capturadas por substring no nome.

**Status de `D44-N3`:** **Resolvido**.

---

## 6. Auditoria de `D44-N4` — Preservação de `details.compensationStatus`

Inspeção de `isHttpsErrorLike`, `buildCompensationHttpsError` e `handleUploadBadgeImageRequest` em [functions/src/cloudinaryUpload.ts](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/functions/src/cloudinaryUpload.ts#L2200-L2246) e [L2615-L2750](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/functions/src/cloudinaryUpload.ts#L2615-L2750):

- `isHttpsErrorLike` reconhece tanto `instanceof functions.https.HttpsError` quanto erros `HttpsError` oriundos de outro realm/módulo CJS vs ESM (verificando `Error`, `code` string e `name === "HttpsError"` / `constructor?.name === "HttpsError"` / `"httpErrorCode" in error`).
- Quando `completeUpload` falha e o rollback no Cloudinary é executado:
  - `deleted` / `not_found` -> lança `HttpsError` preservando `code`/`message` originais (se `isHttpsErrorLike`) ou `unavailable`, com `details.compensationStatus = "compensated"`.
  - `http_error` / erro genérico -> `details.compensationStatus = "compensation_failed"`.
  - `timeout` / `ambiguous` -> `details.compensationStatus = "unknown"`.
- `buildCompensationHttpsError` preserva propriedades diagnósticas não sensíveis (como `reason`) e remove explicitamente chaves bloqueadas (`publicId`, `persistenceToken`, `uid`, `secret`, `token`, `apiSecret`, `apiKey`), garantindo compatibilidade com `error instanceof functions.https.HttpsError` no `catch` externo ([L2732](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/functions/src/cloudinaryUpload.ts#L2732)).
- Observação menor: nos pontos fora desse rollback (`reserveUpload` em [L2478](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/functions/src/cloudinaryUpload.ts#L2478) e no `catch` externo em [L2732](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/functions/src/cloudinaryUpload.ts#L2732)), a checagem continua usando `instanceof` direto (relevante apenas para mocks multi-realm injetados, pois erros nativos do módulo já são instâncias diretas).

**Status de `D44-N4`:** **Resolvido**.

---

## 7. Auditoria de `D44-N5` — Proveniência do Manifesto, Build das Functions e CI

Inspeção de [scripts/generate-functions-build-manifest.mjs](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/scripts/generate-functions-build-manifest.mjs#L1-L360), [functions/package.json](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/functions/package.json#L1-L21), [.github/workflows/ci.yml](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/.github/workflows/ci.yml#L65-L95) e [scripts/release-preflight.mjs](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/scripts/release-preflight.mjs#L440-L560):

- **Sonda independente dos 10 cenários de adulteração em `%TEMP%` (`task-6234`):**
  1. Alterar `.ts` sem recompilar (`1_edit_ts_no_compile`): **Bloqueado** no `verify` e na regeneração manual (`regen`).
  2. Alterar `.js` em `functions/lib/` (`2_edit_js`): **Bloqueado** no `verify` e no `regen`.
  3. Alterar `.js.map` (`3_edit_map`): **Bloqueado** (`Source map de functions/lib/mod.js ausente ou adulterado.`).
  4. Remover `.js` (`4_delete_js`): **Bloqueado** (`Artefato compilado ausente`).
  5. Adicionar `.js` órfão (`5_orphan_js`): **Bloqueado** (`Artefato .js órfão em functions/lib`).
  6. Adulterar `build-manifest.json` (`6_tamper_manifest`): **Bloqueado** (`divergência SHA-256`).
  7. Alterar `functions/tsconfig.json` (`7_edit_tsconfig`): **Bloqueado** (`tsconfig.json foi alterado`).
  8. Rodar `generateFunctionsBuildManifest` após editar `.ts` sem recompilar (`8_manual_regen_after_ts_edit`): **Bloqueado**.
  9. Falsificar `mtime` antigo no `.ts` alterado + regeneração manual (`9_spoof_mtime_manual_regen`): **Bloqueado** (comparação limpa com `tsc` em diretório temporário pega divergência byte a byte).
  10. Compilação diferente / `.js` adulterado mantendo símbolos exportados + regeneração manual:
      - `10b` (**com** `functions/node_modules/typescript` presente, caso padrão de dev/CI): **Bloqueado** por `verifyFunctionsCompiledOutputMatchesTsc`.
      - `10a` (**sem** `functions/node_modules/typescript` presente — **Achado `D46-N2` Baixo**): `verifyFunctionsCompiledOutputMatchesTsc` retorna `{ checked: false, reason: "tsc_unavailable" }` sem erro, permitindo que `generateFunctionsBuildManifest` emita manifesto `"structural-verified"` sobre o `.js` adulterado e que `verifyFunctionsBuildManifest` retorne `{ ok: true }` nesse ambiente sem compilador. O mesmo fallback silencioso ocorreria no `release-preflight --mode=production` caso executado após `npm prune --omit=dev` (já que `typescript` está em `devDependencies` em `functions/package.json`).

- **Integração no CI (`.github/workflows/ci.yml`):** Job `functions-quality` executa `npm ci` (que instala `typescript`), `npm run build`, `node ../scripts/generate-functions-build-manifest.mjs --verify-only` e `npm audit --omit=dev` + `npm audit`.

**Status de `D44-N5`:** **Parcialmente resolvido** (`D46-N2` Baixo pelo fallback silencioso quando `tsc` está ausente).

---

## 8. Qualidade e Cobertura dos Testes da D45

- **`src/test/securityRemediationD45.test.ts` (35/35 testes aprovados na D46):** Boa cobertura de comportamento real usando loja em memória para os fluxos de `handleReconcilePendingBadgeUploadsRequest`, `handleReactivateExhaustedBadgeReceiptsRequest`, `handleUploadBadgeImageRequest` (3 cenários de `compensationStatus`), timers falsos para `begin` em voo em `CloudinaryService`, retry/retenção em erro transitório de `commit`, variantes de chaves em `isSecretOrPrivilegedKey` e verificação de manifesto com `tsc` em `%TEMP%`.
- **`tests/integration/cloudinary-upload.test.ts` (7/7 testes aprovados no Emulator na D46):** O 7º caso cobre paginação de usuário único acima de 50 esgotados (`limit: 5`, 12 elegíveis + 60 esgotados), concorrência real com barreira em voo (`cleaning_in_progress`), e reativação controlada na callable real `reactivateExhaustedBadgeUploads`. **Lacuna observada (`D46-N4`):** Não há teste de integração ou unitário exercitando `listRecoverableReceipts` com **múltiplos usuários em `mode: "scheduled"`** quando um usuário anterior acumula ≥ `250` recibos não elegíveis — exatamente o cenário do achado `D46-N1`.

---

## 9. Verificações Executadas na D46 (Diretamente Observadas)

### 9.1. Verificações Executadas e Aprovadas
| Comando | Escopo / Resultado Real Observado |
| --- | --- |
| `npm run typecheck` | Código de saída `0` (`tsc -b` aprovado). |
| `npm run typecheck:tests` | Código de saída `0` (`tsc -p tsconfig.test.json --noEmit` aprovado). |
| `npm run lint` | Código de saída `0` (`0` erros, `8` warnings preexistentes em arquivos fora da D45). |
| `npm --prefix functions run build` | Código de saída `0` (`tsc && generate-functions-build-manifest.mjs`, 5 módulos verificados). |
| `node scripts/generate-functions-build-manifest.mjs --verify-only` | Código de saída `0` (`Verified Functions build manifest (5 modules)`). |
| `npm run build` | Código de saída `0` (Vite bundle gerado em `dist/`). |
| `npm audit --omit=dev` (raiz) | Código de saída `0` (`found 0 vulnerabilities`). |
| `npm --prefix functions audit --omit=dev` | Código de saída `0` (`found 0 vulnerabilities`). |
| `npm run release:preflight -- --mode=emulator` | Código de saída `0` (`APROVADO para modo "emulator"`, 9 PASS, 1 WARN de `firestore.rules` permitido fora de `production`). |
| `npx vitest run` (9 arquivos direcionados: `releaseEngineeringD27`, `productionSecurityScriptsD31`, `cloudinaryServiceD33`, `securityRemediationD41`, `securityRemediationD43`, `securityRemediationD45`, `lineupQuotaFallback`, `playerStatsQuotaFallback`, `reconcileMatchQuotaFallback`) | Código de saída `0` — **9 arquivos / 88 testes aprovados** (incluindo `35/35` em `securityRemediationD45.test.ts`). |
| `node tests/integration/run-emulators.mjs tests/integration/cloudinary-upload.test.ts` | Código de saída `0` — **1 arquivo / 7 testes aprovados** no Firebase Emulator real (Auth, Firestore, Functions). |
| Sonda isolada Node (`%TEMP%`, removida ao final) | Testou 42 chaves/variantes em `isSecretOrPrivilegedKey`, `.env` com `export`/caixa mista/`#`/vazio (`leaked: false`), e cenários `1` a `10b` do manifesto (`1`–`9` e `10b` bloqueados; `10a` revelou `D46-N2`). |

### 9.2. Verificações Executadas com Reprovação Esperada (Ambiente Externo / Pré-requisitos de Produção)
- `npm run release:preflight -- --mode=production`: Código de saída `1` (**10 bloqueadores externos esperados** neste ambiente sem credenciais/exportação de produção: `firestore-rules-production`, `prod-frontend-env`, `prod-firebaserc`, `prod-functions-env-file`, `prod-shared-catalog-uid`, `prod-secret-manager`, `prod-cloudinary-backend`, `prod-cloudinary-frontend`, `prod-appcheck-enforcement`, `dist-no-secret-leak` por compilação local com flags de emulator). Os 7 checks internos (`node-runtime`, `functions-engine`, `no-vite-football-token`, `functions-declarations`, `functions-build-artifact`, `firebase-json-functions`, `prod-no-emulator`) passaram.

### 9.3. Verificações Não Executadas na D46
- Suíte unitária completa (`npm run test:run`), suíte completa de integração no Emulator (`npm run test:integration` fora de `cloudinary-upload.test.ts`) e suíte E2E Playwright não foram executadas nesta auditoria focada nas correções D45 (não há resultado novo da D46 para esses conjuntos completos).

---

## 10. Classificação Consolidada dos Achados e Recomendação Final

| ID | Severidade | Área | Resumo Objetivo |
| --- | --- | --- | --- |
| **`D46-N1`** | **Médio** | `functions/src/cloudinaryUpload.ts` (`listRecoverableReceipts` / `reactivateExhaustedReceipts`) | Starvation multi-usuário em `mode: "scheduled"` (e `"operator"`) quando usuários iniciais acumulam ≥ `maxScanBudget` (`250`/`200`) recibos não elegíveis em `recoverableStates`, impedindo que usuários subsequentes sejam alcançados. |
| **`D46-N2`** | **Baixo** | `scripts/generate-functions-build-manifest.mjs` / `release-preflight.mjs` | Fallback silencioso `tsc_unavailable` permite geração/validação `"structural-verified"` sem comparação byte a byte do `tsc` quando `functions/node_modules/typescript` está ausente. |
| **`D46-N3`** | **Baixo** | `CloudinaryService/index.ts` + `ServiceCareer.editCareer` / `CareerBadgeService.updateTeamBadge` | Chamadores diretos fora dos hooks de UI não limpam entradas fechadas em `uploadedUrlToSession` após erro transitório de `commit`; falha transitória de `commit` pós-escrita Firestore gera toast de erro mesmo com o badge já salvo (ativo preservado no backend). |
| **`D46-N4`** | **Informativo** | Preflight `.env` e cobertura de testes | `isSecretOrPrivilegedKey` é baseado em nome (URIs com senha em chaves genéricas como `DATABASE_URL` não são inspecionadas por valor); falta teste multi-usuário de starvation para `listRecoverableReceipts`. |

### Resumo dos Achados D44
- **`D44-N1`**: Parcialmente resolvido (corrigido em paginação por usuário único e dead-letter, pendente `D46-N1` no scan multi-usuário agendado).
- **`D44-N2`**: Resolvido (observação menor `D46-N3` para chamadores programáticos diretos / UX pós-gravação).
- **`D44-N3`**: Resolvido.
- **`D44-N4`**: Resolvido.
- **`D44-N5`**: Parcialmente resolvido (forte sob `npm ci` com `tsc` presente; pendente endurecimento fail-closed `D46-N2` para `tsc_unavailable`).

### Veredito Final
**NÃO APROVADO PARA PRÓXIMA ETAPA**

**Motivo objetivo:** Permanece **1 achado interno de severidade Média (`D46-N1`)** que compromete a garantia multi-usuário de `reconcileOrphanBadgeReceiptsScheduled` sob presença de recebimentos não elegíveis em usuários anteriores, além do endurecimento de proveniência **`D46-N2`** (`--verify-only` / `production` preflight não devem aceitar fallback silencioso sem compilador `tsc`). Corrigindo `D46-N1` (ex.: orçamento por usuário por rodada + persistência de cursor entre usuários ou `collectionGroup` com índice composto para estados realmente elegíveis/round-robin estrito por página) e `D46-N2` (exigir `verified` via `tsc` em `--verify-only` / `production` e bloquear regeneração manual `structural-verified`), o conjunto interno estará apto para aprovação antes da resolução dos pré-requisitos externos de deploy em produção.
