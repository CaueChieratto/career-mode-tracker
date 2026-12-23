# Catálogo de Oportunidades de Otimização (OPT-01 a OPT-13)

Classificação das evidências:
- **Comprovado por código:** comportamento observado diretamente nos arquivos-fonte atuais.
- **Comprovado por build:** observado diretamente nos artefatos gerados em `dist/assets/`.
- **Suspeita fundamentada:** efeito esperado em escala (perfil `medium`/`large`) inferido a partir da estrutura de código, pendente de medição comparativa.

---

## Resumo por Prioridade

| ID | Título Curto | Prioridade | Categoria | Status da Evidência |
| :--- | :--- | :---: | :--- | :--- |
| **OPT-01** | Hidratação integral de subcoleções em `getAllCareers` e cache por carreira inteira | **P0 (Crítica)** | Firestore / Rede | Comprovado por código |
| **OPT-02** | `useCareers()` sem store/context compartilhado (múltiplos `onSnapshot`) | **P0 (Crítica)** | Firestore / Estado | Comprovado por código |
| **OPT-03** | `ServiceClubBadges` sem cache (varreduras repetidas de `careers`) | **P1 (Alta)** | Firestore / Rede | Comprovado por código |
| **OPT-04** | `useAcademyTabData` re-busca `academyPlayers` e `players` já hidratados | **P1 (Alta)** | Firestore / Rede | Comprovado por código |
| **OPT-05** | `GroupCareerPage` ignora `state.save` e `getCareerById` ignora `listCareersCache` | **P1 (Alta)** | Firestore / Navegação | Comprovado por código |
| **OPT-06** | Chunk principal de 2,14 MB sem `manualChunks` e sem lazy de `Season`/`Geral` | **P1 (Alta)** | Bundle / Carregamento | Comprovado por build e código |
| **OPT-07** | Complexidade $O(P \times M \times L)$ e $O(N^2)$ em `mergeMatchStats` | **P1 (Alta)** | CPU / Algoritmo | Comprovado por código |
| **OPT-08** | `FootballDataService` sem cache da lista de 500 times | **P2 (Média)** | API Externa / Rede | Comprovado por código |
| **OPT-09** | Ausência de `React.memo` em listas de cards (`MatchCard`, `PlayerCard`, etc.) | **P2 (Média)** | Renderização React | Comprovado por código |
| **OPT-10** | `deleteCareerRecursive` sequencial em `functions/src/index.ts` | **P2 (Média)** | Cloud Functions | Comprovado por código |
| **OPT-11** | `getPlayerAnnotationsAcrossSeasons` sequencial em `AcademyService` | **P2 (Média)** | Firestore / Latência | Comprovado por código |
| **OPT-12** | `SquadTab` recalcula `useClubColors` fora do `SeasonThemeContext` | **P3 (Baixa)** | Renderização / Estado | Comprovado por código |
| **OPT-13** | `reset.css` com caminho relativo em `index.html` | **P3 (Baixa)** | Carregamento / Higiene | Comprovado por código |

---

## Detalhamento Técnico

### OPT-01 — Hidratação integral em `getAllCareers` e invalidação global de cache
- **Prioridade:** P0 (Crítica) — **Classificação:** Comprovado por código.
- **Arquivos envolvidos:**
  - [`src/common/helpers/Getters/index.ts`](../../src/common/helpers/Getters/index.ts) (`getAllCareers`, `hydrateSeasonSubcollections`, `listCareersCache`)
  - [`src/pages/CareersPage/components/CareerCard/components/SummarySection/index.tsx`](../../src/pages/CareersPage/components/CareerCard/components/SummarySection/index.tsx)
  - [`src/pages/CareersPage/index.tsx`](../../src/pages/CareersPage/index.tsx)
