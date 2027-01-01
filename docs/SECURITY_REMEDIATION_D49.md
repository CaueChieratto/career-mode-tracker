# REMEDIAÇÃO FINAL DE SEGURANÇA, DURABILIDADE E CONFIABILIDADE — FASE D49

**Projeto:** `carrer-mode-tracker`  
**Fase:** D49 — Remediação Final dos Achados D48 (`D48-N1` a `D48-N4`) e Preparação para Encerramento  
**Branch:** `main`  
**HEAD de referência:** `d0614fc`  
**Veredito:** **D49 CONCLUÍDA**

---

## 1. Sumário Executivo

A Fase D49 resolveu integralmente todos os quatro achados acionáveis apontados pela auditoria independente D48 (`docs/INDEPENDENT_SECURITY_AUDIT_D48.md`) — fechando o último contorno possível no manifesto de Cloud Functions, eliminando o deadlock intra-usuário em frotas extensas com cursores duráveis por usuário, protegendo o estado do coordenador com lease + geração monotônica no Firestore e estabilizando todas as suítes sob carga paralela completa sem enfraquecer validações.

Durante a validação no Firebase Emulator real, a suíte D49 também identificou e corrigiu um defeito real de persistência em Firestore: `tx.set(..., { merge: true })` mesclava recursivamente o mapa `userDocCursors`, impedindo que exclusões de usuários esgotados/removidos tivessem efeito no banco. A troca para `if (!snap.exists) tx.set(...) else tx.update(...)` garantiu substituição atômica do campo de estado em produção e Emulator.

Todas as validações pós-edição foram aprovadas em execução limpa:
- `npm run typecheck`: aprovado (`0` erros).
- `npm run typecheck:tests`: aprovado (`0` erros).
- `npm run lint`: aprovado (`0` erros, `8` warnings preexistentes fora do escopo).
- `npm --prefix functions run build` + `node scripts/generate-functions-build-manifest.mjs --verify-only`: aprovados (`5` módulos verificados).
- `npm run build`: aprovado (`27.38s`).
- `npm run release:preflight -- --mode=emulator`: `APROVADO`.
- `npm run release:preflight -- --mode=production`: `REPROVADO` (`exit 1`, preservando estritamente os `10` bloqueadores externos de infraestrutura).
- `npm audit --omit=dev` (raiz e `functions/`): `0` vulnerabilidades.
- `npm run test:run`: **`220/220` arquivos, `1.982/1.982` testes aprovados (`723.70s`, `0` falhas, `0` skips)**.
- `npm run test:integration`: **`34/34` arquivos, `275/275` testes aprovados (`399.87s`, `0` falhas, `0` skips)**.

---

## 2. Preservação do Repositório e Inventário Git

| Marco | Branch | HEAD | Entradas `git status --short` | Observação |
| :--- | :--- | :--- | :---: | :--- |
| Baseline inicial D49 | `main` | `d0614fc` | `244` | Trabalho acumulado preexistente preservado |
| Pós-criação de `src/test/securityRemediationD49.test.ts` | `main` | `d0614fc` | `245` | `+1` arquivo de testes unitários D49 |
| Final D49 (após `docs/SECURITY_REMEDIATION_D49.md`) | `main` | `d0614fc` | `246` | `+2` arquivos novos (`securityRemediationD49.test.ts` e `SECURITY_REMEDIATION_D49.md`) |

Nenhum comando destrutivo (`git reset`, `git checkout`, `git clean`, `git restore` ou stash) foi utilizado. Nenhum commit, push, merge ou deploy foi realizado.

---

## 3. Rastreabilidade D48 -> D49

