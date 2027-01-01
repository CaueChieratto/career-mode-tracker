# Relatório de Remediação de Segurança — Fase D39

**Data:** 2026-12-30  
**Branch / HEAD:** `main` @ `d0614fc`  
**Escopo:** Correção integral dos achados independentes **D38-N1** a **D38-N4** identificados em `docs/INDEPENDENT_SECURITY_AUDIT_D38.md`, mantendo inalteradas as regras de produção externas e sem realizar commit, push, merge ou deploy.

---

## 1. Resumo Executivo dos Achados Corrigidos

| Achado | Severidade | Causa-Raiz na D37/D38 | Correção Aplicada na D39 |
| :--- | :--- | :--- | :--- |
| **D38-N1** | **ALTO** | Varredura de referências em `defaultIsBadgeReferencedInCareers` cobria apenas `career.teamBadge` e `clubData[].teams[].badge`, omitindo `clubData[].table[]`, subcoleção `seasons/{seasonId}/table/{teamId}` e `careerGroups/{groupId}.careers[]`; além disso, `cleanupFailedBadgeUpload` não coordenava estado com a persistência do frontend (TOCTOU) nem aplicava rate limiting distribuído. | Cobertura dos 5 locais reais do Firestore, comparação segura por fronteira de `publicId` (`doesBadgeUrlMatchPublicId`), comportamento fail-closed (`unavailable`) em falhas de leitura, máquina de estados em `_uploadReceipts/cloudinaryBadge/users/{safeUid}/items/{receiptId}`, nova callable `confirmBadgePersistence` (`phase: "begin" \| "commit"`) e rate limiter distribuído em `_rateLimits/cloudinaryCleanup/users/{safeUid}`. |
| **D38-N2** | **MÉDIO** | Validador JPEG permitia `garbage` antes/depois de `EOI` (`FF D9`) e antes de `SOS`; validador WEBP não rejeitava `VP8X` animado ou lixo após chunk RIFF; e a varredura de assinaturas textuais varria o bitstream comprimido inteiro (falso positivo probabilístico). | Parsers estruturais estritos para **PNG** (`validateStrictPngContainer`), **JPEG** (`validateStrictJpegContainer`) e **WEBP** (`validateStrictWebpContainer`), varredura textual restrita a cabeçalho inicial (`0..512` bytes) e chunks de metadados textuais (`tEXt`/`zTXt`/`iTXt`/`eXIf`/`APP*`/`COM`), além de `sharp(..., { animated: true })` verificando `pages <= 1`. |
| **D38-N3** | **MÉDIO** | `scripts/release-preflight.mjs` aceitava variáveis de ambiente definidas apenas no shell (`process.env`), sem exigir `functions/.env.<projectId>` nem atualizar `functions/lib/index.js` para todas as callables e guards atuais. | Validação estrita exigindo `functions/.env.<projectId>` (ou `functions/.env` alinhado), rejeitando variáveis presentes apenas no shell (`SHARED_CATALOG_UID`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `ENABLE_APP_CHECK_ENFORCEMENT="true"`), e validação de exports + `mtime` nas 6 callables em `functions/lib/`. |
| **D38-N4** | **MÉDIO / BAIXO** | `cleanupFailedBadgeUpload` aceitava `not_found` como `deleted: true`, permitia repetição sem idempotência via recibo, não validava `imageUrl` quando informada junto ao `publicId`, falhas transitórias de Firestore em UI podiam ser mascaradas por limpeza mal coordenada e reencode `sharp` não limitava o buffer final de saída em `<= 5 MiB`. | Diferenciação explícita de retorno (`deleted: true` apenas quando `status: "deleted"`; `deleted: false` em `"not_found"` e `"already_cleaned"`), idempotência persistida em `_uploadReceipts`, validação estrita opcional de `imageUrl` contra `CLOUDINARY_CLOUD_NAME`/`publicId`/HTTPS/traversal, preservação do erro original do Firestore nos chamadores UI e reencode multipass garantindo buffer final `<= 5.242.880` bytes (`5 MiB`). |

---

## 2. Varredura Completa de Referências no Firestore (D38-N1)

A função `defaultIsBadgeReferencedInCareers` em `functions/src/cloudinaryUpload.ts` consulta, em modo **fail-closed**, todos os cinco locais do esquema do projeto onde URLs de escudos são persistidas:

1. `users/{uid}/careers/{careerId}.teamBadge`
2. `users/{uid}/careers/{careerId}.clubData[].teams[].badge`
3. `users/{uid}/careers/{careerId}.clubData[].table[].badge`
4. `users/{uid}/careers/{careerId}/seasons/{seasonId}/table/{teamId}.badge` (listando documentos da subcoleção `seasons` com `.listDocuments()` para alcançar inclusive documentos-pai "fantasmas" sem campos próprios, seguido de `.collection("table").get()`)
5. `users/{uid}/careerGroups/{groupId}.careers[].teamBadge`

### Garantias de Segurança Aplicadas
- **Correspondência segura (`doesBadgeUrlMatchPublicId`):** valida se a URL contida no campo coincide exatamente com o `publicId` informado (removendo versão `/v<digits>/`, query string e extensão final `.png`/`.jpg`/`.jpeg`/`.webp`, ou reconhecendo o segmento exato `/<publicId>` após normalização), evitando match parcial de prefixo (`badge_1` não casa com `badge_10`).
- **Fail-closed:** qualquer erro ao ler `careers`, `seasons`, `table` ou `careerGroups` lança `HttpsError("unavailable", ...)`, bloqueando a exclusão na Cloudinary quando não houver certeza de que o ativo está órfão.

---

## 3. Protocolo Anti-TOCTOU, Recibos `_uploadReceipts` e Limpeza (D38-N1 / D38-N4)

### 3.1. Máquina de Estados dos Recibos

Cada upload concluído por `uploadBadgeImage` grava um recibo administrativo em:
`_uploadReceipts/cloudinaryBadge/users/{safeUid}/items/{receiptId}` (TTL operacional de `24h`, acesso negado a SDKs cliente nas rules de teste e isolado do namespace `users/{uid}`).

Estados e transições autorizados:
- `pending_persistence`: estado inicial criado logo após upload verificado na Cloudinary (se falhar gravação do recibo no Firestore antes de retornar ao cliente, `uploadBadgeImage` compensa destruindo o ativo recém-criado).
- `persisting`: travado por `confirmBadgePersistence({ publicId, phase: "begin" })` (gera `persistenceToken` exclusivo com TTL de lock de `45s`). Bloqueia `cleanupFailedBadgeUpload` externo enquanto a escrita no Firestore está em curso.
- `confirmed`: finalizado por `confirmBadgePersistence({ publicId, phase: "commit", persistenceToken })` após persistência bem-sucedida no Firestore. Bloqueia qualquer limpeza posterior (`failed-precondition`), mesmo antes de eventual reindexação.
- `cleaning_in_progress`: lease exclusivo obtido transacionalmente por `cleanupFailedBadgeUpload` (impede corrida entre duas chamadas paralelas de limpeza; só avança a partir de `persisting` quando o chamador apresenta o `persistenceToken` que detém o lock ou quando o lock expirou e ainda não há referência ativa).
- `cleaned`: gravado após confirmação de destruição (`ok` ou `not_found`) na Cloudinary; novas chamadas retornam idempotentemente `{ deleted: false, status: "already_cleaned", publicId }` sem acionar a API da Cloudinary e impedem `begin` futuro (`failed-precondition`).
- `cleanup_failed`: estado transitório em falha de comunicação ou erro upstream na Cloudinary, permitindo nova tentativa segura (`retry`).

### 3.2. Rate Limiting e Contrato de `cleanupFailedBadgeUpload`
- **Rate limiter distribuído:** `_rateLimits/cloudinaryCleanup/users/{safeUid}`, máximo `15` requisições por janela de `60s` e máximo `2` execuções simultâneas, fail-closed em falha do Firestore.
- **Validação estrita de entrada:** rejeita payload malformado, `publicId` fora de `cmt/users/{uid}/.../badge_<id>`, travessia/codificação (`%2e`, `%2f`, `..`), e quando `imageUrl` é informada, exige HTTPS válido em `res.cloudinary.com` com o mesmo `CLOUDINARY_CLOUD_NAME` e o mesmo `publicId` autorizado.
- **Resposta explícita:** `{ deleted: true, status: "deleted", publicId }` quando destruído agora; `{ deleted: false, status: "not_found", publicId }` quando ausente na Cloudinary; `{ deleted: false, status: "already_cleaned", publicId }` quando já limpo anteriormente.

