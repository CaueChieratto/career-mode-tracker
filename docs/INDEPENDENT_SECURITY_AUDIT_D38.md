# Auditoria Independente Pós-Remediação D37 — Fase D38

**Branch / HEAD:** `main` @ `d0614fc`  
**Modo de execução:** Auditoria exclusivamente READ-ONLY das correções D37 (sem edição de código, testes, dependências ou configurações; único arquivo criado: `docs/INDEPENDENT_SECURITY_AUDIT_D38.md`).

---

## 1. Parecer Geral

**Parecer:** **NÃO APROVADO** para deploy imediato em produção.

### Justificativa Objetiva
A D37 resolveu substantivamente parte importante das falhas D36: introduziu decodificação/reencode real via `sharp`, moveu o rate limit distribuído com `leaseId` único para antes de `verifyCareerOwnership` e da alocação pesada, aplicou checagem O(1) do tamanho bruto Base64 antes de cópias, corrigiu `purpose`/`careerId` em todos os consumidores frontend e endureceu `validateBadgePersistenceUrl`, `validateCloudinaryUpstreamResponse` e `scripts/release-preflight.mjs`.

Entretanto, a publicação em produção **permanece impedida** por dois motivos combinados:
1. **Bloqueadores externos não resolvidos:** `F-01` (`firestore.rules` reais de produção ausentes, mantendo gravação direta via REST/SDK sem proteção no banco) e `F-04` (secrets, App Check no Console, runtime Firebase Linux/Node 22 e integração HTTP real Cloudinary não verificados).
2. **Novos achados e lacunas parciais identificados na D38:**
   - **D38-N1 (ALTO — Novo Achado):** `cleanupFailedBadgeUpload` (`defaultIsBadgeReferencedInCareers`, `functions/src/cloudinaryUpload.ts:780-817`) verifica apenas `career.teamBadge` e `career.clubData[].teams[].badge`, **ignorando `career.clubData[].table[].badge` e a subcoleção moderna `seasons/{seasonId}/table/{teamId}`**, além de não possuir rate limit nem trava/transação contra condição de corrida (TOCTOU) entre verificação de referência e exclusão na Cloudinary.
   - **D38-N2 (MODERADO — Novo Achado):** em `validateAndNormalizeImageBuffer` (`L354-396`), chamar `sharp(buffer, { animated: false }).metadata()` omite a detecção de `pages > 1` (sonda comprovou WEBP multi-frame/animado aceito — normalizado ao frame 0 em vez de rejeitado), `hasTrailingPolyglotPayload` para JPEG (`L299-321`) aceitou payload anexado antes de um `FF D9` final forjado, e `POLYGLOT_ASCII_SIGNATURES` (`L164-177`) escaneia `<svg` (4 bytes) em streams binários comprimidos, além de o reencode PNG poder expandir PNGs próximos de `5 MiB`.
   - **D38-N3 (MODERADO — Parcialmente Corrigido):** `scripts/release-preflight.mjs` aceita `ENABLE_APP_CHECK_ENFORCEMENT="true"` via shell `process.env` quando `functions/.env.<projectId>` está ausente, embora o deploy do Firebase CLI não transporte variáveis arbitrárias do shell para o runtime das Cloud Functions.

---

## 2. Comparação Individual entre Achados D36 e Estado Pós-D37

