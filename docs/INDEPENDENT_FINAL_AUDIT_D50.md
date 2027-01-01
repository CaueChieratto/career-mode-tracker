# AUDITORIA INDEPENDENTE FINAL, VALIDAÇÃO D49 E ENCERRAMENTO DO PROJETO — FASE D50

**Projeto:** `carrer-mode-tracker`  
**Fase:** D50 — Auditoria Independente Final (Modo Estritamente Read-Only)  
**Branch:** `main`  
**HEAD de referência:** `d0614fc`  
**Veredicto Final:** **ENCERRAMENTO TÉCNICO APROVADO** *(com 10 bloqueadores externos de infraestrutura ainda requeridos antes de deploy em produção)*

---

## 1. Objetivo e Escopo da Auditoria

Esta auditoria independente final (`D50`) verificou diretamente no código-fonte, scripts de release, Cloud Functions, regras de compilação, testes unitários e execução real nos Firebase Emulators se:

1. Os quatro achados apontados pela D48 (`D48-N1` a `D48-N4`) foram efetivamente corrigidos na D49 (`docs/SECURITY_REMEDIATION_D49.md`).
2. As alterações da D49 introduziram ou não regressões nas proteções de segurança estabelecidas nas fases `D27`–`D47`.
3. Todas as validações estáticas, builds, preflights, auditorias de dependências, suítes unitárias e suítes de integração no Emulator são reproduzíveis no estado atual.
4. Riscos residuais (`D46-N3`, `D46-N4`, `D48-N5`) e bloqueadores externos de infraestrutura estão classificados com precisão, permitindo decisão objetiva de encerramento do ciclo sem abertura automática de nova fase (`D51`).

Nenhum arquivo de código, configuração ou teste foi editado, criado ou excluído nesta auditoria além deste relatório final (`docs/INDEPENDENT_FINAL_AUDIT_D50.md`).

---

## 2. Baseline Git Inicial e Estado Final

| Momento | Branch | HEAD | Entradas `git status --short` | Observação |
| :--- | :--- | :--- | :---: | :--- |
| Início D50 (pré-relatório) | `main` | `d0614fc` | `246` | Trabalho acumulado até D49 intacto (`docs/SECURITY_REMEDIATION_D49.md` e `src/test/securityRemediationD49.test.ts` presentes) |
| Final D50 (pós-relatório) | `main` | `d0614fc` | `247` | Única adição em D50: `docs/INDEPENDENT_FINAL_AUDIT_D50.md` |

Nenhuma operação destrutiva de Git foi executada; nenhum commit, push, merge ou deploy foi realizado.

---

## 3. Metodologia e Comandos Executados

### 3.1. Inspeção Estática e Leitura Direta de Código
- Scripts de build e release: `scripts/release-preflight.mjs` (linhas 1–315, 420–690, 1245–1320) e `scripts/generate-functions-build-manifest.mjs` (linhas 1–560).
- Backend Functions: `functions/src/index.ts` (linhas 1–180) e `functions/src/cloudinaryUpload.ts` (linhas 1–95, 375–410, 470–560, 1160–2150, 2335–2500, 3325–3365, 3745–4075).
- Serviço frontend e CI: `src/common/services/CloudinaryService/index.ts` (linhas 1–485) e `.github/workflows/ci.yml` (linhas 1–120).
- Suítes de teste e referências: `src/test/securityRemediationD41.test.ts`, `D43`, `D45`, `D47`, `D49`, `tests/integration/cloudinary-upload.test.ts` e `docs/INDEPENDENT_SECURITY_AUDIT_D46.md`.

### 3.2. Reprodução de Verificações e Sonda Adversa CLI
- Sonda adversa isolada em `%TEMP%` executando o binário real `scripts/release-preflight.mjs --mode=production --json` como subprocesso sobre cópia do build compilado (caso legítimo vs. caso adulterado D48).
- Reexecução completa de `typecheck`, `typecheck:tests`, `lint`, `functions build`, `verify-only` do manifesto, `vite build`, `release:preflight` (`emulator` e `production`), `npm audit --omit=dev` (raiz e `functions/`), `npm run test:run` (`220` arquivos) e `npm run test:integration` (`34` arquivos).

