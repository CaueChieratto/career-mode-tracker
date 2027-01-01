# Auditoria Independente de Segurança Pós-D41 — Fase D42 (READ-ONLY)

**Data:** 2026-12-30  
**Branch / HEAD:** `main` @ `d0614fc`  
**Escopo:** Auditoria técnica independente, estritamente em modo leitura, das correções implementadas na Fase D41 em resposta aos achados D40-N1 a D40-N6.

---

## 1. Resumo Executivo

As correções da Fase D41 eliminaram os dois achados **ALTOS** da D40 no fluxo de escrita antecipada de `EditTeamsService` (**D40-N1**), no enforcement obrigatório/exclusivo de `persistenceToken` (**D40-N3**), na política de fidelidade lossless de PNG sem quantização silenciosa (**D40-N5**) e na cobertura base dos fontes em `functions/src/` + `.firebaserc` no preflight (**D40-N4**).

Contudo, a inspeção independente e a reprodução em probe apontaram **4 novos achados** (`0` críticos, `0` altos, **`2` moderados**, **`1` baixo** e **`1` informativo**), além da permanência dos **10 bloqueadores externos de infraestrutura/deploy**. Destacam-se **D42-N1** (recibos deixados por falha interna de `uploadBadgeImage` não possuem processo de recuperação automática implementado nem `publicId` conhecido pelo cliente, além de mensagem afirmando compensação mesmo quando ela falhou) e **D42-N2** (retries no cliente não consultam perda assíncrona do heartbeat/lease antes de novas tentativas).

---

## 2. Veredicto

**NÃO APROVADO PARA PRODUÇÃO.**

*(Motivos: pendências internas moderadas **D42-N1** e **D42-N2** + baixa **D42-N3**, somadas aos **10 bloqueadores externos de ambiente, secrets, `.firebaserc`, App Check e `firestore.rules`** confirmados pelo `release-preflight --mode=production`.)*

---

## 3. Baseline Git e Preservação das 232 Entradas

- **Branch / HEAD:** `main` @ `d0614fc`
- **Contagem inicial em `git status --short`:** `232` entradas
- **Contagem final em `git status --short`:** `233` entradas (`232` preexistentes integralmente preservadas + exclusivamente `docs/INDEPENDENT_SECURITY_AUDIT_D42.md`)
- **Integridade:** nenhum arquivo de produção, teste existente, configuração, dependência ou documentação prévia foi alterado; não houve `commit`, `push`, `merge` ou `deploy`.

---

## 4. Auditoria Individual D40-N1 a D40-N6