| ID D36 | Achado Original | Classificação Pós-D37 (Evidência Independente) | Detalhamento |
| :-: | :--- | :--- | :--- |
| **F-01** | Ausência das `firestore.rules` reais em `firebase.json` | **NÃO CORRIGIDO** *(Bloqueador Externo)* | `firebase.json` continua sem `firestore.rules`; `release-preflight --mode=production` mantém bloqueio (`firestore-rules-production`). Gravações diretas via Firestore REST/SDK seguem sem validação de URL no banco |
| **F-02** | `ENABLE_APP_CHECK_ENFORCEMENT` opt-in e não exigido no preflight | **PARCIALMENTE CORRIGIDO** *(Requer config externa)* | `release-preflight --mode=production` agora bloqueia ausência no `env`/`functions/.env.<projectId>` e testa os 5 handlers compilados em `functions/lib/index.js`; contudo, se `functions/.env.<projectId>` estiver ausente e apenas `process.env` do shell estiver preenchido no CI, `firebase deploy` não enviará a flag ao runtime (**D38-N3**) |
| **F-03** | Validação binária insuficiente (`detectImageFormatFromBuffer`) | **PARCIALMENTE CORRIGIDO** | `sharp` rejeita truncados, bombas > `4096x4096` / `16.777.216` px e remove metadados no reencode, **porém** aceita WEBP multi-frame em `metadata({ animated: false })`, JPEG com `[lixo][FF D9]` após o EOI real e mantém risco de falso positivo / expansão PNG (**D38-N2**) |
| **F-04** | Segredos externos e API Cloudinary real não verificados | **CORRIGIDO NO CÓDIGO, MAS NÃO VERIFICADO EXTERNAMENTE** | Bloqueado no preflight de produção; comportamento real HTTP da Cloudinary (`upload` + `destroy`) e runtime GCP Linux/Node 22 continuam `NÃO VERIFICADO` |
| **F-05** | `.replace(/\s+/g, "")` pré-checagem, ordem do rate limit e release sem lease | **CORRIGIDO E COMPROVADO** | Tamanho bruto Base64 e whitespace verificados antes de alocar `Buffer`; `rateLimiter.acquire` executa antes de `verifyCareerOwnership` e decode; `activeLeases[leaseId]` isola cada slot |
| **F-06** | `expiresAtMs` numérico incompatível com Firestore TTL | **CORRIGIDO NO CÓDIGO, MAS NÃO VERIFICADO EXTERNAMENTE** | Gravado `expiresAt: Timestamp.fromMillis(...)`; política TTL no console GCP ainda não configurada; lógica de expiração (`45s`/`60s`) é autossuficiente e não depende de TTL em background |
| **F-07** | Falta de `cloudName` / `purpose` / `careerId` e `http://` em `isNewUpload: false` | **CORRIGIDO E COMPROVADO** | Consumidores corrigidos (`EditCareerModal` → `careerBadge`, `EditTeamsService` → `editTeamsBadge`, `AddBadgeClub` → `teamBadge`); `http://` e hosts arbitrários bloqueados mesmo com `isNewUpload: false` |
| **F-08** | Cópia extra `Uint8Array`, extensão upstream frouxa e órfãos | **PARCIALMENTE CORRIGIDO** | Cópia extra removida e extensão upstream exigida no `pathname`; porém `cleanupFailedBadgeUpload` possui lacuna crítica de cobertura de referências em `table`, TOCTOU e ausência de rate limit (**D38-N1**) |

---

## 3. Novas Vulnerabilidades e Lacunas Encontradas (D38)

