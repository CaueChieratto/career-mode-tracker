# Auditoria Independente de Segurança Pós-D39 — Fase D40 (READ-ONLY)

**Data:** 2026-12-30  
**Branch / HEAD:** `main` @ `d0614fc`  
**Escopo:** Revisão técnica independente e exclusivamente em modo leitura de todas as alterações da Fase D39 contra os achados D38-N1 a D38-N4, integridade das regras, protocolo anti-TOCTOU, validadores estruturais de imagem, limite de 5 MiB e `scripts/release-preflight.mjs`.

---

## 1. Baseline Git e Integridade do Repositório

- **Branch / HEAD inicial:** `main` @ `d0614fc`
- **Contagem inicial em `git status --short`:** `229` entradas (incorporando `227` preexistentes + D39)
- **Alterações aplicadas pela D40:** nenhuma alteração em código, testes, dependências ou documentos existentes; adicionado exclusivamente este relatório (`docs/INDEPENDENT_SECURITY_AUDIT_D40.md`, totalizando **`230`** entradas ao encerramento).
- **Operações vetadas confirmadas não executadas:** zero commits, pushes, merges, deploys, edições de `firestore.rules` ou comandos destrutivos.

---

## 2. Metodologia de Auditoria

A auditoria inspecionou integralmente o código-fonte de produção e testes (sem depender das conclusões de `docs/SECURITY_REMEDIATION_D39.md`):
- Busca global em `src/` e `functions/src/` por todos os campos, leituras e escritas envolvendo `teamBadge`, `badge`, `logo`, `clubData`, `seasons/*/table` e `careerGroups`.
- Inspeção linha a linha de `functions/src/cloudinaryUpload.ts` (2.210 linhas), `functions/src/index.ts`, `src/common/services/CloudinaryService/index.ts`, `CareerBadgeService`, `ServiceCareer`, `EditTeamsService`, `useAddBadge`, `useCareerModalActions`, `SaveEditClub`, `UseCreateCareer`, `ServiceTable`, `ServiceSeasons`, `useMatchActions`, `authAndMediaValidators.ts` e `scripts/release-preflight.mjs`.
- Execução independente de probes adversariais em ambiente Node isolado (`d40-probe.mjs` fora do working tree, em diretório scratch) contra o artefato compilado `functions/lib/cloudinaryUpload.js` e `scripts/release-preflight.mjs`.
- Execução independente das verificações estáticas, builds, auditorias de dependências, `release:preflight` e suíte direcionada de segurança.

---

## 3. Análise Individual D38-N1 a D38-N4