| Achado D40 | Avaliação D42 | Evidência Direta |
| :--- | :--- | :--- |
| **D40-N1** (`EditTeamsService` ordem `begin → write → commit`) | **RESOLVIDO** | `EditTeamsService/index.ts` (linhas 99–144) agora gera thunks `pendingWrites: Array<() => Promise<void>>`, invocando `updateDoc` somente após `await CloudinaryService.beginBadgePersistenceByUrl(...)`, executando `commitBadgePersistenceByUrl` após `Promise.all` e acionando `cleanupFailedUploadByUrl` (preservando erro original e referências parciais) no `catch`. |
| **D40-N2** (Reserva pré-upload e compensação Cloudinary) | **PARCIALMENTE RESOLVIDO (Ressalva Moderada D42-N1)** | `reserveUpload` persiste `"upload_started"` antes de chamar Cloudinary; erro no upload marca `"upload_failed"`; erro em `completeUpload` marca `"compensation_pending"` e aciona `executeSignedCloudinaryDestroy`. **Ressalva (`D42-N1`):** quando `uploadBadgeImage` falha após criar ativo ou `cleanup` falha, não há sweeper/reaper agendado nem mecanismo de descoberta do `publicId` pelo cliente, e a mensagem de erro reporta `"operação compensada"` mesmo se `destroy` falhar. |
| **D40-N3** (`persistenceToken` obrigatório e exclusivo) | **RESOLVIDO** | `commitPersistence` e `renewPersistence` exigem string não vazia comparada atomicamente com `cur.persistenceToken` e verificam expiração do lease; `beginPersistence` rejeita `cur.state === "persisting"` dentro do TTL com `aborted`; idempotência em `"confirmed"` exige o mesmo UID e o mesmo `persistenceToken`. |
| **D40-N4** (`release-preflight.mjs` fontes e `.firebaserc`/`.env`) | **PARCIALMENTE RESOLVIDO (Ressalva Baixa D42-N3)** | `listTsFilesRecursive` cobre todos os `.ts` de `functions/src/` (`index.ts`, `cloudinaryUpload.ts`, `sharedClubCatalog.ts`, `footballDataCatalog.ts`, `deleteCareer.ts`), `.firebaserc` é validado contra `VITE_FIREBASE_PROJECT_ID` e `functions/.env.<projectId>` é obrigatório. **Ressalva (`D42-N3`):** corpo desatualizado com mesmos exports e `mtime` posterior em `.js` ainda passa (`d42-probe.mjs`), e segredos extras em `functions/.env` genérico fora de `monitoredKeys` não são bloqueados. |
| **D40-N5** (Heartbeat de lease + fidelidade PNG) | **PARCIALMENTE RESOLVIDO (Ressalva Moderada D42-N2 para cliente)** | Backend implementou `phase: "renew"` limitado a `CLOUDINARY_PERSISTING_MAX_RENEWALS = 4` por transação atômica e removeu `palette: true` de PNG (preservando RGBA 32-bit/alpha e rejeitando PNG > 5 MiB lossless). **Ressalva (`D42-N2`):** no cliente, retries não abortam ao detectar `leaseLost`, `commitBadgePersistenceByUrl` silencia `leaseLost`, e chamadas diretas a `CareerBadgeService`/`ServiceCareer` sem catch externo aguardam fim dos ciclos do timer. |
| **D40-N6** (PNG `eXIf` + `clubBadge` reservado) | **RESOLVIDO** | `validateStrictPngContainer` (linhas 414–421) inspeciona `eXIf` junto a `tEXt`/`iTXt`/`zTXt` (sem varrer `IDAT`); probe confirmou aceitação de PNG com `eXIf` legítimo e remoção dos metadados na saída, mantendo `clubBadge` reservado sem remoção indevida. |

---

## 5. Auditoria por Área Técnica

1. **Ordem de persistência (`EditTeamsService` / `CareerBadgeService` / `ServiceCareer`):**
   - Verificados todos os consumidores ativos (`UseCreateCareer`/`ServiceCareer.saveCareer`, `EditCareerModal`/`SaveEditClub`/`ServiceCareer.editCareer`, `AddBadgeClub`/`CareerBadgeService.updateTeamBadge`, `EditTeams`/`EditTeamsService.processTeamAction`).
   - Nenhum caminho legado contorna `beginBadgePersistenceByUrl` em novos uploads (`isNewUpload: true` validado em todos os serviços via `assertValidBadgePersistenceUrl`).
   - Em `EditTeamsService`, se `begin` falha, nenhuma `updateDoc` é iniciada; se uma escrita em `Promise.all` conclui e outra falha, `cleanupFailedUploadByUrl` aciona `defaultIsBadgeReferencedInCareers` que enxerga a escrita concluída e promove o recibo via `markReferenced` sem deletar a imagem.
2. **Reserva, upload e compensação (`functions/src/cloudinaryUpload.ts`):**
   - `public_id` gerado no servidor (`randomUUID`) e validado por `validateStrictOwnedPublicIdForUid` antes da reserva e do POST.
   - Falha em `reserveUpload` aborta antes do `fetcher` HTTP; falha no POST marca `"upload_failed"`; falha pós-upload em `completeUpload` tenta `"compensation_pending"` + `executeSignedCloudinaryDestroy` (aceitando somente `"ok"` ou `"not found"` como `"cleaned"`, tratando HTTP/timeout/ambíguo como falhos).
   - **Gap identificado (`D42-N1`):** ausência de reconciliador/reaper para recibos órfãos cuja chave `publicId` jamais chegou ao cliente.
3. **Token, `begin`, `renew`, `commit` e concorrência:**
   - Transações Firestore em `createFirestoreUploadReceiptStore` isolam UID/publicId e garantem exclusividade do token durante `nowMs < resolvePersistingLeaseExpiry(cur)`. Token expirado após aquisição substituta nunca renova nem confirma.
   - Avaliada adequação do heartbeat (`20s` × `4` renovações + `45s` finais = `~125–145s`): cobre confortavelmente o backoff máximo de `withFirestoreRetry` (`2` retries = `~0.6s` + RPCs normais), mas sujeito a throttling de `setInterval` em abas em segundo plano e sem aborto cooperativo em retries (**D42-N2**).
