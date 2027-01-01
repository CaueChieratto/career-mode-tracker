# Remediação de Segurança e Endurecimento da Aplicação — Fase D25

**Projeto:** Career Mode Tracker  
**Branch / HEAD de referência:** `main` @ `d0614fc`  
**Status de liberação em produção:** **NÃO LIBERADO PARA PRODUÇÃO (bloqueado por pendências externas obrigatórias: `firestore.rules` reais, secrets/parâmetros de produção, ativação/enforcement do App Check, ambiente Java >= 21 para zerar `uuid` e execução remota do CI)**

---

## 1. Achados da D24 Reavaliados (Matriz de Situação)

| Achado / Tema da D24 | Situação na D25 | Observação Técnica |
| --- | --- | --- |
| Proteção de rotas privadas, eliminação de `isLoggedIn`, limpeza em logout e troca de UID (`Frente A`) | **Corrigido** (já consolidado na D17/D23; ampliado na D25) | Adicionado tratamento de códigos Auth modernos (`auth/invalid-credential`, `auth/too-many-requests`, `auth/user-disabled`, `auth/network-request-failed`) em `Login` e novos testes de troca automática de conta e expiração de sessão em `AuthProvider` |
| Validação de upload Cloudinary e entradas das Cloud Functions (`Frente B`) | **Corrigido** | `CloudinaryService` + `validateImageFile` endurecido contra `size` não finito (`NaN`/negativo); `deleteCareerRecursive` rejeita payloads array e caracteres de controle ASCII; `sharedClubCatalog` e `footballDataCatalog` sanitizam URLs/esquemas de `badge`/`crest` |
| ErrorBoundary, handlers globais e recuperação sem reload (`Frente C`) | **Corrigido** | Adicionado `<ErrorBoundary areaName="route">` ao redor do `Suspense` de todas as rotas lazy em `src/App.tsx`, permitindo recuperação isolada por rota via `"Tentar novamente"` |
| Isolamento por UID no Firestore e autorizações nas callables (`Frente D`) | **Parcialmente corrigido** | Autorização nas callables (`deleteCareerRecursive`, `getFootballDataTeamsCatalog`, `getSharedClubCatalog`) confirmada e testada com novos casos negativos; versão real de `firestore.rules` permanece **pendente de exportação do Firebase Console** |
| App Check opt-in no frontend sem enforcement prematuro (`Frente E`) | **Parcialmente corrigido** | Lógica extraída em `shouldInitializeAppCheck` (`emulatorGuard.ts`) e testada unitariamente; ativação e enforcement dependem do **Firebase Console e de `VITE_FIREBASE_APPCHECK_SITE_KEY`** |
| Acessibilidade de elementos clicáveis, SVGs, `alt` e modais (`Frente F`) | **Corrigido** | Convertidos gatilhos de ícone `div`/`span` em `<button type="button">` com `aria-label`; adicionados `role="button"`, `tabIndex={0}` e `Enter`/`Space` em cards clicáveis; adicionados `alt` em imagens de escudos/ligas e `role="dialog"` + `Escape` em `FeedItemModal` |
| CI estrito e vulnerabilidades moderadas `uuid <11.1.1` em `functions/` (`Frente G`) | **Pendente** | `.github/workflows/ci.yml` preservado sem supressões artificiais; `9` vulnerabilidades moderadas em `uuid <11.1.1` permanecem aguardando ambiente com **Java >= 21** para upgrade conjunto `firebase-tools@^15.40.0` + `firebase-admin@^14.7.0` + `firebase-functions@^7.4.1` |

---

## 2. Correções Realizadas e Arquivos Afetados

### Frente A — Autenticação e Tratamento de Erros
- **`src/ui/Login/index.tsx`:** Adicionado tratamento explícito e seguro para `auth/invalid-credential`, `auth/too-many-requests`, `auth/user-disabled` e `auth/network-request-failed` em `handleAuthError`, sem vazar detalhes internos.

