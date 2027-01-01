# Relatório de Remediação de Segurança — Fase D41

**Data:** 2026-12-30  
**Branch / HEAD:** `main` @ `d0614fc`  
**Escopo:** Correção integral dos achados **D40-N1** a **D40-N6** apontados em `docs/INDEPENDENT_SECURITY_AUDIT_D40.md`, mantendo preservadas integralmente todas as `230` entradas preexistentes (sem alterar `docs/INDEPENDENT_SECURITY_AUDIT_D40.md`, sem modificar regras de produção e sem commit/push/merge/deploy).

---

## 1. Resumo dos Achados Corrigidos (D40-N1 a D40-N6)

| Achado | Severidade Original | Causa-Raiz na D40 | Correção Implementada na D41 |
| :--- | :--- | :--- | :--- |
| **D40-N1** | **ALTA** | `EditTeamsService.processTeamAction` disparava `updateDoc(...)` dentro de `docsToUpdate.map(...)` antes de `await CloudinaryService.beginBadgePersistenceByUrl(...)`. | Conversão em operações preguiçosas (`pendingWrites: Array<() => Promise<void>>`) executadas exclusivamente **após** `beginBadgePersistenceByUrl`; em falha parcial (`Promise.all`), `commit` não é chamado e `cleanupFailedUploadByUrl` verifica referências reais antes de excluir. |
| **D40-N2** | **ALTA** | `handleUploadBadgeImageRequest` chamava Cloudinary `/image/upload` antes de registrar qualquer recibo durável e não compensava se `receiptStore.createPending` falhasse pós-upload. | Protocolo em duas etapas com **reserva durável pré-upload** (`reserveUpload` → `"upload_started"` antes de chamar Cloudinary), marcação `"upload_failed"` em erro upstream, transição transacional `"pending_persistence"` via `completeUpload`, e compensação assinada imediata via `executeSignedCloudinaryDestroy` com estado durável recuperável (`"compensation_pending"` → `"cleaned"` / `"cleanup_failed"`). |
| **D40-N3** | **MODERADA** | `confirmBadgePersistence` (`phase: "commit"`) aceitava omissão de `persistenceToken`, e `beginPersistence` sobrescrevia um token pertencente a lease `persisting` ativo. | `persistenceToken` obrigatório (string não vazia) em `"commit"` e `"renew"`, comparação estrita com `cur.persistenceToken`, bloqueio de `beginPersistence` enquanto `nowMs < resolvePersistingLeaseExpiry(cur)` (`aborted`), idempotência em `"confirmed"` restrita ao mesmo token e isolamento por UID. |
| **D40-N4** | **MODERADA** | `scripts/release-preflight.mjs` checava `mtime` apenas de `index.ts` e `cloudinaryUpload.ts` e permitia fallback de `functions/.env` sem validar `.firebaserc` / project ID efetivo. | Descoberta recursiva de todos os `.ts` em `functions/src/` (`index.ts`, `cloudinaryUpload.ts`, `sharedClubCatalog.ts`, `footballDataCatalog.ts`, `deleteCareer.ts` etc.), validação de `.js` correspondente + `mtime` + exports; exigência de `.firebaserc` válido alinhado a `VITE_FIREBASE_PROJECT_ID` e obrigatoriedade estrita de `functions/.env.<projectId>` (rejeitando `.env` genérico isolado ou divergente e variáveis apenas no shell). |
| **D40-N5** | **BAIXA** | Lease de `45s` não possuía mecanismo de renovação em operações prolongadas; além disso, PNG truecolor > 5 MiB pós-`compressionLevel: 9` sofria quantização silenciosa com `palette: true`. | Adicionada `phase: "renew"` em `confirmBadgePersistence` com extensão transacional atômica pelo proprietário do token (limite `CLOUDINARY_PERSISTING_MAX_RENEWALS = 4`), heartbeat limitado no cliente (`CloudinaryService`), bloqueio de `commit` em lease expirado e remoção de `palette: true` em PNG (política de fidelidade estrita com rejeição explícita se PNG lossless > 5 MiB). |
| **D40-N6** | **INFORMATIVA** | Chunk `eXIf` de PNG não passava pela inspeção textual de metadados pré-decodificação; `clubBadge` sem chamador UI ativo. | Incluído `type === "eXIf"` na inspeção de chunks textuais/metadados de `validateStrictPngContainer` (sem varrer dados comprimidos `IDAT`); `clubBadge` mantido como finalidade reservada no backend e validadores. |