| Achado | Severidade | Arquivo(s) Principal(is) | Correção Implementada | Evidência de Verificação | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **D48-N1** | Alto (Contorno de integridade/preflight) | `scripts/release-preflight.mjs` | Removida a dependência de `hasSourceMaps` para exigir `build-manifest.json`; introduzido `requiresStrictManifest = mode === "production" \|\| hasFunctionsTsConfig \|\| hasManifest`; ausência de manifesto, `provenance.mode !== "tsc-verified"`, divergência de `tsconfigSha256` ou ausência de `.js` para qualquer `.ts` agora reprovam em fail-closed mesmo sem `.js.map` e ignorando `verifyTsc: false`. | `src/test/securityRemediationD49.test.ts` (4 testes D48-N1 incluindo vetor exato D48 de stripping de manifesto + `.js.map` + JS adulterado + remoção de `tsc`), além de `D33`–`D47` (`100%` aprovados). | **RESOLVIDO** |
| **D48-N2** | Alto (Starvation intra-usuário em >50 usuários) | `functions/src/cloudinaryUpload.ts` (`collectMultiUserFairRoundRobin`, `listRecoverableReceipts`, `reactivateExhaustedReceipts`) | Adicionado rastreamento preciso de cursores por documento dentro da página (`userDocCursors` + `prevCursor` por item em `bufferedItems`), `.orderBy(FieldPath.documentId())` com `.startAfter(cursorId)`, remoção de cursor ao esgotar página (`docs.length === 0` ou `< fetchLimit` sem pendentes) e preservação exata antes do próximo item elegível em cortes parciais. | `src/test/securityRemediationD49.test.ts` (sonda adversa `80 × (8 inelegíveis + 1 elegível)` limpa `80/80` em `5` execuções `<= 250` leituras; escala `100` usuários; cortes parciais de página) e `tests/integration/cloudinary-upload.test.ts` (`60` usuários no Firestore Emulator real, `60/60` limpos). | **RESOLVIDO** |
| **D48-N3** | Médio/Alto (Concorrência do coordenador, lease e exclusão de doc cursor) | `functions/src/cloudinaryUpload.ts` (`acquireMultiUserCoordinatorLease`, `commitMultiUserCoordinatorProgress`, `pruneAndCapUserDocCursors`), `tests/integration/cloudinary-upload.test.ts` | Campos independentes `reconcileCursorState` e `reactivateCursorState` em `_uploadReceipts/cloudinaryBadge` com `activeLeaseId`, `leaseExpiresAtMs` (`CLOUDINARY_SCHEDULER_CURSOR_LEASE_TTL_MS = 60_000`), `generation` monotônica e `userDocCursors` (cap `CLOUDINARY_MAX_PERSISTED_USER_CURSORS = 500` + pruning). `acquire`/`commit` em `db.runTransaction` com guarda `activeLeaseId === leaseId && generation === expectedGeneration`; uso de `tx.update` em doc existente para substituir o mapa sem deep-merge zumbi. | `tests/integration/cloudinary-upload.test.ts` (exclusão direta do doc usado como cursor em `uid_d49_f_005`, `Promise.all` concorrente `scheduled` + `operator`, recuperação de lease stale e falha parcial no `fetcher` com retomada após backoff) + `src/test/securityRemediationD49.test.ts`. | **RESOLVIDO** |
| **D48-N4** | Baixo/Médio (Instabilidade temporal em suítes sob carga) | `src/test/securityRemediationD33.test.ts`, `D37`, `D39`, `D41`, `D43`, `D45`, `D47` | Cache único em `beforeAll` + clonagem rápida via `fs.cpSync` + junção de `typescript` em `D41` e `D43`; divisão de cenários compostos com múltiplos spawns de `tsc` em casos `it(...)` focados (`D43`, `D45`, `D47`); timeouts localizados apenas em loops/spawns multi-subprocesso (`15_000`–`25_000 ms`) sem relaxar nenhuma asserção funcional. | `npm run test:run` completo com `220` workers paralelos: **`220/220` arquivos, `1.982/1.982` testes aprovados (`0` timeouts/flakes)**. | **RESOLVIDO** |

---

## 4. Detalhamento Técnico das Alterações

### 4.1. `scripts/release-preflight.mjs` (`D48-N1`)

