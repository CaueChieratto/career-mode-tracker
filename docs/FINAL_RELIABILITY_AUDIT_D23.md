# Auditoria Final de Confiabilidade e Estabilização — Fase D23

**Projeto:** Career Mode Tracker  
**Branch / HEAD de referência:** `main` @ `d0614fc`  
**Escopo:** Resolução dos conflitos arquiteturais remanescentes da Fase D22, investigação de instabilidade do Firebase Emulator, auditoria das alterações de produção D22 e consolidação das validações pré-liberação (sem commit, push, merge ou deploy).

---

## 1. Resumo Comparativo (D22 vs D23)

| Métrica / Suíte | Baseline D22 | Resultado Final D23 | Status |
| --- | --- | --- | --- |
| Testes unitários (`npm run test:run`) — Rodada 1 | `1.839 passed \| 6 failed` (204 arquivos) | `1.847 passed \| 0 failed` (204 arquivos, `261.21s`) | Aprovado |
| Testes unitários (`npm run test:run`) — Rodada 2 | Não aplicável (6 falhas persistentes) | `1.847 passed \| 0 failed` (204 arquivos, `229.34s`) | Determinístico |
| Testes de integração (`npm run test:integration`) — Rodada 1 | `246 passed \| 8 failed` (32 arquivos) | `254 passed \| 0 failed` (32 arquivos, `201.05s`) | Aprovado |
| Testes de integração (`npm run test:integration`) — Rodada 2 | `245 passed \| 9 failed` (32 arquivos) | `254 passed \| 0 failed` (32 arquivos, `208.32s`) | Determinístico |
| Testes E2E (`npm run test:e2e`) | `3/3 passed` | `3 passed` (`37.9s`) | Aprovado |
| Typecheck App (`npm run typecheck`) | Aprovado | `tsc -b` — código `0` | Aprovado |
| Typecheck Testes (`npm run typecheck:tests`) | Aprovado | `tsc -p tsconfig.test.json --noEmit` — código `0` | Aprovado |
| Lint (`npm run lint`) | Aprovado (warnings pré-existentes) | `eslint .` — `0 errors, 8 warnings` pré-existentes | Aprovado |
| Build Frontend (`npm run build`) | Aprovado | `✓ built in 22.46s` | Aprovado |
| Build Functions (`cd functions && npm run build`) | Aprovado | `tsc` — código `0` | Aprovado |
| Auditoria de dependências Functions (`npm audit --omit=dev`) | Pendente (`uuid`) | `9 moderate` (`uuid <11.1.1`, `GHSA-w5hq-g745-h8pq`), `0 critical`, `0 high` | Sem críticos/altos |

> Nota: O total de casos unitários passou de `1.845` (`1.839 + 6`) para `1.847` devido à inclusão de 2 novos testes unitários em `src/test/lineupQuotaFallback.test.ts` cobrindo `ServiceLineup.saveLineupTransactional`. Nenhum teste foi removido, desativado ou marcado com `.skip`/`.todo`/`.only`.

---

## 2. Causas-Raiz Resolvidas por Frente

### 2.1. Frente A — 6 Falhas Unitárias (Contratos de Transferência, Empréstimo e Cláusulas)