### 3.3. Integração no Frontend (Preservação de Erros Originais)
- `CloudinaryService.ts`: adiciona `beginBadgePersistence` e `commitBadgePersistence` chamando `confirmBadgePersistence` (best-effort coordenado em runtime cliente quando `getFunctionsInstance()` está disponível) e propaga falhas sem mascarar erros da escrita principal.
- `CareerBadgeService/index.ts`, `ServiceCareer/index.ts` (`editCareer`) e `EditTeamsService/index.ts`:
  - executam `beginBadgePersistence` antes da gravação no Firestore;
  - no sucesso, executam `commitBadgePersistence` (se a confirmação de recibo falhar após o Firestore já ter persistido o escudo, o erro é apenas logado como warning para não mascarar a persistência já gravada e a limpeza subsequente continuará bloqueada pela varredura de referências no Firestore);
  - no erro do Firestore, acionam `cleanupUploadedBadgeImage` passando `persistenceToken` e `imageUrl` em `try/catch` isolado, garantindo que o erro original do Firestore seja sempre preservado e relançado ao usuário/UI.

---

## 4. Validação Estrita de Containers PNG / JPEG / WEBP e Garantia Final `<= 5 MiB` (D38-N2 / D38-N4)

1. **Parsers estruturais determinísticos (antes de invocar `sharp`):**
   - **PNG (`validateStrictPngContainer`):** valida assinatura de 8 bytes, `IHDR` com exatos `13` bytes, proíbe chunk de animação `acTL` (APNG), exige presença de pelo menos um `IDAT`, exige chunk `IEND` válido e rejeita quaisquer bytes extras após `IEND`.
   - **JPEG (`validateStrictJpegContainer`):** percorre marcadores reais a partir de `SOI` (`FF D8`) até `SOS` (`FF DA`), exige ao menos um frame `SOF*`, rejeita lixo entre segmentos ou após `EOI` (`FF D9`), e varre o bitstream entropicamente pós-`SOS` respeitando stuffing bytes (`FF 00`) e marcadores `RSTn` (`FF D0..D7`) até alcançar `EOI` exatamente no fim do buffer.
   - **WEBP (`validateStrictWebpContainer`):** valida header `RIFF` com tamanho declarado exato (`riffSize + 8 === bytes.length`), `WEBP`, proíbe chunks `ANIM` e `ANMF`, proíbe flag de animação `0x02` no header `VP8X` e exige ao menos um chunk de imagem estática (`VP8 ` ou `VP8L`).
2. **Eliminação de falsos positivos em dados comprimidos:** a busca por assinaturas HTML/SVG/script (`POLYGLOT_ASCII_SIGNATURES`) deixou de escanear cegamente todo o bitstream comprimido de pixels (IDAT/entropy/VP8) e passou a inspecionar apenas o cabeçalho inicial (`0..512` bytes) e os payloads de chunks/segmentos de metadados textuais (`tEXt`, `zTXt`, `iTXt`, `eXIf`, `APP0..APP15`, `COM`, `EXIF`, `XMP `), mantendo bloqueio contra poliglotas e metadados ativos sem rejeitar pixels legítimos aleatórios.
3. **Detecção de animação via `sharp`:** alterada de `.metadata()` padrão para `sharp(buffer, { failOn: "error", limitInputPixels: CLOUDINARY_MAX_IMAGE_PIXELS, animated: true }).metadata()`, bloqueando qualquer imagem com `pages > 1`.
4. **Garantia estrita de `<= 5 MiB` (`5.242.880` bytes) no reencode final:** para entradas válidas em PNG, JPEG e WEBP, se o primeiro `.toBuffer()` expandir além de `CLOUDINARY_MAX_IMAGE_SIZE_BYTES`, o pipeline aplica tentativas progressivas seguras de compactação (`compressionLevel: 9`, palette PNG / passos de qualidade JPEG e WEBP até o limite). Caso o buffer normalizado final ainda ultrapasse `5.242.880` bytes, a função falha de forma explícita com `HttpsError("invalid-argument", ...)` antes de qualquer chamada à Cloudinary.

---

## 5. Endurecimento do Preflight de Produção (`scripts/release-preflight.mjs`, D38-N3)

- Passa a exigir explicitamente `functions/.env.<projectId>` (ou `functions/.env` quando alinhado) contendo:
  - `SHARED_CATALOG_UID`
  - `CLOUDINARY_CLOUD_NAME`
  - `CLOUDINARY_API_KEY`
  - `ENABLE_APP_CHECK_ENFORCEMENT="true"`