- Anteriormente, a exigência do manifesto SHA-256 em `checkFunctionsBuildArtifact` dependia indiretamente da presença de sourcemaps (`.js.map`), permitindo que um pacote com manifesto e sourcemaps removidos mais um `.js` adulterado (mantendo exports) fosse aceito com `{ verifyTsc: false }`.
- Passou a calcular `requiresStrictManifest = mode === "production" || hasFunctionsTsConfig || hasManifest`. Em qualquer cenário com `functions/tsconfig.json`, manifesto presente ou modo `production`, a ausência de `functions/lib/build-manifest.json`, ausência/divergência de `tsconfigSha256`, proveniência diferente de `"tsc-verified"` ou ausência de `.js` para qualquer fonte `.ts` falha imediatamente em modo fail-closed — independentemente da presença de `.js.map` ou de `verifyTsc: false`.
- A verificação de arquivo `.js` ausente precede o erro genérico de dessincronização para preservar diagnósticos específicos já esperados pelas suítes anteriores.

### 4.2. `functions/src/cloudinaryUpload.ts` (`D48-N2` e `D48-N3`)

1. **Cursor intra-usuário (`collectMultiUserFairRoundRobin`):**
   - Aceita `initialUserDocCursors?: Record<string, string>` e `progressOut?: MultiUserRoundRobinProgress`.
   - Mantém `prevCursor` por item dentro de `bufferedItems`:
     - Se um usuário termina sua página parcialmente (por atingir `perUserRoundCap` ou `shouldStop()` antes de emitir o último item buffered), `nextUserDocCursors[uid]` é gravado como `buf[0].prevCursor` (ponto exato imediatamente anterior ao próximo item elegível não emitido, ou removido se `prevCursor === null`), impedindo tanto omissões quanto leituras repetidas.
     - Se o usuário se esgota (`docs.length === 0` ou `docs.length < fetchLimit` sem itens restantes em buffer), sua entrada é removida de `nextUserDocCursors`.
     - Se o usuário continua com mais páginas sem emitir nada, `nextUserDocCursors[uid]` recebe `pageLastDoc.id`.
   - `syncProgressOut()` atualiza `progressOut` após cada leitura/emissão para preservar progresso parcial mesmo em caso de exceção no meio do loop.
2. **Coordenador com lease + geração monotônica (`acquireMultiUserCoordinatorLease`, `commitMultiUserCoordinatorProgress`, `pruneAndCapUserDocCursors`):**
   - Constantes exportadas: `CLOUDINARY_SCHEDULER_CURSOR_LEASE_TTL_MS = 60_000` e `CLOUDINARY_MAX_PERSISTED_USER_CURSORS = 500`.
   - Estado separado em `_uploadReceipts/cloudinaryBadge`: `reconcileCursorState` (modo `scheduled`) e `reactivateCursorState` (modo `operator`), mantendo compatibilidade com campos legados `reconcileLastUserId` e `reactivateLastUserId`.
   - `acquireMultiUserCoordinatorLease` adquire `activeLeaseId` (com expiração `nowMs + 60_000`) e incrementa `generation` em transação; se houver lease ativo não expirado, retorna `holdsLease: false` para não colidir no commit.
   - `commitMultiUserCoordinatorProgress` verifica `cur.activeLeaseId === leaseId && cur.generation === expectedGeneration` em `db.runTransaction` antes de gravar, evitando regressão por workers lentos após expiração de lease.
   - Substituição atômica de campo: quando `snap.exists` é verdadeiro, ambas as funções usam `tx.update(receiptsRoot, { [stateKey]: ..., [legacyLastUserKey]: ..., updatedAtMs })` em vez de `tx.set(..., { merge: true })`, evitando a mesclagem recursiva do Firestore sobre chaves removidas dentro de `userDocCursors`.
   - Em `listRecoverableReceipts` e `reactivateExhaustedReceipts`, as consultas usam `.orderBy(FieldPath.documentId())` com `.startAfter(cursorId)` (string de ID), sobrevivendo à exclusão direta do documento cursor sem custo adicional de leituras e protegendo erros transitórios via `try/finally`.

### 4.3. Estabilização das Suítes e Ampliação de Testes (`D48-N4` + `D49`)