| ID | Severidade | Arquivo e Linhas | Classificação | Descrição, Evidência, Impacto e Reprodução | Correção Recomendada |
| :-: | :-: | :--- | :--- | :--- | :--- |
| **D38-N1** | **ALTO** | `functions/src/cloudinaryUpload.ts:780-817, 1142-1270` | **Novo Achado** | **Cobertura incompleta de referências, TOCTOU e ausência de rate limit em `cleanupFailedBadgeUpload`:** `defaultIsBadgeReferencedInCareers` checa apenas `career.teamBadge` e `career.clubData[].teams[].badge`, ignorando `career.clubData[].table[].badge` (`ServiceClubBadges:93-102`) e a subcoleção moderna `users/{uid}/careers/{careerId}/seasons/{seasonId}/table/{teamId}` (`ServiceTable/buildStandingsRows.ts:75`). Não há rate limit nem transação/receipt vinculando a limpeza ao upload recém-falhado. **Impacto:** exclusão na Cloudinary de escudos ainda usados em tabelas de classificação ou em condição de corrida entre persistência e limpeza, além de abuso ilimitado de leituras `careers.get()` e chamadas `/image/destroy`. **Reproduzível:** chamar `cleanupFailedBadgeUpload` com URL presente apenas em `seasons/{s}/table/{t}` retorna `deleted: true`. | Checar também `clubData[].table[].badge` e `collectionGroup("table")` (ou subcoleções `seasons/*/table`), exigir receipt temporário `_uploadReceipts/{id}` gravado no upload e consumido atomicamente, e aplicar rate limit à callable de limpeza. |
| **D38-N2** | **MODERADO** | `functions/src/cloudinaryUpload.ts:164-177, 264-396` | **Novo Achado** | **Lacunas no validador `sharp`/binário:** (a) `sharp(buffer, { animated: false }).metadata()` omitiu `pages` em WEBP multi-frame em sonda Node (`animatedWebpAccepted: true`); (b) `hasTrailingPolyglotPayload` em JPEG usa `lastIndexOf([0xff, 0xd9])`, aceitando `[JPEG válido][GARBAGE_TRAILING_PAYLOAD][0xff 0xd9]` (`jpgTrailingGarbageBeforeEoiAccepted: true`); (c) `POLYGLOT_ASCII_SIGNATURES` busca `<svg` (4 bytes) case-sensitive no bitstream binário inteiro (~0,1% risco de falso positivo em `5 MB`) e o reencode `.png()` padrão pode expandir PNGs `~4,9–5,0 MiB` (`4.925.259 → 4.925.269` bytes observado). **Impacto:** políglota JPEG + EOI forjado ou WEBP multi-frame passa pela detecção inicial (embora `sharp` reencodando remova o payload extra do arquivo final), e falsos positivos/expansão podem rejeitar imagens válidas. | Consultar `sharp(buffer, { animated: true }).metadata()` para detectar e rejeitar `pages > 1`; validar EOI JPEG pelo parser de marcadores sem aceitar bytes entre EOI real e falso; restringir busca textual a chunks de metadados/trailers (ou confiar na decodificação + reencode limpo); usar `png({ compressionLevel: 9 })` ao normalizar PNG próximo a `5 MiB`. |
| **D38-N3** | **MODERADO** | `scripts/release-preflight.mjs:466-492` | **Parcialmente Corrigido** | **Divergência potencial entre `process.env` e `functions/.env.<projectId>`:** no preflight de produção, se `functions/.env.<projectId>` não existir no disco, definir `ENABLE_APP_CHECK_ENFORCEMENT="true"` (e vars backend) apenas em `process.env` faz o preflight passar (`APROVADO`), mas `firebase deploy --only functions` só envia variáveis presentes em `functions/.env.<projectId>`, podendo subir produção com `enforceAppCheck: false`. | Exigir `functions/.env.<projectId>` contendo explicitamente `ENABLE_APP_CHECK_ENFORCEMENT="true"`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` e `SHARED_CATALOG_UID` no modo `production` (permitindo override em testes apenas por opção explícita). |
| **D38-N4** | **BAIXO** | `src/test/securityRemediationD37.test.ts` | **Parcialmente Corrigido** | **Cobertura sintética parcial em testes de UI e nome de erro ambíguo:** testes de UI (`useAddBadge` e `EditTeamsService`) simulam `CloudinaryService.uploadImage` via `vi.spyOn`; nenhum teste D37 cobriu `animated: true` em `.metadata()` nem referência em `seasons/*/table`. Além disso, `handleCleanupFailedBadgeUploadRequest` (`L1254`) retorna `deleted: true` mesmo quando a Cloudinary responde `"not found"`. | Adicionar testes integrando URLs em `seasons/*/table` e WEBP multi-frame real; retornar `deleted: body?.result === "ok"`. |

---

## 4. Auditoria Detalhada da Callable `cleanupFailedBadgeUpload` (D38.6)

Inspeção de `functions/src/cloudinaryUpload.ts:1142-1272`, `functions/src/index.ts:87-105`, `src/common/services/CloudinaryService/index.ts:62-84, 211-234` e consumidores:

1. **Autenticação (`L1153-1159`):** exige `options.auth?.uid?.trim()`, lançando `unauthenticated` se ausente (**aprovado**).
2. **Isolamento por usuário e extração de `public_id`:**
   - Backend exige regex estrita `^cmt/users/${escapeRegExp(safeUid)}/(?:badges|careers|teams|edit-teams)/badge_[a-zA-Z0-9_-]{4,128}$` (**aprovado**, cruzado bloqueado com `permission-denied`, comprovado em sonda e Emulator).
   - Frontend (`extractOwnedPublicIdFromUrl`, `CloudinaryService/index.ts:62-84`) usa o `Map` local `uploadedUrlToPublicId` (populado pelo `publicId` retornado do backend) com fallback estrito via `new URL(...)` validando `https://`, `res.cloudinary.com` e `safeUid`.