| Achado Anterior | Situação Pós-D39 na Auditoria D40 | Resumo da Evidência |
| :--- | :--- | :--- |
| **D38-N1** (Referências Firestore + TOCTOU) | **PARCIALMENTE RESOLVIDO (Ressalvas Altas/Moderadas)** | Varredura de referências cobre os 5 caminhos persistidos de `badge`/`teamBadge` com fail-closed. Entretanto: **D40-N1** (`EditTeamsService` dispara `updateDoc` antes de `beginBadgePersistenceByUrl`), **D40-N2** (`uploadBadgeImage` não compensa na Cloudinary quando `receiptStore.createPending` falha após upload), e **D40-N3** (`commitPersistence` aceita `persistenceToken` omitido e `beginPersistence` sobrescreve lock `persisting` ativo). |
| **D38-N2** (Parsers PNG / JPEG / WEBP e Poliglotas) | **RESOLVIDO (Efetivo)** | Parsers estruturais `validateStrictPngContainer`, `validateStrictJpegContainer` e `validateStrictWebpContainer` validam headers, chunks, scan entropico/DRI/RST0/progressivo e EOI exato; `sharp(..., { animated: true })` verifica `pages <= 1`; scan textual restrito a `0..512` e metadados (`tEXt`/`iTXt`/`zTXt`/`APP1..15`/`COM`/`EXIF`/`XMP `). Probes confirmaram aceitação de JPEG progressivo, JPEG com `COM` benigno, JPEG com `DRI`, WEBP lossless/lossy com alpha, e rejeição de APNG, WEBP animado, CRC PNG corrompido, `<script>` em `COM` e lixo antes/depois de `EOI`. |
| **D38-N3** (Release Preflight e `.env.<projectId>`) | **PARCIALMENTE RESOLVIDO (Ressalva Moderada)** | Preflight agora exige `functions/.env.<projectId>` (rejeitando variáveis apenas no shell para `SHARED_CATALOG_UID`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` e `ENABLE_APP_CHECK_ENFORCEMENT="true"`) e valida 6 callables + `verifyCompiledAppCheckRuntime`. Contudo, **D40-N4**: checagem de `mtime` cobre apenas `index.ts` e `cloudinaryUpload.ts` (ignorando `sharedClubCatalog.ts`, `footballDataCatalog.ts` e `deleteCareer.ts`) e não verifica `.firebaserc` / coexistência divergente com `functions/.env`. |
| **D38-N4** (Contratos de Cleanup e Teto 5 MiB) | **RESOLVIDO (Com observação em reencode PNG)** | `cleanupFailedBadgeUpload` diferencia `deleted: true` (`status: "deleted"`) de `deleted: false` (`"not_found"` e `"already_cleaned"`), aplica idempotência via `_uploadReceipts`, rate limiter distribuído e validação estrita de `imageUrl`. Limite final `<= 5.242.880` bytes é garantido após reencode `sharp` (observação **D40-N5** sobre PNG truecolor > 5 MiB acionando `palette: true`). |

---

## 4. Inventário Completo dos Caminhos de Persistência de Escudos

Busca exaustiva por `.badge`, `teamBadge`, `logo` e mutações em `careers`, `seasons`, `table` e `careerGroups`:

| Caminho Firestore | Serviços Gravadores | Coberto em `defaultIsBadgeReferencedInCareers`? | Observações |
| :--- | :--- | :--- | :--- |
| `users/{uid}/careers/{careerId}.teamBadge` | `ServiceCareer.saveCareer`, `ServiceCareer.editCareer` (`updateCareerFirestore`) | **Sim** (linhas 1336, 1387–1396) | Validado via `assertValidBadgePersistenceUrl` (`careerBadge` em edição; `isNewUpload: false` na criação). |
| `users/{uid}/careers/{careerId}.clubData[].teams[].badge` | `CareerBadgeService.updateTeamBadge`, `EditTeamsService.processTeamAction`, `ServiceMatches` (`updateSeasonTeams` / `addTeamToSeason`) | **Sim** (linhas 1341–1346) | `Teams` em `clubData[].teams[]`. |
| `users/{uid}/careers/{careerId}.clubData[].table[].badge` | Dados legados/snapshots migrados em `clubData[].table[]` | **Sim** (linhas 1348–1354) | Coberto no mesmo loop de `clubData`. |
| `users/{uid}/careers/{careerId}/seasons/{seasonId}/table/{teamId}.badge` | `ServiceTable.addTeamToTable`, `ServiceTable.updateTeamInTable`, `ServiceTable.reconcileMatch` | **Sim** (linhas 1398–1409) | Usa `careerDoc.ref.collection("seasons").listDocuments()`, cobrindo inclusive documentos `seasons/{seasonId}` virtuais sem campos próprios. |
| `users/{uid}/careerGroups/{groupId}.careers[].teamBadge` (e `.clubData[]`) | Registros legados de `careerGroups` (`ServiceCareer.saveCareerGroup` moderno grava apenas `careerIds`) | **Sim** (linhas 1413–1431) | Reusa `careerDocContainsBadgeReference`. |
| `League.logo` (em `clubData[].leagues[].logo`) | Metadados de ligas | N/A (não usa upload Cloudinary do usuário) | Campo estático de liga; uploads ocorrem apenas via `careerBadge`, `teamBadge`, `editTeamsBadge` (e `clubBadge` reservado sem UI). |

**Observações sobre paginação e falhas parciais:**
- `.collection("careers").get()`, `.collection("table").get()` e `.collection("careerGroups").get()` no Admin SDK retornam todos os documentos correspondentes sem `limit()` e sem paginação truncada.
- Qualquer erro de leitura em qualquer carreira, temporada, tabela ou grupo cai no `catch` externo e lança `HttpsError("unavailable", ...)` (comportamento **fail-closed**, bloqueando a chamada de `/destroy`).
- Escalabilidade (informativo): para contas com dezenas de carreiras x dezenas de temporadas, `listDocuments()` + `.collection("table").get()` sequencial pode consumir parte relevante do timeout de `30s` de `cleanupFailedBadgeUpload` (a avaliação alternativa futura via `collectionGroup("table")` reduziria round-trips, desde que filtrada estritamente pelo caminho do usuário).

---

## 5. Máquina de Estados de Recibos e Janelas TOCTOU

### 5.1. Transições Observadas no Código

```text
uploadBadgeImage (Cloudinary 200 ok)
   └─▶ createPending() ──────────────▶ [pending_persistence]
                                              │
        ┌─────────────────────────────────────┴──────────────────────────┐
        ▼ confirmBadgePersistence(begin)                                 ▼ cleanupFailedBadgeUpload
   [persisting] (persistenceToken, lock 45s)                     [cleaning_in_progress] (cleanLeaseId, lock 45s)
        │                                                                │
        ├── confirmBadgePersistence(commit) ──▶ [confirmed]              ├── isReferenced == true ──▶ markReferenced() ──▶ [confirmed]
        │                                                                │
        └── falha Firestore (mesmo token      ──▶ [cleaning_in_progress] ├── HTTP destroy ok / not found ──▶ [cleaned]
            ou lock > 45s)                                               │
                                                                         └── falha leitura Firestore / HTTP ─▶ [cleanup_failed] (retentável)
```

### 5.2. Avaliação dos 10 Cenários de Corrida (Análise Conceitual e Probe)

1. **Dois consumidores tentam confirmar o mesmo recibo:** em `beginPersistence` (linhas 1003–1018), não há verificação impedindo sobrescrever um estado `persisting` ativo; a segunda chamada substitui `persistenceToken`, e a primeira passa a falhar no `commit` (se enviar o token) — achado **D40-N3**.
2. **Cleanup começa enquanto uma gravação Firestore está em andamento:** se `beginBadgePersistenceByUrl` concluiu antes, `acquireCleanup` rejeita limpeza sem o `persistenceToken` detentor dentro de `45s` (`failed-precondition`). **Exceção crítica (`D40-N1`):** em `EditTeamsService.processTeamAction`, `updateDoc` já foi invocado na linha 97 *antes* do `await beginBadgePersistenceByUrl` da linha 126.
3. **Gravação termina depois que o lease de 45s expira:** se o cliente demorar > `45s` em `withFirestoreRetry` e uma limpeza concorrente iniciar aos `46s` enquanto o documento Firestore ainda não foi gravado, `acquireCleanup` assume o lock, `isBadgeStillReferenced` retorna `false` e a Cloudinary exclui o ativo; em seguida o `updateDoc` atrasado conclui gravando uma URL já removida. Não há renovação/heartbeat de lease e não existe atomicidade distribuída entre Cloudinary e Firestore (achado **D40-N5**).
4. **Cliente perde resposta da callable e repete confirmação:** repetição de `commitPersistence` encontra estado `confirmed` e retorna `{ ok: true, publicId }` de forma idempotente; já repetição de `cleanupFailedBadgeUpload` após `cleaned` retorna `{ deleted: false, status: "already_cleaned" }`.
5. **Processo falha depois da gravação Firestore, mas antes do commit do recibo:** `cleanupFailedBadgeUpload` (caso acionado) executa `defaultIsBadgeReferencedInCareers`, detecta a URL gravada no Firestore, promove o recibo via `markReferenced` para `confirmed` e aborta com `failed-precondition`, preservando a imagem.
6. **Processo falha após marcar `cleaning_in_progress`, antes de chamar Cloudinary:** o lock `cleaning_in_progress` expira logicamente após `CLOUDINARY_RATE_LIMIT_LOCK_TTL_MS` (`45s`); após esse intervalo, `acquireCleanup` pode ser retentado com segurança. Antes de 45s, retorna `aborted`.
7. **Cloudinary exclui a imagem, mas atualização do recibo para `cleaned` falha:** se `finishCleanup` falhar por erro transitório de Firestore, o erro cai no `catch` externo que também tenta `cleanup_failed`; permanecendo o recibo preso em `cleaning_in_progress` (ou `cleanup_failed`), nova tentativa após 45s consulta Cloudinary novamente, recebe `"not found"`, grava `cleaned` e retorna `{ deleted: false, status: "not_found" }`.
8. **Token antigo tenta confirmar uma operação nova:** se enviado explicitamente, é rejeitado (`"Token de persistência divergente"`); **porém**, se o payload omitir `persistenceToken` (`phase: "commit"` sem token), `commitPersistence` ignora a comparação e confirma o recibo — achado **D40-N3** (reproduzido em `d40-probe.mjs`).
9. **Cleanup repetido após timeout:** protegido por `cleanLeaseId` exclusivo, lock de 45s e estado final `cleaned` idempotente (`already_cleaned` sem nova chamada HTTP à Cloudinary).
10. **Dois usuários tentam operar sobre o mesmo `public_id`:** bloqueado na raiz por `validateStrictOwnedPublicIdForUid` (`^cmt/users/<safeUid>/...`), `cur.uid !== uid` em todas as transações de `_uploadReceipts` e verificação de propriedade em `careers/{careerId}` (`permission-denied`). Isolamento cruzado entre usuários é sólido.

### 5.3. Superfície Adicional de `confirmBadgePersistence`
- Exige autenticação (`context.auth.uid`), parâmetros fechados (`ALLOWED_CONFIRM_KEYS = { publicId, phase, persistenceToken }`), propriedade do `publicId` para o UID autenticado, e **nunca** escreve em documentos de carreira/equipe nem dispara operações externas na Cloudinary. O risco introduzido restringe-se à semântica interna do recibo do próprio UID (**D40-N3**).

---

## 6. Análise dos Validadores PNG / JPEG / WEBP e Poliglotas (D38-N2)

1. **Ordem de execução em `validateAndNormalizeImageBuffer` (`cloudinaryUpload.ts` linhas 595–640):**
   - Checa tamanho (`1..5.242.880` bytes) -> `hasHeaderExecutableOrScript` (PE `MZ`, ELF, `#!`, ZIP `PK`, `<svg`/`<?xml`/`<!doctype`/`<html`/`<script`/`<?php` no prefixo `0..512` bytes) -> `sharp(buffer, { failOn: "error", limitInputPixels: 16_777_216, animated: true }).metadata()` -> checagem de formato (`png`/`jpeg`/`webp`), dimensões (`<= 4096x4096`), pixels e `pages <= 1` -> parser estrutural estrito (`validateStrictPngContainer`, `validateStrictJpegContainer`, `validateStrictWebpContainer`).
2. **PNG (`validateStrictPngContainer`, linhas 389–435):**
   - Exige `length >= 33`, `PNG_MAGIC`, `IHDR` com exatos `13` bytes no índice `0`, ao menos um `IDAT`, `IEND` de tamanho `0` no final exato (`pos === buffer.length`), sem bytes anexados e sem chunk `acTL` (APNG).
   - Recalcula limites de cada chunk (`nextPos <= buffer.length`) e analisa conteúdo de `tEXt`/`iTXt`/`zTXt`. CRC de chunks e decodificação completa de zlib/IHDR duplicado ficam garantidos pelo `sharp({ failOn: "error" })` (confirmado em `d40-probe.mjs`: CRC corrompido em `IDAT` foi rejeitado com `invalid-argument`).
3. **JPEG (`validateStrictJpegContainer`, linhas 437–534):**
   - Inicia após `SOI` (`FF D8`), exige marcador `0xFF` em cada limite de segmento (aceitando múltiplos fill bytes `0xFF`), rejeita marcadores soltos inválidos antes de `SOS` (`0x00`, `RSTn`, `0x01`), valida comprimentos `segLen >= 2` dentro do buffer, marca `seenSof` em `SOF*` (`C0..C3`, `C5..C7`, `C9..CB`, `CD..CF`), inspeciona `APP1..APP15` e `COM` quanto a scripts/SVG, trata `SOS` (`0xDA`) exigindo `seenSof` prévio e percorrendo o bitstream entropicamente com suporte a stuffing `FF 00` e restart markers `FF D0..D7` até encontrar o próximo marcador real, suportando múltiplos scans (JPEG progressivo) e múltiplos segmentos `APP`/`COM`/`DQT`/`DHT`/`DRI`, exigindo `EOI` (`FF D9`) exatamente no último byte (`pos === buffer.length`).
   - Confirmado via `d40-probe.mjs`: JPEG progressivo + EXIF, JPEG com segmento `COM` legítimo e JPEG com `DRI` foram aceitos; JPEG com `<script>` em `COM` e lixo antes/depois de `EOI` foram rejeitados.
4. **WEBP (`validateStrictWebpContainer`, linhas 536–594):**
   - Exige header `RIFF` + `WEBP`, consistência exata `8 + riffSize === buffer.length`, padding par por chunk (`chunkSize + (chunkSize % 2)`), proíbe explicitamente `ANIM` e `ANMF`, proíbe bit `0x02` em `VP8X`, inspeciona `EXIF`/`XMP `, exige ao menos um `VP8 ` ou `VP8L` e encerramento exato no fim do buffer.
   - Confirmado via `d40-probe.mjs`: WEBP estático lossless + alpha (`VP8X + ALPH + VP8L`) e WEBP estático lossy + alpha (`VP8X + ALPH + VP8 `) foram aceitos; WEBP animado/multiframe e RIFF inconsistente foram rejeitados.
5. **Poliglotas:** a remoção da busca textual cega sobre bitstreams comprimidos eliminou falsos positivos probabilísticos em imagens legítimas de alta entropia, mantendo bloqueio em prefixos iniciais (`0..512`), chunks/segmentos de metadados (`tEXt`, `iTXt`, `zTXt`, `APP1..15`, `COM`, `EXIF`, `XMP `) e payloads anexados após `IEND`/`EOI`/RIFF. O reencode sem `.withMetadata()` elimina integralmente todos os metadados residuais.

---

## 7. Limite de 5 MiB e Pipeline Sharp

- **Pré-decodificação Base64:** rejeita `typeof !== "string"`, string vazia, `length > 6.990.508`, whitespace, padding/caracteres inválidos e tamanho decodificado calculado `> 5.242.880` bytes *antes* de alocar `Buffer`.
- **Decodificação e proteção contra bombas:** `limitInputPixels: 16.777.216`, `maxWidth/Height: 4096`, `failOn: "error"`, `animated: true` (`pages <= 1`) e `sharp.cache(false)`.
- **Compactação multipass e garantia final (`<= 5.242.880` bytes):**
  - `primary`: `png({ compressionLevel: 9 })` / `jpeg({ quality: 92 })` / `webp({ quality: 92 })`;
  - `compact` (somente se `> 5 MiB`): `png({ compressionLevel: 9, palette: true, effort: 10 })` / `jpeg({ quality: 85 })` / `webp({ quality: 84 })`;
  - `minimal` (se ainda `> 5 MiB`, exceto PNG): `jpeg({ quality: 78 })` / `webp({ quality: 76 })`;
  - Caso o buffer final ainda exceda `5.242.880` bytes, aborta com `HttpsError("invalid-argument", ...)` antes de qualquer POST à Cloudinary. Nenhuma etapa posterior altera o buffer.
  - Observação de fidelidade (**D40-N5**): PNG truecolor complexo acima de `5 MiB` após `compressionLevel: 9` sofre quantização via `palette: true` (até 256 cores) em vez de falha direta imediata, e PNG originalmente indexado pode expandir no passo `primary` caso não ultrapasse 5 MiB (`1.609.781 B -> 2.618.795 B` no probe).

---

## 8. Release Preflight (`scripts/release-preflight.mjs`)

- **Pontos comprovados:**
  - Bloqueia `--mode=production` quando `SHARED_CATALOG_UID`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` ou `ENABLE_APP_CHECK_ENFORCEMENT="true"` existem apenas no shell (`process.env`) sem estarem no arquivo `functions/.env.<projectId>`.
  - Valida todas as **6 callables** em `functions/src/index.ts` e executa `verifyCompiledAppCheckRuntime` carregando realmente `functions/lib/index.js` em subprocesso para verificar status HTTP `401 Unauthenticated` sem token App Check.
  - `--mode=emulator` aprova sem exigir secrets de produção.
- **Lacuna identificada (`D40-N4`):**
  - Verificação de staleness compara apenas `index.ts` e `cloudinaryUpload.ts`, deixando `sharedClubCatalog.ts`, `footballDataCatalog.ts` e `deleteCareer.ts` sem proteção contra compilação desatualizada (`preflightStaleOtherSrc: status: "pass"` no probe).
  - Quando `functions/.env.<projectId>` está ausente mas `functions/.env` existe, `release-preflight.mjs` aceita silenciosamente `functions/.env` e não valida `.firebaserc` para confirmar se o project ID ativo do Firebase CLI coincide com `VITE_FIREBASE_PROJECT_ID`.

---

## 9. Verificação de Regressões nos Fluxos Existentes

- Upload `careerBadge` (`EditCareerModal` -> `SaveEditClub` -> `ServiceCareer.editCareer`): begin/commit/cleanup preservam erro original; se `updateCareerGroupManager` falhar após `editCareer` já gravar e confirmar `teamBadge`, cleanup no `catch` é rejeitado de modo seguro pelo estado `confirmed` e pela varredura no Firestore, sem excluir a imagem persistida.
- Upload `teamBadge` (`useAddBadge` -> `CareerBadgeService.updateTeamBadge`): begin/commit/cleanup na ordem correta, erro original preservado.
- Upload `editTeamsBadge` (`useEditTeams` -> `EditTeamsService.processTeamAction`): **regressão introduzida (`D40-N1`)** por iniciar `updateDoc` antes de `await CloudinaryService.beginBadgePersistenceByUrl(...)`.
- Criação de carreira (`UseCreateCareer` -> `ServiceCareer.saveCareer`), tabelas/temporadas (`ServiceTable`, `ServiceSeasons`), resolução histórica (`ServiceClubBadges`, `ServiceMatches`) e rate limiter de `uploadBadgeImage` preservados sem regressões nos testes verificados.

---

## 10. Testes e Validações Executados

### 10.1. Executados Diretamente Nesta Auditoria D40

| Comando / Probe | Escopo | Resultado Exato | Código |
| :--- | :--- | :--- | :--- |
| Node scratch `d40-probe.mjs` | JPEG progressivo/DRI/COM/`COM <script>`, WEBP lossless/lossy alpha, PNG CRC corrompido, PNG ~5 MB / palette, `commit` sem token, falha `createPending` pós-upload, preflight `sharedClubCatalog.ts` stale e `.env` divergente | Executado com sucesso; confirmou validadores estruturais e reproduziu **D40-N2**, **D40-N3** e **D40-N4** | `0` |
| `npm --prefix functions run build` | Compilação TS de Cloud Functions | Passou sem erros | `0` |
| `npm run typecheck` | Typecheck da aplicação (`tsc -b`) | Passou sem erros | `0` |
| `npm run typecheck:tests` | Typecheck de testes (`tsc -p tsconfig.test.json --noEmit`) | Passou sem erros | `0` |
| `npm run lint` | ESLint em todo o workspace | `0` erros (`8` warnings preexistentes) | `0` |
| `npm run build` | Build de produção Vite (`dist/`) | Passou (`1532` módulos, `13.52s`) | `0` |
| `npm audit --omit=dev` | Vulnerabilidades em deps de produção raiz | `found 0 vulnerabilities` | `0` |
| `npm --prefix functions audit` e `--omit=dev` | Vulnerabilidades em `functions/` (todas e produção) | `found 0 vulnerabilities` | `0` |
| `npm run release:preflight -- --mode=emulator` | Preflight em modo Emulator | **APROVADO** (`9 PASS`, `1 WARN` esperado) | `0` |
| `npm run release:preflight -- --mode=production` | Preflight em modo Production | **REPROVADO (fail-closed)** — `9` bloqueadores externos | `1` |
| Bateria direcionada (`npx vitest run` em 8 arquivos) | `D39`, `D37`, `D35`, `D33`, `cloudinaryServiceD33`, `D31 closure/scripts`, `D27` | **8 arquivos**, **43 testes aprovados**, `0` falhas (`10.27s`) | `0` |

### 10.2. Resultados Herdados da Execução D39 (Mesmo Código-Fonte Sem Edições Desde Então)
- `npm run test:run` (suíte unitária completa): `215` arquivos / `1.904` testes aprovados (`0` falhas, `264.32s`).
- `npm run test:integration` (Firebase Emulators reais): `34` arquivos / `270` testes aprovados (`0` falhas, `222.86s`, incluindo `cloudinary-upload.test.ts` com `4/4` testes reais).
- E2E Playwright e deploy remoto: não executados nem na D39 nem na D40 (classificados como **não verificados**).

---

## 11. Achados Classificados (D40-Nx)

### D40-N1 — ALTO (Introduzido na D39)
- **Arquivo / Localização:** `src/ui/modals/EditTeams/services/EditTeamsService/index.ts` (linhas 97–130).
- **Evidência:** `const updatePromises = docsToUpdate.map(... => updateDoc(ref, ...))` dispara todas as escritas no Firestore antes de `await CloudinaryService.beginBadgePersistenceByUrl(uploadedNewBadgeUrl)`.
- **Cenário:** Se a chamada `beginBadgePersistenceByUrl` rejeitar (ex.: recibo já `cleaning_in_progress`/`cleaned` por corrida ou sessão anterior), o `updateDoc` já em voo pode gravar no Firestore a URL removida.
- **Impacto:** Quebra da ordenação `begin -> Firestore write -> commit` e risco de referência quebrada no Firestore em caso de corrida.
- **Correção recomendada:** Converter `updatePromises` em array de thunks (`() => updateDoc(...)`) executados apenas após `await beginBadgePersistenceByUrl(...)`.

### D40-N2 — ALTO (Introduzido na D39)
- **Arquivo / Localização:** `functions/src/cloudinaryUpload.ts` (linhas 1679–1724) vs. `docs/SECURITY_REMEDIATION_D39.md` (seção 3.1).
- **Evidência:** Se `receiptStore.createPending` falhar após `fetcher` concluir `/image/upload`, nenhum comando de compensação (`/image/destroy`) é executado (`d40-probe.mjs` confirmou `compensatedOnCloudinary: false`).
- **Cenário:** Indisponibilidade transitória ou erro de escrita em `_uploadReceipts` logo após o upload para Cloudinary.
- **Impacto:** Ativo órfão definitivo na conta Cloudinary sem registro em `_uploadReceipts`, impossibilitando compensação futura via `cleanupFailedBadgeUpload`, além de contradizer a documentação D39.
- **Correção recomendada:** Executar chamada best-effort assinada ao endpoint `image/destroy` para `validated.publicId` caso `createPending` falhe antes de propagar `unavailable`.

### D40-N3 — MODERADO (Introduzido na D39)
- **Arquivo / Localização:** `functions/src/cloudinaryUpload.ts` (linhas 990–1060).
- **Evidência:** `commitPersistence` aceita omissão de `persistenceToken` (`if (persistenceToken && cur.persistenceToken && ...)`), confirmando um recibo travado por outro token (`d40-probe.mjs`: `commitWithoutTokenState: "confirmed"`). Além disso, `beginPersistence` permite sobrescrever um `persistenceToken` enquanto `cur.state === "persisting"`.
- **Cenário:** Chamadas concorrentes do mesmo UID no mesmo `publicId` ou chamada `commit` malformada/sem token.
- **Impacto:** Enfraquece a exclusividade de lock por token dentro do mesmo UID; não permite escalação entre usuários distintos.
- **Correção recomendada:** Exigir `persistenceToken` não vazio em `phase: "commit"`, validar correspondência estrita com `cur.persistenceToken` e rejeitar `beginPersistence` enquanto houver `persisting` ativo dentro do TTL de 45s.

### D40-N4 — MODERADO (Preexistente ampliado na D39)
- **Arquivo / Localização:** `scripts/release-preflight.mjs` (linhas 273–320 e 505–520).
- **Evidência:** Verificação de staleness ignora `sharedClubCatalog.ts`, `footballDataCatalog.ts` e `deleteCareer.ts` (`d40-probe.mjs`: `preflightStaleOtherSrc.status === "pass"` mesmo com `sharedClubCatalog.ts` mais novo que `lib/`). Além disso, aceita fallback silencioso de `functions/.env` sem `.env.<projectId>` nem validação contra `.firebaserc`.
- **Cenário:** Alteração em `sharedClubCatalog.ts` sem rebuild antes do preflight, ou presença de `functions/.env` genérico mascarando ausência de `.env.<projectId>`.
- **Impacto:** Falso negativo na detecção de artefato `functions/lib/` desatualizado em parte das Cloud Functions.
- **Correção recomendada:** Verificar todos os arquivos `.ts` em `functions/src/` contra `functions/lib/` e exigir estritamente `functions/.env.<projectId>` (rejeitando ambiguidades com `functions/.env`) no modo `production`.

### D40-N5 — BAIXO (Introduzido na D39)
- **Arquivo / Localização:** `functions/src/cloudinaryUpload.ts` (linhas 86, 650–675 e 1100–1108).
- **Evidência:** Lock `persisting` de `45s` não possui mecanismo de renovação se `withFirestoreRetry` exceder 45s; adicionalmente, PNG truecolor > 5 MiB após `compressionLevel: 9` aciona `palette: true` (reduzindo profundidade de cor para <= 256 cores), podendo causar perda visual silenciosa próxima ao teto de 5 MiB.
- **Cenário:** Upload em rede móvel degradada com retries acima de 45s ou envio de PNG truecolor fotográfico ~5 MiB.
- **Impacto:** Risco residual reduzido de divergência externa pós-TTL e quantização de paleta em PNG grande.
- **Correção recomendada:** Avaliar renovação de lock em retries prolongados e definir explicitamente se PNG > 5 MiB pós-`compressionLevel: 9` deve usar quantização ou rejeitar diretamente.

### D40-N6 — INFORMATIVO (Preexistente / D39)
- **Arquivo / Localização:** `functions/src/cloudinaryUpload.ts` (linhas 414–418) e `src/common/services/CloudinaryService/index.ts`.
- **Evidência:** A finalidade `clubBadge` não possui consumidor ativo na interface; em PNG, o chunk `eXIf` não é inspecionado pelo parser prévio textual (sendo removido pelo reencode do `sharp`).
- **Impacto:** Sem risco explorável imediato; recomendação defensiva de incluir `eXIf` na inspeção de metadados PNG e manter cobertura de propósito coerente.

---

## 12. Bloqueadores de Produção (Externos ao Repositório)

Confirmados por `npm run release:preflight -- --mode=production`:
1. `firestore-rules-production`: `firestore.rules` reais do Console Firebase ainda não exportadas/auditadas/versionadas (`_uploadReceipts` e `_rateLimits` devem permanecer bloqueados a clientes em produção).
2. `prod-frontend-env`: variáveis `VITE_FIREBASE_*` e `VITE_FIREBASE_APPCHECK_SITE_KEY` (reCAPTCHA v3) ausentes.
3. `prod-functions-env-file`, `prod-shared-catalog-uid`, `prod-cloudinary-backend` e `prod-appcheck-enforcement`: `functions/.env.<projectId>` com `SHARED_CATALOG_UID`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` e `ENABLE_APP_CHECK_ENFORCEMENT="true"` ausente.
4. `prod-secret-manager`: secrets `FOOTBALL_DATA_API_TOKEN` e `CLOUDINARY_API_SECRET` pendentes no Google Cloud Secret Manager.
5. `prod-cloudinary-frontend`: `VITE_CLOUDINARY_CLOUD_NAME` ausente.
6. `dist-no-secret-leak`: build `dist/assets` atual contém configuração de Emulator/demo (`connectFirestoreEmulator`).

---

## 13. Conclusão

**Veredicto:** **NÃO APROVADO PARA PRODUÇÃO.**

Apesar dos avanços substantivos da Fase D39 nos validadores estruturais de imagem (`D38-N2`), no teto final de 5 MiB (`D38-N4`) e na varredura dos cinco caminhos do Firestore, a auditoria independente identificou **dois achados de severidade ALTA** (`D40-N1` em `EditTeamsService` e `D40-N2` na ausência de compensação quando `createPending` falha em `uploadBadgeImage`), **dois achados MODERADOS** (`D40-N3` no token opcional de `commitPersistence`/sobrescrita em `begin` e `D40-N4` na cobertura parcial de staleness do `release-preflight`), além dos **9 bloqueadores externos de infraestrutura/segredos/regras** reportados pelo preflight de produção. Recomenda-se endereçar `D40-N1` a `D40-N4` em uma fase corretiva D41 antes de avançar para o deploy.