---

## 4. Avaliação Individual dos Achados D48 (`D48-N1` a `D48-N4`)

### 4.1. `D48-N1` — Integridade do Manifesto e Bypass no `release-preflight` — **COMPROVADO / RESOLVIDO**

- **Inspeção de código (`scripts/release-preflight.mjs:442-620`):**
  - Confirmado `requiresStrictManifest = mode === "production" || hasFunctionsTsConfig || hasManifest`, independente da existência de sourcemaps (`.js.map`).
  - Confirmado que `!hasManifest` falha imediatamente quando `requiresStrictManifest` é verdadeiro (`staleArtifactReason`).
  - Confirmado que com manifesto presente: valida presença de `.js` para cada `.ts`, bloqueia `.js` órfãos em `functions/lib/`, valida `srcSha256` e `jsSha256` por arquivo, exige `provenance.mode === "tsc-verified"`, exige `tsconfigSha256` não vazio compatível com `functions/tsconfig.json`, e executa `verifyFunctionsCompiledOutputMatchesTsc(rootDir)` recompilando `functions/src` em `%TEMP%` via `functions/node_modules/typescript` (rejeitando `tsc` ausente ou incompatível).
  - Confirmado via `Select-String` que `verifyTsc` **não existe** em nenhuma branch de `scripts/release-preflight.mjs` — qualquer parâmetro externo `{ verifyTsc: false }` passado a `evaluateReleasePreflight` é completamente ignorado.
- **Sonda CLI D48 reproduzida em D50 (`%TEMP%` isolado via subprocesso Node real):**
  - **Cópia íntegra** (com `functions/src`, `functions/lib`, `build-manifest.json`, `.js.map` e symlink `typescript`): check `functions-build-artifact` retornou `status: "pass"` (`"Build compilado functions/lib atualizado para todos os 5 fonte(s) de functions/src/."`).
  - **Sonda adversa D48** (1. removeu `build-manifest.json`; 2. removeu todos os `.js.map`; 3. removeu `functions/node_modules/typescript`; 4. anexou `exports.extraBackdoorProbe = true;` em `cloudinaryUpload.js` preservando exports; 5. executou `node scripts/release-preflight.mjs --mode=production --json`): retornou `exitCode: 1`, `ok: false`, e check `functions-build-artifact` falhou com `"Manifesto functions/lib/build-manifest.json ausente (obrigatório para comprovar proveniência tsc-verified do build). Execute npm --prefix functions run build."`.
- **Cobertura automatizada:** `src/test/securityRemediationD49.test.ts` (`4` testes dedicados para `D48-N1`, aprovados em `2808ms` dentro de `test:run`) além de `D33`, `D37`, `D39`, `D41`, `D43`, `D45` e `D47`.
- **Classificação:** **COMPROVADO** (resolução completa, testada tanto via API quanto via CLI real).

### 4.2. `D48-N2` — Progresso Intra-Usuário e Starvation em Frotas Grandes — **COMPROVADO COM DISTINÇÃO DE AMBIENTE DE ESCALA**

