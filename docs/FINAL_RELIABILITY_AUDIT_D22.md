# Auditoria Final de Confiabilidade, Resolução de Falhas e Integridade — Fase D22

Este documento registra integralmente o inventário inicial, as causas-raiz identificadas, as correções aplicadas, as auditorias das frentes C, D e E, os testes adicionados/modificados e todos os resultados obtidos nas validações da Fase D22.

---

## 1. Inventário Inicial da Fase D22 (Baseline D21)

- **Branch / HEAD:** `main` @ `d0614fc`
- **Entradas iniciais no Git:** `137`
- **Baseline D21:**
  - Suíte unitária (`npm run test:run`): **21 falhas** em **11 arquivos** (`1.822 passed`, 204 arquivos).
  - Suíte de integração (`npm run test:integration`): **21 falhas** em **9 arquivos** (`227 passed`, 31 arquivos).
  - Suíte E2E (`npm run test:e2e`): **3/3 aprovados**.

---

## 2. Frente A — Causas-Raiz e Correções Unitárias (21 → 6 falhas)

### 2.1. Correções Aplicadas (15 falhas eliminadas)

1. **`src/test/installmentsSettlementAndReport.test.tsx` (2 falhas → 0):**
   - **Causa-raiz:** O `beforeEach` limpava apenas `localStorage` e `sessionStorage`, sem chamar `ServiceFinance.clearCache()`. O `reportMemoryCache` retinha entradas `inst_*` entre testes que compartilhavam `careerId`/`seasonId`/`uid`.
   - **Correção:** Adicionado `ServiceFinance.clearCache()` no `beforeEach`.
2. **`src/test/financialTransfersAndClausesIntegration.test.tsx` (2 falhas → 0):**
   - **Causa-raiz:** `MaskedNumberInput` usa `<input type="number">`, onde strings não numéricas em `fireEvent.change` (`"2M"`, `"3.45m"`) são descartadas pelo JSDOM; no teste 5, o seletor `input[name="amount"]` atingia o `<input type="hidden">` sem `onChange` e a exclusão migrada para `toast.confirm` exigia `<ToastProvider>` e botão `"Excluir"`.
   - **Correção:** Uso de valores numéricos canônicos (`"2000000"`, `"3450000"`), seletor do input visível (`getByPlaceholderText("1.5M")`) e envolvimento em `<ToastProvider>` no teste 5.
3. **`src/test/manageClausesExitLoansVisibility.test.tsx` (1 falha → 0):**
   - **Causa-raiz:** `fireEvent.change` enviando `"01/07"` para `<input type="number">` (`date-short` do `MaskedNumberInput`) era zerado pelo JSDOM.
   - **Correção:** Enviado `"0107"` (dígitos puros) mantendo a formatação `"01/07"` e asserção intacta em `exerciseLoanBuyOption`.
4. **`src/test/objectiveBonusLeagueAutoSettlement.test.tsx` (1 falha → 0):**
   - **Causa-raiz:** Após a inclusão do `custom-select` `bonusLeague` no final da gaveta de bônus, `comboboxes[comboboxes.length - 1]` passou a selecionar a liga em vez de `bonusStatus` (`comboboxes[1]`).
   - **Correção:** Seleção explícita de `comboboxes[1]`.
5. **`src/test/proposalConfirmationModal.test.tsx` (1 falha → 0):**
   - **Causa-raiz:** A fixture `seasonWith2YearsPlayer` (`seasonNumber: 2`, início em `2027`) trazia `contractTime: 2` com `contractUntil: "31/07/2028"` (1 ano restante a partir de 2027), enquanto `getPlayerOriginalContractYears` prioriza `contractUntil` (regra consolidada em `calculateContractYears.test.ts`).
   - **Correção:** Ajustada a fixture para `contractUntil: "31/07/2029"` (consistente com 2 anos na temporada 2).