1. **`editTransfersUnifiedScreen.test.tsx` (2 falhas) e `clauseCardAndTransferEditIntegration.test.tsx` (4 falhas):**
   - **Causa-raiz:** Refatorações consolidadas no produto haviam movido `buyValue` (compra) e `sellValue` (venda) para a etapa dedicada de Cláusulas do Clube, mantido `!isRenewal` em `ProposalClauseCard` (bloqueando o botão de edição de cláusula em propostas de renovação) e substituído o campo livre `loanDuration` por `CustomSelect` com as opções `"Curto prazo"`, `"1 ano"` e `"2 anos"`. Além disso, ao editar ou aplicar propostas legadas de empréstimo em `useTransferForm`, valores numéricos ou textuais como `"0.5"`, `"0.6"`, `"curto"` ou `"2"` precisavam de normalização explícita para corresponder às opções do `CustomSelect`.
   - **Decisão e implementação:**
     - Em `src/layout/SectionView/features/ClubTabs/SquadTab/views/TransferPlayer/hooks/useTransferForm/index.ts`, foi adicionada a função `formatLoanDurationOption` para normalizar `loanDuration` tanto em `editTransfer` quanto em `applyProposalData` para `"Curto prazo"`, `"2 anos"` ou `"1 ano"`.
     - Em `src/test/editTransfersUnifiedScreen.test.tsx`, o caso de edição de venda passou a validar o contrato vigente (`sellValue` ausente de `TransferPlayerScreen` e envio correto de `transferValue: "120m"` no `editSpy`), e o caso de edição de empréstimo passou a validar o valor `"1 ano"` no `combobox`.
     - Em `src/test/clauseCardAndTransferEditIntegration.test.tsx`, os 3 cenários do Ponto 4 passaram a verificar o preenchimento de `fromClub` sem duplicar `buyValue` na Etapa 1, comprovando via `renderHook(() => useAddTransferPlayerForm(...))` que `formValues.buyValue` e `formValues.transferFee` preservam `"55M"` / `"145,80M"` mesmo quando `formState.buyValue` inicia vazio; o cenário de renovação do Ponto 5 passou a validar `!isRenewal` (ausência de `btn-edit-proposal-transfer`) e o disparo de `onEditPlayer(renewalProposal)` via `btn-edit-player-proposal-prop_renovacao_gavi`.

### 2.2. Frente B — 5 Conflitos de Persistência e Concorrência (Batch Zero-Read vs Transação Autoritativa)

- **Causa-raiz:** Existia tensão arquitetural entre dois contratos legítimos de persistência de partidas:
  1. `ServiceLineup.saveLineupToMatch` utiliza `writeBatch` sem leituras prévias (`0` reads, com reconciliação por delta via `previousPlayerStats` e fallback para `setDoc` em caso de cota/`429`) para evitar erros `429 batchGet` na operação padrão da UI.
  2. Fluxos concorrentes de reconciliação estatística (como `dual-write-7b.test.ts` [F], `stats-stale-read-regression.test.tsx` [T3] e `lineup-characterization.test.ts` [C3]) e `ServiceMatches.savePlayerStatsToSubcollection` exigem leitura autoritativa única do documento pai dentro de `runTransaction` para evitar ressuscitação de atletas removidos, preservação de estatísticas ausentes em snapshots obsoletos do cliente e atomicidade transacional.
- **Decisão e implementação:**
  - Em `src/pages/Match/services/ServiceLineup/index.ts`:
    - Extraído o helper puro compartilhado `computeLineupStatsDelta` para evitar duplicação.
    - Preservado `ServiceLineup.saveLineupToMatch` como `writeBatch` atômico com `0` leituras e fallback de cota.
    - Adicionado `ServiceLineup.saveLineupTransactional` usando `runTransaction(db, ..., { maxAttempts: 5 })` com exatamente `1` leitura de `transaction.get(matchRef)` (`0` varreduras `getDocs`), preservando `playerStats` autoritativos do servidor para atletas ativos ausentes de arrays obsoletos do cliente, aplicando deltas do chamador, removendo `effectiveRemovedIds`, validando o limite físico de `500` writes e mantendo o fallback de cota.
  - Em `src/test/lineupQuotaFallback.test.ts`, adicionados 2 testes unitários cobrindo `saveLineupTransactional` (preservação de stats ausentes no snapshot cliente + fallback de cota).
  - Nos testes de integração (`dual-write-7b.test.ts`, `lineup-characterization.test.ts`, `stats-stale-read-regression.test.tsx`, `match-persistence-reads.test.ts` e `lineup.test.ts`), os cenários foram alinhados aos respectivos contratos reais sem relaxar asserções nem remover cenários: `MatchStats`, `MatchDetails`, `Lineup` (`saveLineupToMatch`) e `Delete` mantêm `blockReads()` (`0` reads), enquanto `savePlayerStatsToSubcollection` e `saveLineupTransactional` validam `0` `getDocs` e `1` `getDoc(matchRef)` dentro da transação, incluindo comprovação em `lineup.test.ts` de aborto atômico + retry explícito em falha permanente (`permission-denied`) e recuperação automática em erro transitório (`unavailable`).