---

## 2. Arquivos Criados e Modificados na D41

### Modificados
- `functions/src/cloudinaryUpload.ts` (protocolo reserve-before-upload, compensação durável, token obrigatório/exclusivo, `renewPersistence` + `CLOUDINARY_PERSISTING_MAX_RENEWALS`, política PNG sem `palette: true` e inspeção `eXIf`)
- `src/common/services/CloudinaryService/index.ts` (token obrigatório em `begin`, heartbeat limitado para `"renew"` com `unref()`, `renewBadgePersistenceByUrl`, guarda `leaseLost` em `commit`)
- `src/ui/modals/EditTeams/services/EditTeamsService/index.ts` (`pendingWrites` preguiçosas após `beginBadgePersistenceByUrl`, preservação do erro original e segurança em falhas parciais)
- `scripts/release-preflight.mjs` (auditoria recursiva de `functions/src/` → `functions/lib/`, validação de `.firebaserc`, alinhamento de Project ID e exigência estrita de `functions/.env.<projectId>`)
- `src/test/securityRemediationD33.test.ts` (adicionado `.firebaserc` ao fixture fake de produção)
- `src/test/securityRemediationD37.test.ts` (adicionado `.firebaserc` ao fixture fake de produção)
- `src/test/securityRemediationD39.test.ts` (adicionado `.firebaserc` ao fixture fake de produção)
- `tests/integration/cloudinary-upload.test.ts` (novo caso real no Emulator Firestore cobrindo reserva pré-upload, token obrigatório, bloqueio de `begin` concorrente, `renew` real, `commit` e recuperação de `upload_started` interrompido)

### Criados
- `src/test/securityRemediationD41.test.ts` (**novo**, 9 blocos de testes unitários/adversariais cobrindo D40-N1 a D40-N6)
- `docs/SECURITY_REMEDIATION_D41.md` (este relatório)

---

## 3. Novo Protocolo de Persistência e Cleanup

```text
1. uploadBadgeImage:
   - Valida UID, finalidade, posse da carreira, Base64, headers/chunks/container (eXIf/tEXt/iTXt/zTXt), sharp (animated: true, <= 4096x4096, <= 5 MiB sem quantização PNG).
   - Reserva publicId único e grava recibo durável [upload_started] em `_uploadReceipts/.../items/{receiptId}` ANTES da chamada externa à Cloudinary.
     ↳ Se falhar reserva (Firestore indisponível): aborta imediatamente (Cloudinary NÃO é chamada).
   - Executa POST `/image/upload` assinado.
     ↳ Se upload falhar: marca recibo como [upload_failed] e propaga `unavailable`.
   - Finaliza recibo transacionalmente [upload_started] -> [pending_persistence] com `secureUrl`.
     ↳ Se gravação final do recibo falhar:
        1) Marca [compensation_pending];
        2) Executa POST `/image/destroy` assinado somente para o `publicId` reservado;
        3) Se Cloudinary retornar "ok" ou "not found": marca [cleaned]; caso contrário marca [cleanup_failed] (recuperável);
        4) Sempre propaga `unavailable` original (sem mascarar erro).

2. Vinculação pelo cliente (EditTeamsService / CareerBadgeService / ServiceCareer):
   - Monta payloads sem iniciar escritas Firestore;
   - Chama `confirmBadgePersistence(phase: "begin")` -> trava recibo em [persisting] com `persistenceToken` exclusivo e TTL de 45s (rejeita `begin` concorrente com `aborted`);
   - Inicia heartbeat controlado (`renew` a cada 20s, máx. 4 renovações) caso a operação de rede seja lenta;
   - Executa gravações Firestore (`updateDoc` / `Promise.all`);
   - Somente se TODAS concluírem: chama `confirmBadgePersistence(phase: "commit", persistenceToken)` -> [confirmed];
   - Se `begin` ou qualquer escrita falhar: não chama `commit`, chama `cleanupFailedUploadByUrl` (enviando `persistenceToken` e `imageUrl`), e relança o erro original.
   - Em falha parcial (`Promise.all` onde parte já gravou no Firestore): backend executa `defaultIsBadgeReferencedInCareers` fail-closed antes de qualquer exclusão e bloqueia remoção (`failed-precondition`, promovendo o recibo para [confirmed]).
```