6. **Expectativas legadas anteriores ao contrato `MaskedNumberInput` / `activePlaceholderValues` (8 falhas → 0):**
   - `src/test/manageClauses.test.tsx` (2 falhas): valores canônicos numéricos (`"750000"`, `"3000000"`, `"999000"`) no lugar de sufixos compactados (`"750k"`, `"3M"`, `"999k"`).
   - `src/test/manageClausesDedicatedScreens.test.tsx` (2 falhas): `"42000000"`, `"250000"`, `"4000000"` em vez de `"42M"`, `"250k"`, `"4M"`.
   - `src/test/proposalClubClausesScreen.test.tsx` (1 falha): `formState.formValues.sellValue: "75000000"` mantendo `clubNegotiation.transferFee: 75000000`.
   - `src/test/editLoanSingleScreen.test.tsx` (3 falhas): em edição, `AddTransferPlayer` exibe `50k` via `activePlaceholderValues` (`placeholder="50k"`, `aria-valuetext="50k"` e input oculto `name="salary"`).

### 2.2. Falhas Unitárias Remanescentes — Conflitos de Decisão de Produto/UI (6 falhas em 2 arquivos)

| Arquivo | Qtd | Causa-Raiz / Conflito Documentado |
| :--- | :---: | :--- |
| `src/test/clauseCardAndTransferEditIntegration.test.tsx` | 4 | 3 testes do Ponto 4 exigem `buyValue` em `AddTransferPlayer`, contradizendo o contrato atual testado em `addTransferPlayer.test.ts` (`"sem buyValue nem timing"` — movido para *Cláusulas do Clube*). 1 teste do Ponto 5 exige `btn-edit-proposal-transfer` em cards de `renovacao`, enquanto `ProposalClauseCard` restringe intencionalmente com `!isRenewal` (edição apenas via *Termos do Atleta*). |
| `src/test/editTransfersUnifiedScreen.test.tsx` | 2 | Teste 1 exige `sellValue` (`"Ex: 150k, 50M"`) dentro de `TransferPlayerScreen` (movido para *Cláusulas do Clube* em `ManageClauses`). Teste 2 exige input textual `"Ex: 1, 2"` para `loanDuration`, substituído por `custom-select` (`["Curto prazo", "1 ano", "2 anos"]`) em `buildLoanSections`. |

---

## 3. Frente B — Causas-Raiz e Correções de Integração (21 → 8 falhas na Rodada 1 / 9 na Rodada 2)

### 3.1. Bugs Reais Identificados e Corrigidos (13 falhas eliminadas)

1. **Envenenamento do `listCareersCache` por `ServiceSeasons.addSeason` (`src/common/helpers/Getters/index.ts`):**
   - **Causa-raiz:** `addSeason` chamava `updateCachedCareer` passando `career` possivelmente não hidratado em temporadas anteriores (`s2`), gravando-o em `listCareersCache` com o novo `updatedAt`. Chamadas subsequentes a `getCareerById` aceitavam o hit parcial e deixavam de hidratar subcoleções (`players` / `matches`).
   - **Correção:** Adicionado `hydratedCareerIds` em `Getters/index.ts`: `getCareerById` só reutiliza `listCareersCache` quando `hydratedCareerIds.has(careerId)` (preenchido após `hydrateSeasonSubcollections` sem erros). `updateCachedCareer` continua alimentando `listCareersCache` para `getAllCareers` quando `career.updatedAt` existe, preservando `seasonAddCacheHydration.test.ts` e `fase4HydrationAndCaches.test.ts`.
   - **Impacto:** Eliminou **3/3 falhas** em `tests/integration/legacy.test.ts` (`modern-empty`, `subcollection`, `mixed`).

