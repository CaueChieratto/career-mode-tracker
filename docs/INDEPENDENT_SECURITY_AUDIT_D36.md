# Auditoria Independente de Segurança da Arquitetura D35 — Fase D36

**Branch / HEAD:** `main` @ `d0614fc`  
**Modo de execução:** Auditoria exclusivamente READ-ONLY das alterações D35 (sem modificação de código, testes, configurações ou dependências, e sem commit/push/deploy). Único artefato criado: este relatório (`docs/INDEPENDENT_SECURITY_AUDIT_D36.md`).

---

## 1. Resumo Executivo

A Fase D35 eliminou a falha arquitetural mais grave da D33/D34 ao substituir a emissão de assinatura SHA-1 para o navegador (`createCloudinaryUploadSignature`) pelo proxy autenticado server-to-server `uploadBadgeImage` ([functions/src/cloudinaryUpload.ts](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/functions/src/cloudinaryUpload.ts)), trazendo medição real dos bytes decodificados no backend (`<= 5.242.880` bytes), rate limiting distribuído em transação Firestore, verificação de propriedade de carreira para `careerBadge`/`teamBadge`, correção do parser de `firestore.rules` para exigir `match /databases/{database}/documents`, varredura de portas loopback no `release-preflight.mjs` e envio sanitizado de falhas do `ErrorBoundary` para observabilidade.

Contudo, sob os critérios estritos de aprovação em produção, a arquitetura D35 **ainda não atende integralmente** a todos os requisitos comprováveis de segurança:
1. **Persistência e Regras Firestore:** as regras reais de produção (`firestore.rules`) seguem ausentes do repositório; sem elas, gravações diretas via Firestore REST/SDK podem contornar `validateBadgePersistenceUrl`. Mesmo no frontend, `validateBadgePersistenceUrl` não valida o `cloudName` específico do projeto (`^/[^/]+/`) e permite `http://` em texto claro em fluxos `isNewUpload: false` (`ServiceCareer.saveCareer`).
2. **Validação de Conteúdo Binário:** `detectImageFormatFromBuffer` valida apenas assinatura inicial e os primeiros `512` bytes de cabeçalho textual; sondagens adversariais comprovaram que **PNG truncado (24 bytes)**, **JPEG malformado (16 bytes)**, **WEBP falsificado (`RIFF....WEBPGARB`)**, **JPEG/WEBP com dimensões extremas (`65535x65535`, sem cap de decompression bomb)** e **payload `<svg><script>` após o byte `512`** passam no validador do backend sem decodificação/re-encode.
3. **App Check:** o enforcement permanece desligado por padrão (`ENABLE_APP_CHECK_ENFORCEMENT === "true"`) e **não é verificado por `release-preflight.mjs --mode=production`**, permitindo deploy silencioso sem proteção contra clientes não oficiais.
4. **Rate Limiting e Memória Pré-Limite:** `rawBase64.replace(/\s+/g, "")`, `verifyCareerOwnership` (leitura Firestore) e `decodeAndValidateImageBase64` executam **antes** de `rateLimiter.acquire`, e o campo `expiresAtMs` gravado como número (`number`) **não ativa TTL nativo do Firestore** (que exige `Timestamp`). Além disso, a integração HTTP real com a API da Cloudinary permanece **NÃO VERIFICADA** por ausência de credenciais de produção (inclusive quanto à interação `folder` + `public_id` + `unique_filename: "true"`).

**Parecer Final:** **NÃO APROVADO** para publicação em produção no estado atual.

---

## 2. Escopo e Metodologia

### Arquivos Inspecionados Integralmente
- **Backend / Cloud Functions:** `functions/src/cloudinaryUpload.ts` (L1–779), `functions/src/index.ts` (L1–86), `functions/src/sharedClubCatalog.ts`, `functions/src/deleteCareer.ts`, `functions/src/footballDataCatalog.ts`, `functions/lib/index.js`, `functions/node_modules/firebase-functions/lib/v1/providers/https.js`, `functions/node_modules/firebase-functions/lib/common/providers/https.js`.
- **Frontend / Upload e Persistência:** `src/common/services/CloudinaryService/index.ts` (L1–166), `src/common/validators/authAndMediaValidators.ts` (L1–365), `src/common/services/ServiceCareer/index.ts`, `src/common/helpers/Builders/index.ts`, `src/common/helpers/Setters/index.ts`, `src/common/services/Firebase/index.ts`, `src/common/services/Firebase/emulatorGuard.ts`, `src/ui/modals/AddBadgeClub/hooks/useAddBadge/index.ts`, `src/ui/modals/AddBadgeClub/services/CareerBadgeService/index.ts`, `src/ui/modals/EditCareerModal/hooks/useCareerModalActions/index.ts`, `src/ui/modals/EditCareerModal/hooks/SaveEditClub/index.ts`, `src/ui/modals/EditTeams/services/EditTeamsService/index.ts`.
- **Observabilidade, Scripts, Testes e Documentação:** `src/common/services/GlobalErrorHandler/index.ts`, `src/components/ErrorBoundary/index.tsx`, `scripts/verify-firestore-rules.mjs`, `scripts/release-preflight.mjs`, `tests/integration/run-emulators.mjs`, `tests/integration/run-vitest.mjs`, `tests/integration/firestore.test.rules`, `tests/integration/cloudinary-upload.test.ts`, `src/test/securityRemediationD35.test.ts`, `src/test/securityRemediationD33.test.ts`, `src/test/cloudinaryServiceD33.test.tsx`, `docs/SECURITY_REMEDIATION_D35.md`, `docs/CLOUD_FUNCTIONS.md`, `docs/INDEPENDENT_SECURITY_AUDIT_D34.md`, `firebase.json` e `tests/emulator-tools/node_modules/firebase-tools/lib/emulator/functionsEmulatorRuntime.js`.