### Frente B — Uploads e Validação de Backend
- **`src/common/validators/authAndMediaValidators.ts`:** Proteção `!Number.isFinite(file.size) || file.size <= 0` em `validateImageFile` (em adição à allowlist de MIME `image/png`, `image/jpeg`, `image/webp`, coerência de extensão, teto de 5 MB e verificação binária de *magic bytes* já presentes em `CloudinaryService`).
- **`functions/src/deleteCareer.ts`:** Rejeição explícita de payloads em array (`Array.isArray(options.data)`) e caracteres de controle ASCII (`0x00–0x1F`, `0x7F`) em `careerId` com `HttpsError("invalid-argument", ...)`.
- **`functions/src/sharedClubCatalog.ts`:** Adicionada função `sanitizeSafeBadgeUrl` para bloquear esquemas perigosos (`javascript:`, `data:text/html`, `data:image/svg+xml`, protocol-relative `//`) preservando URLs `http(s)://`, caminhos relativos legítimos e `data:image/(png|jpeg|jpg|webp);base64,...`.
- **`functions/src/footballDataCatalog.ts`:** Validação estrita de protocolo `https://` / `http://` para `crest` em `normalizeTeamList` (retornando `null` caso inválido).

### Frente C — Resiliência na Árvore de Rotas
- **`src/App.tsx`:** `withSuspense` e a rota `/CareersPage` passaram a envolver `<Suspense fallback={<Load />}>` dentro de `<ErrorBoundary areaName="route">`, permitindo recuperação isolada sem recarregar a página ou derrubar o `AuthProvider`.

### Frente E — App Check Opt-In Testável
- **`src/common/services/Firebase/emulatorGuard.ts` e `src/common/services/Firebase/index.ts`:** Extraído e conectado o helper puro `shouldInitializeAppCheck(envFlag, siteKey, customHostname)`, garantindo ativação apenas em browser não-Emulator com `VITE_FIREBASE_APPCHECK_SITE_KEY` configurada.

### Frente F — Acessibilidade e Interação (Sem Alteração Visual)
- **`src/layout/SectionView/features/ClubTabs/AllMatchesTab/components/MatchCard/components/MatchHeader/index.tsx` e `.module.css`:** Ações `.copy` e `.edit` convertidas de `<div>` para `<button type="button">` com `aria-label` e `title`; adicionado `alt={leagueName}` na logo da liga.
- **`src/layout/SectionView/features/ClubTabs/GeneralTab/components/MatchStatsCard/index.tsx` e `.module.css`:** Gatilho `.icon` convertido de `<span>` para `<button type="button">` com `aria-label="Copiar estatísticas da equipe"`.
- **`src/layout/SectionView/features/ClubTabs/BestPlayersTab/components/StatCard/index.tsx` e `.module.css`:** Gatilho `.copy` convertido de `<span>` para `<button type="button">` com `aria-label`.
- **`src/layout/SectionView/features/PlayerTabs/components/SeasonRow.tsx` e `PlayerTabs.module.css`:** Gatilho `.copy` convertido de `<div>` para `<button type="button">` com `aria-label`.
- **`src/pages/Academy/layouts/AcademyContent/components/Player/components/PlayerPerformance/components/StatCard/index.tsx`:** Adicionados `role="button"`, `tabIndex={0}`, `aria-pressed`, `aria-label` e suporte a `Enter`/`Space` quando `onClick` é fornecido.
- **`src/layout/SectionView/features/ClubTabs/FinanceTab/components/TransfersCardSummary/components/TransferInfo/index.tsx`:** Adicionados `role="button"`, `tabIndex={0}`, `aria-label` e suporte a `Enter`/`Space`.
- **`src/pages/Academy/layouts/AcademyContent/components/EntityActionLink/index.tsx`:** Adicionados `role="button"`, `tabIndex={0}` e suporte a `Enter`/`Space` nos cards de ação e retorno.
- **`src/layout/SectionView/features/ClubTabs/AllMatchesTab/components/MatchCard/components/MatchBody/index.tsx`:** Adicionados `role="button"`, `tabIndex={0}`, `aria-label` e teclado (`Enter`/`Space`) em `.match_row` e nos acionadores de escudo ausente (`!homeBadge`/`!awayBadge`), além de `alt` nos escudos.
- **`src/components/Statistics/StatisticsTable_Title/index.tsx`:** Adicionado `alt={name}` no escudo do atleta/clube.
- **`src/pages/Academy/layouts/AcademyContent/components/FeedItem/components/FeedItemModal/index.tsx`:** Adicionados `role="dialog"`, `aria-modal="true"`, `aria-label` e fechamento por tecla `Escape`.

---

## 3. Testes Criados e Cenários Cobertos