- **Como funciona hoje & causa real:**
  - Ao abrir `CareersPage`, `getAllCareers` assina `users/{uid}/careers` e executa `hydrateSeasonSubcollections(..., includeAcademy = true)` para **todas** as temporadas de **todas** as carreiras, disparando 4 `getDocs` (`matches`, `players`, `table`, `academyPlayers`) por temporada.
  - Entretanto, `CareersPage` exibe apenas metadados do documento raiz da carreira (nome, técnico, escudo, troféus, contagem de temporadas); o único consumidor de subcoleções na `CareersPage` é `StatsSummary`, que inicia recolhido (`showStats = false`).
  - Além disso, `listCareersCache` indexa por `career.id` usando `career.updatedAt`. Qualquer alteração na temporada ativa invalida a carreira inteira e força nova leitura de todas as temporadas antigas já finalizadas.
- **Abordagem proposta:**
  1. Separar o carregamento leve de metadados para `CareersPage` (ou hidratar sob demanda apenas quando o usuário abre `StatsSummary`, entra em uma carreira/temporada ou precisa calcular estatísticas consolidadas em `Geral`/`ComparePlayers`).
  2. Granularizar o cache por `(careerId, seasonId)` usando `season.updatedAt` (ou versão por temporada), evitando re-hidratar temporadas históricas quando apenas a temporada ativa é editada.
  3. Persistir metadados seguros em `sessionStorage`/IndexedDB ou manter cache sobrevivente entre rotas SPA.
- **Benefícios esperados:** Redução drástica de leituras faturadas no Firestore no login/abertura da `CareersPage` (de $4 \times \sum \text{temporadas}$ para ~1 query de coleção `careers`) e eliminação de travamentos em contas com múltiplas carreiras longas (perfil `large`).
- **Efeitos colaterais e riscos de regressão:** Alto risco se consumidores assumirem que `career.clubData[i].players` ou `matches` estão sempre preenchidos antes de entrar na temporada (ex.: `ServiceSeasons.addSeason` verifica `previousSeason.academyPlayers === undefined`; `StatsSummary` ao expandir; `Geral` e `ComparePlayers`). Exige contrato explícito de hidratação sob demanda (`ensureCareerHydrated` / `ensureSeasonHydrated`).
- **Impacto financeiro (Firestore):** Muito alto — reduz leituras no cold start e a cada salvamento.
- **Como comprovar:** Contar operações lógicas e documentos entregues no Firestore Emulator na jornada `Login → CareersPage` e `Season → salvar partida` nos perfis `medium` e `large`.

---

### OPT-02 — `useCareers()` sem store ou Context compartilhado
- **Prioridade:** P0 (Crítica) — **Classificação:** Comprovado por código.
- **Arquivos envolvidos:**
  - [`src/common/hooks/Career/UseCareer/index.ts`](../../src/common/hooks/Career/UseCareer/index.ts)
  - Chamadores: `CareersPage`, `AddSeasons`, `UseSeasonView`, `UseSeasonData`, `Academy`, `useCompareCareerData`, `Players`.
- **Como funciona hoje & causa real:**
  - `useCareers()` mantém `useState` local por componente. Embora exista `careerUpdaters` para propagar mutações otimistas locais, cada instância montada cria sua própria inscrição `onAuthStateChanged` + `ServiceCareer.getAll` (`onSnapshot`).
  - Na navegação SPA entre rotas (ex.: `CareersPage → Season → ComparePlayers`), o componente anterior desmonta (cancelando o `onSnapshot`) e o novo remonta (abrindo um novo `onSnapshot` e recebendo todos os documentos da coleção `careers` novamente). Se dois hooks coexistirem na mesma tela, há listeners duplicados.
- **Abordagem proposta:** Centralizar a assinatura de `ServiceCareer.getAll` em um `CareersProvider` no topo da árvore autenticada (ou store singleton com contagem de referências em módulo + `useSyncExternalStore`), mantendo a assinatura única ativa enquanto o usuário estiver autenticado.
- **Benefícios esperados:** Elimina recriações de `onSnapshot` e re-entregas de documentos da coleção `careers` em transições SPA; elimina estado `loading` intermediário ao trocar entre `CareersPage`, `Season`, `Geral`, `ComparePlayers` e `Academy`.
- **Efeitos colaterais e riscos de regressão:** Médio — precisa garantir limpeza correta no logout (`auth.currentUser === null`) e compatibilidade com os testes unitários em `src/test/useCareers.test.ts`.
- **Impacto financeiro (Firestore):** Médio/Alto — evita novas leituras de `onSnapshot` a cada mudança de rota SPA.
- **Como comprovar:** Contar chamadas `onSnapshot` e `getDocs` durante navegação completa `CareersPage → Season → ComparePlayers → Season` no Emulator, além de manter `useCareers.test.ts` verde.