### Metodologia de Verificação
1. Análise linha a linha de transporte, buffers/memória, transações Firestore, autenticação/autorização, parsing binário, SSRF/resposta Cloudinary e flags de App Check.
2. Sondagens adversariais executadas em Node contra `functions/lib/cloudinaryUpload.js` e `functions/lib/index.js` sem modificar nenhum arquivo do repositório.
3. Execução READ-ONLY de typechecks, lint, builds, testes unitários direcionados e suítes no Firebase Emulator real (`cloudinary-upload.test.ts` e `firestore-rules-matrix.test.ts`).

---

## 3. Limites do Transporte Base64 / Callable

### Camadas de Limite Diferenciadas

| Camada | Limite Efetivo | Comportamento com 5 MB (`5.242.880` B) | Comportamento Acima do Limite |
| :--- | :--- | :--- | :--- |
| **1. Frontend (`CloudinaryService`)** | `5.242.880` B (`validateImageFile`) | Lê bytes via `Uint8Array`, converte em Base64 (`6.990.508` chars) e envia JSON | Rejeita antes de chamar rede |
| **2. Transporte HTTP / Emulator** | **Emulator:** `32mb` (`functionsEmulatorRuntime.js:543`)<br>**Produção GCF Gen1 (`gcfv1`):** `10 MB` HTTP request quota | JSON total observado = **`6.990.630` bytes (`~6,67 MiB`)** (~`122` bytes de overhead para `purpose`, `careerId`, `claimedMimeType`, `claimedExtension`). Cabe abaixo dos `10 MB` de GCF Gen1 (~`3,33 MiB` de margem) | **> 10 MB (prod)** / **> 32 MB (Emulator):** rejeitado com `413 Payload Too Large` antes de invocar o handler |
| **3. Validação Backend (`decodeAndValidateImageBase64`)** | `maxEncodedChars = 6.990.508`; `1 <= buffer.length <= 5.242.880` | Decodifica exatos `5.242.880` bytes (confirmado em sonda Node) | Entre `6.990.508` chars e `10 MB`/`32 MB`: rejeita com `invalid-argument` |
| **4. Cloudinary (`api.cloudinary.com`)** | Teto do plano da conta (não limitado por parâmetro na Upload API) | Recebe multipart binário puro de `5.242.880` bytes (sem expansão Base64) | **NÃO VERIFICADO** em conta real; depende da conta/plano |

### Achado de Cálculo e Ordem no Transporte
- O cálculo `Math.ceil(5242880 / 3) * 4 = 6.990.508` caracteres em `functions/src/cloudinaryUpload.ts:248` é matematicamente exato, incluindo padding `=`.
- **Falha de validação pré-normalização (`cloudinaryUpload.ts:235`):** `const normalized = rawBase64.replace(/\s+/g, "");` executa **antes** de verificar `rawBase64.length`. Em sonda real (`hugeWhitespace9MbAcceptedBytes`), `9 MB` de espaços + PNG de `64 B` foram aceitos (`64 B` retornados após alocação e varredura da string inteira), e payloads malformados com até `~9,9 MB` (prod) / `~31,9 MB` (Emulator) entram no Express `body-parser` e no `.replace()` em memória antes da rejeição.
- A regex `/^[A-Za-z0-9+/]+={0,2}$/` (`L242`) possui classes disjuntas sem quantificadores aninhados, não apresentando risco de ReDoS exponencial (`O(N)` linear).

---

## 4. Análise de Memória e Disponibilidade

### Pegada por Requisição de 5 MB (`512MB`, timeout `30s`, `maxInstances: 10`)
Durante `uploadBadgeImage`, uma única requisição de `5 MB` aloca simultaneamente em `functions/src/cloudinaryUpload.ts`:
1. Corpo HTTP bruto + objeto JSON decodificado pelo `body-parser` / `decode()` (`https.js:487`): `~7 MB` a `~14 MB` no heap V8.
2. `normalized = rawBase64.replace(/\s+/g, "")` (`L235`): até `~7 MB` adicionais (ou até `~32 MB` no Emulator / `~10 MB` em prod se preenchido com espaços).
3. `buffer = Buffer.from(normalized, "base64")` (`L269`): `5 MB` em `ArrayBuffer`.
4. `new Uint8Array(buffer)` passado a `new Blob([new Uint8Array(buffer)], ...)` (`L596-599`): cria **uma cópia explícita** de `5 MB` (`new Uint8Array(Buffer)` copia byte a byte em JS), seguida da cópia no `Blob` (`+5 MB`) e serialização multipart pelo `fetch(FormData)` (`+5 MB`).
- **Pico estimado por requisição:** `~35 MB` a `~50 MB` de dados do payload + `~120–180 MB` de runtime Firebase/Admin SDK = `~160–230 MB`, compatível com `512MB` em Cloud Functions Gen1 (`concurrency = 1` por instância).
- **Risco de Disponibilidade (`maxInstances: 10`):**
  - Em Gen1 (`1` requisição ativa por instância), `maxInstances: 10` comporta no máximo **10 uploads simultâneos globalmente em toda a aplicação**.
  - Como `rateLimiter.acquire` só ocorre na linha `560` — **após** `verifyCareerOwnership` (leitura Firestore, `L494`) e `decodeAndValidateImageBase64` (`L506`) — e como `CLOUDINARY_UPLOAD_TIMEOUT_MS` é `20s`, **5 usuários distintos** com `2` requisições simultâneas cada (ou uploads maliciosos de `9 MB` inválidos sem limite de taxa) podem saturar todas as 10 instâncias ou pressionar GC/Firestore sem atingir o limitador.