---

## 4. Política de Lease, Recuperação e Compensação Cloudinary

- **Lease de persistência (`45s` + até `4` renovações):** somente o detentor de `persistenceToken` em estado `persisting` ativo pode renovar (`phase: "renew"`) ou confirmar (`phase: "commit"`). Token ausente/vazio falha com `invalid-argument`; token divergente ou expirado falha com `failed-precondition`. Ao expirar (`nowMs >= persistingLeaseExpiresAtMs`), uma nova operação `begin` gera novo token exclusivo, invalidando permanentemente qualquer renovação ou commit com o token antigo.
- **Recuperação de recibos interrompidos:** recibos em `upload_started` (após TTL `45s`), `upload_failed`, `compensation_pending` ou `cleanup_failed` podem ser saneados de forma segura e idempotente via `cleanupFailedBadgeUpload` respeitando: rate limiter distribuído (`15/min`, `2` simultâneos), isolamento estrito por UID/namespace, varredura fail-closed dos 5 caminhos de referência no Firestore e diferenciação explícita entre `deleted: true` (`"deleted"`) e `deleted: false` (`"not_found"` / `"already_cleaned"`).

---

## 5. Política de Compactação PNG

- **Fidelidade integral e transparência:** removida completamente a opção `palette: true` de `validateAndNormalizeImageBuffer`. Imagens PNG são normalizadas apenas com `png({ compressionLevel: 9 })` lossless (preservando profundidade de cor 24/32-bit, canal alfa e dimensões exatas).
- **Rejeição previsível acima de 5 MiB:** caso o buffer PNG normalizado lossless ainda ultrapasse `5.242.880` bytes (`5 MiB`), a requisição falha explicitamente com `HttpsError("invalid-argument", ...)` antes de qualquer upload à Cloudinary, sem truncamento nem quantização silenciosa. JPEG e WEBP mantêm compactação controlada por qualidade (`92 → 85/84 → 78/76`) rejeitando igualmente se ultrapassarem `5 MiB`.

---

## 6. Verificação de Artefatos e Project ID no `release-preflight.mjs`