---

### OPT-03 — `ServiceClubBadges` sem cache em memória
- **Prioridade:** P1 (Alta) — **Classificação:** Comprovado por código.
- **Arquivos envolvidos:**
  - [`src/common/services/ServiceClubBadges/index.ts`](../../src/common/services/ServiceClubBadges/index.ts) (`findTeamAcrossUserCareers`, `findTeamInSpecialUserCareers`, `getAvailableClubsCatalog`, `resolveClubBadge`, `resolveClubColors`).
- **Como funciona hoje & causa real:**
  - Cada chamada a `resolveClubBadge`, `resolveClubColors` ou `getAvailableClubsCatalog` executa `getDocs(collection(db, users/${uid}/careers))` (e também do `specialUserId` quando configurado).
  - Não há cache em memória com TTL ou invalidação por mutação, nem deduplicação de chamadas concorrentes. Se escudo e cor do mesmo clube forem resolvidos separadamente, ocorrem até 4 `getDocs` completos de coleções `careers`.
- **Abordagem proposta:** Adicionar cache em memória (TTL curto ou invalidado ao salvar/editar carreira) e `inFlightPromise` para deduplicar buscas simultâneas do catálogo do usuário atual e do `specialUserId`, além de reaproveitar a lista de carreiras já carregada em memória quando disponível.
- **Benefícios esperados:** Redução de dezenas de leituras repetidas em fluxos de criação de carreira, adição de adversários e tabelas.
- **Efeitos colaterais e riscos de regressão:** Baixo — se um usuário editar a cor de um clube, o cache do usuário atual precisa ser invalidado em `ServiceCareer.editCareer` / `saveCareer`.
- **Impacto financeiro (Firestore):** Médio/Alto — elimina leituras repetidas na coleção `careers` e na conta de catálogo especial.
- **Como comprovar:** Teste unitário com spy em `getDocs` validando 1 única leitura para múltiplas chamadas sequenciais/paralelas de `resolveClubBadge` e `resolveClubColors`.

---

### OPT-04 — `useAcademyTabData` re-busca `academyPlayers` e `players` já hidratados
- **Prioridade:** P1 (Alta) — **Classificação:** Comprovado por código.
- **Arquivos envolvidos:**
  - [`src/layout/SectionView/features/ClubTabs/AcademyTab/hooks/useAcademyTabData/index.ts`](../../src/layout/SectionView/features/ClubTabs/AcademyTab/hooks/useAcademyTabData/index.ts)
- **Como funciona hoje & causa real:**
  - Mesmo quando `isActive === true` e `season.academyPlayers` e `season.players` já foram carregados em `career.clubData` por `Getters/index.ts`, o hook executa `Promise.all([AcademyService.getPlayersAcademy, AcademyService.getTournamentsAcademy, PlayersCrudService.getPlayersBySeason])` para cada temporada em `seasonsToLoad`.
  - No modo `Geral` com 6 temporadas, são 18 `getDocs` ao abrir a aba Base, sendo 12 totalmente redundantes.
- **Abordagem proposta:** Usar `s.academyPlayers` e `s.players` quando já definidos em memória (`!== undefined`), buscando no Firestore apenas `academyTournaments` (que não é hidratado por `Getters`) ou as subcoleções ausentes.
- **Benefícios esperados:** Redução de ~66% das queries ao abrir a aba `AcademyTab` (e ainda mais em `Geral`).
- **Efeitos colaterais e riscos de regressão:** Baixo/Médio — se o usuário promover ou editar um jogador na rota `/Academy` e voltar para `Season` sem recarregar `career`, os dados em memória precisam estar atualizados (garantir invalidação/refresh ao voltar da rota `Academy`).
- **Impacto financeiro (Firestore):** Médio — elimina `getDocs` duplicados de `academyPlayers` e `players`.
- **Como comprovar:** Contar queries em `AcademyTab` (Season e Geral) no Emulator antes e depois.

