# Plano Definitivo de Otimização (Revisão Final de Precisão Técnica)

**Data:** 23 de Dezembro de 2026  
**Status:** Pronto para aprovação e execução futura (nenhum código ou teste foi alterado nesta etapa).  
**Documentos base:** [`audit-overview.md`](./audit-overview.md), [`optimization-opportunities.md`](./optimization-opportunities.md), [`execution-and-validation-plan.md`](./execution-and-validation-plan.md) e [`second-audit.md`](./second-audit.md).

---

## 1. Esclarecimentos Técnicos da Revisão Final

1. **OPT-14 (`persistentLocalCache`) — Não recomendada nesta fase (Adiada):**
   - No Firebase SDK v12, `getDocs()` com `source: 'default'` tenta buscar no servidor sempre que há rede; portanto, `persistentLocalCache` **não garante redução de leituras faturadas** para `ServiceMatches`, `ServicePlayers`, `ServiceTable`, `AcademyService`, `ServiceClubBadges` ou `ServiceFinance`. Em `onSnapshot`, entrega o cache local imediatamente, mas ainda sincroniza com o servidor.
   - Além disso, o fluxo atual de [`AuthService`](../../src/common/services/Auth/AuthService/index.ts) não gerencia limpeza de IndexedDB no logout/troca de conta (`terminate(db)` + `clearIndexedDbPersistence(db)`), criando risco de persistência de dados entre usuários no mesmo navegador e risco de contaminação de fixtures em testes se não isolado perfeitamente.
   - **Decisão:** O ganho real de leituras e latência deve vir de **OPT-01 + OPT-02** (store em memória + hidratação sob demanda + cache granular por temporada).

2. **OPT-15 (`AllMatchesTab`) — Paginação Incremental escolhida sobre Virtualização:**
   - **Por que não virtualização:** Exigiria nova dependência, medição de altura variável dos cards, conflitava com o scroll global monitorado por `CollapsibleHeaderShell` e quebraria `useScrollAnchorRestore("all_matches", ...)` quando `#match-card-${id}` estivesse fora da janela virtualizada.
   - **Solução escolhida:** Memoizar `processMatches`, pré-indexar `matchId → season` em `Map`, memoizar `MatchesContext.Provider` e aplicar **paginação incremental** (ex.: 30 partidas por página com botão `"Mostrar mais partidas"`), expandindo automaticamente `visibleCount` até o índice da partida alvo quando houver âncora pendente em `NavigationSessionStore.peekClickAnchor("all_matches")`.