- **Refatorações de isolamento e cache de template `tsc`:** `src/test/securityRemediationD41.test.ts`, `D43`, `D45` e `D47` passaram a reutilizar diretório pré-compilado via `beforeAll` + `cpSync` + separação de casos pesados, além de timeouts localizados compatíveis com carga paralela total no Windows. `src/test/securityRemediationD47.test.ts` teve os helpers de cursor ajustados para `string | FakeDoc` e `extractItemsFromDocs` no formato `{ docId, item }`.
- **Nova suíte unitária:** `src/test/securityRemediationD49.test.ts` (`8` testes) cobrindo `D48-N1` (`4` cenários incluindo vetor adversário completo de bypass D48) e `D48-N2`/`D48-N3` (`4` cenários: sonda `80 × 8`, escala `100` usuários com inserções/remoções dinâmicas e falhas transitórias, corte exato de página multi-item e consistência de `progressOut` após erro no meio do round-robin).
- **Ampliação de integração real:** `tests/integration/cloudinary-upload.test.ts` (`9` testes no total) recebeu o cenário D49 real no Emulator combinando `60` usuários em lote (`badge_a000..a006` + `badge_z900`), exclusão física do documento usado como cursor (`uid_d49_f_005`), concorrência quádrupla (`2× scheduled` + `2× operator` simultâneos), assunção de lease expirado (`generation: 50 -> 52`) e erro no meio do `fetcher` com retomada limpa após o backoff (`generation: 54` e limpeza posterior de `uid_d49_mid_2`).

---

## 5. Verificações Executadas (Pós-Última Edição)

### 5.1. Análises Estáticas, Builds, Preflights e Auditoria de Dependências

| Verificação | Comando | Resultado | Observações |
| :--- | :--- | :---: | :--- |
| Typecheck App | `npm run typecheck` | **APROVADO (`0`)** | Zero erros |
| Typecheck Tests | `npm run typecheck:tests` | **APROVADO (`0`)** | Zero erros |
| Lint | `npm run lint` | **APROVADO (`0`)** | `0` erros, `8` warnings preexistentes |
| Build Functions + Manifesto | `npm --prefix functions run build` & `node scripts/generate-functions-build-manifest.mjs --verify-only` | **APROVADO (`0`)** | `5` módulos em `functions/lib/build-manifest.json` (`tsc-verified`) |
| Build Vite / App | `npm run build` | **APROVADO (`0`)** | `1.532` módulos transformados em `27.38s` |
| Preflight Emulator | `npm run release:preflight -- --mode=emulator` | **APROVADO (`0`)** | Passou em todos os requisitos de emulador |
| Preflight Production | `npm run release:preflight -- --mode=production` | **REPROVADO (`1`, esperado)** | Fail-closed mantido: exatamente `10` bloqueios externos/env |
| Audit Produção Raiz | `npm audit --omit=dev` | **APROVADO (`0`)** | `found 0 vulnerabilities` |
| Audit Produção Functions | `npm --prefix functions audit --omit=dev` | **APROVADO (`0`)** | `found 0 vulnerabilities` |

### 5.2. Suítes Automatizadas Completas

| Suíte | Comando | Arquivos | Testes | Duração | Código de Saída |
| :--- | :--- | :---: | :---: | :---: | :---: |
| Testes Unitários Completos | `npm run test:run` | **220 / 220** | **1.982 / 1.982** | `723.70s` | `0` |
| Testes de Integração (Emulators) | `npm run test:integration` | **34 / 34** | **275 / 275** | `399.87s` | `0` |
| Integração Cloudinary (isolado pré-completa) | `node tests/integration/run-emulators.mjs tests/integration/cloudinary-upload.test.ts` | **1 / 1** | **9 / 9** | `110.41s` | `0` |

Todos os arquivos de `D27`, `D31`, `D33`, `D37`, `D39`, `D41`, `D43`, `D45`, `D47` e `D49` passaram dentro da execução paralela completa de `220` workers (`npm run test:run`), sem timeouts e sem skipped/todo assertions.

---

## 6. Classificação Clara de Pendências para a Fase D50 (Auditoria Final)