3. **Verificação de referência ativa (`L780-817` — FALHA `D38-N1`):** verifica apenas `career.teamBadge` e `career.clubData[].teams[].badge`. **NÃO verifica `career.clubData[].table[].badge` nem `users/{uid}/careers/{careerId}/seasons/{seasonId}/table/{teamId}`**, podendo excluir escudo usado na tabela de classificação.
4. **Condição de corrida e abuso (`D38-N1`):** sem transação/receipt e sem rate limiter; se uma gravação concorrente persistir a URL logo após `defaultIsBadgeReferencedInCareers` retornar `false`, o `image/destroy` subsequente remove uma imagem ativa. Além disso, chamadas repetidas têm idempotência na Cloudinary (`"ok"` / `"not found"`), porém sem cota podem disparar leituras Firestore e HTTP `destroy` repetidamente.
5. **Assinatura e preservação do erro original:** assinatura SHA-1 do `destroy` ocorre exclusivamente no backend (`L1215-1221`); todos os consumidores (`useAddBadge`, `useCareerModalActions`, `EditTeamsService`) envolvem `cleanupFailedUploadByUrl` em `try/catch` próprio (`CloudinaryService:222-233`) garantindo que o erro original do Firestore nunca seja mascarado (**aprovado**, comprovado em `securityRemediationD37.test.ts` cenário 30).

---

## 5. Auditoria do Decoder `sharp` e Compatibilidade de Runtime (D38.1 / D38.2)

- **Comportamento `sharp`:** `failOn: "error"` rejeitou corretamente PNG, JPEG e WEBP truncados e assinaturas falsas; dimensões `4100x16` JPEG e `4097x4097` PNG (`> 16.777.216` px) foram rejeitadas antes da codificação de saída; EXIF com `<svg onload=alert(1)>` e payloads após `IEND` ou após tamanho RIFF foram rejeitados; `sharp.cache(false)` evita retenção entre chamadas.
- **Limitações encontradas (`D38-N2`):** `sharp(buffer, { animated: false }).metadata()` não expôs `pages > 1` em WEBP multi-frame/animado (`animatedWebpAccepted: true`); `[validJpg][lixo][FF D9]` passou em `hasTrailingPolyglotPayload`; PNG comprimido `4.925.259 B` expandiu `+10 B` no reencode `.png()` padrão.
- **Compatibilidade de deploy Firebase (`D38.2`):**
  - `functions/package.json` declara `engines.node: "22"`, compatível com `sharp@^0.35.6` (`engines: >=20.9.0`, Apache-2.0, zero vulnerabilidades em `npm audit`).
  - `functions/package-lock.json` registra os binários opcionais multiplataforma (`@img/sharp-linux-x64`, `@img/sharp-libvips-linux-x64`, `@img/sharp-linux-arm64`, `@img/sharp-win32-x64`, etc.).
  - Carregamento via `createRequire(sharpRequireBase)("sharp")` evita incompatibilidades entre CommonJS compilado (`functions/lib/`) e Vitest ESM.
  - **Não verificado em produção real:** instalação limpa (`npm ci`) no Cloud Build Linux, tempo real de cold start e consumo exato sob `512MB` em contêiner GCP Node 22 permanecem **NÃO VERIFICADO** sem deploy.

---

## 6. Base64, Transporte, Memória e Rate Limiter (D38.3 / D38.4)

- **Base64 e transporte (`D38.3`):**
  - `rawBase64.length > 6.990.508` e `/\s/.test(rawBase64)` falham em O(1) antes de `Buffer.from`, sem cópia `.replace()` nem `Uint8Array` duplicado antes do `Blob`.
  - `5 MiB` (`5.242.880` B) em Base64 = `6.990.508` chars (`~6,67 MiB` em JSON), abaixo dos `10 MB` da cota HTTP de Cloud Functions Gen1 e dos `32mb` do Emulator. A travessia efetiva de `~6,67 MiB` pela infraestrutura gerenciada GCP em produção permanece **NÃO VERIFICADO**.
- **Rate limiter distribuído (`D38.4`):**
  - Transações em `_rateLimits/cloudinaryUpload/users/{safeUid}` rodam **antes** de `verifyCareerOwnership` e decodificação; `activeLeases[leaseId]` impede que uma chamada atrase e libere o slot de outra; `finally` garante liberação após falhas de autorização (`permission-denied`), decodificação ou falha HTTP da Cloudinary; Firestore indisponível aborta fail-closed (`unavailable`); UIDs distintos isolados.
  - `expiresAt` usa `Timestamp.fromMillis(...)` corretamente e a lógica de `45s`/`60s` funciona mesmo sem política de TTL ativa no Console GCP.

