# Auditoria Independente de Segurança da Implementação D33 — Fase D34

**Branch / HEAD:** `main` @ `d0614fc`  
**Modo de execução:** Auditoria exclusivamente READ-ONLY das correções D33 (código, validadores, Cloud Functions, scripts, testes e documentação), seguida apenas pela criação deste relatório.

---

## 1. Resumo Executivo

A implementação D33 trouxe avanços concretos e comprovados em relação à D32: eliminou a dependência de `upload_preset` unsigned no cliente via assinatura SHA-1 gerada em Cloud Function autenticada (`createCloudinaryUploadSignature`), fechou o bypass de sanitização no fallback `season.table` em `sharedClubCatalog.ts`, centralizou a checagem fail-closed de `VITE_SPECIAL_USER_ID` em `specialUser.ts` e endureceu `verify-firestore-rules.mjs` e `release-preflight.mjs`.

Entretanto, **o upload Cloudinary no modelo atual em 2 etapas NÃO garante o limite real de 5 MB no servidor ou no Cloudinary** contra um usuário autenticado realizando chamada direta fora do navegador: `fileSizeBytes` é apenas autodeclarado no JSON enviado pelo cliente à Cloud Function, e a API REST da Cloudinary (nem a assinatura SHA-1 gerada) impõe `max_file_size`. Além disso, persistem brechas operacionais/externas (ausência de `firestore.rules` reais, `enforceAppCheck: true` desativado nas 4 callables, throttling apenas por instância em memória, janela real de 1 hora no Cloudinary vs `expiresAt` de 300s checado apenas no cliente, e ausência de validação de propriedade/domínio pós-upload).

**Parecer Final:** **NÃO APROVADO** para deploy imediato em produção (ou, quanto à etapa isolada de código local sem credenciais/regras externas, bloqueado para produção até fechamento das brechas **ALTAS** e bloqueadores externos descritos abaixo).

---

## 2. Escopo e Metodologia

- **Arquivos inspecionados integralmente:** `functions/src/cloudinaryUpload.ts`, `functions/src/index.ts`, `functions/src/sharedClubCatalog.ts`, `src/common/services/CloudinaryService/index.ts`, `src/common/validators/authAndMediaValidators.ts`, `src/common/services/Auth/specialUser.ts`, `src/common/services/ServiceClubBadges/index.ts`, `src/pages/CareersPage/index.tsx`, `src/layout/SectionView/features/ClubTabs/AllMatchesTab/views/AddMatches/hooks/useMatchActions/index.ts`, `src/ui/modals/AddBadgeClub/hooks/useAddBadge/index.ts`, `src/ui/modals/AddBadgeClub/services/CareerBadgeService/index.ts`, `src/ui/modals/EditCareerModal/hooks/useCareerModalActions/index.ts`, `src/ui/modals/EditTeams/services/EditTeamsService/index.ts`, `src/common/services/Firebase/index.ts`, `src/components/ErrorBoundary/index.tsx`, `src/common/services/GlobalErrorHandler/index.ts`, `scripts/verify-firestore-rules.mjs`, `scripts/release-preflight.mjs`, `tests/integration/run-emulators.mjs`, `tests/integration/cloudinary-upload.test.ts`, `src/test/securityRemediationD33.test.ts`, `src/test/cloudinaryServiceD33.test.tsx`, `docs/SECURITY_REMEDIATION_D33.md` e `docs/CLOUD_FUNCTIONS.md`.
- **Verificação externa de contrato:** consulta à documentação oficial da Cloudinary para Upload API assinada (`timestamp` com validade de 1 hora, inclusão de `allowed_formats`, ausência de `max_file_size` na Upload API e em upload presets).
- **Testes executados:** verificações estáticas, builds, testes unitários direcionados de segurança, teste real no Firebase Functions Emulator (`cloudinary-upload.test.ts`) e sondagens adversariais em memória sobre `functions/lib/cloudinaryUpload.js` e `scripts/verify-firestore-rules.mjs`.

---

## 3. Auditoria Técnica do Cloudinary