### 6.1. Corrigidos no Código / Scripts / Testes (Nesta Fase)
- Contorno do preflight sem sourcemaps / manifesto ausente (`D48-N1`).
- Starvation intra-usuário em frotas acima de 50 usuários (`D48-N2`).
- Race/regressão do coordenador com lease, geração monotônica, resiliência à exclusão do doc cursor e bug real de `{ merge: true }` no Firestore sobre `userDocCursors` (`D48-N3`).
- Instabilidades de timeout sob carga paralela nas suítes `D33`–`D47` (`D48-N4`).

### 6.2. Risco Residual Aceito com Mitigação
- **D48-N5 (Teto de memória de `listDocuments()` + cap de `500` cursores):** `listRecoverableReceipts` ainda enumera os pais virtuais `users/` com `.listDocuments()` e `pruneAndCapUserDocCursors` limita o mapa persistido em `_uploadReceipts/cloudinaryBadge` a `500` usuários ativos (`CLOUDINARY_MAX_PERSISTED_USER_CURSORS`). Na arquitetura esperada para o aplicativo (baixo volume relativo de usuários com recibos em aberto, drenagem contínua a cada ciclo agendado e TTL de recibos), o risco de atingir limite de documento do Firestore (1 MiB) é mitigado sem alterações estruturais invasivas.

### 6.3. Bloqueadores Externos de Infraestrutura para Produção (`release:preflight -- --mode=production`)
Os **10 bloqueios** abaixo dependem exclusivamente do ambiente/infraestrutura de deploy (Firebase Project, Secret Manager, `.env.<projectId>`, Cloudinary e build de produção), devendo permanecer fail-closed no código até o provisionamento pelo mantenedor:
1. `firestore-rules-production`: exportar e declarar `firestore.rules` reais a partir do Firebase Console no `firebase.json`.
2. `prod-frontend-env`: configurar variáveis `VITE_FIREBASE_*` (e `VITE_FIREBASE_APPCHECK_SITE_KEY`) de produção (não demo).
3. `prod-firebaserc`: criar/configurar `.firebaserc` com `projects.default` de produção válido.
4. `prod-functions-env-file`: criar `functions/.env.<projectId>`.
5. `prod-shared-catalog-uid`: definir `SHARED_CATALOG_UID` em `functions/.env.<projectId>`.
6. `prod-secret-manager`: provisionar/rotacionar `FOOTBALL_DATA_API_TOKEN` via Secret Manager.
7. `prod-cloudinary-backend`: definir `CLOUDINARY_CLOUD_NAME` e `CLOUDINARY_API_KEY` em `functions/.env.<projectId>` e secret `CLOUDINARY_API_SECRET` no Secret Manager.
8. `prod-cloudinary-frontend`: configurar `VITE_CLOUDINARY_CLOUD_NAME` compatível para build de produção.
9. `prod-appcheck-enforcement`: definir `ENABLE_APP_CHECK_ENFORCEMENT="true"` em `functions/.env.<projectId>`.
10. `dist-no-secret-leak`: recompilar `npm run build` com as variáveis de produção ativas para que `dist/assets` não contenha ligações de Emulator (`connectFirestoreEmulator`).

### 6.4. Melhorias Opcionais Futuras (Não Bloqueadoras)
- Adotar paginação real de usuários (`startAfter` em documentos físicos de índice de usuários) caso a base com recibos ativos simultâneos ultrapasse milhares de UIDs, evitando dependência de `listDocuments()` + cap de `500` entradas no mapa único `_uploadReceipts/cloudinaryBadge`.
- Consolidar o build de produção em pipeline automatizado que injete os `.env` de produção e rode `npm run release:preflight -- --mode=production` como portão único de deploy.

---

## 7. Veredito Final

**D49 CONCLUÍDA.** Todas as metas técnicas e critérios de saída de `D48-N1` a `D48-N4` foram implementados, testados contra o Firebase Emulator real e validados em suíte unitária completa (`220/220` arquivos, `1.982/1.982` testes) e integração completa (`34/34` arquivos, `275/275` testes), mantendo os guardas de produção fail-closed e todas as alterações preexistentes intactas para a auditoria final D50.
