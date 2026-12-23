# Segunda Auditoria Técnica de Performance e Arquitetura

**Data:** 23 de Dezembro de 2026  
**Escopo:** Revisão crítica das oportunidades `OPT-01`–`OPT-13`, revisão da sequência `8A`–`8F` e investigação aprofundada de gargalos não cobertos na primeira auditoria.  
**Restrição aplicada:** Nenhum arquivo de código, teste, configuração, dependência ou documento anterior foi modificado.

---

## 1. Resumo Executivo

A segunda auditoria confirmou que a maioria das `OPT-01`–`OPT-13` tem base real no código, mas revelou **6 novas oportunidades relevantes (`OPT-14` a `OPT-19`)**, além de **3 correções importantes de diagnóstico e escopo** sobre a primeira auditoria:

1. **Descoberta de alto impacto (`OPT-14`):** O Firestore é inicializado com `getFirestore(app)` em [`src/common/services/Firebase/index.ts`](../../src/common/services/Firebase/index.ts#L19), utilizando apenas cache em memória. Sem `persistentLocalCache` (IndexedDB) em produção, toda recarga de página zera o cache do SDK e refaz leituras pela rede.
2. **Descoberta de alto impacto (`OPT-15` e `OPT-16`):**
   - [`AllMatchesTab/index.tsx`](../../src/layout/SectionView/features/ClubTabs/AllMatchesTab/index.tsx#L298-L358) executa `processMatches(...)` fora de `useMemo` em toda renderização, cria um novo objeto `value` no `MatchesContext.Provider` a cada render, busca `getMatchSeason` por partida dentro do `.map()` e renderiza todas as partidas no DOM sem paginação/windowing (até 300+ `MatchCard`s em `Geral`).
   - [`ServiceFinance.getConsolidatedReport`](../../src/common/services/ServiceFinance/index.ts#L487-L540) executa `await this.getReportBySeason(...)` em loop `for` sequencial por temporada (incluindo `getDoc` e `ServiceProposals.getProposalsBySeason` em série) e roda `reconcileSeasonFinancialEntries` em duplicidade.
3. **Correção sobre `OPT-09` (`React.memo`):** A ausência de `React.memo` isoladamente **não** é prova de gargalo. Além disso, aplicar `React.memo` em `MatchCard` ou `CareerCard` seria inócuo hoje porque `MatchesContext.Provider` ([`AllMatchesTab/index.tsx`](../../src/layout/SectionView/features/ClubTabs/AllMatchesTab/index.tsx#L310)) e `CareerPageContext.Provider` ([`CareersPage/index.tsx`](../../src/pages/CareersPage/index.tsx#L139-L145)) recriam objetos literais inline a cada renderização.
4. **Falso positivo confirmado (`useHeaderScrollCollapse`):** [`useHeaderScrollCollapse/index.ts`](../../src/components/HeaderSeason/hooks/useHeaderScrollCollapse/index.ts) já opera com `requestAnimationFrame`, `{ passive: true }` e atualização direta de CSS custom properties sem re-renders React. Não requer otimização.

---

## 2. Novas Oportunidades Identificadas (`OPT-14` a `OPT-19`)

### OPT-14 — Ausência de persistência local do Firestore (`persistentLocalCache`) em produção
- **Classificação:** `Comprovado por código` (ganho em produção: `Hipótese fundamentada`).
- **Evidência:** [`src/common/services/Firebase/index.ts`](../../src/common/services/Firebase/index.ts#L19) instancia `export const db = getFirestore(app);` (cache apenas em RAM no Firebase SDK v12).
- **Impacto:** Em toda recarga ou reabertura do app mobile, o cache do Firestore começa vazio, forçando download completo via rede e cobrança integral de leituras.
- **Abordagem:** Configurar `initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) })` fora do modo emulador/teste (mantendo `getFirestore(app)` nos emuladores para evitar interferência entre fixtures).
- **Risco:** Médio — requer cuidado para que snapshots vindos do cache local em `onSnapshot` não ocultem atualizações reais quando offline/online (verificar `metadata.fromCache` onde aplicável, como já existe em `getCareerById`).

### OPT-15 — `AllMatchesTab`: `processMatches` sem `useMemo`, Context instável e lista sem paginação/windowing
- **Classificação:** `Comprovado por código`.
- **Evidência:** [`src/layout/SectionView/features/ClubTabs/AllMatchesTab/index.tsx`](../../src/layout/SectionView/features/ClubTabs/AllMatchesTab/index.tsx):
  - Linha 298: `const matches = processMatches(...)` executa fora de `useMemo` em todo render.
  - Linha 310: `<MatchesContext.Provider value={{ career, isGeralPage, onAddBadge, onOpenScreen }}>` cria novo objeto a cada render.
  - Linhas 334–356: `matches.map(...)` chama `getMatchSeason(...)` para cada partida e monta **todos** os `<MatchCard />` simultaneamente no DOM (em `Geral` com filtro `"Todas"`, podem ser 300+ cards).
- **Abordagem:** Memoizar `matches` e `contextValue`, pré-indexar `matchId → season` fora do `.map()`, e aplicar paginação incremental ("Carregar mais") ou windowing quando `matches.length > 30`.

### OPT-16 — `ServiceFinance.getConsolidatedReport` sequencial e com reconciliação duplicada
- **Classificação:** `Comprovado por código`.
- **Evidência:** [`src/common/services/ServiceFinance/index.ts`](../../src/common/services/ServiceFinance/index.ts#L451-L540):
  - `getConsolidatedReport` usa `for (const season of career.clubData) { await this.getReportBySeason(...); }` sequencialmente.
  - Dentro de `getReportBySeason`, pode executar `getDoc(reportDocRef)` + `ServiceProposals.getProposalsBySeason(...)` em série e chamar `reconcileSeasonFinancialEntries(...)`.
  - Logo depois, nas linhas 513–527, `getConsolidatedReport` chama `reconcileSeasonFinancialEntries(...)` **novamente** para a mesma temporada se `season.financialReport?.entries` existir.
  - Adicionalmente, em `Season`, tanto `useSectionCareer.refreshSeason` quanto `BudgetOverviewCard` invocam `ServiceFinance.getReportBySeason`.
- **Abordagem:** Trocar o loop sequencial por `Promise.all`, eliminar a segunda chamada de `reconcileSeasonFinancialEntries` quando já reconciliada e deduplicar chamadas concorrentes por `(careerId, seasonId)`.

### OPT-17 — `CareerPageContext.Provider` recria objeto de contexto a cada render
- **Classificação:** `Comprovado por código`.
- **Evidência:** [`src/pages/CareersPage/index.tsx`](../../src/pages/CareersPage/index.tsx#L118-L145): `onOpenModal` não usa `useCallback` e `const contextValue = { onOpenModal, setSelectedCareer, onDragStart: handleDragStart, buttons, requestRemoval }` é recriado a cada render (ex.: durante drag-and-drop, quando `dragPos`/`overId` atualizam o estado da `CareersPage` a cada movimento de ponteiro!).
- **Impacto:** Durante arrasto de cards (`useDragAndDrop`), toda atualização de `dragPos` re-renderiza `CareersPage` e invalida o `CareerPageContext`, forçando re-render de todos os `CareerCard` e `CareerGroupCard`.
- **Abordagem:** Estabilizar `onOpenModal` com `useCallback` e envolver `contextValue` em `useMemo`.

### OPT-18 — `ModalManager` importa estaticamente todos os modais na `CareersPage`
- **Classificação:** `Comprovado por código`.
- **Evidência:** [`src/common/constants/ModalManager/index.tsx`](../../src/common/constants/ModalManager/index.tsx#L1-L16) importa estaticamente `EditCareerModal`, `EditTeams`, `SeasonConfigs`, `TrophiesPanel`, `AddBadgeClub`, `DeleteConfirmModal` e `ReturnLoanConfirmModal`, puxando todos para o bundle inicial da `CareersPage` mesmo quando `activeModal === ModalType.NONE`.
- **Abordagem:** Carregar com `React.lazy` ao menos os modais pesados (`EditCareerModal`, `EditTeams`, `TrophiesPanel`, `SeasonConfigs`) quando `activeModal !== ModalType.NONE`.

### OPT-19 — `ServiceOpponentPlayers` e `ServiceFinance` executam `JSON.parse`/`localStorage` e leituras sem índice
- **Classificação:** `Hipótese fundamentada` (a medir em perfil `large`).
- **Evidência:** [`ServiceFinance.getReportBySeason`](../../src/common/services/ServiceFinance/index.ts#L354-L420) lê e faz `JSON.parse` / `JSON.stringify` síncrono de relatórios inteiros no `localStorage` a cada reconciliação. Em temporadas com dezenas de lançamentos e chamadas repetidas, isso bloqueia a thread principal de forma síncrona.
- **Abordagem:** Manter cache em memória (`Map<string, SeasonFinancialReport>`) à frente do `localStorage`, evitando `JSON.parse` repetido na mesma sessão.

---

## 3. Revisão Individual das `OPT-01` a `OPT-13`

| ID | Existe? | Abordagem é a melhor? | Alternativa superior / Ajuste | Riscos não documentados | Dependências | Como comprovar | Recomendação |
| :--- | :---: | :---: | :--- | :--- | :--- | :--- | :--- |
| **OPT-01** | **Sim** | Parcial | Combinar hidratação sob demanda com **persistência local (OPT-14)** e cache granular por `(careerId, seasonId)` | `ServiceFinance.getConsolidatedReport`, `UseOpenTransfersModal` (modo `Geral`) e `AcademyTab` (modo `Geral`) também leem `career.clubData`; precisam chamar `ensureCareerHydrated` | Depende de **OPT-02** (store único) | Leituras lógicas em `Login → CareersPage` e `Season → salvar partida` | **Modificar e manter** (ampliar contrato para `Geral` e `TransfersModal`) |
| **OPT-02** | **Sim** | **Sim** | Store em módulo com `useSyncExternalStore` ou `CareersProvider` único em `App.tsx` | Se o store não resetar no `onAuthStateChanged(null)`, dados de um usuário podem vazar para outro na troca de conta | Base para **OPT-01** e **OPT-05** | Contagem de `onSnapshot` em `CareersPage → Season → Compare` | **Manter** |
| **OPT-03** | **Sim** | **Sim** | Reaproveitar `careers` já carregadas no store de **OPT-02** para o usuário atual, cacheando apenas o catálogo `specialUserId` | Mudança de `specialUserId` em testes exige limpar o cache no `clearGettersCache` | Beneficia-se de **OPT-02** | Spy em `getDocs` em `ServiceClubBadges` | **Manter** |
| **OPT-04** | **Sim** | **Sim** | Além de usar `season.academyPlayers` e `season.players`, invalidar cache ao retornar da rota `/Academy` | `useAcademyTabData` pode exibir dados defasados ao voltar de `/Academy` se `career` não for atualizado | Relacionada a **OPT-01** (se `academyPlayers` virar lazy, buscar apenas quando ausente) | Contagem de `getDocs` ao abrir `AcademyTab` | **Modificar** (buscar somente quando `undefined` no objeto `season`) |
| **OPT-05** | **Sim** | **Sim** | Integrar `ServiceCareerGroup` ao mesmo store/cache de **OPT-02** e **OPT-01** | Se o grupo contiver carreira modificada em outra aba, `state.save` pode estar desatualizado; usar `state.save` para render imediato e revalidar leve se necessário | Depende de **OPT-02** | Queries em `CareersPage → CareerGroup` | **Unir com OPT-02** (Etapa 8D) |
| **OPT-06** | **Sim** | Parcial | Além de `manualChunks` + lazy de `Season`/`Geral`, incluir **OPT-18** (lazy de `ModalManager`) e notar que `Welcome` já importa `swiper` | `manualChunks` mal particionado pode gerar dependências circulares entre chunks (`firebase` vs `app`) | Independente | `npm run build` (`dist/assets/`) + Playwright carga inicial `/` | **Modificar** (unir com **OPT-18**) |
| **OPT-07** | **Sim** | **Sim** | Indexar `playerIdentityKey` uma única vez por temporada e guardar cache fraco (`WeakMap<ClubData, ...>`) para não recomputar se `season` não mudou | `isSamePlayerId` faz fallback por nome+nacionalidade além de ID; índice por ID puro não cobre aliases sem normalização | Independente | Teste de equivalência estrita `toEqual` + benchmark Vitest em perfil `large` | **Manter** |
| **OPT-08** | **Sim** | **Sim** | Cache em memória + `sessionStorage` com TTL para `/api/football-data/teams?limit=500` | Nenhum relevante | Independente | Teste unitário com mock de `fetch` | **Manter** |
| **OPT-09** | **Parcial** | **Não** | **Corrigir primeiro Contexts inline (OPT-15 e OPT-17)** e `processMatches` sem `useMemo`. Só aplicar `React.memo` onde o React Profiler comprovar re-render custoso | `React.memo` sem estabilizar Context/callbacks adiciona comparação de props sem evitar re-renders | Depende de **OPT-15** e **OPT-17** | React Profiler (`actualDuration` durante drag em `CareersPage` e filtro em `AllMatchesTab`) | **Modificar / Unir com OPT-15 e OPT-17** |
| **OPT-10** | **Sim** | **Sim** | Usar `admin.firestore().recursiveDelete(careerRef)` | Em Emulator local, verificar se `firebase-admin` 11.11.0 executa `recursiveDelete` normalmente | Independente | Teste de integração no Functions Emulator | **Manter** |
| **OPT-11** | **Sim** | **Sim** | Checar `career.clubData[i].academyPlayers` em memória antes de consultar Firestore; se ausente, usar `Promise.all` | Preservar ordem de precedência de `seasonIds` | Independente | Teste unitário de ordem + paralelismo | **Manter** |
| **OPT-12** | **Sim** | **Sim** | Baixíssimo impacto real (leitura pontual de `localStorage`). Só vale mexer se já editar `SquadTab` | Testes que montam `SquadTab` sem `SeasonThemeProvider` exigem fallback | Independente | Testes de `SquadTab` | **Adiar / Baixa prioridade** |
| **OPT-13** | **Sim** | **Sim** | Alterar `href="reset.css"` para `href="/reset.css"` | Nenhum | Independente | Reload em rota aninhada no `vite preview` | **Manter** |

---

## 4. Revisão da Sequência `8A`–`8F`

A sequência geral é coerente (baixo risco → infraestrutura → cache → núcleo de dados → CPU), mas precisa de **4 ajustes estruturais**:

1. **Etapa 8A deve ser dividida ou mantida estritamente isolada por commit:** Misturar Cloud Function (`functions/src/index.ts`), `FootballDataService`, `AcademyService`, `SquadTab` e `index.html` em uma única entrega mistura fronteiras de deploy (Frontend vs. Backend). **Recomendação:** Separar `OPT-10` (Cloud Functions) em uma subetapa independente (`8A-backend`).
2. **Etapa 8B deve incorporar `OPT-18` (lazy de `ModalManager`):** Ambas atacam tamanho do bundle inicial e são validadas pelo mesmo build/Playwright.
3. **Etapa 8D e 8E devem compartilhar o desenho do Store antes da codificação:** Implementar o `CareersProvider` (8D) sem já prever estados por temporada (`unhydrated` | `hydrating` | `hydrated`) obrigará a refatorar o store novamente na 8E. **Recomendação:** Definir a interface do store na 8D já preparada para a 8E.
4. **Etapa 8F deve incluir `OPT-15`, `OPT-16`, `OPT-17` e `OPT-19` (ou criar uma Etapa 8G dedicada à UI/AllMatchesTab):**
   - `OPT-15` (`AllMatchesTab`) e `OPT-17` (`CareerPageContext`) são pré-requisitos obrigatórios para que `OPT-09` (`React.memo`) tenha qualquer efeito real.
   - `OPT-16` (`ServiceFinance`) deve entrar antes ou junto com `8E`, pois `getConsolidatedReport` depende de todas as temporadas hidratadas.
   - **Falta na validação da 8F:** Medição de FPS/commit time durante drag-and-drop na `CareersPage` e abertura da aba `Partidas` no modo `Geral` com 300+ partidas.

---

## 5. Riscos e Dependências Não Documentados

1. **Risco de `persistentLocalCache` (OPT-14) com `onSnapshot` e testes:** Se habilitado no ambiente de emulador, dados persistidos em IndexedDB entre execuções de teste podem contaminar fixtures. Deve ser restrito estritamente a `!shouldConnectEmulator()`.
2. **Risco de ciclo entre `UseCareer` e `ServiceClubBadges`:** Se `ServiceClubBadges` importar diretamente o store de `UseCareer` e `UseCareer` / `EditCareerModal` importar `ServiceClubBadges`, pode surgir dependência circular. A injeção da lista de carreiras ou um cache de módulo separado evita o ciclo.
3. **Risco na `OPT-04` (`AcademyTab`):** Ao promover ou editar um jogador na rota `/Academy`, `AcademyService` atualiza o Firestore, mas não necessariamente atualiza `season.academyPlayers` em memória se `Academy` recebeu `state.career`. Sem invalidar ou atualizar o store ao sair de `/Academy`, `useAcademyTabData` leria dados antigos.
4. **Risco de paginação/windowing em `AllMatchesTab` (`OPT-15`) com `useScrollAnchorRestore`:** `AllMatchesTab` usa `useScrollAnchorRestore("all_matches", ...)` buscando `#match-card-${id}` no DOM. Se uma partida editada estiver além da página inicial (ex.: item 45 de uma lista paginada de 30), o `querySelector` não encontrará o card, quebrando a restauração de âncora. A paginação deve expandir automaticamente até incluir o `targetMatchId` quando houver âncora pendente.

---

## 6. Oportunidades que Não Devem Ser Implementadas (ou Devem Ser Descartadas/Adiadas)

1. **Descartar `React.memo` genérico/cego (`OPT-09` na forma original):** Aplicar `React.memo` em todos os cards sem antes estabilizar `MatchesContext`, `CareerPageContext` e `processMatches` não traz ganho mensurável e aumenta complexidade de manutenção. Deve ser restrito aos pontos comprovados após `OPT-15` e `OPT-17`.
2. **Adiar `OPT-12` (`SquadTab` `useClubColors`):** O custo de execução é irrelevante frente aos gargalos de Firestore, bundle e `AllMatchesTab`. Só vale ajustar oportunisticamente se `SquadTab` for editado por outro motivo.
3. **Não otimizar `useHeaderScrollCollapse`:** Já está implementado com `requestAnimationFrame`, listeners passivos e variáveis CSS diretas (sem re-renders React).
4. **Manter bloqueio da Etapa 7F (Assets em `public/`):** Nenhuma imagem (troféus, `Logo.png`, `bolaDeOuro.jpeg` ou imagens do México) deve ser alterada, comprimida ou removida.

---

## 7. Recomendações para o Planejamento Definitivo

1. **Prioridade máxima (maior ROI real):** Executar **OPT-02 + OPT-01** (Store compartilhado + hidratação sob demanda + cache granular por temporada) em conjunto com **OPT-14** (`persistentLocalCache` apenas em produção). Isso ataca simultaneamente latência de abertura, consumo de rede, travamento do perfil `large` e faturamento do Firestore.
2. **Segunda prioridade (CPU e UX mobile):** Corrigir **OPT-15** (`AllMatchesTab`: `useMemo`, Context estável, janela/paginação compatível com `useScrollAnchorRestore`), **OPT-07** (`mergeMatchStats` $O(M \times L + P)$) e **OPT-16** (`ServiceFinance.getConsolidatedReport` paralelo sem dupla reconciliação).
3. **Terceira prioridade (Carregamento inicial):** Executar **OPT-06 + OPT-18** (`manualChunks` + lazy de `Season`, `Geral` e modais pesados do `ModalManager`).
4. **Quarta prioridade (Leituras secundárias e backend):** **OPT-03**, **OPT-04**, **OPT-08**, **OPT-10** (em entrega separada para `functions/`), **OPT-11** e **OPT-13**.
5. **Medição obrigatória:** Não re-executar o baseline completo da Etapa 5 sem necessidade; utilizar medições direcionadas (Emulator + Playwright) apenas nas transições diretamente afetadas por cada etapa (`Login → CareersPage`, `CareersPage → CareerGroup`, `Geral → Partidas`, `Geral → Finanças` e build `dist/assets/`).