3. **OPT-16 (`ServiceFinance`) — Segurança do paralelismo e reconciliação dupla confirmadas:**
   - Cada temporada possui `season.id` distinto, isolando a chave de `localStorage` (`finance_report_${careerId}_${seasonId}`), a chave de sessão (`hydratedReportsSession`) e o caminho no Firestore. `reconcileSeasonFinancialEntries` é pura (não muta `season` nem `career`).
   - Confirmada a **reconciliação dupla** em [`getConsolidatedReport`](../../src/common/services/ServiceFinance/index.ts#L487-L540): `getReportBySeason` reconcilia na linha 467 e `getConsolidatedReport` reconcilia novamente nas linhas 513–527.
   - **Solução segura:** Usar `Promise.all(career.clubData.map(...))` preservando a ordem do array antes do flatten, remover a segunda reconciliação redundante e deduplicar chamadas concorrentes por `(careerId, seasonId)`.

4. **OPT-17 (`CareerPageContext`) — Dependências verificadas:**
   - `buttons` já usa `useMemo` em [`CareersPage/index.tsx`](../../src/pages/CareersPage/index.tsx#L79-L82) e `setSelectedCareer` é setter estável de `useState`.
   - Porém, `onOpenModal` (inline em `CareersPage`) e `requestRemoval` (inline em [`useCareerBoard.ts`](../../src/pages/CareersPage/hooks/CareerBoard/useCareerBoard.ts#L95)) **não** usam `useCallback`. Ambos (e `handleDragStart` em `useDragAndDrop`) precisam ser estabilizados antes de memoizar `contextValue`.

5. **OPT-19 — Restrita exclusivamente a `ServiceFinance`:**
   - Inspeção completa de [`ServiceOpponentPlayers/index.ts`](../../src/common/services/ServiceOpponentPlayers/index.ts) confirmou que ele **não** usa `localStorage` nem `JSON.parse`/`JSON.stringify`. A oportunidade fica restrita ao cache em memória à frente do `localStorage` em `ServiceFinance`.

---

## 2. Lista Definitiva de Otimizações

### 2.1 Otimizações Aprovadas (15 itens consolidados)

| Código Final | Origem | Descrição Objetiva | Prioridade |
| :--- | :--- | :--- | :---: |
| **F-01** | `OPT-02 + OPT-05` | Store/Context único para `useCareers` (único `onSnapshot` na sessão), integração de `getCareerById` ao cache e reaproveitamento de `state.save` em `GroupCareerPage`. | **P0** |
| **F-02** | `OPT-01` | Hidratação sob demanda de subcoleções (`matches`, `players`, `table`, `academyPlayers`) fora da `CareersPage` e cache granular por `(careerId, seasonId)`. | **P0** |
| **F-03** | `OPT-15` | `AllMatchesTab`: medir separadamente `processMatches` e renderização; `useMemo` em `processMatches`, índice `matchId → season`, `MatchesContext` memoizado e paginação incremental compatível com `useScrollAnchorRestore`. | **P1** |
| **F-04** | `OPT-16 + OPT-19` | `ServiceFinance`: paralelizar `getConsolidatedReport` com concorrência controlada (sem excesso de requisições simultâneas), preservar ordem e equivalência, eliminar reconciliação dupla, deduplicar por `(careerId, seasonId)` e cachear em memória antes do `localStorage`. | **P1** |
| **F-05** | `OPT-07` | `mergeMatchStats`: indexação $O(M \times L + P)$ em `getUnifiedPlayerLeagueStats`, $O(N)$ em `filterSupersededPlayers` e eliminação de recálculo duplo `UseSeasonView`/`useSectionView`. | **P1** |
| **F-06** | `OPT-06 + OPT-18` | `vite.config.ts` com `manualChunks` (`vendor-firebase`, `vendor-react`, `vendor-ui`), `React.lazy` para `Season`/`Geral` e lazy loading de modais pesados em `ModalManager`. | **P1** |
| **F-07** | `OPT-03` | `ServiceClubBadges`: cache em memória com invalidação em mutações de carreira e deduplicação `inFlight` (evitando ciclo de importação com `UseCareer`). | **P1** |
| **F-08** | `OPT-04` | `useAcademyTabData`: reutilizar `season.academyPlayers` e `season.players` quando já hidratados (`!== undefined`) e atualizar/invalidar ao retornar de `/Academy`. | **P1** |
| **F-09** | `OPT-17 + OPT-09` | Estabilizar `onOpenModal`, `requestRemoval`, `handleDragStart` e `CareerPageContext`; aplicar `React.memo` seletivamente apenas onde o Profiler comprovar ganho após estabilização. | **P2** |
| **F-10** | `OPT-08` | `FootballDataService`: cache em memória/sessão da lista de 500 times e deduplicação de requisições simultâneas. | **P2** |
| **F-11** | `OPT-10` | `functions/src/index.ts`: substituir `manualRecursiveDelete` sequencial por `admin.firestore().recursiveDelete(careerRef)` (sem deploy; validação estrita no Emulator e build local). | **P2** |
| **F-12** | `OPT-11` | `AcademyService.getPlayerAnnotationsAcrossSeasons`: ler memória (`career.clubData`) primeiro; para temporadas não hidratadas, buscar com saída antecipada preservando precedência e minimizando leituras Firestore. | **P2** |
| **F-13** | `OPT-13` | `index.html`: alterar `href="reset.css"` para `href="%BASE_URL%reset.css"`, respeitando `base` do Vite tanto na raiz quanto em subdiretórios. | **P3** |

### 2.2 Otimizações Descartadas ou Adiadas

| Item Original | Decisão | Justificativa Técnica |
| :--- | :---: | :--- |
| **OPT-14 (`persistentLocalCache`)** | **Adiada** | Não reduz leituras faturadas de `getDocs` online; adiciona risco de privacidade multiusuário em IndexedDB no logout e complexidade de `terminate(db)`. |
| **`OPT-09` (`React.memo` genérico)** | **Descartada na forma original** | Sem estabilizar `MatchesContext` e `CareerPageContext`, `React.memo` seria inócuo. Incorporada de forma seletiva em **F-09**. |
| **OPT-12 (`SquadTab` `useClubColors`)** | **Adiada** | Impacto desprezível; alterar apenas se `SquadTab` for modificado por outro motivo. |
| **Otimização de `useHeaderScrollCollapse`** | **Descartada (Não é problema)** | Já utiliza `requestAnimationFrame`, `{ passive: true }` e atualização direta de CSS custom properties sem re-renders. |
| **Assets em `public/` (Etapa 7F)** | **Bloqueada por requisito** | Todas as imagens (troféus, `Logo.png`, `bolaDeOuro.jpeg` e imagens do México) devem ser preservadas integralmente. |

---

## 3. Ordem Definitiva de Implementação e Dependências

```mermaid
flowchart LR
    P1["Fase 1: Higiene, APIs e Backend<br/>(F-13, F-10, F-12 | F-11 isolado em functions/)"]
    P2["Fase 2: Bundle e Code Splitting<br/>(F-06)"]
    P3["Fase 3: Store Único e Grupo<br/>(F-01 — já preparado para F-02)"]
    P4["Fase 4: Hidratação Sob Demanda e Caches<br/>(F-02, F-07, F-08)"]
    P5["Fase 5: Finanças e CPU/Estatísticas<br/>(F-04, F-05)"]
    P6["Fase 6: Renderização e UI<br/>(F-03, F-09)"]

    P1 --> P2 --> P3 --> P4 --> P5 --> P6
```

*Regra de isolamento:* Cada fase deve ser validada e aprovada integralmente antes de iniciar a seguinte. `F-11` (`functions/src/index.ts`) deve ser validada e deployada/testada separadamente do frontend.

---

## 4. Detalhamento por Fase: Riscos, Testes Obrigatórios e Critérios de Conclusão

### Fase 1 — Higiene, API Externa, Anotações e Cloud Function (`F-13`, `F-10`, `F-12` + `F-11` separado)
- **Dependências:** Nenhuma.
- **Riscos:**
  - `F-12`: perder precedência do primeiro `seasonId` com `annotations` ao paralelizar `Promise.all`.
  - `F-11`: comportamento de `recursiveDelete` no Emulator com `firebase-admin` 11.11.0.
- **Testes obrigatórios:** `typecheck`, `typecheck:tests`, `lint`, `test:run`, `cd functions && npm run build`; novos testes unitários para `FootballDataService` (1 `fetch` para chamadas repetidas) e `getPlayerAnnotationsAcrossSeasons` (ordem de precedência); teste de integração no Emulator para `deleteCareerRecursive`.
- **Critérios de conclusão:** Exit code 0 em todas as checagens; `reset.css` retornando `200 text/css` em rota aninhada no `vite preview`; `FootballDataService` com 1 chamada HTTP por sessão.

### Fase 2 — Bundle e Code Splitting (`F-06`)
- **Dependências:** Fase 1 concluída.
- **Riscos:** Dependência circular entre chunks no Rollup ou flash de `<Load />` em `CareersPage → Season`.
- **Testes obrigatórios:** `npm run build` comparando tamanhos em `dist/assets/`; `test:run`; `test:integration`; teste E2E em `vite preview` validando o ganho real no carregamento inicial de `/` (bytes transferidos/parseados), dependências entre chunks, carregamento das rotas SPA e abertura sem erro de todos os modais do `ModalManager`.
- **Critérios de conclusão:** Redução mensurável do chunk inicial frente aos 2,14 MB atuais; zero erros de chunk/Suspense nas rotas SPA.

### Fase 3 — Store Único de `useCareers` e Fluxo de Grupo (`F-01`)
- **Dependências:** Fase 2 concluída. Contrato do store já deve prever metadados vs. temporadas hidratadas para a Fase 4.
- **Riscos:** Vazamento de estado em memória na troca de usuário (`onAuthStateChanged(null)` deve limpar o store); dados desatualizados em `GroupCareerPage` se `state.save` for usado sem checar `updatedAt`.
- **Testes obrigatórios:** `useCareers.test.ts`, `seasonAddCacheHydration.test.ts`, `test:integration` (`groups.test.ts`); medição no Emulator contando `onSnapshot` na jornada `CareersPage → Season → ComparePlayers → Season` e `CareersPage → CareerGroup`.
- **Critérios de conclusão:** Exatamente 1 `onSnapshot` de `careers` ativo durante toda a sessão autenticada; `CareersPage → CareerGroup` sem re-hidratação redundante; suítes 100% aprovadas.

### Fase 4 — Hidratação Sob Demanda e Caches de Escudos/Base (`F-02`, `F-07`, `F-08`)
- **Dependências:** Fase 3 concluída.
- **Riscos:**
  - Quebra de fluxos que assumem `clubData` completo (`StatsSummary`, `ServiceSeasons.addSeason` com `academyPlayers`, `Geral`, `ComparePlayers`, `UseOpenTransfersModal`).
  - Dados obsoletos em `AcademyTab` após voltar de `/Academy` ou em `ServiceClubBadges` após editar clube.
  - Ciclo de importação entre `UseCareer` e `ServiceClubBadges`.
- **Testes obrigatórios:** `typecheck`, `lint`, `test:run`, `test:integration` completos; novos testes unitários para hidratação sob demanda, invalidação de `ServiceClubBadges` e retorno de `/Academy`; **medição dirigida (Playwright + Emulator)** nos perfis `small`, `medium` e `large` para `Login → CareersPage`, `CareersPage → StatsSummary`, `Season → salvar partida` e `AcademyTab`.
- **Critérios de conclusão:** `Login → CareersPage` no perfil `large` conclui abaixo do timeout de 30 s com zero leituras de subcoleções antes da demanda; editar temporada ativa não re-hidrata temporadas anteriores; zero regressões funcionais.

### Fase 5 — Finanças e Otimização Algorítmica (`F-04`, `F-05`)
- **Dependências:** Fase 4 concluída.
- **Riscos:** Divergência sutil em cálculos financeiros (`reconcileSeasonFinancialEntries`) ou em regras de identidade de atletas (`isSamePlayerId` / `absorbContracts`) em `mergeMatchStats`.
- **Testes obrigatórios:** Testes de equivalência estrita (`toEqual`) antes vs. depois para `getConsolidatedReport` e `augmentCareerWithMatchStats` / `filterSupersededPlayers` (cobrindo casos de borda e fixture `large`); micro-benchmark de tempo de CPU; `test:run` e `test:integration`.
- **Critérios de conclusão:** Saída 100% idêntica nos testes de equivalência; redução mensurável no tempo de `augmentCareerWithMatchStats` e eliminação das chamadas sequenciais/duplicadas em `ServiceFinance`.

### Fase 6 — Renderização `AllMatchesTab` e Estabilização de Contexts (`F-03`, `F-09`)
- **Dependências:** Fase 5 concluída.
- **Riscos:** Paginação incremental ocultar `#match-card-${id}` alvo do `useScrollAnchorRestore` (mitigação obrigatória: expandir `visibleCount` automaticamente quando houver âncora pendente).
- **Testes obrigatórios:** Testes unitários/integração de `AllMatchesTab` (filtros, modo `Geral`, edição e retorno com `useScrollAnchorRestore`) e `CareersPage` (drag-and-drop); medição via React Profiler (`actualDuration` / commits) antes vs. depois.
- **Critérios de conclusão:** Restauração de âncora preservada mesmo para partidas além da primeira página; redução comprovada de commits/tempo de render no Profiler ao filtrar/arrastar cards.