2. **Reutilização de `WriteBatch` já commitado e perda de resposta em `ServiceMatches` (`src/common/services/ServiceMatches/index.ts`):**
   - **Causa-raiz:** `updateMatchDetailsInSeason`, `updateMatchStatsInSeason` e `deleteMatchFromSeason` criavam `const batch = writeBatch(db)` fora de `withFirestoreRetry(() => batch.commit())`. Em qualquer erro após o início de `commit()`, o retry sobre a mesma instância `WriteBatch` disparava `FirebaseError: A write batch can no longer be used after commit() (failed-precondition)`. Além disso, retries implícitos após `unavailable` em `updateMatchDetailsInSeason` mascaravam erros transitórios pós-commit.
   - **Correção:**
     - `updateMatchDetailsInSeason`: execução direta de `await batch.commit()`, propagando erros transitórios (`unavailable`) sem mascaramento e sem risco de reexecução após commit.
     - `updateMatchStatsInSeason` e `deleteMatchFromSeason`: fábrica de criação de `writeBatch(db)` por tentativa dentro de `withFirestoreRetry`, impedindo reutilização da mesma instância de batch.
   - **Impacto:** Eliminou **2/2 falhas** em `tests/integration/results.test.tsx` (arquivo agora **30/30 aprovado**).

3. **Visibilidade de cache hidratado para `getAllCareers` sem `updatedAt` (`src/common/helpers/Getters/index.ts`):**
   - **Causa-raiz:** Documentos de carreira legados/fixtures sem `updatedAt` não eram armazenados em cache após `getCareerById`, fazendo com que chamadas subsequentes a `getAllCareers` retornassem apenas payloads crus sem hidratar subcoleções já lidas.
   - **Correção:** `getCareerById` indexa a carreira/temporadas em `listCareersCache` e `seasonHydrationCache` com marcador `"__no_updated_at__"` quando `updatedAt` está ausente (sem alterar `getCareerById`, que continua relendo do servidor quando `updatedAt` é indefinido, nem adicionar leituras extras em `getAllCareers`).
   - **Impacto:** Eliminou **2/2 falhas** em `tests/integration/matches.test.ts` e **4 falhas** em `tests/integration/sources-overlap.test.ts` (`modern`, `divergent`, `modern-empty`, `legacy-exclusive`, `modern-exclusive`, `partidas sobrepostas`).

### 3.2. Falhas de Integração Remanescentes — Conflitos Arquiteturais Documentados (8 falhas determinísticas + 1 oscilação transitória na Rodada 2)

| Arquivo | Teste(s) | Causa-Raiz / Conflito Arquitetural |
| :--- | :---: | :--- |
| `tests/integration/dual-write-7b.test.ts` | `F: concorrência delete vs update mantém as fontes consistentes com o último batch` | `ServiceLineup.saveLineupToMatch` utiliza `writeBatch` zero-read enquanto `ServiceMatches.savePlayerStatsToSubcollection` utiliza `runTransaction`. |
| `tests/integration/lineup-characterization.test.ts` | `[C3] save de lineup executa leitura transacional autoritativa do documento pai` | Conflito interno com `[B16-B] concorrência zero-read usa semântica de último snapshot local` no mesmo arquivo: `[B16-B]` e `match-persistence-reads.test.ts` exigem 0 leituras; `[C3]`, `dual-write-7b F` e `[T3]` exigem `runTransaction`. |
| `tests/integration/stats-stale-read-regression.test.tsx` | `[T3] salvar formacao com array incompleto nao deve esconder jogador` | Mesma divergência: `ServiceLineup.saveLineupToMatch` em modo zero-read `writeBatch` não lê `matchRef` antes de sobrescrever `playerStats`. |
| `tests/integration/match-persistence-reads.test.ts` | `playerMatchStats cria, edita e zera stat sem leitura, preservando as demais` | `savePlayerStatsToSubcollection` usa `runTransaction` com leitura prévia de `matchRef` para integridade concorrente (`D/E`, `[T2]`), enquanto este teste ainda afirma `reads() === []`. |
| `tests/integration/lineup.test.ts` | `falha transitória na contraparte é atômica e nova tentativa grava ambas as estatísticas` | Com `maxAttempts: 5` em `savePlayerStatsToSubcollection`, uma única falha transitória `unavailable` (`failOnce`) é recuperada automaticamente na 2ª tentativa interna sem rejeitar a chamada externa. |
| `tests/integration/sources-overlap.test.ts` | `[B05] homônimos com IDs diferentes`, `[B05] múltiplas temporadas`, `[B02+B05] fontes mistas` (3 testes) | `getPlayerIdentityKey` (`src/common/utils/playerIdentity.ts` e `src/test/playerIdentity.test.ts`) unifica jogadores por `nome + nacionalidade`; os 3 testes instanciam `player({ id: ... })` com o mesmo `name: 'Ana'`/`nation: 'Brasil'` esperando separação estrita por `id`. |
| `tests/integration/lineup-adddetails-sync.test.tsx` | `Lineup -> salvar -> AddDetails -> salvar -> Lineup` (falhou apenas na Rodada 2) | Passou na Rodada 1; na Rodada 2 sofreu erro transitório de rede local no Firestore Emulator em `getDocFromServer` (`Failed to get document from server`). |