4. **Fidelidade e validação de imagens:**
   - Ordem estrutural e de decodificação confirmada: prefixo `0..512` → `sharp(..., { failOn: "error", limitInputPixels: 16_777_216, animated: true }).metadata()` (`pages <= 1`, `<= 4096x4096`) → parser estrito do formato (incluindo `eXIf` PNG, múltiplos scans JPEG, WEBP estático com alpha) → `encodePass` lossless/quality-bounded `<= 5.242.880` bytes sem quantização de PNG.
5. **Release Preflight (`scripts/release-preflight.mjs`):**
   - Cobertura recursiva de `.ts` em `functions/src/`, validação runtime de App Check nas 6 callables (`401 Unauthenticated`), exigência de `.firebaserc` não-demo e `functions/.env.<projectId>`, isolamento Emulator funcional sem secrets e zero vazamento de segredos em logs. Ressalvas registradas em **D42-N3**.
6. **Qualidade dos testes D41:**
   - `tests/integration/cloudinary-upload.test.ts` (`5/5` no Emulator real) comprova efetivamente transações reais no Firestore Emulator (reserva, `begin`, bloqueio de `begin` concorrente, rejeição de commit sem token, `renew`, `commit` e recuperação de `upload_started`).
   - `src/test/securityRemediationD41.test.ts` (`9/9`) exercita lógica real dos handlers e do preflight, mas os cenários de `EditTeamsService` e `cleanupFailedUploadByUrl` dependem de mocks Vitest (`D42-N4`).

---

## 6. Achados D42 Classificados por Severidade

### D42-N1 — MODERADA (Vulnerabilidade/Lacuna Confirmada — Herdado/Ampliado na D41)
- **Arquivo e localização:** `functions/src/cloudinaryUpload.ts` (linhas 2092–2156) e `functions/src/index.ts` (linhas 1–124).
- **Cenário concreto de falha:** `uploadBadgeImage` conclui POST na Cloudinary, falha em `completeUpload` (Firestore indisponível) e também falha na compensação imediata (`executeSignedCloudinaryDestroy` retorna timeout/503). Como `uploadBadgeImage` lança erro antes de responder ao cliente, nem o frontend nem qualquer job do backend conhece o `publicId` (`badge_<uuid>`) gerado no servidor para executar recuperação posterior. Adicionalmente, a linha 2152 retorna a mensagem fixa `"Falha ao finalizar recibo durável do upload; operação compensada."` mesmo quando a compensação falhou.
- **Evidência:** Reproduzido diretamente em `d42-probe.mjs` (`orphanRecoveryGapProbe`: `clientKnowsPublicId: false`, `errorExposedToClient.message: "Falha ao finalizar recibo durável do upload; operação compensada."`, `storedReceiptState: "upload_started"`). Em `functions/src/index.ts`, apenas as 6 callables existem — não há função agendada nem endpoint de recuperação de recibos pendentes por UID.
- **Impacto:** Possibilidade real de acúmulo de ativos órfãos na Cloudinary sem processo implementado de saneamento após falha dupla (Firestore + Cloudinary destroy) ou timeout de função pós-upload, além de mensagem enganosa ao cliente.
- **Recomendação:** (1) Corrigir a mensagem de erro para distinguir compensação concluída vs. compensação pendente; (2) implementar job agendado (Cloud Scheduler) ou callable controlada por UID (`reconcileStaleBadgeUploads`) que consulte apenas recibos expirados de `_uploadReceipts` em `upload_started`/`upload_failed`/`compensation_pending`/`cleanup_failed`, verifique referências no Firestore fail-closed e execute limpeza idempotente respeitando rate limit.
- **Teste necessário:** Integração no Emulator simulando falha em `completeUpload` + HTTP 503 em `/destroy`, verificando mensagem precisa ao cliente e saneamento efetivo pelo reconciliador na segunda tentativa.