- **Inspeção de código (`functions/src/cloudinaryUpload.ts:1173-1418`, `1831-2150`):**
  - `rotateUserRefsFromCursor` ordena usuários deterministicamente e rotaciona a partir de `lastUserId`.
  - `collectMultiUserFairRoundRobin` aceita `initialUserDocCursors` e `progressOut`:
    - Calcula `stepPageSize = max(5, min(25, floor(maxScanBudget / max(orderedUsers.length * 2, 2))))` para frotas multiusuário.
    - Armazena `prevCursor` por item em `bufferedItems`. Quando um usuário interrompe antes de emitir todos os itens da página (`perUserRoundCap` ou `shouldStop()`), `nextUserDocCursors[uid]` aponta exatamente para `buf[0].prevCursor` (logo antes do próximo elegível pendente), evitando omissão permanente e re-leitura repetida.
    - Quando a página se esgota sem buffer restante (`docs.length === 0` ou `docs.length < fetchLimit`), remove a chave do usuário de `nextUserDocCursors`.
    - Caso nenhum item da página seja elegível e a página não tenha se esgotado, salva `pageLastDoc.id`.
    - `syncProgressOut()` propaga `progressOut` após cada leitura/emissão para preservar progresso parcial em exceções.
  - `listRecoverableReceipts` (`scheduled`) e `reactivateExhaustedReceipts` (`operator`) usam `.orderBy(FieldPath.documentId())` com `.startAfter(cursorId)` (string de ID do documento), permitindo retomar após exclusão física do documento usado como cursor sem leituras extras.
  - `pruneAndCapUserDocCursors` filtra usuários ausentes e aplica teto `CLOUDINARY_MAX_PERSISTED_USER_CURSORS = 500`.
- **Comparação quantitativa do cenário adverso D48 (80 usuários × (8 inelegíveis + 1 elegível)):**
  - **Antes (D48):** `5` execuções × `250` leituras = **`1.250` leituras**, avançando por `<= 50` usuários na rodada e voltando sempre ao início de cada usuário sem cursor de documento; **`0` recibos limpos**.
  - **Depois (D49):** Em `src/test/securityRemediationD49.test.ts` (chamando `collectMultiUserFairRoundRobin` em loop de `5` execuções com `limit: 25`, `maxScanBudget: 250`, `singleUserPageSize: 50`, `isMultiUser: true`), `stepPageSize = 5` lê inicialmente `50 × 5 = 250` na execução 1 (salvando `d_04` para os `50` primeiros), e nas execuções `2`..`5` avança pelos cursors salvos até alcançar e emitir **`80/80` recibos elegíveis únicos** em **`5` execuções**, mantendo cada execução estritamente `<= 250` leituras e drenando `100%` dos cursores ao término das páginas restantes.
- **Verificação específica da exigência de cobertura (80 e 100 usuários com >=5 execuções e persistência real):**
  - **Em testes unitários (`src/test/securityRemediationD49.test.ts`):** existem cenários explícitos para **80 usuários** (`80 × (8 inelegíveis + 1 elegível)` em `5` execuções `<= 250` reads -> `80/80` limpos) e **100 usuários** (`100` usuários com inserções e remoções dinâmicas de usuários, usuários vazios, exclusão de documento cursor e erro isolado transitório em `f_005`), além de corte exato em página multi-item e erro no meio de `onEmitItem`. Contudo, esses testes de `80` e `100` usuários simulam o cursor persistido em variáveis de memória JS entre chamadas diretas de `collectMultiUserFairRoundRobin` — **não usam Firestore Emulator**.
  - **No Firebase Emulator real (`tests/integration/cloudinary-upload.test.ts`):** o caso `D49 Emulator real` testa **60 usuários em lote** (`uid_d49_f_000`..`059`, cada um com `7` docs `pending_persistence` + `1` `compensation_pending`, `480` documentos novos no Firestore real além dos usuários de casos anteriores no mesmo Emulator), executando `6` chamadas (`run1`..`run6`) com persistência real em `_uploadReceipts/cloudinaryBadge.reconcileCursorState`, exclusão física de `badge_a004` em `uid_d49_f_005`, e limpando **`60/60`** sem omissão nem duplicação.
  - **Avaliação honesta:** O algoritmo, justiça entre usuários, progresso entre execuções e escala de `80`/`100` usuários estão **comprovados**, mas com a **ressalva objetiva** de que no Emulator real a carga em lote explícita foi de **60 usuários** (e não `80` ou `100` no Emulator), enquanto `80` e `100` foram comprovados no nível unitário sobre a função de round-robin. Não há evidência de defeito no código de produção para `80`/`100` (apenas diferença de tamanho de fixture entre unitário e Emulator).

### 4.3. `D48-N3` — Concorrência e Regressão de Cursores — **COMPROVADO / RESOLVIDO**