---

## 4. Frente C — Auditoria Crítica de Concorrência (`maxAttempts: 5` e Reset de Testes)

1. **Segurança e idempotência das transações repetidas:**
   - `ServiceTable/reconcileMatch.ts`: `transaction.get(matchRef)` e `transaction.get(careerRef)` (quando há impacto de tabela) criam travas otimistas nos documentos críticos; leituras em `matches` e `table` usam `getDocsFromServer` dentro do callback, sendo integralmente reexecutadas a cada retry do Firestore SDK. Linhas da tabela são recalculadas do zero a partir dos documentos atuais (`played: 0...`), tornando os `set(..., { merge: true })` determinísticos e idempotentes.
   - `ServiceMatches.savePlayerStatsToSubcollection`: `transaction.get(matchRef)` lê o array autoritativo `playerStats`, mescla apenas as chaves alteradas preservando estatísticas concorrentes de outros jogadores, grava subdocumentos por `playerId` determinístico e atualiza `matchRef` e `careerRef.updatedAt`.
2. **Duplicação e perda de atualização:**
   - IDs determinísticos (`matchesId`, `table/{row.id}`, `playerStats/{playerId}`) impedem duplicação.
   - Em partidas distintas concorrentes (`m1` e `m2`), a serialização pelo documento da carreira e recálculo global preservam ambas as contribuições.
   - Em estatísticas distintas concorrentes (`p1` e `p2` na mesma partida), `transaction.get(matchRef)` + retry (`maxAttempts: 5`) preserva ambos os atletas. Em atualizações concorrentes do **mesmo** atleta ou placar da **mesma** partida, prevalece last-committed-transaction-wins de forma consistente entre pai, tabela e subcoleção.
3. **Erros transitórios, permanentes, backoff e tentativas:**
   - `maxAttempts: 5` (padrão do SDK Firestore) utiliza backoff exponencial nativo para conflitos de contenção (`aborted`/`failed-precondition`) e não repete erros permanentes (`permission-denied` ou erros de domínio).
   - `withFirestoreRetry` (`src/common/utils/firestoreRetry.ts`) repete apenas `unavailable`, `aborted` e `deadline-exceeded`, abortando imediatamente em `resource-exhausted` (429) e ativando o circuit breaker por 10 minutos (`markQuotaExceeded`).
   - Em `reconcileMatch.ts`, `withFirestoreRetry(..., 1, 200, (err) => !isQuotaExceededError(err))` envolve `runTransaction(..., { maxAttempts: 5 })`; em `ServiceMatches`, a remoção da reutilização de `WriteBatch` eliminou a falha `failed-precondition: A write batch can no longer be used after commit()`.