- **Novo arquivo `src/test/securityHardeningD25.test.tsx` (9 testes):**
  1. Troca direta de UID (`uid-barca-1` → `uid-barca-2`) e expiração de sessão (`null`) em `AuthProvider` limpam caches automaticamente e bloqueiam rotas privadas via `RequireAuth`.
  2. `Login` exibe mensagens padronizadas e seguras para `auth/invalid-credential` e `auth/too-many-requests`.
  3. `handleDeleteCareerRecursiveRequest` rejeita payload em array (`["c1"]`) e caracteres de controle (`"c1\x00evil"`).
  4. `extractSharedClubCatalogFromCareers` e `fetchFootballDataTeamsCatalog` sanitizam esquemas `javascript:` / `data:text/html` preservando `https://`.
  5. `validateImageFile` rejeita objetos malformados com `size: NaN`.
  6. `ErrorBoundary` recupera estado após falha transitória via botão `"Tentar novamente"`.
  7. `shouldInitializeAppCheck` bloqueia Emulator e chave ausente, habilitando apenas em produção configurada.
  8. `MatchHeader`, `MatchStatsCard`, `BestPlayersTab StatCard`, `SeasonRow`, `Academy StatCard`, `TransferInfo`, `EntityActionLink` e `MatchBody` respondem por semântica de botão e teclado (`Enter`/`Space`).
  9. `FeedItemModal` expõe `role="dialog"` (`aria-modal="true"`) e fecha com `Escape`.
- **Ampliação em `tests/integration/deletion.test.ts`:**
  - Adicionados casos negativos no Emulator para `deleteCareerRecursive` rejeitando `careerId: "c1\x00evil"` e payload array `["c1"]` com `functions/invalid-argument`.

---

## 4. Vulnerabilidades Restantes e Estratégia de Migração (Frente G)

- **Frontend (`npm audit --omit=dev`):** **`0` vulnerabilidades**.
- **Cloud Functions (`cd functions && npm audit --omit=dev`):** **`9` vulnerabilidades moderadas** (`0` críticas, `0` altas) em `uuid <11.1.1` (`GHSA-w5hq-g745-h8pq`), via `firebase-admin@13.10.0` e `firebase-functions@6.6.0`.
- **Justificativa da manutenção:** `firebase-functions@6.6.0` restringe peerDependency a `firebase-admin ^11..^13`; `firebase-functions@7.4.1` removeu `functions.config()`, quebrando `firebase-tools@14.12.0`; versões `firebase-tools >= 15.0.0` exigem `Java >= 21`, ausente no ambiente local (`.test-tools/java/jre17` possui OpenJDK `17.0.11` e host possui `Java 1.8.0_51`).
- **Estratégia reproduzível futura:**
  1. Atualizar JRE portátil/host para **Java 21 LTS**.
  2. Em `tests/emulator-tools/`, atualizar `firebase-tools` para `^15.40.0` e executar `node tests/integration/prepare-emulators.mjs`.
  3. Em `functions/`, atualizar conjuntamente `firebase-admin@^14.7.0` e `firebase-functions@^7.4.1`.
  4. Executar `cd functions && npm run build && npm audit --omit=dev` (esperado `0 vulnerabilities`), seguido das suítes completas (`test:run`, `test:integration`, `test:e2e`).

---

## 5. Matriz de Requisitos de Autorização e Validação Futura de Regras Firestore

| Caminho Firestore | Regra Obrigatória Esperada em Produção | Validação Negativa Exigida na Auditoria do Ruleset |
| --- | --- | --- |
| `users/{uid}/careers/{careerId}` | `request.auth != null && request.auth.uid == uid` (`get`, `list`, `create`, `update`) | Usuário B **não** pode ler/listar/escrever carreira de Usuário A (nem do usuário especial; catálogo compartilhado usa `getSharedClubCatalog`) |
| `users/{uid}/careers/{careerId}/finance/categories` | `request.auth != null && request.auth.uid == uid` | Usuário não autenticado ou de UID distinto recebe `permission-denied` |
| `users/{uid}/careers/{careerId}/seasons/{seasonId}` e subcoleções (`players`, `matches`, `matches/*/playerStats`, `table`, `academyPlayers`, `academyTournaments`, `proposals`, `finance/report`) | `request.auth != null && request.auth.uid == uid` | Qualquer leitura/escrita em subcoleções de outro UID deve retornar `permission-denied` |
| `users/{uid}/careerGroups/{groupId}` | `request.auth != null && request.auth.uid == uid` | Impedir listagem ou edição cruzada de grupos entre UIDs |