### 2.3. Frente C — 3 Conflitos de Identidade de Jogadores e Propagação de Cache (`sources-overlap.test.ts`)

1. **Prioridade de identificação em `src/common/utils/playerIdentity.ts`:**
   - **Causa-raiz:** Embora o contrato documentado de `getPlayerIdentityKey` exigisse separação de homônimos por ID, uma verificação incondicional de `name + nation` precedia `playedWithUs`, `academyData.id` e `player.id`, colapsando homônimos com IDs distintos e separando o mesmo jogador quando seu nome era atualizado entre temporadas.
   - **Decisão e implementação:** Mantida a exceção explícita apenas para os saves legados em `STRICT_NAME_NATION_CAREER_IDS` (`"save-1786982104992"` e `"08cdf868-51b0-4d3a-9d2d-8dacc2fc90a7"`). Nos demais casos, a prioridade passa a ser: `playedWithUs` (removendo prefixo `"academy-"`) -> `academyData.id` (removendo prefixo `"academy-"`) -> `id` removendo `"academy-"` -> `player.id` persistente -> fallback `name + normalizeNationForIdentity(nation, careerId)` somente quando não há identificador confiável.
   - **Testes atualizados:** `src/test/playerIdentity.test.ts`, `src/test/seasonConfigAndGroupCareer.test.ts` e `src/test/statistics.test.ts`, validando explicitamente separação de homônimos com IDs diferentes, unificação de atleta renomeado com mesmo ID e fallback sem ID.
2. **Propagação de cache após `updatePlayerStatsLeagues` em `src/common/services/ServicePlayers/PlayersStatsService.ts`:**
   - **Causa-raiz:** `updatePlayerStatsLeagues` atualizava `updatedAt` no Firestore sem propagar o timestamp e a temporada atualizada para o cache em memória quando `clubData` possuía temporadas hidratadas, fazendo `getAllCareers` (`onSnapshot`) observar estado desatualizado sem disparar releitura de subcoleção.
   - **Decisão e implementação:** Ao concluir `updatePlayerStatsLeagues`, o serviço agora propaga `updateCachedCareer({ ...career, updatedAt: nextUpdatedAt, clubData: updatedClubData })` quando há temporadas hidratadas. O mock parcial de `Getters` em `src/test/bugfixPlanEightItems.test.tsx` foi atualizado com `updateCachedCareer: vi.fn()`.

### 2.4. Frente D e Frente E — Estabilização do Emulator e Auditoria D22 em Produção

1. **Auditoria de `src/common/helpers/Getters/index.ts` (Frente E):**
   - Identificado risco de reutilização indevida de cache hidratado em troca de sessão/UID e marcação prematura de hidratação completa. Corrigido com `hydratedCareerIds.clear()` quando `lastCacheUid !== uid` em `getAllCareers`, e remoção de `career.id` de `hydratedCareerIds` em `updateCachedCareer` sempre que `!allSeasonsHydrated`.
   - Auditados `src/common/services/ServiceMatches/index.ts`, `src/test/serviceFinanceSessionIsolation.test.ts` e `tests/integration/concurrency-audit-d22.test.ts` sem achados críticos pendentes.