---

## 7. Auditoria de `purpose`, URLs Históricas, App Check, Secrets e Preflight (D38.5, D38.7, D38.8, D38.9)

- **Consumidores e URLs (`D38.5` / `D38.7`):** todos os consumidores reais enviam `purpose` + `careerId` explícitos (`EditCareerModal` → `careerBadge`, `AddBadgeClub` → `teamBadge`, `EditTeamsService` → `editTeamsBadge`); `CloudinaryService` bloqueia chamadas sem `purpose` ou sem `careerId` em fluxos vinculados; `validateBadgePersistenceUrl` exige `cloudName` configurado e `allowedPurposes`, bloqueia `http://` mesmo em `isNewUpload: false`, e restringe `isNewUpload: false` a caminhos relativos seguros ou HTTPS em `res.cloudinary.com`, `crests.football-data.org`, `www.thesportsdb.com`, `r2.thesportsdb.com`.
- **App Check e Preflight (`D38.8`):** `functions/lib/index.js` vincula corretamente `enforceAppCheck: process.env.ENABLE_APP_CHECK_ENFORCEMENT === "true"` nas 5 callables, e `release-preflight.mjs --mode=production` valida o runtime compilado via subprocesso Node real; entretanto, `release-preflight.mjs` precisa exigir `functions/.env.<projectId>` (e não apenas shell `process.env`) para evitar divergência no deploy (`D38-N3`). App Check permanece **inativo** em dev/Emulator e **NÃO VERIFICADO** no ambiente real de produção.
- **Secrets e bundle (`D38.9`):** varredura em todos os `30` arquivos `.js` de `dist/assets/` confirmou **0 ocorrências** de `CLOUDINARY_API_SECRET`, `CLOUDINARY_API_KEY`, `FOOTBALL_DATA_API_TOKEN`, `ENABLE_APP_CHECK_ENFORCEMENT` ou `BEGIN PRIVATE KEY`; segredos não vazam em logs ou respostas callable.

---

## 8. Matriz dos Testes Adversariais Independentes (30 Cenários D38)

