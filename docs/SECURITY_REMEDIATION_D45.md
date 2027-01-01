# Fase D45 — Remediação Técnica dos Achados D44-N1 a D44-N5

Data de conclusão: 2026-12-30  
Branch / HEAD: `main` @ `d0614fc`  
Escopo: Correção integral dos achados `D44-N1` (moderado), `D44-N2`, `D44-N3`, `D44-N4` (baixos) e mitigação de proveniência `D44-N5` (informativo) reportados em [INDEPENDENT_SECURITY_AUDIT_D44.md](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/docs/INDEPENDENT_SECURITY_AUDIT_D44.md).

---

## 1. Resumo e Veredicto Técnico

Todos os cinco achados identificados na auditoria independente D44 foram endereçados com validações pós-edição completas (`npm run typecheck`, `npm run typecheck:tests`, `npm run lint`, `npm run build`, `npm --prefix functions run build`, `--verify-only`, audits sem vulnerabilidades, `release:preflight` e suítes integrais unitária **`218/218` / `1.959/1.959`** e de integração **`34/34` / `273/273`** nos Emuladores Firebase reais):

- **`D44-N1`:** Eliminado risco de starvation na consulta de recibos recuperáveis com paginação por cursor (`startAfter`), alternância justa entre usuários no modo `"scheduled"`, estado terminal explícito `"cleanup_exhausted"`, log estruturado dead-letter e política controlada/limitada de reativação (`handleReactivateExhaustedBadgeReceiptsRequest` e callable `reactivateExhaustedBadgeUploads`).
- **`D44-N2`:** Corrigidas as corridas de cancelamento pós-`begin` em voo (`tracked.sessionSeq` + checagem de sessão fechada antes de iniciar `setInterval`) e preservação do `persistenceToken` em falhas transitórias de `commitBadgePersistenceByUrl` (sem vazar timers ou manter sessões após conclusão/perda definitiva de lease).
- **`D44-N3`:** Endurecida `isSecretOrPrivilegedKey` e `parseDotEnvFile` em [release-preflight.mjs](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/scripts/release-preflight.mjs) contra variantes sem sublinhado, capitalização mista, prefixo `export ` e comentários inline, mantendo zero falsos positivos em chaves públicas legítimas e jamais exibindo valores.
- **`D44-N4`:** Criada verificação estrutural cross-module `isHttpsErrorLike` + helper `buildCompensationHttpsError` em `handleUploadBadgeImageRequest`, preservando `details.compensationStatus` (`"compensated"`, `"compensation_failed"`, `"unknown"`) também quando `completeUpload` lança `HttpsError`, removendo quaisquer chaves internas sensíveis (`publicId`, tokens, segredos).
- **`D44-N5`:** Integrada verificação de proveniência por recompilação limpa em diretório temporário (`verifyFunctionsCompiledOutputMatchesTsc` contra `functions/tsconfig.json`), `tsconfigSha256` no manifesto, rejeição à regeneração manual de `build-manifest.json` sobre fontes alterados/mais recentes ou `.js` defasados, escrita atômica e etapa dedicada `--verify-only` no job `functions-quality` de [.github/workflows/ci.yml](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/.github/workflows/ci.yml).

---

## 2. Detalhamento das Correções e Arquivos Modificados