### 3.1. Limite Real de 5 MB
- **Comportamento observado:** `handleCreateCloudinaryUploadSignatureRequest` (`functions/src/cloudinaryUpload.ts:183-195`) valida `fileSizeBytes` extraído diretamente do JSON enviado pelo cliente (`payload.fileSizeBytes`). O objeto `signedParams` (`functions/src/cloudinaryUpload.ts:252-259`) contém somente `allowed_formats`, `folder`, `overwrite`, `public_id`, `timestamp` e `unique_filename`.
- **Realidade técnica:**
  1. `fileSizeBytes` é informado pelo cliente e tratado como fonte de confiança na emissão da assinatura.
  2. Um usuário autenticado pode solicitar assinatura declarando `fileSizeBytes: 1024` e receber assinatura SHA-1 válida.
  3. Segundo documentação oficial da Cloudinary, nem a Upload API (`/v1_1/<cloud>/image/upload`) nem os upload presets suportam parâmetro `max_file_size` server-side: o limite aplicado pela Cloudinary é apenas o teto global do plano da conta (tipicamente 10 MB para imagens no plano gratuito ou superior em planos pagos).
  4. **Conclusão:** A proteção efetiva de 5 MB é **apenas frontend + cooperativa na pré-emissão**, **NÃO** existe barreira server-side real impedindo upload entre 5 MB e o limite global da conta Cloudinary via chamada direta usando uma assinatura válida.

### 3.2. Assinatura e Parâmetros
- **Comportamento observado:**
  - `signCloudinaryParams` (`functions/src/cloudinaryUpload.ts:81-102`) ordena e assina com SHA-1 todos os parâmetros incluídos em `signedParams` concatenados ao `CLOUDINARY_API_SECRET`. Qualquer adulteração de `folder`, `public_id`, `overwrite`, `allowed_formats`, `unique_filename` ou `timestamp` invalida a assinatura.
  - `allowed_formats: "png,jpg,jpeg,webp"`, `overwrite: "false"` e `folder: "cmt/users/<uid>/badges"` são aceitos pela Upload API assinada da Cloudinary quando enviados exatamente como assinados. (`unique_filename: "true"` é redundante quando `public_id` UUID já é fornecido sem `use_filename`, mas inofensivo e protegido por `overwrite: "false"`.)
  - **Divergência de validade:** `cloudinaryUpload.ts:245` define `expiresAt = timestamp + 300` (5 min), verificado somente em `CloudinaryService/index.ts:62` (navegador). No servidor da Cloudinary, a validade do `timestamp` assinado é de **3.600 segundos (1 hora)**; ou seja, antes do primeiro upload bem-sucedido que consuma o `public_id`, a assinatura permanece válida no provedor por 1 hora. Como `overwrite: "false"` e `public_id` é único por emissão, um segundo upload com a mesma assinatura colidindo no mesmo `public_id` falha na Cloudinary, impedindo sobrescrita após o uso.

### 3.3. Autenticação, Autorização e Abuso
- `context.auth?.uid` (`cloudinaryUpload.ts:138-144`) impede chamadas anônimas (`unauthenticated`), e `folder` deriva exclusivamente desse `uid` autenticado, impedindo gravação na pasta de outro UID.
- **Brechas observadas:**
  1. **Ausência de `enforceAppCheck: true`** (`functions/src/index.ts:64-79`) e cadastro aberto de usuários em `Login` permitem que qualquer conta criada envie requisições diretas ao callable.
  2. **`purpose` não restringe escopo nem destino** (`cloudinaryUpload.ts:171-181`, `254`): `clubBadge`, `careerBadge` e `teamBadge` geram exatamente o mesmo `folder` (`cmt/users/<uid>/badges`), permitindo reutilizar uma assinatura emitida para um propósito em outro fluxo do mesmo UID.
  3. **Rate limiting contornável em escala** (`cloudinaryUpload.ts:30-50`, `functions/src/index.ts:68`): `PER_INSTANCE_RATE_BUCKETS` reside na memória local de cada instância Gen1 (`maxInstances: 10`), permitindo até ~200 assinaturas/min em paralelo entre instâncias frias ou após reinicialização, sem limite diário/total persistido por usuário.
  4. **Ausência de validação pós-upload:** `CareerBadgeService`, `EditCareerModal` e `EditTeamsService` gravam no Firestore a URL retornada sem verificação server-side de que a URL pertence ao `cloudName` e à pasta `cmt/users/<uid>/badges`.