- **Inspeção de código (`functions/src/cloudinaryUpload.ts:1420-1639`):**
  - `reconcileCursorState` (`scheduled`) e `reactivateCursorState` (`operator`) operam em propriedades separadas no documento `_uploadReceipts/cloudinaryBadge`, preservando compatibilidade com `reconcileLastUserId` e `reactivateLastUserId`.
  - `acquireMultiUserCoordinatorLease`: executa `db.runTransaction`; se existir `activeLeaseId` não expirado (`nowMs < leaseExpiresAtMs`), retorna `holdsLease: false` sem alterar geração ou lease ativa; caso contrário, reivindica `activeLeaseId` com TTL `CLOUDINARY_SCHEDULER_CURSOR_LEASE_TTL_MS = 60_000` e incrementa `generation` em `+1`.
  - `commitMultiUserCoordinatorProgress`: executa em `db.runTransaction` e exige `cur.activeLeaseId === leaseId && cur.generation === expectedGeneration`; se a lease expirou e outro worker assumiu, aborta o commit silenciosamente sem regredir cursores ou `generation`. Envolve aquisição e commit em `try/catch` para que falha transitória de transação não corrompa o estado anterior.
  - **Correção crítica verificada (`tx.update` vs `tx.set(..., { merge: true })`):** Tanto `acquireMultiUserCoordinatorLease` (`linha 1546`) quanto `commitMultiUserCoordinatorProgress` (`linha 1621`) verificam `if (!snap.exists) tx.set(...) else tx.update(...)`. No Firestore, `tx.update` substitui integralmente o mapa `reconcileCursorState` / `reactivateCursorState` em documentos existentes, removendo efetivamente chaves deletadas de `userDocCursors` (ao contrário de `{ merge: true }`, que mesclava mapas aninhados recursivamente e mantinha chaves removidas vivas em documentos pré-existentes — defeito detectado e eliminado na D49).
- **Verificação dos testes no Firebase Emulator real (`tests/integration/cloudinary-upload.test.ts:1185-1460`):**
  - Concorrência **real** via `Promise.all([schedA, schedB, opA, opB])` contra o Firestore Emulator: múltiplas transações concorrentes simultâneas sem execução sequencial disfarçada; total de `/destroy` sem duplicatas (`Set.size === array.length`), reativações totais dentro do teto `<= 6`, ambos `activeLeaseId` retornando a `null` e estados `reconcileCursorState` / `reactivateCursorState` independentes.
  - Exclusão física do doc cursor `uid_d49_f_005` antes da `run2`, comprovando que `.startAfter(cursorId)` sobrevive e conclui `60/60`.
  - Recuperação de lease stale (`generation: 50`, `activeLeaseId: "crashed-worker-lease"`, `leaseExpiresAtMs: t0 + 25_000`) após `now = t0 + 90_000`, assumindo o lease, processando e avançando `generation` para `52` com `activeLeaseId: null`.
  - Interrupção parcial no meio do `fetcher` (`fetchCalls === 2` lançando `Error`), mantendo `activeLeaseId: null`, avançando `generation` para `54` sem travar o coordenador e permitindo limpeza posterior de `uid_d49_mid_2` após o backoff de `30s`.
- **Classificação:** **COMPROVADO** (implementação sólida e comprovada contra Firestore Emulator real com documento pré-existente).

### 4.4. `D48-N4` — Timeout e Estabilidade da Suíte Unitária — **COMPROVADO / RESOLVIDO**