### D42-N2 — MODERADA (Risco Plausível Confirmado em Código — Introduzido na D41)
- **Arquivo e localização:** `src/common/services/CloudinaryService/index.ts` (linhas 294–370), `src/ui/modals/AddBadgeClub/services/CareerBadgeService/index.ts` (linhas 70–77), `src/common/services/ServiceCareer/index.ts` (linhas 113–135).
- **Cenário concreto:** (a) Heartbeat (`setInterval` de 20s) roda em segundo plano sem abortar tentativas em andamento em `withFirestoreRetry` caso `renew` falhe (`tracked.leaseLost = true`), e em abas mobile em segundo plano o navegador pode throttlear o timer para além de 45s; (b) `commitBadgePersistenceByUrl` descarta silenciosamente (`return;`) quando `leaseLost === true`; (c) chamada programática direta a `CareerBadgeService.updateTeamBadge` que falhe em `updateDoc` não limpa `heartbeatTimer` até completar as 4 renovações.
- **Evidência:** Leitura direta de `CloudinaryService/index.ts` linhas 302–370 e `CareerBadgeService/index.ts` linhas 70–77.
- **Impacto:** Em redes severamente lentas/abas hibernadas, uma escrita atrasada não interrompe antes de tentar gravar no Firestore; sem impacto entre usuários distintos e protegido após gravação pela varredura de referências.
- **Recomendação:** Expor `isBadgePersistenceLeaseActive(badgeUrl)` e passá-lo como `shouldRetry` para `withFirestoreRetry`, além de garantir limpeza de timer em `try/catch` interno caso `updateDoc` falhe em `CareerBadgeService`/`ServiceCareer`.
- **Teste necessário:** Teste unitário simulando `renew` rejeitado marcando `leaseLost` antes da 2ª tentativa de `withFirestoreRetry`, comprovando interrupção da escrita subsequente e limpeza imediata do timer.

### D42-N3 — BAIXA (Limitação de Robustez — Herdado/Ampliado na D41)
- **Arquivo e localização:** `scripts/release-preflight.mjs` (linhas 305–365 e 575–625).
- **Cenário concreto:** (a) Alteração exclusiva no corpo de uma função já exportada (mantendo nomes de exports idênticos) quando o timestamp de `functions/lib/*.js` for mantido igual ou posterior (`lib.mtimeMs + 50 >= src.mtimeMs`, por checkout/cópia) aprova `functions-build-artifact`; (b) `libText.includes(sym)` aceita ocorrência em comentário; (c) chaves fora de `monitoredKeys` em `functions/.env` genérico (ex.: `CLOUDINARY_API_SECRET=...`) não disparam bloqueio quando `functions/.env.<projectId>` também existe; (d) imports de subdiretórios sem `.ts` explícito (`from "./sub"`) assumiriam `${imp[1]}.ts`.
- **Evidência:** Reproduzido em `d42-probe.mjs` (`preflightSameExportsStaleBodyWithNewerMtime: { ok: true }` e `preflightGenericEnvWithSecretAllowed: { ok: true }`).
- **Impacto:** Baixo em uso normal com `predeploy` (`npm --prefix functions run build`), porém reduz a robustez contra artefatos desatualizados sem alteração de assinatura ou segredo acidental em `.env`.
- **Recomendação:** Verificar padrão `exports.<sym>` (ou manifest hash) e bloquear quaisquer segredos ou variáveis extras divergentes em `functions/.env` durante `--mode=production`.
- **Teste necessário:** Cenário unitário em `release-preflight` com `functions/.env` contendo `CLOUDINARY_API_SECRET` ou `lib/*.js` com export comentado apenas.

### D42-N4 — INFORMATIVA (Observação Estrutural / Cobertura de Testes)
- **Arquivo e localização:** `functions/src/cloudinaryUpload.ts` (linhas 662–695) e `src/test/securityRemediationD41.test.ts` (linhas 403–505).
- **Evidência:** (a) `sharp.metadata()` executa parsing de cabeçalho antes de `validateStrict*Container` (ambos antes do encode de pixels); (b) os fluxos de `EditTeamsService` em `D41` validam ordem via mocks de Firestore/Cloudinary (o fluxo completo UI → Cloud Function `uploadBadgeImage` contra Cloudinary real não é executado em CI por ausência de credenciais externas, estando o backend real coberto pelos 5 testes de Emulator em `cloudinary-upload.test.ts`).

---

## 7. Testes e Validações Executados Diretamente na D42

*(Todos executados em modo estritamente read-only no estado exato de `232` entradas antes de criar este relatório.)*