### 2.1. `D44-N1` — Paginação sem Starvation, Dead-Letter e Reativação Controlada
- **Arquivos:** [functions/src/cloudinaryUpload.ts](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/functions/src/cloudinaryUpload.ts), [functions/src/index.ts](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/functions/src/index.ts)
- **Decisões Técnicas:**
  - `listRecoverableReceipts` utiliza paginação com cursor `startAfter(lastDoc)` por usuário, `pageSize` limitado (`Math.min(Math.max(limit * 2, 50), 100)`), deduplicação por `uid:publicId`, rodadas balanceadas por usuário em `"scheduled"` (`perUserRoundCap`) e orçamento explícito de leitura (`maxScanBudget = Math.max(limit * 10, CLOUDINARY_RECOVERY_MAX_SCAN_DOCS)` onde `CLOUDINARY_RECOVERY_MAX_SCAN_DOCS = 250`) — evitando tanto leituras ilimitadas quanto starvation acima de 50 documentos esgotados/em backoff.
  - Estado terminal explícito `"cleanup_exhausted"` fora de `recoverableStates`: na 5ª falha (`CLOUDINARY_MAX_RECOVERY_ATTEMPTS = 5`), tanto `finishCleanup` quanto `markCompensated` gravam `state: "cleanup_exhausted"`, `nextRecoveryAtMs: null`, `cleanupExhaustedAtMs: nowMs`, preservam histórico/contadores e emitem log estruturado `ERROR` (dead-letter).
  - **Política de Dead-Letter e Reativação Controlada:**
    - A função agendada (`reconcileOrphanBadgeReceiptsScheduled`) **nunca** reativa recibos `"cleanup_exhausted"`, eliminando loops infinitos.
    - A reativação explícita via `handleReactivateExhaustedBadgeReceiptsRequest` / callable `reactivateExhaustedBadgeUploads` (`region("us-central1")`, `enforceAppCheck: enforceAppCheckInProd`, limite de taxa `cloudinaryCleanup`, escopo estrito em `auth.uid` e rejeição de payload arbitrário) exige transação atômica por recibo, respeitando **cooldown mínimo** (`CLOUDINARY_REACTIVATION_COOLDOWN_MS = 30 * 60_000`) e **teto máximo** de reativações (`CLOUDINARY_MAX_RECOVERY_REACTIVATIONS = 2`). Recibos `"confirmed"` e `"cleaned"` nunca são alterados, e toda exclusão posterior continua exigindo varredura fail-closed em `defaultIsBadgeReferencedInCareers` e reconfirmação de lease antes de `/destroy`.

### 2.2. `D44-N2` — Corridas de Cancelamento no `begin` e Retenção de Token no `commit`
- **Arquivo:** [src/common/services/CloudinaryService/index.ts](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/common/services/CloudinaryService/index.ts)
- **Garantias de Lease e Compensação:**
  - Adicionados `sessionSeq` e `committing` em `TrackedUploadSession`.
  - Após `await confirmCallable({ phase: "begin" })`, `beginBadgePersistenceByUrl` valida `tracked.closed || tracked.sessionSeq !== opSeq || uploadedUrlToSession.get(badgeUrl) !== tracked`. Se o lease tiver sido cancelado/fechado enquanto o `begin` estava em voo, lança `PersistenceLeaseLostError` e **não** inicia o timer `setInterval`.
  - `commitBadgePersistenceByUrl` rejeita commits concorrentes em andamento (`tracked.committing`), encerra deterministicamente o heartbeat e só remove a entrada de `uploadedUrlToSession` quando o commit conclui com sucesso ou falha definitivamente por perda/invalidação de lease (`PersistenceLeaseLostError` / códigos de pré-condição). Em falhas transitórias (`functions/unavailable`, timeouts/rede), mantém `tracked.persistenceToken` preservado no mapa com timer desligado para permitir retry de commit ou compensação autenticada via `cleanupFailedUploadByUrl` (que sempre limpa a entrada em seu próprio `finally`).