- **Inspeção dos testes refatorados (`D33`–`D47`):**
  - `src/test/securityRemediationD41.test.ts` e `src/test/securityRemediationD43.test.ts` compilam um diretório base uma única vez por suíte via `beforeAll` (`ensureCompiledTemplate` / `ensureCompiledBaseRepo`), limpam em `afterAll`, e clonam via `fs.cpSync` isolado (`mkdtempSync` por caso de teste + junção própria de `typescript`). Cada teste escreve/muta apenas seu próprio diretório temporário (`tempDirs`), preservando isolamento total sem compartilhamento de estado entre casos nem dependência de ordem.
  - `src/test/securityRemediationD43.test.ts`, `D45` e `D47` desmembraram baterias pesadas em `it(...)` independentes com asserções intactas (não houve redução de cobertura ou remoção de asserts).
  - Não houve aumento global de timeout em `vitest.config.*`; ajustes são apenas localizados (`15_000ms`–`25_000ms`) nos casos de loop/múltiplos spawns de `tsc`/`preflight`.
- **Evidência reproduzida em D50:** execução completa `npm run test:run` com `220` workers paralelos (incluindo todos os arquivos `D27`–`D49`) finalizou em **`351.06s`** com **`220/220` arquivos e `1.982/1.982` testes aprovados**, zero timeouts e zero falhas (`D41` em `16.01s`, `D47` em `6.65s`, `D45` em `4.51s`, `D49` em `2.81s`).
- **Classificação:** **COMPROVADO**.

---

## 5. Avaliação de Regressões (`D27`–`D47`)

Revisão direcionada dos controles críticos potencialmente impactados pelas edições de D49 (`functions/src/cloudinaryUpload.ts`, `scripts/release-preflight.mjs` e suítes):

| Controle Crítico | Status em D50 | Evidência Verificada |
| :--- | :--- | :--- |
| **Autenticação / autorização nas callables** | **SEM REGRESSÃO** | `functions/src/index.ts` mantém verificação de `context.auth`, App Check configurável via `ENABLE_APP_CHECK_ENFORCEMENT`, `region("us-central1")` e `defineSecret` nas 8 callables (`reconcilePendingBadgeUploads`, `reactivateExhaustedBadgeUploads`, etc.). Confirmado também por testes no Emulator (`rejeita solicitação não autenticada`, `footballDataProxy.test.ts`, `sharedClubCatalog`). |
| **Validação de propriedade e `publicId` Cloudinary** | **SEM REGRESSÃO** | `validateStrictOwnedPublicIdForUid` (`functions/src/cloudinaryUpload.ts:3328`) preservado sem flexibilização (`^cmt/users/<uid>/(?:badges\|careers\|teams\|edit-teams)/badge_[a-zA-Z0-9_-]{4,128}$`). |
| **Integridade / proveniência de build (`Functions`)** | **ENDURECIDO** | `scripts/generate-functions-build-manifest.mjs` exige `tsc` local compatível, compilação em `%TEMP%` byte-a-byte e `tsconfigSha256`; `release-preflight.mjs` fechou a brecha de ausência de sourcemaps (`D48-N1`). |
| **Validação de imagem e limites de upload** | **SEM REGRESSÃO** | `CLOUDINARY_MAX_IMAGE_SIZE_BYTES` (`5 MiB`), validação estrita de containers (`validateStrictPngContainer`, `validateStrictJpegContainer`, script em metadata) e `sharp.cache(false)` preservados; suíte adversarial `D37` (`33` cenários) e Emulator (`bytes > 5 MB, SVG disfarçado...`) aprovados. |
| **Locks, leases, idempotência e proteção de referências** | **ENDURECIDO** | Recibos em `_uploadReceipts/cloudinaryBadge` preservam tokens de persistência, `acquireCleanup`/`confirmCleanupStillLocked`/`finishCleanup`, `defaultIsBadgeReferencedInCareers` e substituição atômica sem deep-merge zumbi. |
| **Exclusão recursiva (`deleteCareerRecursive`)** | **SEM REGRESSÃO** | Callable ativa no Emulator (`deletion-client-side.test.ts` `6/6`, `deletion-scope.test.ts` `4/4`). |
| **Segredos no bundle frontend e `.env`** | **SEM REGRESSÃO** | `no-vite-football-token` aprovado em `release:preflight`; `isSecretOrPrivilegedKey` e verificação de `dist/` preservados em `D31` e `D45`. |

---

## 6. Evidências Reproduzidas em D50 (Estado Atual)