4. **Limpeza de estado em `tests/integration/setup.ts`:**
   - `resetQuotaExceeded()`, `clearSessionCaches()` e `localStorage?.clear?.()` no `beforeEach` impedem vazamento de estado entre suítes/testes.
5. **Testes adicionados em `tests/integration/concurrency-audit-d22.test.ts` (6/6 aprovados nas duas rodadas):**
   - `D22-C1`: duas partidas diferentes atualizadas simultaneamente convergem sem perda na tabela.
   - `D22-C2`: duas atualizações concorrentes na mesma partida convergem sem duplicar pontuação.
   - `D22-C3`: atualizações simultâneas de estatísticas (`p1` e `p2`) convergem sem sobrescrita mútua.
   - `D22-C4`: falha transitória (`aborted`) seguida de sucesso recupera atomicamente sem duplicação.
   - `D22-C5`: falha permanente (`permission-denied`) aborta em tentativa única (`1` escrita antes da falha) sem retry indevido.
   - `D22-C6`: esgotamento contínuo de tentativas transitórias (`5` tentativas em `maxAttempts: 5`) propaga erro e preserva estado anterior.

---

## 5. Frente D — Auditoria de Integridade Financeira

- **`ServiceFinance.clearCache()` & `clearSessionCaches()`:** validados no fluxo real (`AuthService.logout()` e `AuthContext` na troca/perda de sessão). Limpam `reportMemoryCache`, `hydratedReportsSession`, `deletedEntryIdsByReport`, `inFlightReportRequests` e incrementam `globalReportEpoch`. Além disso, `getMemoryReportKey` particiona o cache em memória por `uid:careerId:seasonId`.
- **Virada de temporada (`resetPlayerBonusForNewSeason`, `isPaidBonus`, `reconcileSeasonFinancialEntries`):**
  - Bônus de clube liquidados na temporada anterior não são copiados para a temporada seguinte (`expurgados`), preservando o lançamento histórico da temporada 1 sem vazar para a temporada 2.
  - Bônus de atleta recorrentes (`bonusOrigin: "player"` / renovação / `contractDetails`) têm todos os 8 campos de liquidação (`paid`, `paidSeasonId`, `paidSeasonNumber`, `paidAmount`, `currentMetricProgress`, `achievedInMatchId`, `autoSettlementDisabled`, `autoEvaluated`) removidos e `status` reiniciado para `"pending"`.
  - Parcelas: `ServiceFinance.clearCache()` no isolamento de testes confirmou ausência de duplicação entre temporadas e em `getConsolidatedReport`.
- **Cobertura adicionada em `src/test/serviceFinanceSessionIsolation.test.ts` (3/3 aprovados nas duas rodadas):**
  - Isolamento de `clearSessionCaches()` entre sessões.
  - Isolamento em memória por UID distinto e atualização/exclusão imediata refletida no relatório.
  - Separação estrita entre temporada 1 (bônus liquidado preservado sem duplicação em re-reconciliações) e temporada 2 (bônus recorrente reiniciado sem `paid*` e bônus de clube pago expurgado).

---

## 6. Frente E — Auditoria de Regressões Acumuladas (D17–D21)

- **Autenticação, rotas e limpeza de sessão (`src/App.tsx`, `AuthContext`, `AuthService`, `RequireAuth`, `sessionCleanup.ts`):** sem regressões detectadas (`tests/e2e/auth-and-navigation.spec.ts` 3/3 aprovado).
- **Cloud Functions (`functions/src/index.ts`, `deleteCareer.ts`, `footballDataCatalog.ts`, `sharedClubCatalog.ts`):** `functions` compila sem erros (`tsc`), protegido com `context.auth` e `SHARED_CATALOG_UID` no backend.
- **Hidratação sob demanda e navegação (`Getters/index.ts`, `ServiceSeasons/index.ts`, `UseCareer`):** corrigida nesta fase a regressão de cache em `updateCachedCareer`/`getCareerById` (`legacy.test.ts`, `matches.test.ts` e parte de `sources-overlap.test.ts` restaurados sem quebrar `fase4HydrationAndCaches.test.ts` ou `seasonAddCacheHydration.test.ts`).
- **Persistência de partidas e estatísticas (`ServiceMatches/index.ts`, `ServiceTable/reconcileMatch.ts`):** corrigido o bug de reexecução de `WriteBatch` commitado em `withFirestoreRetry`.

