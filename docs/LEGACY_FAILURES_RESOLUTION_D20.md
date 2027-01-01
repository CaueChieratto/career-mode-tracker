# Resolução das Falhas Legadas e Auditoria de Contratos — Fase D20

Este documento registra a investigação, os contratos verificados, as correções em produção e nos testes, a auditoria de CI e vulnerabilidades e os resultados das duas rodadas de validação da Fase D20.

---

## 1. Resumo das Correções Aplicadas

### 1.1. Produção
- **`src/common/services/ServiceFinance/index.ts` & `src/common/services/Auth/sessionCleanup.ts`:**
  - Adicionado `ServiceFinance.clearCache()` (`reportMemoryCache`, `hydratedReportsSession`, `deletedEntryIdsByReport`, `inFlightReportRequests` e incremento de `globalReportEpoch`) e integrado em `clearSessionCaches()`.
  - **Causa corrigida:** O cache em memória de relatórios financeiros não era limpo na troca de sessão/usuário nem entre testes após `localStorage.clear()`.

### 1.2. Suíte Unitária
- **`src/test/persistence.test.tsx`:** Adicionado o 7º argumento `previousPlayerStats` (`[stat(), stat({ playerId: 'removed' })]`) esperado pela assinatura real de `ServiceLineup.saveLineupToMatch` em `useLineupPersistence`.
- **`src/test/playerIdentity.test.ts`:** Corrigida a fixture inconsistente do caso `Martín Luciano` (`manualStatsLeagues` alinhado a `statsLeagues` quando `_isAugmented: true` para refletir o contrato real de `augmentSeasonWithMatchStats` e `mapFormDataToPlayerData`).
- **`src/test/playerModalLoanActions.test.tsx`:** Alinhada a verificação ao contrato atual de `PlayerModal` (`Enviar Proposta de Renovação`, `ServiceProposals.createProposal` + navegação para `manageClauses` quando `onRenewPlayer` não é provido).
- **`src/test/manageClausesProposalClubInline.test.tsx`:** Validado `maxLength: 15` nos campos corretos de Step 1 (`playerValue`) e Step 2 (`signingBonus`) após a divisão de `getAddTransferPlayerFields`.
- **`src/test/renewPlayerScreen.test.tsx` & `src/test/objectiveBonusLeagueAutoSettlement.test.tsx`:** Corrigidos os índices da 4ª fileira de `buildRenewalSpecialClausesSection` (`rows[3][0]` para `wageAdjustmentLeague` e `rows[3][1]` para `wageAdjustmentPercentage`).
- **`src/test/reliabilityAudit.test.ts` & `src/test/sources.test.ts`:** Atualizados para verificar o contrato real da arquitetura de **hidratação sob demanda** (`hydrateCareerOnDemand` gerenciando cache por `updatedAt` e precedência moderno/legado; `getAllCareers` preservando leitura *lazy* sem consultas eager às subcoleções).
- **`src/test/financialTransfersAndClausesIntegration.test.tsx`:** Adicionado `ServiceFinance.clearCache()` no `beforeEach`, eliminando 3 falhas de vazamento de estado (`4`, `5` e `6`).

### 1.3. Suíte de Integração (Emulator)
- **`tests/integration/feedback.test.tsx` (2 falhas resolvidas):** `ServiceLineup.saveLineupToMatch` grava via `batch.update` (`operation: "updateDoc"` no `firestoreBoundary.ts`), e não `setDoc`. O gancho `failOnce("updateDoc", "/matches/m1", "before", "permission-denied")` agora intercepta a operação real.
- **`tests/integration/academy.test.ts` (3 falhas resolvidas):** Os testes de falha atômica usavam o código padrão `"unavailable"`, que é retentado automaticamente pelo `runTransaction`. Com `"permission-denied"` (não retentável), comprovam atomicidade e retry explícito subsequente.
- **`tests/integration/deletion.test.ts` (12 falhas resolvidas):** Substituído `"unavailable"` por `"permission-denied"` nos testes de falha não retentável/rollback (`deleteSeason`, `deleteFixtureMatch`) e incluído `updatedAt: expect.any(Number)` em `[B08] exclui apenas s1`.
- **`tests/integration/seasons.test.ts` (4 falhas resolvidas) & `tests/integration/opponent-cards-persistence.test.ts` (1 falha resolvida) & `tests/integration/matches.test.ts` (1 falha resolvida):** Aplicado `"permission-denied"` nos casos que testam aborto atômico sem retry transparente de `withFirestoreRetry`.

### 1.4. Pipeline de CI
- **`.github/workflows/ci.yml`:** Corrigida a instalação de `tests/emulator-tools` (`npm --prefix tests/emulator-tools ci`, necessário para `run-emulators.mjs`), adicionada variável explícita `VITE_FIREBASE_API_KEY: "demo-api-key"` em builds/emuladores e upload de traces em caso de falha E2E.

---

## 2. Investigação da Vulnerabilidade Transitiva `uuid` (`functions/`)

Saída real de `npm ls uuid --all` em `functions/`:
```
functions@1.0.0
`-- firebase-admin@13.10.0
  +-- @google-cloud/firestore@7.11.6
  | `-- google-gax@4.6.1 -> uuid@9.0.1
  `-- @google-cloud/storage@7.22.0
    +-- gaxios@6.7.1 -> uuid@9.0.1
    `-- teeny-request@9.0.0 -> uuid@9.0.1
```
- **Decisão:** Mantida a versão `firebase-admin@13.10.0` (0 críticas, 0 altas, 9 moderadas em `uuid <11.1.1`). A remoção definitiva exige atualização major para `firebase-admin@^14.7.0` com validação coordenada contra Cloud Functions e Firebase Emulator em fase dedicada.

---

## 3. Pendências Documentadas (Fora de Escopo / Decisão de Produto)

- **Unitários restantes (`buildNextSeasonPlayers.test.ts`, fluxos redesenhados de UI em `AddTransferPlayer` / `ManageClauses` / `AddFinancialEntry`):** envolvem mudanças de UI/labels ou decisão de produto (`paid*` comentados em `resetPlayerBonusForNewSeason`).
- **Integração restantes (`matches.test.ts` list/concurrency, `results.test.tsx`, `dual-write-7b.test.ts`, `legacy.test.ts`, `lineup-characterization.test.ts`, `match-persistence-reads.test.ts`, `sources-overlap.test.ts`, `stats-stale-read-regression.test.tsx`):** refletem diferenças entre contratos legados e a arquitetura atual de hidratação sob demanda / transações concorrentes.