Todas as execuções abaixo foram disparadas nesta auditoria **diretamente sobre o estado atual, sem modificar arquivos**:

### 6.1. Verificações Estáticas, Builds, Preflights e Auditorias
- `npm run typecheck`: **APROVADO** (`exit 0`, `0` erros)
- `npm run typecheck:tests`: **APROVADO** (`exit 0`, `0` erros)
- `npm run lint`: **APROVADO** (`exit 0`, `0` erros, `8` warnings preexistentes)
- `npm --prefix functions run build`: **APROVADO** (`exit 0`, gerou `functions/lib/build-manifest.json`)
- `node scripts/generate-functions-build-manifest.mjs --verify-only`: **APROVADO** (`exit 0`, `5 modules verified`)
- `npm run build`: **APROVADO** (`exit 0`, `1.532` módulos em `12.85s`)
- `npm run release:preflight -- --mode=emulator`: **APROVADO** (`exit 0`, aviso esperado `WARN firestore-rules-production` em modo emulator)
- `npm run release:preflight -- --mode=production`: **REPROVADO conforme esperado** (`exit 1`, exatamente **`10` bloqueadores externos**)
- `npm audit --omit=dev` (raiz): **APROVADO** (`exit 0`, `found 0 vulnerabilities`)
- `npm --prefix functions audit --omit=dev`: **APROVADO** (`exit 0`, `found 0 vulnerabilities`)

### 6.2. Suíte Unitária Completa (`npm run test:run`)
- **Resultado D50:** **`Test Files 220 passed (220)`**, **`Tests 1982 passed (1982)`**, `exit 0`, duração `351.06s`, zero falhas, zero skipped.
- Destaques direcionados observados na saída de `test:run`:
  - `src/test/productionSecurityScriptsD31.test.ts`: `2/2` (`1078ms`)
  - `src/test/securityRemediationD33.test.ts`: `7/7` (`5232ms`)
  - `src/test/securityRemediationD35.test.ts`: `7/7` (`178ms`)
  - `src/test/securityRemediationD37.test.ts`: `9/9` (`5427ms`)
  - `src/test/securityRemediationD39.test.ts`: `6/6` (`4284ms`)
  - `src/test/securityRemediationD41.test.ts`: `9/9` (`16011ms`)
  - `src/test/securityRemediationD43.test.ts`: `13/13` (`3695ms`)
  - `src/test/securityRemediationD45.test.ts`: `36/36` (`4506ms`)
  - `src/test/securityRemediationD47.test.ts`: `12/12` (`6649ms`)
  - `src/test/securityRemediationD49.test.ts`: `8/8` (`2808ms`)
  *(Nota: `productionSecurityScriptsD27.test.ts` também faz parte dos `220/220` arquivos aprovados nesta execução.)*

---

## 7. Evidências Específicas do Firebase Emulator (`npm run test:integration`)

- **Resultado D50:** **`Test Files 34 passed (34)`**, **`Tests 275 passed (275)`**, `exit 0`, duração Vitest `340.81s` (`6m6s` processo total), com Emulators reais de Auth (`127.0.0.1:9098`), Firestore (`127.0.0.1:8089`) e Functions (`127.0.0.1:5002`, project `demo-career-tracker-integration`).
- Destaque Cloudinary no Emulator:
  - `tests/integration/cloudinary-upload.test.ts`: **`9/9` aprovados (`61536ms`)**.
  - Caso `D49 Emulator real: progresso intra-usuário em 60 usuários, exclusão de doc cursor, concorrência dupla e recuperação de lease`: **APROVADO (`20271ms`)**, confirmando persistência real de `userDocCursors` em documento já existente do Firestore, resiliência à exclusão direta de documento cursor, concorrência real via `Promise.all` (`2× scheduled` + `2× operator`), recuperação de lease stale e retomada após falha de `fetcher`.