### 2.3. `D44-N3` — Detecção de Secrets sem Separadores em `functions/.env`
- **Arquivo:** [scripts/release-preflight.mjs](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/scripts/release-preflight.mjs)
- **Correção:**
  - `parseDotEnvFile` passa a normalizar prefixo opcional `export ` e remover comentários inline fora de aspas (`#...`), alinhando-se ao comportamento do `dotenv`.
  - `isSecretOrPrivilegedKey` normaliza a chave removendo `_` e `-` e verifica tokens sensíveis como `SECRET`, `TOKEN`, `PASSWORD`, `PASSWD`, `PASSPHRASE`, `PRIVATEKEY`, `PRIVATECERT`, `APIKEY`, `CREDENTIAL`, `AUTHKEY`, `SIGNINGKEY`, `ENCRYPTIONKEY`, `ENCRYPTKEY`, `DECRYPTKEY`, `MASTERKEY`, `ACCESSKEY`, `SERVICEACCOUNT`, `HMACKEY`, `JWTKEY`, `SESSIONKEY`, `CLIENTKEY`, `WEBHOOKKEY`, `BEARER`, além de `PASS`/`PWD` delimitados e chaves privilegiadas (`SHARED_CATALOG_UID`, `ENABLE_APP_CHECK_ENFORCEMENT`, `GOOGLE_APPLICATION_CREDENTIALS`, `FIREBASE_TOKEN`), sem bloquear variáveis públicas legítimas (`LOG_LEVEL`, `PUBLIC_LOG_FORMAT`, `UI_THEME_KEY`, `APP_LOCALE_KEY`) e sem imprimir nenhum valor.

### 2.4. `D44-N4` — Preservação de `details.compensationStatus` em `HttpsError`
- **Arquivo:** [functions/src/cloudinaryUpload.ts](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/functions/src/cloudinaryUpload.ts)
- **Correção:**
  - `isHttpsErrorLike` reconhece `HttpsError` tanto via `instanceof` quanto estruturalmente entre limites CJS/ESM, e `buildCompensationHttpsError` preserva `code`, `message` e detalhes seguros originais acrescentando `compensationStatus` (`"compensated"`, `"compensation_failed"` ou `"unknown"`) e descartando chaves sensíveis (`publicId`, `persistenceToken`, `uid`, `secret`, `token`, `apiSecret`, `apiKey`).

### 2.5. `D44-N5` — Proveniência SHA-256 do Build e Validação na CI
- **Arquivos:** [scripts/generate-functions-build-manifest.mjs](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/scripts/generate-functions-build-manifest.mjs), [scripts/release-preflight.mjs](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/scripts/release-preflight.mjs), [.github/workflows/ci.yml](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/.github/workflows/ci.yml)
- **Estratégia de Proveniência:**
  - `verifyFunctionsCompiledOutputMatchesTsc` recompila `functions/tsconfig.json` em diretório temporário isolado (`os.tmpdir()`, limpo em `finally`) e comprova igualdade byte a byte (SHA-256) entre todos os `.js` emitidos e `functions/lib/*.js`.
  - Mesmo fora de ambiente com `tsc` (mocks unitários), `generateFunctionsBuildManifest` recusa gerar manifesto se houver fonte `.ts` com `mtime` posterior ao `.js`, exports faltando ou `.js` órfãos, gravando `provenance` (`mode`, `compilerVersion`, `tsconfigSha256`) de forma atômica via arquivo temporário + rename.
  - Exposta flag `--verify-only` (`verifyFunctionsBuildManifest`), executada no job `functions-quality` de `.github/workflows/ci.yml` logo após `npm run build` e integrada ao `release-preflight.mjs`.

---

## 3. Testes Criados / Expandidos e Resultados

- **Novo arquivo unitário:** [securityRemediationD45.test.ts](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/test/securityRemediationD45.test.ts) (`35/35` casos aprovados) cobrindo dead-letter `cleanup_exhausted`, cooldown e teto de reativação, isolamento no lote, resposta tardia de `begin`, retenção/retry/limpeza com token em falha transitória de commit, `28` variantes parametrizadas de `isSecretOrPrivilegedKey` + preflight `.env` sem vazamento, `compensationStatus` em `HttpsError` (`compensated`, `compensation_failed`, `unknown`) e proveniência SHA-256 + recusa de regeneração manual sobre `.js` obsoleto.
- **Expansão de integração real no Emulator:** [cloudinary-upload.test.ts](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/tests/integration/cloudinary-upload.test.ts) (`7/7` casos aprovados) adicionando paginação sem starvation acima de `60` recibos esgotados + `12` frescos em páginas de `5`, colisão concorrente real em `cleaning_in_progress` no Firestore Emulator com barreira em `/destroy`, reativação controlada e invocação HTTP Emulator de `reactivateExhaustedBadgeUploads` (`{}` válido e rejeição `functions/invalid-argument`).