---

### OPT-05 — `GroupCareerPage` ignora `state.save` e `getCareerById` ignora cache
- **Prioridade:** P1 (Alta) — **Classificação:** Comprovado por código.
- **Arquivos envolvidos:**
  - [`src/pages/GroupCareerPage/index.tsx`](../../src/pages/GroupCareerPage/index.tsx)
  - [`src/pages/GroupCareerPage/services/ServiceCareerGroup/index.ts`](../../src/pages/GroupCareerPage/services/ServiceCareerGroup/index.ts)
  - [`src/common/helpers/Getters/index.ts`](../../src/common/helpers/Getters/index.ts) (`getCareerById`)
- **Como funciona hoje & causa real:**
  - Mesmo quando `CareerGroupCard` envia `{ state: { save } }` via `navigate`, `GroupCareerPage` dispara `ServiceCareerGroup.getById(groupId)` dentro do `useEffect`, que por sua vez chama `getCareerById(user.uid, id)` para cada carreira do grupo.
  - `getCareerById` não consulta `listCareersCache`, refazendo `getDoc` da carreira + todas as subcoleções de todas as temporadas.
- **Abordagem proposta:** Fazer `getCareerById` consultar `listCareersCache` (validando `careerSnap` ou `updatedAt` quando disponível) e em `GroupCareerPage` evitar re-busca imediata quando `stateSave` já contém as carreiras hidratadas (ou revalidar apenas metadados).
- **Benefícios esperados:** Abertura instantânea de `CareerGroup` a partir de `CareersPage`, com redução drástica de leituras em grupos multi-carreira.
- **Efeitos colaterais e riscos de regressão:** Baixo/Médio — garantir que `GroupCareerPage` não exiba dados obsoletos caso o usuário acesse diretamente pela URL (sem `stateSave`) ou após edição.
- **Impacto financeiro (Firestore):** Médio — elimina `N × (1 + 3 × temporadas)` leituras ao entrar em um grupo.
- **Como comprovar:** Medir tempo e contagem de queries na transição `CareersPage → CareerGroup` no Emulator.

---

### OPT-06 — Chunk principal de 2,14 MB sem `manualChunks` e sem lazy de `Season`/`Geral`
- **Prioridade:** P1 (Alta) — **Classificação:** Comprovado por build e código.
- **Arquivos envolvidos:**
  - [`vite.config.ts`](../../vite.config.ts)
  - [`src/App.tsx`](../../src/App.tsx)
- **Como funciona hoje & causa real:**
  - `dist/assets/index-qqOgirES.js` possui 2.141.849 bytes (~2,14 MB brutos).
  - `vite.config.ts` não possui `build.rollupOptions.output.manualChunks`, empacotando SDKs pesados (`firebase`, `swiper`, `@dnd-kit`, `router`, `date-fns`) no mesmo chunk da aplicação.
  - `Season` e `Geral` (que trazem `SectionView` e todas as 9 `ClubTabs`) são importados estaticamente em `App.tsx`, sendo baixados e parseados já na tela inicial (`Welcome`).
- **Abordagem proposta:**
  1. Configurar `manualChunks` em `vite.config.ts` separando ao menos `vendor-firebase`, `vendor-react` (`react`, `react-dom`, `react-router-dom`) e `vendor-ui` (`swiper`, `@dnd-kit`, `react-icons`).
  2. Converter `Season` e `Geral` (e opcionalmente `CareersPage` se desejado, mantendo prefetch leve após login) para `React.lazy` em `App.tsx`.
- **Benefícios esperados:** Redução expressiva do JS inicial baixado e parseado na tela de Login (`Welcome`), além de melhor aproveitamento de cache HTTP entre deploys (vendors não mudam a cada release do app).
- **Efeitos colaterais e riscos de regressão:** Baixo — pode exibir brevemente `<Load />` na primeira navegação para `Season`/`Geral` em rede lenta (mitigável com prefetch no hover/início da `CareersPage`).
- **Impacto financeiro:** Indireto (menor tráfego de banda no hosting/Vercel).
- **Como comprovar:** Comparar saída de `npm run build` (tamanho de cada chunk em `dist/assets/`) e métricas de parse/transferência inicial no Playwright.