**Procedimento de validação futura das regras reais:**
1. Exportar o ruleset ativo do projeto de produção no Firebase Console ou API `firebaserules.googleapis.com`.
2. Conferir ausência de regras `allow read, write: if true` ou exceções antigas de leitura cruzada para `VITE_SPECIAL_USER_ID`.
3. Comparar cada caminho da matriz acima usando testes negativos no Emulator (`assertFails` para usuário anônimo e UID diferente; `assertSucceeds` para o proprietário) antes de versionar `firestore.rules` e referenciá-lo em `firebase.json`.

---

## 6. Critérios Objetivos de Encerramento por Risco e Dependências Externas

| Risco / Pendência | Responsável / Origem | Critério Objetivo para Considerar Resolvido |
| --- | --- | --- |
| Regras reais do Firestore desconhecidas no repo | **Firebase Console / Mantenedor** | Ruleset exportado, auditado contra a matriz da Seção 5, versionado em `firestore.rules` + `firebase.json` e testado com casos negativos |
| Secrets/parâmetros de produção pendentes | **Credenciais / Firebase CLI** | Token antigo da Football Data API rotacionado no provedor; `FOOTBALL_DATA_API_TOKEN` gravado via `firebase functions:secrets:set`; `SHARED_CATALOG_UID` configurado em `functions/.env.<projectId>` |
| Firebase App Check sem enforcement | **Firebase Console** | Site Key configurada em `VITE_FIREBASE_APPCHECK_SITE_KEY` no build de produção, métricas verificadas no Console e enforcement ativado no Firestore e Functions |
| 9 vulnerabilidades moderadas `uuid <11.1.1` em `functions/` | **Ambiente Java >= 21** | Migração conjunta (`Java 21` + `firebase-tools@^15.40.0` + `firebase-admin@^14.7.0` + `firebase-functions@^7.4.1`) com `npm audit --omit=dev` retornando `0 vulnerabilities` e 100% dos testes aprovados |
| Validação remota do pipeline CI | **Execução Remota GitHub Actions** | Todos os 4 jobs (`frontend-quality`, `functions-quality`, `integration-emulators`, `e2e-playwright`) aprovados após commit/push autorizados |

---

## 7. Resultados Completos das Validações (D25)

| # | Verificação | Resultado D25 | Baseline D24 | Observação |
| --- | --- | --- | --- | --- |
| 1 | `npm run typecheck` | Código `0` | Código `0` | Aprovado |
| 2 | `npm run typecheck:tests` | Código `0` | Código `0` | Aprovado |
| 3 | `npm run lint` | `0 errors, 8 warnings` | `0 errors, 8 warnings` | Mantido sem novos warnings |
| 4 | `npm run build` | `✓ built in 15.72s` (`vendor-firebase`: `767.09 kB` / `193.31 kB` gzip) | Aprovado | Sem inflar chunk inicial |
| 5 | `cd functions && npm run build` | Código `0` | Código `0` | Aprovado |
| 6a | `npm run test:run` (Rodada 1) | `205` arquivos, `1.856/1.856` aprovados (`291.85s`) | `1.847/1.847` | +9 novos testes em `securityHardeningD25.test.tsx` |
| 6b | `npm run test:run` (Rodada 2) | `205` arquivos, `1.856/1.856` aprovados (`268.45s`) | `1.847/1.847` | 100% determinístico |
| 7a | `npm run test:integration` (Rodada 1) | `32` arquivos, `254/254` aprovados (`204.70s`) | `254/254` | +2 asserções negativas em `deletion.test.ts` |
| 7b | `npm run test:integration` (Rodada 2) | `32` arquivos, `254/254` aprovados (`201.97s`) | `254/254` | 100% determinístico |
| 8 | `npm run test:e2e` | `3/3` aprovados (`1.2m`) | `3/3` | Aprovado |
| 9 | `npm audit --omit=dev` (raiz) | `0` vulnerabilidades | `0` vulnerabilidades | Limpo |
| 10 | `cd functions && npm audit --omit=dev` | `9 moderate` (`uuid <11.1.1`) | `8/9 moderate` | Sem críticas ou altas |