- Limitação intrínseca do Emulator observada nos logs: o emulador de `pubsub` não é iniciado neste ambiente (`function ignored because the pubsub emulator does not exist`), portanto `reconcileOrphanBadgeReceiptsScheduled` é testado invocando diretamente `handleReconcilePendingBadgeUploadsRequest({ mode: "scheduled", ... })` sobre o Firestore Emulator real, e secrets (`CLOUDINARY_API_SECRET`) não acessam Secret Manager remoto em modo demo sem autenticação cloud.

---

## 8. Situação dos Dez Bloqueadores Externos de Produção

Confirmados integralmente ativos na execução de `npm run release:preflight -- --mode=production`:

1. `firestore-rules-production` — `firestore.rules` reais de produção ainda não exportados do Firebase Console / declarados no `firebase.json`.
2. `prod-frontend-env` — variáveis frontend `VITE_FIREBASE_*` e `VITE_FIREBASE_APPCHECK_SITE_KEY` de produção não configuradas no ambiente local.
3. `prod-firebaserc` — `.firebaserc` com `projects.default` válido para produção ausente.
4. `prod-functions-env-file` — arquivo `functions/.env.<projectId>` ausente.
5. `prod-shared-catalog-uid` — `SHARED_CATALOG_UID` ausente em `functions/.env.<projectId>`.
6. `prod-secret-manager` — `FOOTBALL_DATA_API_TOKEN` pendente de provisionamento/rotação no Google Cloud Secret Manager.
7. `prod-cloudinary-backend` — `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` em `functions/.env.<projectId>` e secret `CLOUDINARY_API_SECRET` pendentes.
8. `prod-cloudinary-frontend` — `VITE_CLOUDINARY_CLOUD_NAME` ausente para build de produção.
9. `prod-appcheck-enforcement` — `ENABLE_APP_CHECK_ENFORCEMENT="true"` ausente em `functions/.env.<projectId>`.
10. `dist-no-secret-leak` — build local atual em `dist/assets/` foi gerado sem variáveis de produção, contendo ligação de Emulator (`connectFirestoreEmulator`).

**Distinção obrigatória:**
- **Código e proteções no repositório:** tecnicamente validados e aprovados.
- **Configuração local e emulação:** validada (`emulator` preflight `APROVADO`, `275/275` testes no Emulator).
- **Infraestrutura externa de produção:** ainda não provisionada (os 10 itens acima dependem de projeto/console/secrets externos).
- **Evidência somente observável em produção real:** execução agendada real via Cloud Scheduler/Pub/Sub, enforcement real de App Check com reCAPTCHA/tokens reais e deploy com Secret Manager + `firestore.rules` publicados.

---

## 9. Riscos Residuais Aceitos ou Pendentes