| # | Cenário Adversarial | Resultado | Evidência Direta (D38) |
| :-: | :--- | :---: | :--- |
| 1 | Imagem válida PNG | **APROVADO** | `validateAndNormalizeImageBuffer` + `securityRemediationD37.test.ts` + Emulator |
| 2 | Imagem válida JPEG | **APROVADO** | `securityRemediationD37.test.ts` (cenário 1-3) |
| 3 | Imagem válida WEBP | **APROVADO** | `securityRemediationD37.test.ts` (cenário 1-3) |
| 4 | Imagem truncada | **APROVADO** | `cloudinary-upload.test.ts` (PNG 24B no Emulator) + `securityRemediationD37.test.ts` |
| 5 | Assinatura falsa | **APROVADO** | `securityRemediationD37.test.ts` (cenários 7-9) + Emulator SVG/MZ |
| 6 | Imagem com dimensões excessivas (`4100x16` JPG / `16x4200` WEBP) | **APROVADO** | Sonda Node (`excessiveDimensionsJpg: "invalid-argument"`) + `D37` |
| 7 | Imagem com pixels excessivos (`4097x4097` PNG `> 16.777.216`) | **APROVADO** | Sonda Node (`excessivePixelsPng: "invalid-argument"`) |
| 8 | Payload anexado (`[valid PNG]+SVG` vs `[valid JPG]+garbage+[FF D9]`) | **REPROVADO** *(parcial)* | PNG pós-IEND rejeitado (`invalid-argument`); **porém `[valid JPG]+[GARBAGE]+[FF D9]` foi aceito (`jpgTrailingGarbageBeforeEoiAccepted: true`)** em `hasTrailingPolyglotPayload` (`D38-N2`) |
| 9 | Imagem animada / multiframe (WEBP multi-frame) | **REPROVADO** | Sonda Node com `sharp(buf, { animated: false }).metadata()` **aceitou (`animatedWebpAccepted: true`)** (`D38-N2`) |
| 10 | Base64 excessivo (`> 6.990.508` chars / `9 MB` espaços) | **APROVADO** | Sonda Node (`base64Excessive: "invalid-argument"`) + `D37` sem `Buffer.from` |
| 11 | Base64 malformado (`"bad!=="`, `"not-base64!"`, `"AAAA BBBB"`) | **APROVADO** | Sonda Node (`base64Malformed: "invalid-argument"`) + `D37` |
| 12 | Duas+ chamadas simultâneas pelo mesmo usuário | **APROVADO** | Sonda Node (`["OK", "OK", "resource-exhausted"]`) + burst Emulator |
| 13 | Chamadas simultâneas por usuários diferentes | **APROVADO** | Sonda Node (`diffUidUnblocked: "OK"`) + Emulator (`users.a` vs `users.b`) |
| 14 | Falha de autorização após aquisição de lease | **APROVADO** | `securityRemediationD37.test.ts` (acquire=1, release=1, `inFlight: 0`) |
| 15 | Falha simulada de Cloudinary | **APROVADO** | `securityRemediationD35.test.ts` + `D37` (`unavailable`, `inFlight: 0`, sem segredo) |
| 16 | Lease expirado (`> 45s`) isolado por `leaseId` | **APROVADO** | `securityRemediationD37.test.ts` (release tardio de `lease-a` preserva `lease-b`) |
| 17 | Firestore indisponível durante rate limit | **APROVADO** | `securityRemediationD37.test.ts` (fail-closed `unavailable`, `verifyCareerOwnership` não chamado) |
| 18 | `purpose` manipulado (`adminOverride` / `clubBadge` com `careerId`) | **APROVADO** | `securityRemediationD37.test.ts` (`invalid-argument`) |
| 19 | `careerId` de outro usuário (`careerBadge` / `editTeamsBadge`) | **APROVADO** | Emulator `cloudinary-upload.test.ts` (`functions/permission-denied`) |
| 20 | Hostname Cloudinary falso | **APROVADO** | `securityRemediationD37.test.ts` (`validateCloudinaryUpstreamResponse` rejeita) |
| 21 | `public_id` manipulado | **APROVADO** | `securityRemediationD37.test.ts` + Emulator (`invalid-argument` / `unavailable`) |
| 22 | Tentativa de cleanup cruzado entre usuários | **APROVADO** | Sonda Node (`crossUser: "permission-denied"`) + Emulator (`cloudinary-upload.test.ts`) |
| 23 | Tentativa de cleanup fora da pasta autorizada | **APROVADO** | Sonda Node (`outsideFolder: "permission-denied"`) |
| 24 | Cleanup de imagem ainda referenciada | **REPROVADO** *(parcial)* | Protegido no Emulator para `career.teamBadge` (`failed-precondition`), **porém omite `clubData[].table[].badge` e subcoleção `seasons/*/table`** (`D38-N1`) |
| 25 | Repetição da mesma solicitação de cleanup | **APROVADO** *(ressalva)* | Sonda Node idempotente (`result: "not found"` não falha, mas retorna `deleted: true` sem rate limit — `D38-N1`/`D38-N4`) |
| 26 | Falha de persistência seguida de compensação | **APROVADO** | `securityRemediationD37.test.ts` cenário 30 (chama cleanup e preserva erro original) |
| 27 | App Check ausente com enforcement habilitado | **APROVADO** *(local)* | Sonda HTTP D36/Preflight `verifyCompiledAppCheckRuntime` (`401 Unauthenticated`); produção externa `NÃO VERIFICADO` |
| 28 | Preflight de produção sem enforcement | **APROVADO** *(com ressalva D38-N3)* | `release-preflight --mode=production` falha fechado (`prod-appcheck-enforcement`); ressalva em shell env vs `.env.<projectId>` |
| 29 | Preflight de Emulator sem secrets | **APROVADO** | `npm run release:preflight -- --mode=emulator` aprovado (código `0`) |
| 30 | Verificação de ausência de secrets no bundle frontend | **APROVADO** | Varredura nos `30` arquivos de `dist/assets/` encontrou `0` ocorrências de secrets |

---

## 9. Validações READ-ONLY Executadas na D38