### 3.4. Integridade do Conteúdo
- `validateImageFileContent` (`src/common/validators/authAndMediaValidators.ts:227-256`) checa magic bytes apenas no navegador; como o backend recebe somente JSON e não os bytes da imagem, chamadas diretas ao callable + Cloudinary contornam `MIME`/`fileExtension`/magic bytes declarados.
- **Mitigação efetiva no provedor para SVG/executáveis:** o endpoint `/image/upload` combinado a `allowed_formats: "png,jpg,jpeg,webp"` assinado rejeita formatos fora dessa lista (como `svg`, `html`, `raw`, `pdf`) nos servidores Cloudinary. Contudo, o envio efetivo contra o servidor real da Cloudinary não pôde ser testado nesta fase por ausência de credenciais reais de produção (**NÃO VERIFICADO contra endpoint real Cloudinary**).

### 3.5. Compatibilidade
- Todos os consumidores mapeados ([useAddBadge/index.ts:53](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/ui/modals/AddBadgeClub/hooks/useAddBadge/index.ts#L53), [useCareerModalActions/index.ts:190](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/ui/modals/EditCareerModal/hooks/useCareerModalActions/index.ts#L190), [EditTeamsService/index.ts:47](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/ui/modals/EditTeams/services/EditTeamsService/index.ts#L47)) preservam a interface `CloudinaryService.uploadImage(file)` e continuam salvando `secure_url` HTTPS idêntica em estrutura ao histórico do Firestore. URLs históricas e caches não são quebrados; substituição/exclusão continuam preservando URLs antigas sem apagar assets remotos na Cloudinary.

---

## 4. Resultados dos Testes Adversariais

Executados contra o módulo compilado `functions/lib/cloudinaryUpload.js`, `scripts/verify-firestore-rules.mjs` e o Firebase Functions Emulator real (sem alterar arquivos do repositório):

| Cenário Adversarial | Resultado Observado | Veredito |
| :--- | :--- | :--- |
| Solicitar assinatura declarando `1 KB` e checar restrição assinada de tamanho | `hasMaxFileSizeInSignedParams: false`; assinatura gerada com sucesso | **VULNERÁVEL (ALTO)** — backend aceita declaração do cliente; Cloudinary API não impõe 5 MB na assinatura |
| Envio HTTP real de arquivo > 5 MB ou SVG diretamente ao servidor externo Cloudinary | Não executado contra endpoint real Cloudinary por ausência de conta/segredo de produção | **NÃO VERIFICADO** *(documentação Cloudinary confirma rejeição de `allowed_formats` e ausência de `max_file_size`)* |
| Adulterar `overwrite: "true"`, `folder`, `allowed_formats: "svg,png"` ou `timestamp` após emissão | `verifyCloudinarySignature(...) === false` para todos | **PROTEGIDO / RESOLVIDO** |
| Enviar `folder`, `public_id` ou `overwrite` no payload para a callable | Rejeitado com `invalid-argument` no backend e no Emulator real | **PROTEGIDO / RESOLVIDO** |
| Reutilizar assinatura com `purpose` trocado (`clubBadge` vs `careerBadge`) | Ambos produzem exatamente o mesmo `folder: cmt/users/<uid>/badges` | **MODERADO** — `purpose` não diferencia escopo nem destino |
| Explorar rate limit por instância (21ª chamada vs nova instância / reset) | Instância 1 bloqueia 21ª com `resource-exhausted`; instância 2 emite imediatamente | **MODERADO** — contorno em múltiplas instâncias (`maxInstances: 10`) |
| Enviar `image/svg+xml` ou PNG com extensão `jpg` ao callable | Rejeitado com `invalid-argument` | **PROTEGIDO / RESOLVIDO** (metadados / cliente; bypass de bytes reais depende de `allowed_formats` Cloudinary) |
| Chamar `createCloudinaryUploadSignature` sem autenticação no Emulator real | Rejeitado com `functions/unauthenticated` | **PROTEGIDO / RESOLVIDO** |
| Submeter `firestore.rules` sem bloco `match /databases/{database}/documents` ao parser estático | `auditFirestoreRulesContent` retorna `valid: true` estaticamente (capturado apenas em `--emulator`) | **BAIXO / MODERADO** — lacuna estrutural na validação estática |

---

## 5. Auditoria dos Demais Achados D33

1. **`sharedClubCatalog.ts`:** `sanitizeSafeBadgeUrl` (`functions/src/sharedClubCatalog.ts:27-57`) rejeita `javascript:`, `data:`, `vbscript:`, caracteres de controle, `//`, credenciais e esquemas mascarados em `teamBadge`, `season.teams` e `season.table` fallback (`L165-177`). **RESOLVIDO.** *(Nota menor: `http://` em texto claro ainda é permitido por compatibilidade legada.)*
2. **`verify-firestore-rules.mjs`:** parser estrutural com remoção de comentários/BOM e rastreamento de `{uid}` e curingas funciona para regras estritas simples e falha fechado (`conclusive: false`) em `if false;` e helpers customizados; `runRulesVerifyCli` eliminou `process.exit` de dentro de `try/finally`. **Brecha encontrada:** não exige explicitamente que o bloco raiz seja `match /databases/{database}/documents` (`ADV_7_RULES_WITHOUT_DATABASES_ROOT_PASSES_STATIC: true`), nem parseia precedência complexa se houver múltiplas expressões booleanas válidas combinadas por `&&`.
3. **`release-preflight.mjs`:** `dist/assets` agora é obrigatório em `production`, captura strings `demo-career-tracker-integration` / `http://127.0.0.1:9098`, valida backend Cloudinary e proíbe `VITE_CLOUDINARY_UPLOAD_PRESET` em produção; tree-shaking em `Firebase/index.ts:62-64` evita falsos positivos na compilação limpa. **Brechas encontradas:** `forbiddenEmulatorTokens` (`L452-463`) não inclui padrões genéricos `"127.0.0.1:8089"`, `"127.0.0.1:5002"` ou projetos `"demo-*"` distintos, e `prod-cloudinary-frontend` aprova mesmo se `VITE_CLOUDINARY_CLOUD_NAME` estiver ausente.
4. **`specialUser.ts`:** `isSpecialUserUid` e `getNormalizedSpecialUserId` (`src/common/services/Auth/specialUser.ts`) normalizam `.trim()` e falham fechado; aplicados em todos os consumidores sem pontos legados remanescentes. **RESOLVIDO.**
5. **App Check:** inicialização no cliente (`Firebase/index.ts:32-59`) emite aviso explícito em build de produção sem `VITE_FIREBASE_APPCHECK_SITE_KEY`, mas **as 4 callables em `functions/src/index.ts` permanecem sem `enforceAppCheck: true`** (pendente de setup externo no Firebase Console).
6. **`ErrorBoundary` e `GlobalErrorHandler`:** `ErrorBoundary.tsx:28-34` não imprime mais `error.message` bruto e `GlobalErrorHandler.ts:30-75` expõe `setGlobalErrorReporter`. **Lacuna encontrada:** `ErrorBoundary.componentDidCatch` não encaminha os erros capturados ao `observabilityReporter` de `GlobalErrorHandler`.
7. **`run-emulators.mjs`:** variáveis sintéticas (`SHARED_CATALOG_UID`, `CLOUDINARY_*`) ficam estritamente escopadas ao processo Emulator protegido por `assertSafeEnvironment()` e `network-guard.cjs`, sem regressão ou vazamento para produção.

---

## 6. Matriz de Vulnerabilidades por Severidade

| ID | Severidade | Arquivo e Linhas | Achado | Cenário / Impacto | Correção Recomendada (Código / Externa) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **F-01** | **CRÍTICO** *(Bloqueador)* | `firebase.json` | Ausência das `firestore.rules` reais de produção | Sem regras versionadas e testadas, não há garantia sobre isolamento real no ambiente publicado | **Externa:** exportar regras reais do Firebase Console (`career-mode-tracker-30015`), declarar em `firebase.json` e validar com `rules:verify --emulator` |
| **F-02** | **ALTO** | `functions/src/cloudinaryUpload.ts:183-195,252-259`; `src/common/services/CloudinaryService/index.ts` | **Limite real de 5 MB não é imposto server-side** (apenas autodeclarado no JSON da assinatura; Cloudinary API não aceita `max_file_size`) | Atacante autenticado pede assinatura declarando `1 KB` e envia arquivo de até o teto global da conta Cloudinary direto para a API externa | **Código:** migrar upload para proxy em Cloud Function autenticada (validando buffer/magic bytes <= 5 MB no servidor) ou aceitar/limitar teto no plano Cloudinary |
| **F-03** | **ALTO** | `functions/src/index.ts:13-79` | **Ausência de `enforceAppCheck: true`** nas 4 callables | Clientes/bots fora do app oficial com conta autenticada podem chamar as 4 callables diretamente | **Externa + Código:** provisionar `VITE_FIREBASE_APPCHECK_SITE_KEY` + reCAPTCHA v3 no Firebase Console e ativar `enforceAppCheck: true` nas 4 funções |
| **F-04** | **ALTO** *(Bloqueador)* | Ambiente de deploy / Secret Manager | Segredos e variáveis externas pendentes (`FOOTBALL_DATA_API_TOKEN`, `CLOUDINARY_API_SECRET`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `SHARED_CATALOG_UID`, `VITE_FIREBASE_*`, `VITE_FIREBASE_APPCHECK_SITE_KEY`) | Deploy sem essas configurações falha preflight ou inviabiliza serviços em produção | **Externa:** configurar Secret Manager, `functions/.env.<projectId>` e env vars do hosting |
| **F-05** | **MODERADO** | `functions/src/cloudinaryUpload.ts:30-50,244-245` | Rate limiting apenas por instância (`maxInstances: 10`) e janela real de 1h na Cloudinary vs `expiresAt` 300s apenas no cliente | Envio paralelo em múltiplas instâncias multiplica o limite por ~10x; assinatura antes do 1º uso vale 1h na Cloudinary | **Código:** se migrar para proxy ou controlar cota crítica, persistir contador por UID no Firestore/App Check e usar timestamp curto |
| **F-06** | **MODERADO** | `functions/src/cloudinaryUpload.ts:171-181,254`; `CareerBadgeService`, `EditTeamsService` | `purpose` não diferencia escopo e URLs persistidas no Firestore não têm verificação de origem Cloudinary | Usuário grava URLs de terceiros ou usa assinatura de `clubBadge` em outro fluxo próprio | **Código:** diferenciar pasta/subpasta por `purpose` e validar prefixo/domínio nas regras/serviços de persistência |
| **F-07** | **MODERADO** | `functions/src/cloudinaryUpload.ts:200-220`; `CloudinaryService` | Sem envio do binário ao servidor, MIME/extensão coerente com outro formato da allowlist não tem inspeção de magic bytes no backend | Chamada direta envia PNG/JPEG com metadados declarados trocados dentro dos 3 formatos permitidos (ainda filtrados como imagem pela Cloudinary) | **Externa + Código:** testar comportamento real na Cloudinary (proxy server-side elimina totalmente) |
| **F-08** | **BAIXO** | `scripts/verify-firestore-rules.mjs:147-154` | Parser estático não exige explicitamente bloco raiz `match /databases/{database}/documents` | Regra sintaticamente inválida na raiz pode passar na análise estática (embora falhe no Emulator `--emulator`) | **Código:** exigir `/databases/{database}/documents` na pilha `matchPaths` |
| **F-09** | **BAIXO** | `scripts/release-preflight.mjs:452-463` | `forbiddenEmulatorTokens` não cobre explicitamente `"127.0.0.1:8089"` / `"127.0.0.1:5002"` genéricos | Eventual configuração manual alternativa de porta em código futuro escaparia do regex fixo | **Código:** ampliar padrões no scanner do bundle |
| **F-10** | **BAIXO** | `src/components/ErrorBoundary/index.tsx:28-34`; `GlobalErrorHandler` | `ErrorBoundary` não reporta erros React ao `setGlobalErrorReporter` | Integração futura de telemetria em `GlobalErrorHandler` não capturará crashes de renderização React | **Código:** criar helper compartilhado para `reportObservabilityError` |
| **F-11** | **NÃO VERIFICADO** | Integração real externa | Comportamento real da API HTTP da Cloudinary em produção (`allowed_formats`, erros HTTP, presets legados no painel) e regras Firestore reais do Firebase Console | Sem credenciais reais e acesso ao painel externo nesta auditoria | **Externa:** executar verificação em staging/produção real com conta autorizada |

*(Itens classificados como **RESOLVIDOS**: `sharedClubCatalog.ts` sanitização completa de badges; `specialUser.ts` normalização e fail-closed de `VITE_SPECIAL_USER_ID`; remoção de `upload_preset` unsigned do código frontend e assinatura SHA-1 criptograficamente validada para `folder`, `public_id`, `overwrite: "false"` e `allowed_formats`; limpeza de temporários em `verify-firestore-rules.mjs`; obrigatoriedade de `dist/assets` no preflight.)*

---

## 7. Regressões Encontradas

Nenhuma regressão funcional ou quebra de compatibilidade foi encontrada nas suítes executadas ou nos contratos de consumidores (`AddBadgeClub`, `EditCareerModal`, `EditTeams`).

---

## 8. Bloqueadores Externos

1. Exportação, versionamento em `firebase.json` e validação no Emulator das `firestore.rules` reais do projeto `career-mode-tracker-30015`.
2. Provisionamento de `FOOTBALL_DATA_API_TOKEN` e `CLOUDINARY_API_SECRET` no Secret Manager.
3. Definição de `SHARED_CATALOG_UID`, `CLOUDINARY_CLOUD_NAME` e `CLOUDINARY_API_KEY` em produção (`functions/.env.<projectId>`).
4. Provisionamento de `VITE_FIREBASE_*`, `VITE_FIREBASE_APPCHECK_SITE_KEY` (reCAPTCHA v3 no Firebase Console) + ativação de `enforceAppCheck: true` nas 4 callables.
5. Desativação/limpeza de eventuais presets unsigned legados diretamente no painel Cloudinary.

---

## 9. Validações Executadas na D34

- `git branch --show-current`: `main`
- `git rev-parse --short HEAD`: `d0614fc`
- `git status --short`: `218` entradas preservadas antes da criação deste documento (`219` após criar apenas `docs/INDEPENDENT_SECURITY_AUDIT_D34.md`)
- `npm run typecheck`: aprovado (`0`)
- `npm run typecheck:tests`: aprovado (`0`)
- `npm run lint`: aprovado (`0` erros, `8` warnings preexistentes)
- `npm run build`: aprovado (`0`)
- `npm --prefix functions run build`: aprovado (`0`)
- Testes direcionados de segurança (`7` arquivos: `securityRemediationD33.test.ts`, `cloudinaryServiceD33.test.tsx`, `productionSecurityClosureD31.test.tsx`, `productionSecurityScriptsD31.test.ts`, `releaseEngineeringD27.test.ts`, `frontendSecurityD17.test.tsx`, `sharedClubCatalogFunction.test.ts`): **`7/7` arquivos, `36/36` testes aprovados**
- `node tests/integration/run-emulators.mjs tests/integration/cloudinary-upload.test.ts`: **`1/1` arquivo, `3/3` testes aprovados** no Firebase Emulator real
- Sondagens adversariais em memória contra `functions/lib/cloudinaryUpload.js` e `scripts/verify-firestore-rules.mjs`: executadas com evidências registradas na seção 4.

*(Nota: as suítes completas `npm run test:run`, `test:integration` completo, `test:e2e` e `npm ci` não foram reexecutadas integralmente nesta auditoria pois nenhum arquivo de código ou dependência foi modificado desde o término da D33, onde já haviam passado.)*

---

## 10. Parecer Final e Recomendações Priorizadas

- **Parecer Final:** **NÃO APROVADO** para publicação em produção.
- **Recomendações para a próxima fase (D35):**
  1. **Decidir e implementar proteção efetiva de 5 MB no Cloudinary (P0):** como `fileSizeBytes` assinado é contornável em chamadas diretas à Cloudinary, migrar o upload para **proxy autenticado via Cloud Function** (validando `0 < buffer.length <= 5 MB` e magic bytes reais no Node antes de assinar e enviar à Cloudinary) ou aceitar formalmente o limite da conta Cloudinary com App Check obrigatório e cotas.
  2. **Fechar pendências internas residuais (P1):** exigir `match /databases/{database}/documents` em `verify-firestore-rules.mjs`, ampliar tokens em `release-preflight.mjs`, diferenciar pastas por `purpose` / validar URL de destino e conectar `ErrorBoundary` ao `observabilityReporter` de `GlobalErrorHandler`.
  3. **Executar integração externa final (P0 antes do deploy):** exportar `firestore.rules` reais, configurar Secret Manager, configurar App Check no Console + habilitar `enforceAppCheck: true` nas 4 callables e validar com `release:preflight -- --mode=production`.