---

### OPT-07 — Complexidade $O(P \times M \times L)$ e $O(N^2)$ em `mergeMatchStats` e agregação duplicada
- **Prioridade:** P1 (Alta) — **Classificação:** Comprovado por código.
- **Arquivos envolvidos:**
  - [`src/common/stats/helpers/mergeMatchStats/index.ts`](../../src/common/stats/helpers/mergeMatchStats/index.ts) (`getUnifiedPlayerLeagueStats`, `filterSupersededPlayers`, `augmentCareerWithMatchStats`)
  - [`src/common/hooks/Seasons/UseSeasonView/index.ts`](../../src/common/hooks/Seasons/UseSeasonView/index.ts) (`useAggregatedPlayers`)
  - [`src/layout/SectionView/hooks/useSectionView/index.ts`](../../src/layout/SectionView/hooks/useSectionView/index.ts) (`augmentCareerWithMatchStats`)
- **Como funciona hoje & causa real:**
  - `getUnifiedPlayerLeagueStats` é chamado uma vez por jogador $P$ da temporada. Dentro dele, reconstrói `uniqueMatchesMap` ($M$ partidas) repetidamente e faz busca linear `match.playerStats?.find(p => isSamePlayerId(p.playerId, player))` para cada partida, resultando em $O(P \times M \times L)$ operações por temporada.
  - `filterSupersededPlayers` usa `players.filter(p => players.some(other => ...))`, gerando complexidade quadrática $O(N^2)$ sobre todo o elenco.
  - Na rota `Geral`, `useSeasonView` calcula `getAggregatedPlayersForCareer(career)` e, em seguida, `useSectionView` recalcula `augmentCareerWithMatchStats(localCareer)` sobre a mesma carreira.
- **Abordagem proposta:**
  1. Em `augmentSeasonWithMatchStats` / `getUnifiedPlayerLeagueStats`, pré-indexar `uniqueMatches` e construir um `Map<playerIdentityKey, PlayerMatchStat[]>` em uma única passagem $O(M \times L)$ por temporada, fazendo lookup $O(1)$ por jogador.
  2. Em `filterSupersededPlayers`, pré-indexar relacionamentos `playedWithUs` e chaves de identidade em `Map`/`Set` para reduzir de $O(N^2)$ para $O(N)$.
  3. Evitar recomputação dupla entre `useSeasonView` e `useSectionView` quando os dados já estiverem aumentados (`_isAugmented`).
- **Benefícios esperados:** Redução significativa de tempo de CPU na abertura de `Season`, `Geral`, `Players` e `ComparePlayers` em perfis `medium` e `large` (menos long tasks na thread principal mobile).
- **Efeitos colaterais e riscos de regressão:** Alto risco se a lógica de equivalência de identidade (`isSamePlayerId` / `absorbContracts`) for alterada sutilmente. Deve ser protegida por testes unitários de equivalência estrita antes/depois.
- **Impacto financeiro:** Nenhum (processamento puramente client-side).
- **Como comprovar:** Micro-benchmark em Vitest/Node com fixture `large` (6 temporadas, 50 partidas, 28 jogadores) comparando tempo de execução e igualdade profunda (`toEqual`) do output antes vs. depois.

---

### OPT-08 — `FootballDataService.fetchTeamByClubName` sem cache
- **Prioridade:** P2 (Média) — **Classificação:** Comprovado por código.
- **Arquivos envolvidos:**
  - [`src/common/services/FootballDataService/index.ts`](../../src/common/services/FootballDataService/index.ts)
- **Como funciona hoje & causa real:**
  - Toda chamada a `fetchTeamByClubName(club)` faz `fetch("/api/football-data/teams?limit=500")` e pontua os 500 times em memória, sem armazenar a lista retornada nem o resultado por clube.
  - Chamadas consecutivas para times diferentes disparam múltiplas requisições de 500 registros à API externa, aumentando latência e risco de `429 Too Many Requests`.
