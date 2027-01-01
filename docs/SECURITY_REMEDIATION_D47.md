# Fase D47 — Remediação dos Achados Independentes D46-N1 e D46-N2

Data de conclusão: 2026-12-30  
Branch / HEAD: `main` @ `d0614fc`  
Escopo: Correção exclusiva e comprovada dos dois achados internos (`D46-N1` médio e `D46-N2` baixo) identificados em [INDEPENDENT_SECURITY_AUDIT_D46.md](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/docs/INDEPENDENT_SECURITY_AUDIT_D46.md), preservando integralmente as implementações e documentações das fases anteriores (`D44`, `D45`, `D46`).

---

## 1. Resumo Executivo

Os dois achados internos da auditoria D46 foram eliminados com validações posteriores à última edição aprovadas em 100% das verificações estáticas, builds, audits, preflight (`emulator`), suítes direcionadas e suítes completas:

- **`D47-N1` (Correção de `D46-N1`):** Substituída a varredura por usuário em bloco único (`50` documentos em loop interno) de `listRecoverableReceipts` e `reactivateExhaustedReceipts` pelo motor compartilhado `collectMultiUserFairRoundRobin` + `rotateUserRefsFromCursor` em [functions/src/cloudinaryUpload.ts](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/functions/src/cloudinaryUpload.ts), garantindo paginação round-robin de página única limitada por usuário por rodada, bufferização em memória contra monopolização de slots, cursor persistente entre execuções em `_uploadReceipts/cloudinaryBadge` e isolamento de erro por usuário.
- **`D47-N2` (Correção de `D46-N2`):** Removido o fallback silencioso `{ checked: false, reason: "tsc_unavailable" }` e qualquer aceitação de `"structural-verified"` em [scripts/generate-functions-build-manifest.mjs](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/scripts/generate-functions-build-manifest.mjs) e [scripts/release-preflight.mjs](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/scripts/release-preflight.mjs). A proveniência agora é estritamente fail-closed contra compilador local ausente, versão semver incompatível com `functions/package.json`, executável `tsc` inválido/fora do pacote, falha de compilação temporária e manifestos sem `provenance.mode === "tsc-verified"`.

---

## 2. Causa Raiz e Solução Implementada

### 2.1. `D47-N1` — Starvation Multiusuário na Reconciliação Agendada e Reativação Operador
- **Causa Raiz:**
  1. Em `listRecoverableReceipts` (`mode: "scheduled"`), `perUserRoundCap` limitava apenas o total de itens *elegíveis* coletados por usuário na rodada, permitindo que o loop interno continuasse executando páginas de `50` leituras (`limit(pageSize)`) para o primeiro usuário sempre que seus recibos em `recoverableStates` não fossem elegíveis (ex.: `pending_persistence` < 10 min, `persisting` dentro do lease ou `cleanup_failed` em backoff). Com `maxScanBudget = 250`, um único usuário com ≥ `250` documentos inelegíveis (ou `5` usuários com `50` inelegíveis cada) esgotava o orçamento global na Rodada 1 sem alcançar usuários subsequentes.
  2. Não havia persistência de cursor entre execuções agendadas (toda execução iniciava pela ordem fixa de `listDocuments()`).
  3. Falhas de consulta em um usuário abortavam a varredura dos demais usuários.
  4. `reactivateExhaustedReceipts` (`mode: "operator"`) iterava usuários sequencialmente com `.limit(50)` até `maxScanBudget = 200` sem round-robin entre usuários nem cursor persistido.