---

## 5. Rate Limiting Distribuído

Inspeção de `createFirestoreDistributedRateLimiter` e `transitionDistributedRateLimitRecord` (`functions/src/cloudinaryUpload.ts:280-391`):

- **Pontos positivos comprovados:**
  - `acquire` e `release` usam `db.runTransaction` sobre `_rateLimits/cloudinaryUpload/users/{safeUid}`.
  - Em `tests/integration/firestore.test.rules`, clientes não conseguem ler/escrever em `_rateLimits/...` (`permission-denied` comprovado em `cloudinary-upload.test.ts:154-158`).
  - Fail-closed comprovado: falha do Firestore durante `acquire` propaga `HttpsError("unavailable")` (`L648-660`) sem liberar upload.
  - Em caso de falha HTTP ou exceção da Cloudinary, o bloco `finally` (`L741-747`) chama `rateLimiter.release`, devolvendo `inFlight` a `0` enquanto mantém `count` incrementado na janela de `60s`.
  - Reinicialização de instância não reseta contadores (`count` e `windowStartMs` persistem no Firestore), e UIDs diferentes possuem documentos independentes.

- **Fragilidades identificadas:**
  1. **Limpeza de TTL não funciona no Firestore (`L20, L333`):** `expiresAtMs: nowMs + 86_400_000` é salvo como `number` (milissegundos epoch). Políticas nativas de TTL do Firestore **exigem tipo `Timestamp`** e configuração explícita no console GCP; nenhuma limpeza programática ou política TTL existe no código, acumulando 1 documento permanente por UID.
  2. **Custos e ordem de execução (`L494-560`):** cada upload válido consome `2` transações Firestore (`2` reads + `2` writes no limiter) + `1` read de `verifyCareerOwnership` = **`5` operações Firestore**. Rejeições de base64/MIME/ownership ocorrem antes de `acquire`, permitindo abuso de leituras Firestore em `careerBadge`/`teamBadge` com IDs inexistentes por usuário autenticado.
  3. **Liberação de `inFlight` sem ID de lease (`L367-389`):** `release` decrementa `inFlight - 1` sem token de aquisição. Se um slot expirar por `CLOUDINARY_RATE_LIMIT_LOCK_TTL_MS = 45_000` (risco baixo em função de `timeoutSeconds: 30`, porém possível sob atraso severo/retry) e outra requisição reabrir `inFlight = 1`, o `release` tardio decrementaria o slot da requisição ativa.

---

## 6. Autenticação e Autorização

### Separação Real de Proteções

| Camada | O que está protegido hoje | Lacunas / Bypasses |
| :--- | :--- | :--- |
| **Cloud Function (`uploadBadgeImage`)** | Exige `context.auth?.uid` (`unauthenticated`); rejeita chaves fora de `ALLOWED_REQUEST_KEYS` (`folder`, `public_id`, `overwrite`, `fileSizeBytes`, `allowed_formats`); valida propriedade de `users/{uid}/careers/{careerId}` quando `purpose` ∈ `{"careerBadge", "teamBadge"}` | **`clubBadge` e `editTeamsBadge` não exigem `careerId` nem vínculo a recurso existente**, permitindo uploads até a cota em `cmt/users/{uid}/badges` por qualquer conta autenticada (signup aberto no app). Além disso, **`EditCareerModal` (`useCareerModalActions:190`) e `EditTeamsService (`L52`) chamam `uploadImage(file)` sem opções**, caindo no padrão `clubBadge` e pulando `verifyCareerOwnership`! |
| **Frontend (`CloudinaryService` + Serviços Firestore)** | `assertValidBadgePersistenceUrl(..., { uid, isNewUpload: true })` protege `CloudinaryService.uploadImage`, `CareerBadgeService.updateTeamBadge`, `ServiceCareer.editCareer` e `EditTeamsService.processTeamAction` (com `team.file`) contra `javascript:`/`data:`/`vbscript:` e pastas de outros UIDs na Cloudinary | `OWNED_CLOUDINARY_BADGE_PATH_RE` (`authAndMediaValidators.ts:264`) usa `/^\/[^/]+\/.../`, **aceitando qualquer `cloudName` atacante** em `res.cloudinary.com` (ex.: `https://res.cloudinary.com/evil-cloud/image/upload/cmt/users/<meu-uid>/badges/badge_1.png`). Em `isNewUpload: false` (`ServiceCareer.saveCareer` e edição apenas de nome em `EditTeamsService`), aceita **qualquer URL `http://` ou `https://` arbitrária**, inclusive HTTP inseguro |
| **Firestore Security Rules** | `tests/integration/firestore.test.rules` isola por `request.auth.uid == uid` e nega acesso cliente a `_rateLimits/` | **`firestore.rules` reais de produção estão AUSENTES do repositório.** Mesmo nas regras sintéticas de teste, o proprietário pode gravar diretamente via Firestore REST API / SDK **qualquer string** em `teamBadge` ou `clubData[].teams[].badge`, contornando totalmente `assertValidBadgePersistenceUrl` |