- **Abordagem proposta:** Cachear a lista de `FootballDataTeam[]` em memória (e opcionalmente `sessionStorage`) após a primeira resposta bem-sucedida, além de deduplicar requisições simultâneas (`inFlightPromise`).
- **Benefícios esperados:** Apenas 1 chamada HTTP por sessão para o catálogo da API externa; resolução instantânea nas buscas subsequentes.
- **Efeitos colaterais e riscos de regressão:** Mínimo — caso a API retorne erro/429, não cachear o erro para permitir nova tentativa.
- **Impacto financeiro:** Evita exaustão de cota da API `football-data.org`.
- **Como comprovar:** Teste unitário com mock de `fetch` verificando que 3 chamadas sequenciais/paralelas a `fetchTeamByClubName` disparam apenas 1 `fetch`.

---

### OPT-09 — Ausência de `React.memo` em listas de alta cardinalidade
- **Prioridade:** P2 (Média) — **Classificação:** Comprovado por código.
- **Arquivos envolvidos:**
  - [`src/pages/CareersPage/components/CareerCard/index.tsx`](../../src/pages/CareersPage/components/CareerCard/index.tsx)
  - [`src/layout/SectionView/features/ClubTabs/AllMatchesTab/components/MatchCard/`](../../src/layout/SectionView/features/ClubTabs/AllMatchesTab/index.tsx)
  - [`src/layout/SectionView/features/ClubTabs/StatsTab_Club/components/PlayerStatsList/`](../../src/layout/SectionView/features/ClubTabs/StatsTab_Club/index.tsx)
  - Itens de elenco em [`SquadTab`](../../src/layout/SectionView/features/ClubTabs/SquadTab/index.tsx).
- **Como funciona hoje & causa real:**
  - Nenhum componente em `src/` utiliza `React.memo`. Em listas com 50+ `MatchCard` ou 28+ jogadores, qualquer atualização de estado no componente pai (ex.: abrir modal, alterar filtro/toast, atualizar um único item) re-renderiza todos os cards da lista.
- **Abordagem proposta:** Aplicar `React.memo` seletivamente nos componentes de item de lista (`MatchCard`, `CareerCard`, cards de `PlayerStatsList` e `SquadTab`) garantindo que callbacks passados via props sejam estabilizados com `useCallback`.
- **Benefícios esperados:** Menor tempo de commit React em interações locais (abertura de modais, seleção, scroll).
- **Efeitos colaterais e riscos de regressão:** Baixo — `React.memo` com props instáveis (objetos/funções inline) não traz ganho; portanto, deve ser aplicado apenas onde as props forem estáveis ou estabilizadas.
- **Impacto financeiro:** Nenhum.
- **Como comprovar:** React Profiler (`actualDuration` e contagem de renders dos cards filhos ao abrir modal/interagir na lista).

---

### OPT-10 — `deleteCareerRecursive` sequencial em Cloud Functions
- **Prioridade:** P2 (Média) — **Classificação:** Comprovado por código.
- **Arquivos envolvidos:**
  - [`functions/src/index.ts`](../../functions/src/index.ts)
- **Como funciona hoje & causa real:**
  - `manualRecursiveDelete` percorre subcoleções e documentos com `for ... await` sequencial, executando um `await docRef.delete()` por documento. Em carreiras `large` (milhares de documentos entre `matches`, `playerStats`, `players`, `table`, `academyPlayers`), a execução sequencial pode exceder o timeout padrão da Cloud Function.
- **Abordagem proposta:** Substituir `manualRecursiveDelete(careerRef)` por `await admin.firestore().recursiveDelete(careerRef)` (nativo do `firebase-admin` 11.11.0, que utiliza `BulkWriter` paralelo com retry automático).
- **Benefícios esperados:** Exclusão de carreiras ordens de grandeza mais rápida e resiliente contra timeouts.
- **Efeitos colaterais e riscos de regressão:** Baixo — manter exatamente as mesmas validações de `context.auth` e `careerId` antes da chamada.
- **Impacto financeiro:** Reduz tempo de execução (GB-s) da Cloud Function; mesmas operações de delete no Firestore.
- **Como comprovar:** Teste de integração no Functions + Firestore Emulator medindo duração da exclusão de carreira perfil `medium`/`large`.