| ID | Descrição | Arquivo / Função | Severidade | Probabilidade | Impacto | Posição |
| :--- | :--- | :--- | :---: | :---: | :--- | :--- |
| **D48-N5** | `listRecoverableReceipts` e `reactivateExhaustedReceipts` usam `usersRoot.listDocuments()` em memória (embora os lotes tenham teto de leitura) e `pruneAndCapUserDocCursors` limita `userDocCursors` persistidos a `500` entradas (`CLOUDINARY_MAX_PERSISTED_USER_CURSORS`). Se >500 usuários tiverem simultaneamente recibos pendentes não esgotados em ordem fixa, os além do índice `500` só avançam quando os anteriores drenam. | `functions/src/cloudinaryUpload.ts` (`pruneAndCapUserDocCursors`, `listRecoverableReceipts`) | **INFORMATIVO** | Baixa | Baixo (degradação gradual apenas em centenas de usuários simultaneamente travados com múltiplos recibos cada) | **Aceito** para encerramento (mitigado por TTLs, cap de tentativas e drenagem contínua). |
| **D46-N3** | Chamadores programáticos diretos (`ServiceCareer.editCareer`, `CareerBadgeService.updateTeamBadge`) fora dos hooks de UI não invocam `cleanupFailedUploadByUrl` em erro transitório de `commitBadgePersistenceByUrl`, retendo a entrada encerrada no `Map` `uploadedUrlToSession` até evicção FIFO (`100` entradas); falha de `commit` após escrita no Firestore pode exibir erro na UI apesar de o ativo estar salvo e ser promovido no servidor. | `src/common/services/CloudinaryService/index.ts` (`uploadedUrlToSession`, `commitBadgePersistenceByUrl`) | **BAIXO** | Baixa | Baixo (memória limitada a 100 entradas; consistência final garantida pelo servidor) | **Aceito** para encerramento. |
| **D46-N4** | Detecção de chaves sensíveis em `functions/.env` é baseada em nome/heurística de chave (`SECRET`, `TOKEN`, `PASSWORD`, `APIKEY`, etc.); valores com credenciais embutidas em chaves genéricas como `DATABASE_URL` não são inspecionados por padrão de URI. | `scripts/release-preflight.mjs` (`isSecretOrPrivilegedKey`) | **INFORMATIVO** | Baixa | Baixo (Firebase Functions usa Secret Manager e chaves padrão cobertas) | **Aceito** para encerramento. |
| **D50-C1** | Cobertura explícita de **80** e **100 usuários** em `>= 5` execuções está nos testes unitários sobre `collectMultiUserFairRoundRobin` (estado em memória), enquanto o teste de lote no Firestore Emulator real exercita **60 usuários** explícitos em `6` execuções (+ ~15–18 usuários residuais de testes anteriores na mesma suíte). | `src/test/securityRemediationD49.test.ts`, `tests/integration/cloudinary-upload.test.ts` | **INFORMATIVO** | Baixa | Baixo (comportamento real de Firestore, transações e consultas `startAfter(cursorId)` foi provado no Emulator para 60 usuários × 8 docs = 480 docs em 6 rodadas) | **Aceito** como limitação documental sem abrir nova fase. |

---

## 10. Achados Classificados por Severidade

Contagem de novos achados impeditivos ou regressões na D50:
- **CRÍTICO:** `0`
- **ALTO:** `0`
- **MODERADO:** `0`
- **BAIXO:** `1` (`D46-N3`, risco residual herdado e aceito)
- **INFORMATIVO:** `3` (`D48-N5`, `D46-N4`, `D50-C1`, aceitos para encerramento)

Nenhum achado classificado impede o encerramento técnico do projeto.

---

## 11. Limitações da Auditoria

1. Não houve execução contra projeto Firebase de produção, Cloud Scheduler/Pub/Sub real ou App Check em produção (regras de isolamento e ausência dos 10 pré-requisitos externos de deploy).
2. A suíte Playwright E2E não foi reexecutada nesta etapa final (escopo focado nas validações estáticas, builds, preflights, suíte unitária completa e suíte completa de integração no Emulator).
3. As chamadas à Cloudinary continuam simuladas por `fetcher` determinístico nos testes unitários e de Emulator, validando geração de assinatura SHA-1, payload `FormData`, payload JSON/headers e máquina de estados transacional sem depender de rede externa.

---

## 12. Veredicto Final

**Veredicto D50: ENCERRAMENTO TÉCNICO APROVADO.**

Justificativa baseada nos critérios da Seção 9:
- Zero achados **CRÍTICOS** ou **ALTOS** identificados na D50.
- Todas as correções de **D48-N1, D48-N2, D48-N3 e D48-N4** estão implementadas, auditadas no código-fonte e comprovadas por evidências executadas diretamente nesta auditoria (com registro transparente da diferença de escala 60 Emulator vs. 80/100 unitário em `D48-N2`).
- Nenhuma regressão relevante foi encontrada nos controles anteriores (`D27`–`D47`).
- Todas as validações locais e de emulação exigidas passaram na íntegra (`typecheck`, `typecheck:tests`, `lint`, builds, `audit --omit=dev`, `220/220` suítes unitárias / `1.982` testes e `34/34` suítes de integração / `275` testes no Firebase Emulator).
- Os **10 bloqueadores externos de produção** permanecem fail-closed e claramente separados do encerramento de engenharia de software; nenhum trabalho adicional (`D51`) é necessário neste ciclo.