| Validação | Resultado |
| :--- | :--- |
| `npm run typecheck` (`tsc -b`) | Código `0` (aprovado) |
| `npm run typecheck:tests` (`tsc -p tsconfig.test.json --noEmit`) | Código `0` (aprovado) |
| `npm run lint` (`eslint .`) | Código `0` (`0` erros, `8` warnings preexistentes) |
| `npm --prefix functions run build` | Código `0` (aprovado) |
| `npm run build` | Código `0` (`1.532` módulos; `30` chunks JS em `dist/assets/`) |
| `npm audit --omit=dev`, `npm --prefix functions audit`, `npm --prefix functions audit --omit=dev` | Código `0` (`found 0 vulnerabilities` nos 3 comandos) |
| `npm run release:preflight -- --mode=emulator` | Código `0` (**APROVADO**) |
| `npm run release:preflight -- --mode=production` | Código `1` (**REPROVADO — 8 bloqueios externos esperados**, incluindo `firestore-rules-production` para `F-01`) |
| Testes unitários direcionados (`12` arquivos: D37, D35, D33, `cloudinaryServiceD33`, `clubBadgesAndCareerModal`, D31 x2, D27, D25, D17, `inputValidators`, `careerGroupEditClub`) | Código `0` (`12/12` arquivos, `103/103` testes aprovados em `25,41s`) |
| Testes de integração no Emulator (`cloudinary-upload.test.ts` + `firestore-rules-matrix.test.ts`) | Código `0` (`2/2` arquivos, `15/15` testes aprovados em `25,72s`) |

---

## 10. Bloqueadores Externos

- **Bloqueador Crítico Externo (`F-01`):** `firestore.rules` reais ausentes no repositório. `release-preflight --mode=production` bloqueia publicação (`firestore-rules-production`). Sem elas, não há garantia no servidor contra gravação direta via REST/SDK.
- **Pendências Externas Não Verificadas (`F-04` / Ambiente Real):** secrets reais (`CLOUDINARY_API_SECRET`, `FOOTBALL_DATA_API_TOKEN`), `ENABLE_APP_CHECK_ENFORCEMENT="true"` + reCAPTCHA v3 em produção, integração HTTP real com a Cloudinary (`upload` e `destroy`), deploy real `sharp` em Cloud Functions Linux Node 22 (`npm ci`, memória e cold start), política TTL em `_rateLimits` e limite real de `10 MB` do transporte GCF Gen1.

---

## 11. Riscos Residuais

- Teto global `maxInstances: 10` compartilhado entre todos os usuários.
- Arquivos órfãos na Cloudinary quando a aba é fechada ou perde rede antes da chamada de compensação.
- Exclusão indevida de badges referenciadas apenas em `table`/subcoleção (`D38-N1`) e aceitação de WEBP multi-frame/políglota JPEG pré-reencode (`D38-N2`) enquanto os achados D38 não forem corrigidos.

---

## 12. Recomendações Técnicas Priorizadas (Próxima Fase)

1. **[P0 — Novo Achado D38-N1] Corrigir `cleanupFailedBadgeUpload`:** ampliar `defaultIsBadgeReferencedInCareers` para verificar também `career.clubData[].table[].badge` e subcoleções `seasons/*/table`, adicionar rate limiting na callable de limpeza, exigir um receipt efêmero `_uploadReceipts` (ou janela curta + verificação transacional) e retornar `deleted: body?.result === "ok"`.
2. **[P1 — Novo Achado D38-N2] Corrigir `validateAndNormalizeImageBuffer`:** usar `sharp(buffer, { animated: true }).metadata()` para detectar e rejeitar WEBPs multi-frame/animados; validar fim de stream JPEG sem aceitar `[payload][FF D9]` falso; evitar falsos positivos de `<svg` em streams comprimidos e otimizar PNG (`compressionLevel: 9`) se necessário manter `<= 5 MiB`.
3. **[P1 — Achado D38-N3] Endurecer `release-preflight.mjs`:** exigir `functions/.env.<projectId>` (e não apenas shell `process.env`) para variáveis de runtime backend em `--mode=production`, especialmente `ENABLE_APP_CHECK_ENFORCEMENT="true"`.
4. **[P0 Externo — `F-01` & `F-04`] Exportar `firestore.rules` reais, provisionar secrets/App Check e executar smoke test real com Cloudinary em staging.**