| Verificação | Escopo | Resultado Exato Observado | Código |
| :--- | :--- | :--- | :--- |
| Node scratch `d42-probe.mjs` | PNG `eXIf` válido/removido, PNG truecolor RGBA sem quantização, falha `completeUpload` + `/destroy` falho, preflight stale-body e `.env` extra | Executado (`0`); confirmou D40-N5/N6 PNG e reproduziu **D42-N1** e **D42-N3** | `0` |
| `npm --prefix functions run build` | Build TypeScript de `functions/` | Passou sem erros | `0` |
| `npm run typecheck` | Typecheck da aplicação (`tsc -b`) | Passou sem erros | `0` |
| `npm run typecheck:tests` | Typecheck de testes (`tsconfig.test.json`) | Passou sem erros | `0` |
| `npm run lint` | ESLint (`npm run lint`) | `0` erros (`8` warnings preexistentes) | `0` |
| `npm audit --omit=dev` e `npm --prefix functions audit --omit=dev` | Vulnerabilidades em deps de produção | `found 0 vulnerabilities` | `0` |
| `npm run release:preflight -- --mode=emulator` | Preflight Emulator | **APROVADO** (`9 PASS`, `1 WARN` esperado) | `0` |
| `npm run release:preflight -- --mode=production` | Preflight Produção | **REPROVADO (fail-closed esperado)** — `10` bloqueadores externos | `1` |
| Bateria direcionada (`npx vitest run` em 8 arquivos D27–D41) | `D41`, `D39`, `D37`, `D35`, `D33`, `cloudinaryServiceD33`, `productionSecurityScriptsD31`, `releaseEngineeringD27` | **8 arquivos / 50 testes aprovados**, `0` falhas (`12.41s`) | `0` |

**Limitações da auditoria / Não executados nesta fase D42:**
- `npm run test:run` completo, `npm run test:integration` e suíte E2E Playwright não foram reexecutados na D42 (na D41 imediatamente anterior sobre o mesmo código-fonte passaram `216/216` arquivos unitários e `34/34` arquivos de integração com `5/5` em `cloudinary-upload.test.ts`; E2E Playwright não foi executado).
- Regras reais de produção do Firestore (`firestore.rules`), secrets no Google Cloud Secret Manager, App Check reCAPTCHA v3 em console e chamadas reais à API Cloudinary não estão acessíveis neste ambiente local.

---

## 8. Separação: Bloqueadores Internos vs. Externos

### 8.1. Internos (Código / Scripts)
1. **D42-N1 (Moderada):** Implementar rotina concreta de reconciliação/limpeza de recibos órfãos expirados e corrigir mensagem quando compensação falha em `uploadBadgeImage`.
2. **D42-N2 (Moderada):** Abortar retries tardios ao perder lease (`leaseLost`) no cliente e garantir limpeza determinística do timer em erros diretos.
3. **D42-N3 (Baixa):** Endurecer verificação de corpo/exports e segredos em `functions/.env` genérico no `release-preflight.mjs`.

### 8.2. Externos (Infraestrutura / Ambiente — `10` bloqueios no `--mode=production`)
1. `firestore.rules` reais exportadas do Firebase Console, auditadas e implantadas (garantindo bloqueio cliente a `_uploadReceipts` e `_rateLimits`).
2. `.firebaserc` de produção configurado e alinhado ao projeto real.
3. `functions/.env.<projectId>` com `SHARED_CATALOG_UID`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` e `ENABLE_APP_CHECK_ENFORCEMENT="true"`.
4. Secrets `FOOTBALL_DATA_API_TOKEN` e `CLOUDINARY_API_SECRET` no Google Cloud Secret Manager.
5. Variáveis frontend de produção (`VITE_FIREBASE_*`, `VITE_FIREBASE_APPCHECK_SITE_KEY`, `VITE_CLOUDINARY_CLOUD_NAME`) e rebuild `dist/` sem flags/hosts de Emulator.

---

## 9. Conclusão Objetiva

A base de validação binária de imagens, isolamento por UID, ordem `begin → write → commit` em `EditTeamsService` e exigência de `persistenceToken` exclusivo atingiu maturidade sólida para isolar usuários e proteger ativos referenciados. Entretanto, para atingir o critério rigoroso de **APROVADO PARA PRODUÇÃO**, ainda restam duas pendências moderadas de resiliência e recuperação (**D42-N1** e **D42-N2**), a melhoria de robustez no preflight (**D42-N3**) e todos os pré-requisitos externos de configuração/regras do Firebase e Cloudinary.