- **Estratégia de Justiça entre Usuários e Solução Implementada:**
  - Extraídas as funções exportadas `rotateUserRefsFromCursor` e `collectMultiUserFairRoundRobin` em [functions/src/cloudinaryUpload.ts](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/functions/src/cloudinaryUpload.ts#L1170-L1320):
    1. **Ordenação determinística e rotação entre execuções:** Os usuários são ordenados por comparação estrita de unidades de código UTF-16 (`a.id < b.id`) e rotacionados via `rotateUserRefsFromCursor` a partir de `lastUserId` (`reconcileLastUserId` / `reactivateLastUserId` persistido em merge no documento `_uploadReceipts/cloudinaryBadge` somente em chamadas multiusuário sem `uid`), inclusive se o usuário referenciado pelo cursor tiver sido removido entre execuções.
    2. **Uma página limitada por usuário por rodada:** Em modo multiusuário (`isMultiUser === true`), cada usuário lê no máximo uma página de `stepPageSize = Math.max(5, Math.min(25, Math.floor(maxScanBudget / Math.max(orderedUsers.length * 2, 2))))` documentos por rodada antes de ceder a vez ao próximo usuário, mantendo cursor individual `startAfter(lastDoc)` na memória da execução.
    3. **Cota de emissão por usuário (`perUserRoundCap`) com buffer em memória:** Elegíveis excedentes da página já lida permanecem em `bufferedItems` (zero leituras extras no Firestore), liberando no máximo `Math.max(1, Math.ceil(limit / Math.min(orderedUsers.length, 5)))` itens por usuário por rodada. Um usuário com grande volume de elegíveis também não monopoliza todos os `limit` slots.
    4. **Isolamento por usuário e falhas:** Erros na consulta `q.get()` de um usuário marcam apenas aquele usuário como encerrado na execução e registram aviso estruturado sem `uid` ou `publicId`, permitindo continuidade integral dos demais usuários. Falhas transitórias de transação individual em `reactivateExhaustedReceipts` são isoladas igualmente.
    5. **Preservação de limites de leitura e segurança:** `maxScanBudget` permanece estritamente limitado (`Math.max(limit * 10, 250)` em `listRecoverableReceipts`; `Math.max(limit * 8, 200)` em `reactivateExhaustedReceipts`). Modo `"user"` continua restrito a `[usersRoot.doc(sanitizeUidSegment(uid))]` sem ler/escrever cursor global; checagens de posse, `isBadgeStillReferenced`, `cleaning_in_progress`, cooldown (`30 min`) e teto de reativações (`2`) seguem inalterados.

### 2.2. `D47-N2` — Fallback Silencioso `tsc_unavailable` na Proveniência do Build
- **Causa Raiz:** `resolveLocalFunctionsTsc` retornava `null` se `functions/tsconfig.json` ou `functions/node_modules/typescript/package.json` estivessem ausentes, levando `verifyFunctionsCompiledOutputMatchesTsc` a devolver `{ checked: false, reason: "tsc_unavailable" }` e permitindo que `generateFunctionsBuildManifest` / `verifyFunctionsBuildManifest` / `release-preflight` aprovassem manifestos `"structural-verified"` sem compilação real via `tsc`.

- **Política de Proveniência Fail-Closed Implementada:**
  - `resolveLocalFunctionsTsc` em [scripts/generate-functions-build-manifest.mjs](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/scripts/generate-functions-build-manifest.mjs):
    - Lança erro explícito caso `functions/tsconfig.json`, `functions/package.json`, a declaração `dependencies.typescript` / `devDependencies.typescript` ou `functions/node_modules/typescript/package.json` estejam ausentes.
    - Valida `tsPkg.name === "typescript"` e compatibilidade semver real contra a faixa declarada em `functions/package.json` por meio de `isCompatibleTypeScriptVersion` (suportando `^`, `~`, comparadores `>=`/`<=`/`>`/`<`/`=`, branches `||` e prereleases).
    - Valida que `tsPkg.bin.tsc` (ou `bin` string) não é vazio, não realiza path traversal fora da raiz do pacote `typescript`, existe como arquivo não vazio e executa com saída zero sem gerar conjunto vazio de `.js`.
  - `verifyFunctionsCompiledOutputMatchesTsc`, `generateFunctionsBuildManifest` e `verifyFunctionsBuildManifest`:
    - Removidos o retorno `{ checked: false, reason: "tsc_unavailable" }`, o modo `"structural-verified"` e qualquer bypass `options.verifyTsc === false`.
    - `verifyFunctionsBuildManifest` exige explicitamente `manifest.provenance?.mode === "tsc-verified"`, `tsconfigSha256` válido e execução real de `verifyFunctionsCompiledOutputMatchesTsc(repoRoot)`.
  - [scripts/release-preflight.mjs](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/scripts/release-preflight.mjs): Quando `build-manifest.json` está presente, passa a exigir `manifest.provenance?.mode === "tsc-verified"` + `tsconfigSha256` e executa incondicionalmente `verifyFunctionsCompiledOutputMatchesTsc(rootDir)` dentro do bloco `try/catch`.

---

## 3. Arquivos Modificados e Criados na D47

| Arquivo | Tipo | Finalidade |
| --- | --- | --- |
| [functions/src/cloudinaryUpload.ts](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/functions/src/cloudinaryUpload.ts) | Modificado | Implementação de `rotateUserRefsFromCursor`, `collectMultiUserFairRoundRobin`, cursor persistente e justiça multiusuário com isolamento de erros em `listRecoverableReceipts` e `reactivateExhaustedReceipts`. |
| [scripts/generate-functions-build-manifest.mjs](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/scripts/generate-functions-build-manifest.mjs) | Modificado | Política fail-closed em `resolveLocalFunctionsTsc`, `isCompatibleTypeScriptVersion`, `verifyFunctionsCompiledOutputMatchesTsc`, `generateFunctionsBuildManifest` e `verifyFunctionsBuildManifest`. |
| [scripts/release-preflight.mjs](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/scripts/release-preflight.mjs) | Modificado | Exigência de `provenance.mode === "tsc-verified"`, `tsconfigSha256` e verificação incondicional de `verifyFunctionsCompiledOutputMatchesTsc` quando há manifesto. |
| [src/test/securityRemediationD43.test.ts](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/test/securityRemediationD43.test.ts) | Modificado | Adaptação da fixture isolada `buildManifestVerifiedMockRepo` para usar compilador `tsc` real vinculado ao repositório sob as regras fail-closed da D47-N2. |
| [src/test/securityRemediationD45.test.ts](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/test/securityRemediationD45.test.ts) | Modificado | Adaptação das duas fixtures isoladas em `%TEMP%` para compilação real com `tsc` sob as regras fail-closed da D47-N2. |
| [src/test/securityRemediationD47.test.ts](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/test/securityRemediationD47.test.ts) | Criado | Suíte unitária D47 (`9` testes) cobrindo todos os cenários obrigatórios de `D47-N1` (starvation >250 docs, 6 usuários desiguais, rotação cross-run, falha de consulta isolada, operador justo) e `D47-N2` (tsc ausente/inválido/incompatível/falha de compilação/manifesto sem proveniência/CI). |
| [tests/integration/cloudinary-upload.test.ts](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/tests/integration/cloudinary-upload.test.ts) | Modificado | Adicionado caso real `D47 Emulator real:` no Auth/Firestore/Functions Emulator cobrindo usuário A com `260` `pending_persistence` inelegíveis, usuários B–E elegíveis, cursor `_uploadReceipts/cloudinaryBadge` cross-run e reativação multiusuário modo `operator`. |
| [docs/SECURITY_REMEDIATION_D47.md](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/docs/SECURITY_REMEDIATION_D47.md) | Criado | Relatório técnico consolidado da Fase D47. |

---

## 4. Verificações Executadas Pós-Última Edição

| Comando | Resultado | Contagem / Observações | Exit Code |
| --- | --- | --- | --- |
| `npm --prefix functions run build` | Aprovado | Compilação `tsc` + geração do manifesto (`tsc-verified`, `5` módulos) | `0` |
| `node scripts/generate-functions-build-manifest.mjs --verify-only` | Aprovado | `Verified Functions build manifest (5 modules)` | `0` |
| `npm run typecheck` | Aprovado | `0` erros | `0` |
| `npm run typecheck:tests` | Aprovado | `0` erros | `0` |
| `npm run lint` | Aprovado | `0` erros (`8` warnings preexistentes em arquivos fora do escopo) | `0` |
| `npm run build` | Aprovado | Bundle Vite compilado em `dist/` | `0` |
| `npx vitest run src/test/releaseEngineeringD27.test.ts src/test/productionSecurityScriptsD31.test.ts src/test/cloudinaryServiceD33.test.tsx src/test/securityRemediationD41.test.ts src/test/securityRemediationD43.test.ts src/test/securityRemediationD45.test.ts src/test/securityRemediationD47.test.ts` | Aprovado | **7 arquivos / 76 testes** (`D47: 9`, `D45: 35`, `D43: 11`, `D41: 9`, `D27: 6`, `D33: 4`, `D31: 2`; `21.14s`) | `0` |
| `npm run release:preflight -- --mode=emulator` | Aprovado | `APROVADO para modo "emulator"` (`9 PASS`, `1 WARN` esperado) | `0` |
| `npm run release:preflight -- --mode=production` | Reprovado (esperado) | `10` bloqueadores externos de produção preservados fail-closed | `1` |
| `npm audit --omit=dev` (raiz) | Aprovado | `found 0 vulnerabilities` | `0` |
| `npm --prefix functions audit --omit=dev` | Aprovado | `found 0 vulnerabilities` | `0` |
| `node tests/integration/run-emulators.mjs tests/integration/cloudinary-upload.test.ts` | Aprovado | **1 arquivo / 8 testes** no Emulator real (`38.21s`) | `0` |
| `npm run test:run` (suíte unitária completa) | Aprovado | **219/219 arquivos / 1.968/1.968 testes** (`284.23s`) | `0` |
| `npm run test:integration` (suíte de integração completa) | Aprovado | **34/34 arquivos / 274/274 testes** nos Emuladores reais (`235.78s`) | `0` |

### Regressão dos Controles Anteriores
Confirmada integralmente sem alterações funcionais regressivas:
- `D44-N1` (dead-letter `cleanup_exhausted`, backoff exponencial, reativação com cooldown/teto e isolamento no lote) preservado.
- `D44-N2` (ciclo de vida do lease e cancelamento de `begin` em voo) preservado.
- `D44-N3` (detecção de secrets sem separadores e `export`) preservado.
- `D44-N4` (`compensationStatus` em `HttpsError`) preservado.
- `D44-N5` (proveniência SHA-256) fortalecido pela remoção do fallback `tsc_unavailable`.

---

## 5. Riscos Residuais e Bloqueadores Externos de Produção

- **Riscos residuais internos conhecidos (herdados da auditoria D46):**
  - `D46-N3` (Baixo): chamadores programáticos diretos de `ServiceCareer.editCareer` / `CareerBadgeService.updateTeamBadge` fora dos hooks de modal retêm a entrada encerrada no `Map` local em falhas transitórias de `commitBadgePersistenceByUrl` (limitado a `100` URLs em FIFO), e falha transitória de `commit` após escrita no Firestore gera toast de erro mesmo com o badge já gravado (ativo protegido no servidor contra exclusão).
  - `D46-N4` (Informativo): `isSecretOrPrivilegedKey` inspeciona nomes de chaves em `.env` (sem varredura de valores em URLs arbitrárias).
- **Bloqueadores externos obrigatórios antes do deploy em produção (`10` falhas esperadas do preflight):**
  1. Exportar e versionar `firestore.rules` reais do Firebase Console referenciadas em `firebase.json` (`firestore-rules-production`).
  2. Configurar variáveis públicas de produção (`VITE_FIREBASE_*` e `VITE_FIREBASE_APPCHECK_SITE_KEY`) (`prod-frontend-env`).
  3. Configurar `.firebaserc` alinhado ao projeto de produção (`prod-firebaserc`).
  4. Criar `functions/.env.<projectId>` com `SHARED_CATALOG_UID`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` e `ENABLE_APP_CHECK_ENFORCEMENT="true"` (`prod-functions-env-file`, `prod-shared-catalog-uid`, `prod-appcheck-enforcement`).
  5. Provisionar `FOOTBALL_DATA_API_TOKEN` e `CLOUDINARY_API_SECRET` no Google Cloud Secret Manager (`prod-secret-manager`, `prod-cloudinary-backend`).
  6. Configurar `VITE_CLOUDINARY_CLOUD_NAME` sem preset unsigned (`prod-cloudinary-frontend`).
  7. Executar `npm run build` com flags de produção para que `dist/assets` não contenha configurações de Emulator (`dist-no-secret-leak`).
