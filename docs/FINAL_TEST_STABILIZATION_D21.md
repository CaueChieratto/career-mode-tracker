# Estabilização Final, Determinismo e Auditoria de Regressões — Fase D21

Este documento consolida as correções da Fase D21, a decisão técnica sobre os campos `paid*` na virada de temporada, a auditoria do isolamento de cache do `ServiceFinance`, a eliminação da instabilidade concorrente na suíte de integração e os resultados completos de validação.

---

## 1. Decisão Documentada sobre Campos `paid*` (`resetPlayerBonusForNewSeason`)

- **Arquivo:** `src/common/services/ServiceSeasons/helpers/buildNextSeasonPlayers.ts`
- **Comportamento anterior:** `resetPlayerBonusForNewSeason` definia `status: "pending"`, mas mantinha comentada a remoção de `paid`, `paidSeasonId`, `paidSeasonNumber`, `paidAmount`, `currentMetricProgress`, `achievedInMatchId`, `autoSettlementDisabled` e `autoEvaluated`.
- **Inconsistência comprovada:** `isPaidBonus` (`buildNextSeasonPlayers.ts`) e `reconcileSeasonFinancialEntries` (`ServiceFinance/reconciliation.ts`) verificam `Boolean(b.paid)` e `b.paidSeasonId`. Manter `paid: true` com `paidSeasonId` da temporada anterior junto de `status: "pending"` impedia o ciclo correto de bônus recorrentes na nova temporada.
- **Correção aplicada:** Reativada a remoção explícita dos 8 campos de liquidação da temporada anterior em `resetPlayerBonusForNewSeason`. Validado com `buildNextSeasonPlayers.test.ts` (8/8), `automaticSellOnSettlement.test.ts` (1/1) e `bonusPerformanceAndNextWindowFinance.test.tsx` (13/13).

---

## 2. Eliminação da Instabilidade e Falhas de Concorrência (Frentes B e C)

1. **Vazamento do Circuit Breaker de Cota (`tests/integration/setup.ts`):**
   - Testes que simulam `resource-exhausted` (`match-persistence-reads.test.ts`, `academy.test.ts`, `seasons.test.ts`, `footballDataProxy.test.ts`) ativavam `markQuotaExceeded()` por 10 minutos em memória. Testes subsequentes (como `results.test.tsx`) desviavam de `runTransaction` para `reconcileMatchDirectly`.
   - Adicionados `resetQuotaExceeded()`, `clearSessionCaches()` e `localStorage?.clear?.()` no `beforeEach` de `tests/integration/setup.ts`.
2. **Contenção Transacional (`maxAttempts: 1` -> `maxAttempts: 5`):**
   - Em `src/common/services/ServiceTable/reconcileMatch.ts` e `src/common/services/ServiceMatches/index.ts` (`savePlayerStatsToSubcollection`), `runTransaction` estava restrito a `{ maxAttempts: 1 }`, causando falhas intermitentes `9 FAILED_PRECONDITION: the stored version does not match the required base version` sob execução concorrente (`Promise.all`).
   - Restaurado `{ maxAttempts: 5 }` (padrão do Firestore SDK), eliminando as falhas concorrentes de `results.test.tsx` (`partidas distintas concorrentes` e `edições concorrentes convergem`) e de `dual-write-7b.test.ts` (`D/E`).

---

## 3. Auditoria de Isolamento do `ServiceFinance` (Frente D)

- Verificado que `ServiceFinance.clearCache()` limpa `reportMemoryCache`, `hydratedReportsSession`, `deletedEntryIdsByReport`, `inFlightReportRequests` e incrementa `globalReportEpoch`.
- Integrado em `clearSessionCaches()` (`src/common/services/Auth/sessionCleanup.ts`), acionado em `AuthService.logout()` e na troca de usuário em `AuthContext`.
- Adicionado teste dedicado em `src/test/serviceFinanceSessionIsolation.test.ts` comprovando que exclusões e caches em memória da Sessão A não vazam para a Sessão B.

---

## 4. Correções Unitárias Adicionais

- **`src/test/buildNextSeasonPlayers.test.ts`:** 8/8 aprovados após correção de `resetPlayerBonusForNewSeason`.
- **`src/test/salaryManualEditAndProtection.test.tsx`:** 100% aprovado (ajuste do seletor `input[name="amount"]` no modo de edição em que `activePlaceholderValues` substitui o placeholder padrão).
- **`src/test/financialTransfersAndClausesIntegration.test.tsx`:** ajuste do placeholder `category` para `"Digite ou selecione..."` e `input[name="amount"]` no modo de edição.

---

## 5. Situação do CI e Dependências

- **`.github/workflows/ci.yml`:** Mantidos os 4 jobs (`frontend-quality`, `functions-quality`, `integration-emulators`, `e2e-playwright`) com `npm --prefix tests/emulator-tools ci` e sem deploy automático. Validação remota no GitHub Actions permanece pendente de execução no repositório remoto.
- **Dependências (`functions/`):** Permanecem 0 críticas, 0 altas e 9 moderadas transitivas em `uuid <11.1.1` (via `firebase-admin@13.10.0`). Sem `--force` ou overrides arbitrários.

---

## 6. Pendências Técnicas Remanescentes

- **Unitários:** telas/labels redesenhados em `clauseCardAndTransferEditIntegration.test.tsx`, `editLoanSingleScreen.test.tsx`, `editTransfersUnifiedScreen.test.tsx`, `financialTransfersAndClausesIntegration.test.tsx` (testes 5 e 8), `installmentsSettlementAndReport.test.tsx`, `manageClauses.test.tsx`, `manageClausesDedicatedScreens.test.tsx`, `manageClausesExitLoansVisibility.test.tsx`, `objectiveBonusLeagueAutoSettlement.test.tsx` (teste 1), `proposalClubClausesScreen.test.tsx`, `proposalConfirmationModal.test.tsx`.
- **Integração:** contratos legados vs. hidratação sob demanda / concorrência em `dual-write-7b.test.ts` (teste F), `legacy.test.ts`, `lineup-characterization.test.ts` (`[C3]`), `match-persistence-reads.test.ts` (`playerMatchStats`), `matches.test.ts`, `results.test.tsx` (2 casos de `failOnce`), `sources-overlap.test.ts` e `stats-stale-read-regression.test.tsx` (`[T3]`).
- **Produção:** `firestore.rules` reais de produção, rotação/configuração de secrets (`FOOTBALL_DATA_API_TOKEN`, `SHARED_CATALOG_UID`) e App Check.