- **Todos os arquivos `.ts` em `functions/src/`:** enumerados recursivamente (incluindo `index.ts`, `cloudinaryUpload.ts`, `sharedClubCatalog.ts`, `footballDataCatalog.ts` e `deleteCareer.ts`) e correlacionados aos respectivos `.js` em `functions/lib/`, verificando existência, `mtime` atualizado, imports relativos declarados em `index.ts`, exports de runtime em `functions/lib/*.js` e execução real de todas as 6 callables em `verifyCompiledAppCheckRuntime`.
- **Project ID e `.env.<projectId>` (modo `production`):** exige `.firebaserc` com `projects.default` não-demo alinhado a `VITE_FIREBASE_PROJECT_ID`, exige arquivo dedicado `functions/.env.<projectId>` com `SHARED_CATALOG_UID`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` e `ENABLE_APP_CHECK_ENFORCEMENT="true"`, bloqueia `functions/.env` genérico isolado ou divergente, detecta arquivos de outro project ID e rejeita variáveis presentes apenas no shell. O modo `emulator` continua aprovado sem exigir secrets ou `.firebaserc` de produção.

---

## 7. Classificação de Testes e Resultados Diretamente Observados

- **Testes novos criados na D41:** `src/test/securityRemediationD41.test.ts` (`9` casos cobrindo todos os cenários D40-N1 a D40-N6); novo caso real em `tests/integration/cloudinary-upload.test.ts` (Emulator Firestore + reserve/begin/renew/commit/recuperação).
- **Testes ajustados por inclusão do requisito `.firebaserc` no modo `production`:** `src/test/securityRemediationD33.test.ts`, `src/test/securityRemediationD37.test.ts`, `src/test/securityRemediationD39.test.ts`.
- **Testes preexistentes preservados:** toda a suíte unitária (`216` arquivos) e suíte de integração (`34` arquivos).

| Comando / Suíte | Escopo | Resultado Exato Observado | Código de Saída |
| :--- | :--- | :--- | :--- |
| `npm --prefix functions run build` | Compilação `functions/src` → `functions/lib` | Passou sem erros | `0` |
| `npm run typecheck` | Checagem TypeScript App (`tsc -b`) | Passou sem erros | `0` |
| `npm run typecheck:tests` | Checagem TypeScript Testes (`tsconfig.test.json`) | Passou sem erros | `0` |
| `npm run lint` | ESLint em todo o repositório | `0` erros (`8` warnings preexistentes não relacionados) | `0` |
| `npm run build` | Build de produção Vite (`dist/`) | `1532` módulos transformados (`12.98s`) | `0` |
| `npm audit --omit=dev` | Deps de produção na raiz | `found 0 vulnerabilities` | `0` |
| `npm --prefix functions audit` e `--omit=dev` | Deps de Cloud Functions (todas e produção) | `found 0 vulnerabilities` | `0` |
| `npm run release:preflight -- --mode=emulator` | Preflight local / Emulator | **APROVADO** (`9 PASS`, `1 WARN` esperado) | `0` |
| `npm run release:preflight -- --mode=production` | Preflight produção | **REPROVADO (fail-closed esperado)** — `10` bloqueadores externos de ambiente/configuração | `1` |
| Suíte direcionada (14 arquivos) | `D41`, `D39`, `D37`, `D35`, `D33`, `cloudinaryServiceD33`, `clubBadgesAndCareerModal`, `D31`, `D27`, `D25`, `D17`, `inputValidators`, `careerGroupEditClub` | **14 arquivos / 118 testes aprovados**, `0` falhas (`24.69s`) | `0` |
| `npm run test:run` | Suíte unitária completa | **216 arquivos / 1.913 testes aprovados**, `0` falhas (`270.05s`) | `0` |
| `npm run test:integration` | Suíte completa de integração (Emulators reais) | **34 arquivos / 271 testes aprovados**, `0` falhas (`218.63s`), incluindo `tests/integration/cloudinary-upload.test.ts` (`5/5` testes reais) | `0` |

**Não executado neste escopo:** suíte E2E Playwright (`playwright`), exportação/auditoria de `firestore.rules` reais do Console Firebase e deploy remoto em produção.

---

## 8. Riscos Residuais e Itens Externos Ainda Pendentes

1. **Bloqueadores externos confirmados pelo preflight `--mode=production` (`10` itens):**
   - `firestore-rules-production` (`firestore.rules` real ainda não exportado do Firebase Console, devendo manter `_uploadReceipts` e `_rateLimits` bloqueados para clientes);
   - `prod-frontend-env` (`VITE_FIREBASE_*` e `VITE_FIREBASE_APPCHECK_SITE_KEY`);
   - `prod-firebaserc` (`.firebaserc` com projeto de produção real);
   - `prod-functions-env-file`, `prod-shared-catalog-uid`, `prod-cloudinary-backend` e `prod-appcheck-enforcement` (`functions/.env.<projectId>` + `PREFLIGHT_CLOUDINARY_SECRET_READY`);
   - `prod-secret-manager` (`FOOTBALL_DATA_API_TOKEN` e `CLOUDINARY_API_SECRET` no Google Cloud Secret Manager);
   - `prod-cloudinary-frontend` (`VITE_CLOUDINARY_CLOUD_NAME`);
   - `dist-no-secret-leak` (rebuild `dist/` usando apenas configuração real de produção, sem flags/hosts de Emulator).
2. **Limpeza assíncrona de recibos expirados de usuários que fecham a aba:** recibos em `pending_persistence` ou `compensation_pending` cujo cliente desconectou definitivamente continuam rastreáveis por `24h` (`expiresAtMs`); uma rotina administrativa periódica (Cloud Scheduler) para varrer recibos órfãos vencidos permanece opcional para fase futura caso desejada.
