# Estabilização das Suítes, Confiabilidade dos Testes e Consolidação do CI — Fase D19

Este documento registra o inventário das 91 falhas legadas (44 unitárias e 47 de integração), o agrupamento por causa raiz, as correções aplicadas na Fase D19, a investigação das vulnerabilidades em `uuid` e os resultados das rodadas de validação.

---

## 1. Inventário e Agrupamento por Causa Raiz

### 1.1. Falhas Unitárias (44 -> 38)

| Grupo / Causa Raiz | Arquivos Afetados | Ação na D19 |
| --- | --- | --- |
| Mocks de `Getters` desatualizados (ausência de `invalidateSeasonCache` / `hydrateSeasonOnDemand`) | `comprehensiveTransfers.test.tsx`, `transferSaleClauses.test.tsx`, `seasons.test.ts` | **Corrigido** (3 falhas eliminadas) |
| Mock de `ServiceCareerGroup` sem `revalidateIfStale` | `stateNavigationViews.test.tsx` | **Corrigido** (1 falha eliminada) |
| Expectativa desatualizada no formato de cópia com data | `tournamentWorkspaceCopy.test.tsx` | **Corrigido** (1 falha eliminada) |
| Evolução de labels/placeholders/fluxos de UI em transferências, empréstimos e financeiro | `clauseCardAndTransferEditIntegration.test.tsx`, `editLoanSingleScreen.test.tsx`, `editTransfersUnifiedScreen.test.tsx`, `financialTransfersAndClausesIntegration.test.tsx`, `manageClausesExitLoansVisibility.test.tsx`, `manageClausesProposalClubInline.test.tsx`, `objectiveBonusLeagueAutoSettlement.test.tsx`, `playerModalLoanActions.test.tsx`, `proposalClubClausesScreen.test.tsx`, `proposalConfirmationModal.test.tsx`, `renewPlayerScreen.test.tsx`, `salaryManualEditAndProtection.test.tsx` | **Pendente** (requer revisão funcional das telas/contratos de UI) |
| Migração para hidratação sob demanda em `getAllCareers` | `reliabilityAudit.test.ts`, `sources.test.ts` | **Pendente** (testes ainda esperam hidratação eager na listagem) |
| Regra de reset de bônus `paid` entre temporadas | `buildNextSeasonPlayers.test.ts` | **Pendente** (decisão de produto: campos `paid*` comentados em `resetPlayerBonusForNewSeason`) |
| Contratos de persistência/identidade de escalação | `persistence.test.tsx`, `playerIdentity.test.ts` | **Pendente** |

### 1.2. Falhas de Integração (47 mantidas)

- **Retry automático (`withFirestoreRetry` / `runTransaction`) vs. hooks `failOnce`:** Em `academy.test.ts`, `deletion.test.ts`, `seasons.test.ts`, `feedback.test.tsx`, `opponent-cards-persistence.test.ts` e `results.test.tsx`, os serviços passaram a realizar retry transparente de falhas transitórias (`unavailable`), fazendo com que `failOnce` (1 falha injetada) seja recuperada com sucesso em vez de rejeitar a operação.
- **Metadados `updatedAt` e precedência de hidratação sob demanda:** Em `deletion.test.ts` (`[B08]`), `dual-write-7b.test.ts`, `legacy.test.ts`, `lineup-characterization.test.ts`, `match-persistence-reads.test.ts`, `matches.test.ts`, `sources-overlap.test.ts` e `stats-stale-read-regression.test.tsx`, as asserções refletem snapshots ou estruturas anteriores às mudanças de hidratação/concorrência.

---

## 2. Investigação de Vulnerabilidades em `uuid` (`functions/`)

- **Advisory:** `GHSA-w5hq-g745-h8pq` (severidade moderada, `uuid <11.1.1`: *Missing buffer bounds check in v3/v5/v6 when buf is provided*).
- **Cadeia:** `firebase-admin@13.10.0` / `firebase-functions@6.6.0` -> `@google-cloud/firestore`, `@google-cloud/storage` -> `gaxios`, `google-gax`, `teeny-request` -> `uuid`.
- **Exposição real:** As Cloud Functions do projeto (`getSharedClubCatalog`, `getFootballDataTeamsCatalog`, `deleteCareerRecursive`) não chamam `uuid.v3/v5/v6` com argumento `buf` controlado pelo usuário.
- **Caminho de atualização:** A correção exige atualização major de `firebase-admin` para `^14.7.0` (e alinhamento de `firebase-functions`), evitando `npm audit fix --force` ou `overrides` arbitrários que possam quebrar o Emulator atual.

---

## 3. Pipeline de CI e Testes E2E

- `.github/workflows/ci.yml` atualizado com o job `e2e-playwright` (`npx playwright install --with-deps chromium` + `npm run test:e2e` com Emulators e limpeza garantida em `if: always()`).
- Mantidos todos os jobs `frontend-quality`, `functions-quality` e `integration-emulators`, sem deploy automático e sem secrets reais.