---

### OPT-11 — `getPlayerAnnotationsAcrossSeasons` sequencial em `AcademyService`
- **Prioridade:** P2 (Média) — **Classificação:** Comprovado por código.
- **Arquivos envolvidos:**
  - [`src/pages/Academy/layouts/AcademyContent/services/AcademyService/index.ts`](../../src/pages/Academy/layouts/AcademyContent/services/AcademyService/index.ts) (linhas 49–69)
- **Como funciona hoje & causa real:**
  - Executa `for (const seasonId of seasonIds) { const snap = await getDoc(docRef); ... }` sequencialmente. Em carreiras com 6+ temporadas, são até 6 round-trips em série.
- **Abordagem proposta:** Executar `Promise.all(seasonIds.map(id => getDoc(...)))` (ou consultar primeiro o array `career.clubData` se já hidratado com `academyPlayers`) respeitando a mesma ordem de prioridade de `seasonIds`.
- **Benefícios esperados:** Latência reduzida de $O(S)$ round-trips para 1 round-trip paralelo (ou 0 se já em memória).
- **Efeitos colaterais e riscos de regressão:** Baixo — preservar a precedência do primeiro `seasonId` que contiver `annotations`.
- **Impacto financeiro:** Neutro (ou reduz leituras se usar dados em memória).
- **Como comprovar:** Teste unitário garantindo ordem de precedência e paralelismo das chamadas `getDoc`.

---

### OPT-12 — `SquadTab` recalcula `useClubColors` fora do `SeasonThemeContext`
- **Prioridade:** P3 (Baixa) — **Classificação:** Comprovado por código.
- **Arquivos envolvidos:**
  - [`src/layout/SectionView/features/ClubTabs/SquadTab/index.tsx`](../../src/layout/SectionView/features/ClubTabs/SquadTab/index.tsx) (linhas 39–41)
- **Como funciona hoje & causa real:**
  - `SectionViewContent` já provê `SeasonThemeProvider` com `clubColor` e `darkClubColor` calculados via `useClubColors`, mas `SquadTab` lê `localStorage` novamente via `ColorsService.getColorSaved(career.id)` e invoca `useClubColors` de forma independente.
- **Abordagem proposta:** Consumir `SeasonThemeContext` em `SquadTab` (com fallback seguro caso renderizado isoladamente em testes).
- **Benefícios esperados:** Consistência de tema imediata ao trocar a cor do clube e remoção de efeito/leitura duplicada de `localStorage`.
- **Efeitos colaterais e riscos de regressão:** Mínimo — manter fallback para testes unitários que montem `SquadTab` sem `SeasonThemeProvider`.
- **Impacto financeiro:** Nenhum.
- **Como comprovar:** Testes unitários existentes de `SquadTab` passando integralmente.

---

### OPT-13 — `reset.css` com caminho relativo em `index.html`
- **Prioridade:** P3 (Baixa / Higiene) — **Classificação:** Comprovado por código.
- **Arquivos envolvidos:**
  - [`index.html`](../../index.html) (linha 6)
- **Como funciona hoje & causa real:**
  - `<link rel="stylesheet" href="reset.css" />` sem barra inicial faz o navegador solicitar `/Career/:id/Season/reset.css` em recarregamentos diretos de rotas aninhadas, recebendo o fallback HTML da SPA em vez do CSS.
- **Abordagem proposta:** Alterar para `href="/reset.css"` (assim como `href="/Logo.png"` na linha 5).
- **Benefícios esperados:** Garante carregamento correto do `reset.css` em qualquer rota profunda após reload ou deep-link.
- **Efeitos colaterais e riscos de regressão:** Nenhum (desde que `base` do Vite permaneça `/`).
- **Impacto financeiro:** Nenhum.
- **Como comprovar:** Verificar status 200 e `Content-Type: text/css` para `/reset.css` ao recarregar `/Career/test/Season/test` no `vite preview`.