---

## 7. Resultados Completos das Validações Finais (Pós-Última Edição)

| Verificação | Resultado |
| :--- | :--- |
| `npm run typecheck` | **Aprovado** (exit code `0`) |
| `npm run typecheck:tests` | **Aprovado** (exit code `0`) |
| `npm run lint` | **Aprovado** (exit code `0` — 0 erros, 8 warnings preexistentes) |
| `npm run build` | **Aprovado** (exit code `0` — `✓ built in 12.73s`) |
| `cd functions && npm run build` | **Aprovado** (exit code `0`) |
| `cd functions && npm audit` | **9 moderate** (`uuid <11.1.1`, `GHSA-w5hq-g745-h8pq`), 0 críticas, 0 altas |
| `cd functions && npm audit --omit=dev` | **9 moderate** (`uuid <11.1.1`, `GHSA-w5hq-g745-h8pq`), 0 críticas, 0 altas |
| `npm run test:run` — Rodada 1 | **1.839 passed \| 6 failed** (204 arquivos: **202 passed \| 2 failed**; `220.68s`) |
| `npm run test:run` — Rodada 2 | **1.839 passed \| 6 failed** (204 arquivos: **202 passed \| 2 failed**; `304.64s`) — **100% determinístico** |
| `npm run test:integration` — Rodada 1 | **246 passed \| 8 failed** (32 arquivos: **26 passed \| 6 failed**; `233.64s`) |
| `npm run test:integration` — Rodada 2 | **245 passed \| 9 failed** (32 arquivos: **25 passed \| 7 failed**; `235.35s`; 1 falha transitória adicional de conexão em `getDocFromServer` em `lineup-adddetails-sync.test.tsx`) |
| `npm run test:e2e` | **3 passed** (`tests/e2e/auth-and-navigation.spec.ts`, `22.5s`, exit code `0`) |

---

## 8. Riscos e Pendências para Produção

1. **Decisões arquiteturais pendentes para zerar os testes restantes:**
   - Reconciliar formalmente o contrato de `ServiceLineup` (modo zero-read em `writeBatch` vs `runTransaction` autoritativo com leitura) e `match-persistence-reads.test.ts` / `lineup.test.ts`.
   - Definir se a identidade canônica de atletas (`getPlayerIdentityKey`) permanece por `nome + nacionalidade` ou passa a separar homônimos estritamente por `id` (impactando `sources-overlap.test.ts` vs `playerIdentity.test.ts`).
   - Atualizar ou aposentar os 6 casos legados de `clauseCardAndTransferEditIntegration.test.tsx` e `editTransfersUnifiedScreen.test.tsx` conforme decisão sobre manter `buyValue`/`sellValue` exclusivamente em *Cláusulas do Clube*.
2. **Bloqueadores operacionais de produção:**
   - Obter/validar e versionar as `firestore.rules` reais de produção (atualmente não versionadas no repositório).
   - Configurar secrets/parâmetros no ambiente Firebase de produção (`FOOTBALL_DATA_API_TOKEN`, `SHARED_CATALOG_UID`) e App Check.
   - Executar o workflow de CI (`.github/workflows/ci.yml`) em execução remota após aprovação de commit.
   - Planejar migração controlada de `firebase-admin` / `firebase-functions` quando desejado para eliminar as 9 vulnerabilidades moderadas transitivas em `uuid <11.1.1`.