### Validações Finais Pós-Última Edição

| Comando | Resultado | Contagem / Observações | Exit Code |
| --- | --- | --- | --- |
| `npm --prefix functions run build` | Aprovado | Compilação `tsc` + geração atômica de `build-manifest.json` | `0` |
| `node scripts/generate-functions-build-manifest.mjs --verify-only` | Aprovado | `5` módulos verificados com proveniência `tsc-verified` | `0` |
| `npm run typecheck` | Aprovado | `0` erros | `0` |
| `npm run typecheck:tests` | Aprovado | `0` erros | `0` |
| `npm run lint` | Aprovado | `0` erros (`8` warnings preexistentes) | `0` |
| `npm run build` | Aprovado | Bundle Vite produzido em `dist/` (`15.63s`) | `0` |
| `npm audit --omit=dev` | Aprovado | `found 0 vulnerabilities` | `0` |
| `npm --prefix functions audit` e `audit --omit=dev` | Aprovado | `found 0 vulnerabilities` | `0` |
| `npm run release:preflight -- --mode=emulator` | Aprovado | `9 PASS`, `1 WARN` esperado (`8` callables + manifesto) | `0` |
| `npm run release:preflight -- --mode=production` | Reprovado (esperado) | Fail-closed nos `10` bloqueadores externos de infraestrutura | `1` |
| Sonda temporária `cmt-d45-probe.mjs` | Aprovado | Confirmou bloqueio de `ENCRYPTION_KEY`/`PASSPHRASE`/`PRIVATEKEY`/`APIKEY` e `MANUAL_REGEN_BLOCKED=true` | `0` |
| `npm run test:run` | **Aprovado** | **218/218 arquivos, 1.959/1.959 testes** (`276.85s`) | `0` |
| `npm run test:integration` | **Aprovado** | **34/34 arquivos, 273/273 testes** nos Emuladores reais (`232.99s`) | `0` |

---

## 4. Riscos Residuais e Itens Externos para Produção

- **Riscos residuais locais de código:** A guarda `assertBadgePersistenceLeaseActive` no frontend segue sendo uma checagem pré-tentativa em memória (sujeita a latência de rede em `updateDoc` já em voo ou throttling do timer em segundo plano), permanecendo mitigada pela varredura backend fail-closed (`defaultIsBadgeReferencedInCareers`). A paginação de `listRecoverableReceipts` limita o orçamento de leitura por execução em `CLOUDINARY_RECOVERY_MAX_SCAN_DOCS = 250` (`Math.max(limit * 10, 250)`), exigindo múltiplos ciclos de 15 min se houver grande acúmulo simultâneo de documentos ativos no mesmo dia.
- **Pré-requisitos externos obrigatórios antes do deploy em produção (`10` bloqueadores do preflight):** exportar e versionar `firestore.rules` reais em `firebase.json`, configurar `.firebaserc`, `functions/.env.<projectId>`, secrets `FOOTBALL_DATA_API_TOKEN` e `CLOUDINARY_API_SECRET` no Secret Manager, variáveis frontend `VITE_FIREBASE_*` + `VITE_FIREBASE_APPCHECK_SITE_KEY` + `VITE_CLOUDINARY_CLOUD_NAME`, `ENABLE_APP_CHECK_ENFORCEMENT="true"`, rebuild de `dist/` sem configuração de emulador e deploy das Functions para criação remota do job `reconcileOrphanBadgeReceiptsScheduled` no Cloud Scheduler.