### Mapeamento Completo dos Consumidores de Upload
1. [useAddBadge/index.ts:53](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/ui/modals/AddBadgeClub/hooks/useAddBadge/index.ts#L53) → envia `{ purpose: "teamBadge", careerId }` → persiste via [CareerBadgeService/index.ts:24](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/ui/modals/AddBadgeClub/services/CareerBadgeService/index.ts#L24) (`isNewUpload: true`).
2. [useCareerModalActions/index.ts:190](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/ui/modals/EditCareerModal/hooks/useCareerModalActions/index.ts#L190) → chama `CloudinaryService.uploadImage(file)` **sem `purpose`/`careerId`** (usa `clubBadge`) → persiste via `SaveEditClub` → [ServiceCareer.editCareer](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/common/services/ServiceCareer/index.ts#L94) (`isNewUpload: true`).
3. [EditTeamsService/index.ts:52](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/ui/modals/EditTeams/services/EditTeamsService/index.ts#L52) → chama `CloudinaryService.uploadImage(team.file)` **sem `purpose`** (usa `clubBadge` em vez de `editTeamsBadge`) → persiste com `isNewUpload: hasNewUpload`.
4. [ServiceCareer.saveCareer](file:///c:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/common/services/ServiceCareer/index.ts#L46) → valida `career.teamBadge` com `isNewUpload: false`.

---

## 7. Validação de Conteúdo

Análise de `detectImageFormatFromBuffer` (`functions/src/cloudinaryUpload.ts:171-221`) e `hasTextualScriptOrExecutableSignature` (`L129-169`):

- **Comportamento comprovado por sondagem adversarial:**
  - **PNG (`L181-199`):** valida 8 bytes mágicos + `"IHDR"` nos offsets `12..16` + `0 < width, height <= 10_000`. **Não valida** comprimento do chunk `IHDR` (`13`), CRC32, presença de `IDAT` nem terminador `IEND`. **PNG truncado de exatamente `24` bytes foi aceito como `"png"`.**
  - **JPEG (`L201-210`):** valida apenas `length >= 16` e primeiros `4` bytes (`FF D8 FF >=C0`). **Não valida** marcador EOI (`FF D9`), estrutura de segmentos nem dimensões SOF (`FF C0`/`FF C2`). **JPEG falso de `16` bytes e JPEG `65535x65535` (decompression bomb) foram aceitos como `"jpeg"`.**
  - **WEBP (`L212-218`):** valida apenas `length >= 16`, `"RIFF"` em `0..4` e `"WEBP"` em `8..12`. **Não valida** tamanho RIFF, sub-chunk `VP8 `/`VP8L`/`VP8X` nem dimensões. **`RIFF\x00\x00\x00\x00WEBPGARB` (16 bytes inválidos) foi aceito como `"webp"`.**
  - **Políglotas e scripts após byte 512 (`L154-166`):** a busca por `<svg` e `<script` analisa apenas `buffer.subarray(0, 512)`. Um PNG válido de `600` bytes concatenado com `<svg><script>alert(1)</script></svg>` no final **foi aceito como `"png"`**.
  - **MIME e Extensão divergentes:** validados rigorosamente contra `detectedFormat` quando informados (`L517-545`); ausentes/nulos permanecem opcionais para chamadas diretas.

### Avaliação: Decodificar/Reencodar no Backend (`sharp` vs Validação Estrutural)
- **Necessidade:** para eliminar **decompression bombs JPEG/WEBP**, políglotas com payload em comentários/chunks após byte 512, e imagens truncadas/corrompidas antes de atingir o provedor externo, recomenda-se **ao menos** validar parser completo de cabeçalhos/dimensões/EOI/IEND em TypeScript puro (custo de bundle zero, `< 2 ms`, reduzindo drasticamente falhas na Cloudinary) e, idealmente para produção hardenizada, **reencodar/redimensionar via `sharp`** (remove metadados EXIF/tEXt/políglotas e normaliza dimensões, ao custo de binário nativo Linux x64 ~30–40 MB no deploy de `functions/` e maior uso de RAM dentro dos `512MB`).
- **Atenção:** sem credenciais reais da Cloudinary, não está comprovado na prática se a Cloudinary rejeitaria todos esses malformados/bombs em conta real.

---

## 8. Integração Cloudinary Server-to-Server

Inspeção de `functions/src/cloudinaryUpload.ts:104-127`, `393-457`, `572-739`:

- **Endpoint fixo e proteção contra SSRF (`L393-406`):** em produção (`FUNCTIONS_EMULATOR !== "true"`), usa exclusivamente `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/upload`. O cliente não controla URL, método, pasta, `public_id` nem segredos.
- **Assinatura SHA-1 e parâmetros (`L104-127, 578-589`):** assina `allowed_formats`, `folder`, `overwrite: "false"`, `public_id: "badge_<uuid>"`, `timestamp` e `unique_filename: "true"` com `CLOUDINARY_API_SECRET`.
- **Segredos e Timeout:** `CLOUDINARY_API_SECRET` via `defineSecret` (`index.ts:12`), nunca enviado ao cliente e nunca logado (verificado em erro `401` simulado). Timeout de `20s` via `AbortController` + `clearTimeout` no `finally` (`L622-735`).
- **Ressalvas identificadas:**
  1. **Validação da extensão no `pathname` da Cloudinary (`L433-448`):** `validateCloudinaryUpstreamResponse` exige `https://`, `res.cloudinary.com`, prefixo `/{cloudName}/image/upload/`, `resource_type === "image"`, `format` coerente, `bytes <= 5 MB`, `public_id === expectedFullPublicId`, mas checa apenas `parsed.pathname.includes("/" + expectedFullPublicId)`. Em sonda Node, uma URL terminando em `.svg` com JSON `"format": "png"` **foi aceita** por `validateCloudinaryUpstreamResponse` (sendo barrada depois apenas no frontend por `assertValidBadgePersistenceUrl`).
  2. **Compatibilidade não verificada de `unique_filename: "true"` + `public_id` em produção:** se a Cloudinary real alterar o sufixo por causa de `unique_filename: "true"`, `public_id !== expectedFullPublicId` rejeitará todo upload com `503 unavailable`. Sem conta real Cloudinary, isso permanece **NÃO VERIFICADO**.
  3. **Arquivos órfãos:** se `uploadBadgeImage` concluir na Cloudinary e a gravação subsequente no Firestore falhar (ou quando o usuário troca/exclui carreira/escudo), o arquivo anterior permanece armazenado na Cloudinary sem remoção.

---

## 9. App Check

Inspeção de `functions/src/index.ts:13-14`, `scripts/release-preflight.mjs:330-460` e `src/common/services/Firebase/index.ts`:

- **Estado atual:** todas as 4 funções (`getSharedClubCatalog`, `getFootballDataTeamsCatalog`, `deleteCareerRecursive`, `uploadBadgeImage`) configuram:
  `enforceAppCheck: process.env.ENABLE_APP_CHECK_ENFORCEMENT === "true"`.
- **Evidência executável (`functions/lib/index.js`):**
  - Sem `ENABLE_APP_CHECK_ENFORCEMENT="true"`, `enforceAppCheck` é `false`: o runtime `firebase-functions` loga `"Callable request verification passed"` mesmo com `app: "MISSING"`, permitindo que **qualquer usuário autenticado sem token App Check** execute as 4 callables.
  - Com `ENABLE_APP_CHECK_ENFORCEMENT="true"`, o wrapper `onCallHandler` rejeita `HTTP 401 UNAUTHENTICATED` antes de invocar o handler sempre que `X-Firebase-AppCheck` falta ou é inválido.
- **Lacuna Crítica no Preflight / Produção:** `scripts/release-preflight.mjs` verifica `VITE_FIREBASE_APPCHECK_SITE_KEY` no frontend, **mas NÃO verifica `ENABLE_APP_CHECK_ENFORCEMENT === "true"` no backend em `--mode=production`**. Logo, produção pode ser implantada silenciosamente com App Check **desativado** no servidor!
- **Emulator:** no Emulator local (`run-emulators.mjs`), `shouldInitializeAppCheck` retorna `false` e `ENABLE_APP_CHECK_ENFORCEMENT` fica ausente, permitindo testes locais.
- **Status:** App Check está apenas **preparado opt-in**, **não está ativo** em produção nem bloqueado no preflight.

---

## 10. Testes Adversariais e Evidências

### 10.1. Matriz dos 18 Cenários Adversariais Solicitados

| # | Cenário Adversarial | Origem da Evidência | Resultado Observado | Veredito |
| :-: | :--- | :--- | :--- | :--- |
| 1 | Arquivo válido exatamente no limite de 5 MB (`5.242.880` B) | Sonda Node (`cloudinaryUpload.js`) + `securityRemediationD35.test.ts` | Decodificados exatos `5.242.880` B (`6.990.508` chars base64; JSON `6.990.630` B ~`6,67 MiB`); aceito no backend | **PASSA no backend** *(infraestrutura GCF Gen1 real `10 MB` **NÃO VERIFICADA** sem deploy)* |
| 2 | Arquivo acima de 5 MB (`5.242.881` B) | Emulator real (`cloudinary-upload.test.ts:46-58`) + Sonda Node | Rejeitado com `functions/invalid-argument` antes de contatar Cloudinary | **PROTEGIDO** |
| 3 | Payload Base64 malformado (e whitespace excessivo) | Sonda Node (`decodeAndValidateImageBase64`) | `"not-base64!"`, `"AA="`, `"AAAA===="`, `""` -> `invalid-argument`; **porém `" ".repeat(9MB) + 64B PNG` foi aceito (64 B)** após alocar e limpar espaços | **PARCIAL** (gap pré-normalização) |
| 4 | Payload com overhead JSON acima do limite de transporte | Análise `functionsEmulatorRuntime.js:543` (`32mb`) vs GCF Gen1 (`10 MB`) | Acima de `6.990.508` chars entra no Express até `10 MB`/`32 MB` e cai em `decodeAndValidateImageBase64`; acima de `10 MB`/`32 MB` transport corta antes (`413`) | **COMPORTAMENTO DIFERENTE EM PROD/EMULATOR** (`10 MB` real não testável em Emulator) |
| 5 | Chamadas simultâneas para o mesmo UID | Emulator real (`cloudinary-upload.test.ts:126-152`) + `securityRemediationD35.test.ts` | Burst de 12 envios no Emulator retornou `functions/resource-exhausted`; limite de `2` `inFlight` confirmado | **PROTEGIDO** |
| 6 | Chamadas simultâneas para UIDs diferentes | Sonda Node + Emulator (`users.a` vs `users.b`) | UIDs distintos mantêm contadores e documentos isolados em `_rateLimits/...`; sem interferência | **PROTEGIDO** *(cuidado com `maxInstances: 10` global)* |
| 7 | Falha simulada da Cloudinary após adquirir rate limit | Sonda Node (`status: 502`) + `securityRemediationD35.test.ts` (`status: 401`) | Erro `unavailable` sem vazar `apiSecret`/`apiKey`; `finally` executou `release`, zerando `inFlight: 0` e mantendo `count: 1` | **PROTEGIDO** |
| 8 | Falha do Firestore durante aquisição do rate limit | `securityRemediationD35.test.ts:484-500` | Abortou com `unavailable` (**fail-closed**); `fetcher` não foi chamado | **PROTEGIDO** |
| 9 | Tentativa de upload para carreira alheia | Emulator real (`cloudinary-upload.test.ts:114-123`) | Usuário A enviando `careerBadge` para `carreira-b` recebeu `functions/permission-denied` | **PROTEGIDO** *(para `careerBadge`/`teamBadge`; `clubBadge` não checa carreira)* |
| 10 | Tentativa de finalidade (`purpose`) inválida | `handleUploadBadgeImageRequest` + `cloudinaryUpload.ts:472-479` | Qualquer valor fora da allowlist (e parâmetros extras `folder`/`public_id`/`overwrite`) rejeitado com `invalid-argument` | **PROTEGIDO** |
| 11 | MIME e extensão falsos | Emulator real (`cloudinary-upload.test.ts:61-69`) + `securityRemediationD35.test.ts` | JPEG declarado como `image/png`, PNG como `.html`, SVG com `image/png` rejeitados com `invalid-argument` | **PROTEGIDO** |
| 12 | PNG, JPEG e WEBP malformados (e bombs/políglotas) | Sonda Node sobre `detectImageFormatFromBuffer` | **PNG truncado 24 B → `"png"`**, **JPEG falso 16 B → `"jpeg"`**, **WEBP falso 16 B → `"webp"`**, **JPEG `65535x65535` → `"jpeg"`**, **PNG+`<svg><script>` após 512 B → `"png"`**! PNG `50000x50000` → `null` | **VULNERÁVEL / INSUFICIENTE** |
| 13 | URL de resposta Cloudinary com host inesperado | Sonda Node + `securityRemediationD35.test.ts:389-407` | `https://evil.com/...` rejeitada com `unavailable` | **PROTEGIDO** |
| 14 | `public_id` diferente do esperado | Sonda Node (`validateCloudinaryUpstreamResponse`) | `cmt/users/u1/badges/badge_OTHER` rejeitado com `unavailable` (também extensão `.svg` no path passou na Cloud Function quando JSON diz `"png"`) | **PARCIAL** (`public_id` protegido; extensão path frouxa) |
| 15 | Resposta Cloudinary com tamanho superior a 5 MB | Sonda Node (`bytes: 5242881`) | Rejeitada com `unavailable` | **PROTEGIDO** |
| 16 | Tentativa de persistir URL não autorizada | Emulator real (`cloudinary-upload.test.ts:161-179`) + `securityRemediationD35.test.ts` | `CareerBadgeService` e `ServiceCareer.editCareer` rejeitam URL externa/alheia no client; **contornável via REST Firestore direto sem `firestore.rules` reais** | **PARCIAL** (sem `firestore.rules` reais) |
| 17 | Requisição sem autenticação | Emulator real (`cloudinary-upload.test.ts:28-39`) | Rejeitada com `functions/unauthenticated` | **PROTEGIDO** |
| 18 | Requisição sem App Check | Sonda HTTP middleware sobre `functions/lib/index.js` | `ENABLE_APP_CHECK_ENFORCEMENT` ausente: `app: "MISSING"` **passa na verificação** (`enforceAppCheck: false`). Quando `"true"`, bloqueia `401 UNAUTHENTICATED` antes do handler | **PENDENTE / INATIVO** |

### 10.2. Revisão dos Achados D34 e Validações Executadas
- **Achados D34 resolvidos e comprovados:** limite real `<= 5 MB` em backend; rate limiting distribuído Firestore funcionando sob burst; escopo raiz `match /databases/{database}/documents` exigido em `verify-firestore-rules.mjs`; portas loopback (`127.0.0.1:8089/9098/5002`, `localhost:*`) adicionadas em `release-preflight.mjs`; `ErrorBoundary` encaminhando eventos sanitizados para `reportObservabilityError`.
- **Validações READ-ONLY executadas nesta D36:**
  - `npm run typecheck`: saída `0`
  - `npm run typecheck:tests`: saída `0`
  - `npm run lint`: saída `0` (`0` erros, `8` warnings preexistentes)
  - `npm --prefix functions run build`: saída `0`
  - `npm run build`: saída `0` (`1.532` módulos)
  - Testes direcionados (`8` arquivos: `securityRemediationD35.test.ts`, `securityRemediationD33.test.ts`, `cloudinaryServiceD33.test.tsx`, `productionSecurityClosureD31.test.tsx`, `productionSecurityScriptsD31.test.ts`, `securityHardeningD25.test.tsx`, `frontendSecurityD17.test.tsx`, `clubBadgesAndCareerModal.test.tsx`): **`8/8` arquivos, `67/67` testes aprovados** (`12,76s`)
  - Integração Emulator (`node tests/integration/run-emulators.mjs tests/integration/cloudinary-upload.test.ts tests/integration/firestore-rules-matrix.test.ts`): **`2/2` arquivos, `15/15` testes aprovados** (`25,38s`).

---

## 11. Achados Classificados por Severidade

| ID | Sev. | Arquivo e Linhas | Comportamento | Cenário de Exploração e Impacto | Evidência | Correção Recomendada |
| :-: | :-: | :--- | :--- | :--- | :--- | :--- |
| **F-01** | **CRÍTICO** *(Bloqueador)* | `firebase.json` | Ausência das `firestore.rules` reais de produção | Usuário autenticado ignora JS do cliente e grava via Firestore REST API qualquer URL (`javascript:`, phishing ou de outro UID) em `teamBadge`/`clubData`, além de manter incerteza sobre coleções publicadas | `firebase.json` não declara `firestore.rules`; `release:preflight --mode=production` reprova | Exportar `firestore.rules` reais do Console Firebase, validar com `rules:verify --emulator` e adicionar regras de esquema para URLs de escudos |
| **F-02** | **ALTO** | `functions/src/index.ts:13-14, 21, 39, 55, 71`; `scripts/release-preflight.mjs` | `enforceAppCheck` é opt-in via `ENABLE_APP_CHECK_ENFORCEMENT === "true"` e **não é verificado pelo preflight de produção** | Produção pode ser implantada silenciosamente com `enforceAppCheck: false`, permitindo chamadas diretas automatizadas por bots usando apenas contas autenticadas | Sonda HTTP mostrou `app: "MISSING"` passando com `ENABLE_APP_CHECK_ENFORCEMENT` ausente; `release-preflight.mjs` não checa essa env var | Exigir `ENABLE_APP_CHECK_ENFORCEMENT === "true"` em `--mode=production` no `release-preflight.mjs` e provisionar `VITE_FIREBASE_APPCHECK_SITE_KEY` + Console |
| **F-03** | **ALTO** | `functions/src/cloudinaryUpload.ts:154-221` | `detectImageFormatFromBuffer` valida apenas header inicial e 512 bytes textuais; não verifica dimensões de JPEG/WEBP, trailers/chunks completos nem reencoda | Envio de JPEG/WEBP `65535x65535` (decompression bomb), PNG truncado (`24 B`), JPEG/WEBP falsificado (`16 B`) ou políglota PNG+`<svg><script>` após byte 512 passa pelo backend até a Cloudinary (cujo comportamento real está não verificado) | Sonda Node retornou `"png"`, `"jpeg"`, `"webp"` para buffers corrompidos, `65535x65535` e PNG com `<svg><script>` pós-512B | Validar parser estrutural completo (`IHDR` len/CRC+`IDAT`+`IEND`, SOF/EOI em JPEG, chunks `VP8*` e dimensões em WEBP) e avaliar re-encode/strip via `sharp` |
| **F-04** | **ALTO** *(Não Verif.)* | `functions/src/cloudinaryUpload.ts:578-735`; ambiente externo | Integração HTTP real com Cloudinary + segredos/env vars externos ausentes | Risco operacional no deploy real (ex.: interação de `public_id` + `folder` + `unique_filename: "true"` com `validateCloudinaryUpstreamResponse`) e bloqueio de deploy sem secrets | `release-preflight --mode=production` lista `FOOTBALL_DATA_API_TOKEN`, `CLOUDINARY_*`, `SHARED_CATALOG_UID`, `VITE_FIREBASE_*` ausentes | Provisionar secrets/env no projeto real e validar smoke test de upload real em staging antes do go-live |
| **F-05** | **MODERADO** | `functions/src/cloudinaryUpload.ts:235, 494-560` | `rawBase64.replace(/\s+/g, "")` roda sem limite prévio de tamanho, e `verifyCareerOwnership` + decode executam antes de `rateLimiter.acquire` | Usuário autenticado envia strings de `9,5 MB` de espaços + lixo ou spam de `careerId` inválido: gera consumo repetido de heap/CPU e leituras Firestore sem contar na cota de 10/min | Sonda Node: `9 MB` de espaços + `64 B` PNG aceito e processado antes de qualquer cota; fluxo de código `L494 → L506 → L560` | Rejeitar `rawBase64.length > maxEncodedChars` antes de `.replace()` (ou aceitar somente base64 estrito sem espaços) e mover/aplicar throttling de leitura antes de alocações pesadas |
| **F-06** | **MODERADO** | `functions/src/cloudinaryUpload.ts:20, 333` | `expiresAtMs` gravado como `number` sem política Firestore TTL | O TTL nativo do Firestore exige campo `Timestamp`; documentos `_rateLimits/cloudinaryUpload/users/{uid}` nunca expiram e acumulam indefinidamente | Inspeção de `transitionDistributedRateLimitRecord` (`expiresAtMs: nowMs + ...`) | Converter `expiresAt` para `Timestamp.fromMillis(...)` e configurar política TTL no Firestore Console |
| **F-07** | **MODERADO** | `src/common/validators/authAndMediaValidators.ts:264, 305-346`; `ServiceCareer/index.ts:46`; `useCareerModalActions:190`; `EditTeamsService:52` | `OWNED_CLOUDINARY_BADGE_PATH_RE` aceita qualquer `cloudName`; `isNewUpload: false` aceita qualquer `http://`; `EditCareerModal` e `EditTeamsService` não passam `purpose`/`careerId` | Usuário autenticado grava URL `http://` em `saveCareer` ou URL de outra conta Cloudinary sob seu UID; uploads de edição de carreira/times caem em `clubBadge` sem validar posse da carreira | Inspeção direta de `authAndMediaValidators.ts:264-346` e consumidores | Validar `cloudName` configurado, restringir `isNewUpload: false` a `https://` (ou allowlist explícita), e passar `{ purpose: "careerBadge", careerId }` / `{ purpose: "editTeamsBadge" }` |
| **F-08** | **BAIXO** | `functions/src/cloudinaryUpload.ts:436, 596`; consumo órfão | Cópia extra em `new Uint8Array(buffer)` + ausência de checagem de extensão final em `validateCloudinaryUpstreamResponse` + arquivos órfãos na Cloudinary e decremento `inFlight` sem ID de lease | Cópia extra de `5 MB` em memória; aceitação na Cloud Function de path `.svg` caso JSON diga `"png"`; acúmulo de imagens órfãs quando Firestore falha ou escudo é trocado | Sonda Node confirmou `upstreamSvgExtInUrlWithPngJson: "ACCEPTED"` e inspeção de `L383, L436, L596` | Usar `Blob([buffer])` diretamente evitando cópia extra, validar extensão na URL retornada pela Cloudinary, adicionar lease ID em `release` e planejar limpeza assíncrona de órfãos |

---

## 12. Dependências Externas

1. Exportação, auditoria e versionamento das `firestore.rules` reais do projeto `career-mode-tracker-30015`.
2. Provisionamento no Secret Manager: `FOOTBALL_DATA_API_TOKEN` e `CLOUDINARY_API_SECRET`.
3. Configuração em `functions/.env.<projectId>`: `SHARED_CATALOG_UID`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` e `ENABLE_APP_CHECK_ENFORCEMENT="true"`.
4. Configuração de variáveis públicas de produção no Hosting/Vite (`VITE_FIREBASE_*`, `VITE_FIREBASE_APPCHECK_SITE_KEY`) e reCAPTCHA v3 no Firebase Console.
5. Desativação de presets unsigned legados no painel Cloudinary + teste E2E real com credenciais válidas de staging/produção.
6. Política de TTL do Firestore configurada sobre a coleção `_rateLimits` (quando convertido para `Timestamp`).

---

## 13. Regressões

Nenhuma regressão funcional foi encontrada nas checagens executadas: `EditCareerModal`, `AddBadgeClub`, `EditTeamsService`, fluxos históricos de `ServiceCareer.saveCareer`, `typecheck`, `typecheck:tests`, `lint`, builds e testes do Emulator aprovaram sem quebras.

---

## 14. Recomendações Priorizadas

1. **[P0 — Bloqueador] Exportar `firestore.rules` reais e validar no Emulator:** incluir validação de URL de escudos para impedir bypass direto via Firestore REST/SDK.
2. **[P0 — Bloqueador] Travar App Check no preflight de produção:** atualizar `release-preflight.mjs` para exigir `ENABLE_APP_CHECK_ENFORCEMENT === "true"` em `--mode=production` junto de `VITE_FIREBASE_APPCHECK_SITE_KEY`.
3. **[P1 — Segurança de Conteúdo] Endurecer `detectImageFormatFromBuffer` (e avaliar `sharp`):** validar estrutura completa (CRC/IDAT/IEND, JPEG SOF+EOI com cap de dimensões, WEBP VP8*/dimensões, varredura completa ou re-encode server-side) e checar extensão no pathname de `validateCloudinaryUpstreamResponse`.
4. **[P1 — Transporte / Rate Limit] Validar tamanho bruto de `rawBase64` antes de `.replace()` e ordenar rate limit:** rejeitar strings com whitespace excessivo antecipadamente, converter `expiresAtMs` para Firestore `Timestamp` TTL, adicionar lease ID em `inFlight` e considerar limitar abuso de reads antes de `verifyCareerOwnership`.
5. **[P2 — Persistência e Escopo] Passar `purpose`/`careerId` em todos os consumidores e validar `cloudName` + HTTPS em `validateBadgePersistenceUrl`.**

---

## 15. Parecer Final

**Parecer:** **NÃO APROVADO** para deploy em produção.

**Justificativa objetiva:** Embora a D35 tenha corrigido o desenho arquitetural de envio via proxy backend com medição real de `5 MB` e rate limit transacional no Firestore, a publicação em produção permanece impedida pelos bloqueadores críticos/altos ainda abertos: ausência das `firestore.rules` reais de produção (impedindo garantir integridade da persistência no banco), App Check ainda opt-in sem exigência no preflight de produção, lacunas na validação estrutural/decompression-bomb de PNG/JPEG/WEBP no backend e ausência de verificação da integração HTTP real com a Cloudinary.