2. **Causa-raiz da oscilação no Firebase Emulator (Frente D — `legacy.test.ts` e `lineup-adddetails-sync.test.tsx`):**
   - A execução em `vitest.integration.config.ts` com `threads` padrão através de 32 arquivos mistos (`node` e `jsdom`) gerava timeouts ocasionais de RPC SSR no Vite (`legacy.test.ts`) e contenção de stream `Listen` do `@grpc/grpc-js` (`RESOURCE_EXHAUSTED`) contra o Emulator no Windows, colocando o cliente Firestore em backoff de rede durante `getDocFromServer` em `lineup-adddetails-sync.test.tsx`. Além disso, `clearSessionCaches()` emitia centenas de `ReferenceError` pela ausência de `sessionStorage` em ambiente `node`.
   - **Correções aplicadas:**
     - `vitest.integration.config.ts`: definido `pool: "forks"` para isolar os ambientes `node` e `jsdom` por processo.
     - `tests/integration/setup.ts`: adicionado stub em memória para `globalThis.sessionStorage` ao lado de `localStorage`.
     - `tests/integration/lineup-adddetails-sync.test.tsx`: aguardada a estabilização explícita da reidratação em segundo plano (`loading === false` e `homeScore === 3`) antes de ler o estado sincronizado.
     - `tests/integration/helpers.ts`: em `read()` e `list()`, reset do backoff de rede do SDK (`disableNetwork`/`enableNetwork`) e tentativa única de repetição **exclusivamente** quando `boundary.hook` não está definido e o erro é transitório (`unavailable` ou `"Failed to get document from server"`), preservando integralmente falhas reais ou injetadas pelos testes.

---

## 3. Arquivos Alterados e Criados na Fase D23

### Código de Produção
- `src/layout/SectionView/features/ClubTabs/SquadTab/views/TransferPlayer/hooks/useTransferForm/index.ts`
- `src/pages/Match/services/ServiceLineup/index.ts`
- `src/common/utils/playerIdentity.ts`
- `src/common/helpers/Getters/index.ts`
- `src/common/services/ServicePlayers/PlayersStatsService.ts`

### Testes e Infraestrutura de Testes
- `src/test/clauseCardAndTransferEditIntegration.test.tsx`
- `src/test/editTransfersUnifiedScreen.test.tsx`
- `src/test/lineupQuotaFallback.test.ts`
- `src/test/playerIdentity.test.ts`
- `src/test/seasonConfigAndGroupCareer.test.ts`
- `src/test/statistics.test.ts`
- `src/test/bugfixPlanEightItems.test.tsx`
- `tests/integration/dual-write-7b.test.ts`
- `tests/integration/lineup-characterization.test.ts`
- `tests/integration/stats-stale-read-regression.test.tsx`
- `tests/integration/match-persistence-reads.test.ts`
- `tests/integration/lineup.test.ts`
- `tests/integration/lineup-adddetails-sync.test.tsx`
- `tests/integration/helpers.ts`
- `tests/integration/setup.ts`
- `vitest.integration.config.ts`

### Documentação
- `docs/FINAL_RELIABILITY_AUDIT_D23.md`

---

## 4. Pendências Conhecidas para Liberação em Produção

### Dependem de Acesso Externo / Firebase Console / CLI Autenticado
1. **Regras de Segurança do Firestore (`firestore.rules`):** Recuperar, auditar e versionar as regras reais de produção do projeto (`firebase.json` atualmente declara apenas `functions`). Não implantar `tests/integration/firestore.test.rules` em produção.
2. **Segredos e Parâmetros de Cloud Functions:** Configurar e rotacionar em produção `FOOTBALL_DATA_API_TOKEN` (via Secret Manager) e `SHARED_CATALOG_UID` (via variável/parâmetro de ambiente das Functions).
3. **Firebase App Check:** Habilitar e impor verificação via App Check no Firebase Console e nas funções callable.
4. **CI Remoto (`.github/workflows/ci.yml`):** Acionar e validar a execução completa no GitHub Actions após commit/push devidamente autorizados.

### Resolvível no Repositório (Quando Autorizado)
5. **Vulnerabilidade Transitiva em `functions/` (`uuid <11.1.1` / `GHSA-w5hq-g745-h8pq`):** `cd functions && npm audit --omit=dev` aponta 9 vulnerabilidades moderadas transitivas sob `firebase-admin` / `@google-cloud/firestore` / `@google-cloud/storage` (0 críticas, 0 altas). A correção exige migração controlada de versão major (`firebase-admin` para `14.7.0` e `firebase-functions` compatível), não autorizada neste escopo.

---

## 5. Governança Git

Todas as alterações de fases anteriores e da Fase D23 permanecem no working tree local na branch `main` (`d0614fc`), sem execução de `git commit`, `git push`, `git merge` ou `deploy`.