- Bloqueia o deploy em `--mode=production` caso qualquer uma dessas configurações exista **somente no shell** (`process.env`), evitando divergência entre preflight local e o ambiente realmente enviado pelo `firebase deploy`.
- Valida também as **6 callables** exportadas (`getSharedClubCatalog`, `getFootballDataTeamsCatalog`, `deleteCareerRecursive`, `uploadBadgeImage`, `confirmBadgePersistence`, `cleanupFailedBadgeUpload`), presença de `functions/lib/index.js` compilado com todos os exports/flags atuais e `mtime` atualizado em relação a `functions/src/index.ts` e `functions/src/cloudinaryUpload.ts`.

---

## 6. Arquivos Criados e Modificados na Fase D39

### Produção / Scripts / Documentação
- `functions/src/cloudinaryUpload.ts` (varredura em 5 locais do Firestore, máquina de estados `_uploadReceipts`, `handleConfirmBadgePersistenceRequest`, rate limiter de cleanup, validação estrita `imageUrl`, parsers PNG/JPEG/WEBP, scan textual apenas em cabeçalho/metadados, `animated: true`, reencode multipass `<= 5 MiB`)
- `functions/src/index.ts` (export da 6ª callable `confirmBadgePersistence` com `enforceAppCheck`, `region("us-central1")`, `timeoutSeconds: 30`, `memory: "256MB"`, `maxInstances: 10`)
- `src/common/services/CloudinaryService/index.ts` (suporte coordenado a `beginBadgePersistence` / `commitBadgePersistence` com fallback transparente de `persistenceToken` no cleanup)
- `src/ui/modals/AddBadgeClub/services/CareerBadgeService/index.ts` (coordenação begin/commit e preservação integral do erro Firestore)
- `src/common/services/ServiceCareer/index.ts` (`editCareer` com coordenação begin/commit e preservação do erro Firestore)
- `src/ui/modals/EditTeams/services/EditTeamsService/index.ts` (`saveTeamCustomizations` com coordenação begin/commit e preservação do erro Firestore)
- `scripts/release-preflight.mjs` (checagem das 6 callables, `.env.<projectId>` obrigatório e atualizado para exports + `mtime`)
- `docs/CLOUD_FUNCTIONS.md` (documentação atualizada para as 6 callables e requisitos de `.env.<projectId>`)
- `docs/SECURITY_REMEDIATION_D39.md` (este relatório)

### Testes Criados e Atualizados
- `src/test/securityRemediationD39.test.ts` (**novo**, 6 blocos / 32 cenários cobrindo D38-N1 a D38-N4, parsers estruturais, poliglotas em metadados vs. bytes comprimidos, `animated: true`, reencode `> 5 MiB`, `_uploadReceipts`, TOCTOU, UI `try/catch` e `release-preflight`)
- `src/test/securityRemediationD33.test.ts` (atualizado para injetar `receiptStore` e `rateLimiter` nos handlers e verificar novos metadados/estados)
- `src/test/securityRemediationD35.test.ts` (atualizado para payloads estruturalmente válidos de PNG/JPEG/WEBP e stores isolados)
- `src/test/securityRemediationD37.test.ts` (atualizado para novos parsers estruturais, recibos em memória e respostas diferenciadas de cleanup)
- `tests/integration/cloudinary-upload.test.ts` (corrigida importação de `firebase-admin/app` via `functions/package.json` + novo cenário real no Firestore Emulator cobrindo `clubData[].table`, `seasons/*/table`, `careerGroups`, `_uploadReceipts` e bloqueio de `begin` pós-cleanup)

---

## 7. Resultados Diretamente Observados nas Validações Executadas

Todas as execuções abaixo ocorreram **após a última edição de código e testes**:

| Verificação | Comando | Resultado Exato | Código de Saída |
| :--- | :--- | :--- | :--- |
| Build das Cloud Functions | `npm --prefix functions run build` | Compilado em `functions/lib/` sem erros | `0` |
| Checagem de tipos (App) | `npm run typecheck` | Aprovado sem erros | `0` |
| Checagem de tipos (Testes) | `npm run typecheck:tests` | Aprovado sem erros | `0` |
| Análise estática (Lint) | `npm run lint` | `0` erros (`8` warnings preexistentes em hooks/fast-refresh não relacionados) | `0` |
| Build de produção Vite | `npm run build` | `1532` módulos transformados; gerado `dist/` em `16.48s` | `0` |
| Auditoria deps raiz (prod) | `npm audit --omit=dev` | `found 0 vulnerabilities` | `0` |
| Auditoria deps Functions | `npm --prefix functions audit` e `--omit=dev` | `found 0 vulnerabilities` | `0` |
| Preflight (modo `emulator`) | `npm run release:preflight -- --mode=emulator` | **APROVADO** (`9 PASS`, `1 WARN` esperado de `firestore.rules` ausente apenas permitido em dev/test/emulator) | `0` |
| Preflight (modo `production`) | `npm run release:preflight -- --mode=production` | **REPROVADO (fail-closed esperado)** com `9` bloqueadores externos de infraestrutura/ambiente | `1` |
| Bateria de segurança direcionada | `npx vitest run` em 13 arquivos (D17, D25, D27, D31, D33, D35, D37, D39, validadores, badges, modais) | **13 arquivos aprovados**, **109 testes aprovados**, `0` falhas | `0` |
| Suíte unitária completa | `npm run test:run` | **215 arquivos aprovados**, **1904 testes aprovados**, `0` falhas (`264.32s`) | `0` |
| Suíte de integração (Emulators reais) | `npm run test:integration` | **34 arquivos aprovados**, **270 testes aprovados**, `0` falhas (`222.86s`), incluindo `tests/integration/cloudinary-upload.test.ts` (`4/4` testes reais) | `0` |

### Detalhe dos 9 Bloqueadores Esperados no Preflight `--mode=production`
O comando `npm run release:preflight -- --mode=production` reprovou corretamente pela ausência dos artefatos externos de produção neste workspace local:
1. `firestore-rules-production` (`firestore.rules` real ainda não exportado do Firebase Console);
2. `prod-frontend-env` (`VITE_FIREBASE_*` e `VITE_FIREBASE_APPCHECK_SITE_KEY` ausentes);
3. `prod-functions-env-file` (`functions/.env.<projectId>` ausente);
4. `prod-shared-catalog-uid` (`SHARED_CATALOG_UID` ausente em `functions/.env.<projectId>`);
5. `prod-secret-manager` (`FOOTBALL_DATA_API_TOKEN` no Secret Manager);
6. `prod-cloudinary-backend` (`CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` em `functions/.env.<projectId>` e `PREFLIGHT_CLOUDINARY_SECRET_READY`);
7. `prod-cloudinary-frontend` (`VITE_CLOUDINARY_CLOUD_NAME` ausente);
8. `prod-appcheck-enforcement` (`ENABLE_APP_CHECK_ENFORCEMENT="true"` ausente em `functions/.env.<projectId>`);
9. `dist-no-secret-leak` (`dist/assets` atual compilado sem envs de produção contém configuração de Emulator/demo).

---

## 8. Riscos Residuais e Pendências Externas (Fora do Controle Local)

1. **`firestore.rules` reais de produção:** continuam não exportadas no repositório; é obrigatório exportar, auditar (`npm run audit:firestore-rules`), versionar e implantar antes do deploy de produção, garantindo também que `_uploadReceipts` e `_rateLimits` permaneçam inacessíveis diretamente a clientes.
2. **Provisão de `.env.<projectId>`, App Check e Secret Manager:** antes do `firebase deploy --only functions`, é indispensável configurar `functions/.env.<projectId>` com `ENABLE_APP_CHECK_ENFORCEMENT="true"`, `SHARED_CATALOG_UID`, `CLOUDINARY_CLOUD_NAME` e `CLOUDINARY_API_KEY`, provisionar os secrets `FOOTBALL_DATA_API_TOKEN` e `CLOUDINARY_API_SECRET` no Google Cloud Secret Manager, registrar `VITE_FIREBASE_APPCHECK_SITE_KEY` (reCAPTCHA v3) no frontend e gerar o bundle `dist/` com variáveis reais de produção.
3. **Recibos órfãos expirados após falha definitiva:** caso o usuário feche a aba exatamente após o upload e antes da persistência ou cleanup falhe offline, o recibo `_uploadReceipts` expira em `24h` (`expiresAtMs`) sem remoção automática em background pela Cloudinary Admin API neste escopo (mitigado por TTL e possibilidade futura de rotina agendada).
4. **Testes E2E Playwright e deploy remoto:** não foram executados nesta fase e permanecem não verificados neste relatório.
