# Auditoria Geral de Performance e Arquitetura (Pós-Etapa 7)

**Data:** 23 de Dezembro de 2026  
**Escopo:** Auditoria estática completa da aplicação (`src/`, `functions/`, `index.html`, `vite.config.ts`) e análise do build de produção (`dist/assets/`), sem modificação de código funcional, testes ou assets.  
**Referências anteriores preservadas:** [`baseline-report.md`](./baseline-report.md), [`methodology.md`](./methodology.md), [`stage-7a-listeners.md`](./stage-7a-listeners.md) a [`stage-7g-hidden-work.md`](./stage-7g-hidden-work.md).

---

## 1. Status do Trabalho Anterior (O que já foi resolvido vs. o que permanece aberto)

A inspeção do código-fonte atual confirmou que **grande parte das correções planejadas na Fase 7 já foi implementada no repositório** após a emissão dos relatórios diagnósticos originais:

| Item / Etapa Anterior | Status Atual no Código | Evidência Verificada no Código-Fonte |
| :--- | :--- | :--- |
| **7A — Vazamento de listeners em `useCareers`** | **Resolvido** | [`src/common/hooks/Career/UseCareer/index.ts`](../../src/common/hooks/Career/UseCareer/index.ts) cancela `unsubscribeCareers` tanto na troca de auth quanto no cleanup do `useEffect`. |
| **7B — N+1 de `playerStats` em partidas** | **Resolvido** | [`src/common/services/ServiceMatches/index.ts`](../../src/common/services/ServiceMatches/index.ts) mantém snapshot embutido versionado (`_playerStatsVersion: 1`) com escrita transacional. |
| **7C — Full reloads (`window.location.href`)** | **Resolvido** | `CareersPage → AddSeasons` virou view embutida em [`CareersPage/index.tsx`](../../src/pages/CareersPage/index.tsx) e `AddSeasons → Season` usa `navigate()` em [`useSeasons/index.ts`](../../src/pages/CareersPage/views/AddSeasons/hooks/useSeasons/index.ts). Zero ocorrências de `window.location.href` em `src/`. |
| **7D — Hidratação duplicada na página Player** | **Resolvido** | `useSeasonView` expõe `careers` e `usePlayerPageData` não duplica mais `useCareers()`. |
| **7E — `React.lazy` em rotas secundárias e `react-world-flags`** | **Parcialmente Resolvido** | [`src/App.tsx`](../../src/App.tsx) usa `React.lazy` para `Academy`, `GroupCareerPage`, `ComparePlayers`, `Match` e `Tutorial`. [`LazyFlag`](../../src/components/LazyFlag/index.tsx) isolou `react-world-flags` em chunk separado (`dist/assets/react-world-flags-DaJAo8jh.js`, 3,73 MB). **Pendente:** `manualChunks` no `vite.config.ts` e lazy loading de `Season`/`Geral`. |
| **7F — Assets estáticos (`public/`)** | **Aceito / Preservado** | 79,07 MB em `public/` (incluindo `mexico/copaMexico.png` e `mexico/ligaMexico.png`) mantidos integralmente por requisito do projeto. |
| **7G — Abas ocultas, `TableTab` e `CompetitionsCard`** | **Resolvido** | [`SectionViewContent`](../../src/layout/SectionView/components/SectionViewContent/index.tsx) e [`Match`](../../src/pages/Match/index.tsx) usam `visitedState` (lazy mount no Swiper); [`useTableData`](../../src/layout/SectionView/features/ClubTabs/TableTab/hooks/useTableData/index.ts) verifica `isActive`; `CompetitionsCard` usa `SortableVerticalList`. |
| **Deduplicação em `PlayerGroupStatsProvider`** | **Resolvido** | [`PlayerGroupStatsContext`](../../src/contexts/PlayerGroupStatsContext/index.tsx) implementa cache por chave e `inFlightPromiseRef` para deduplicar chamadas concorrentes. |

---

## 2. Diagnóstico da Situação Atual

Apesar dos avanços expressivos da Fase 7, a auditoria identificou **13 oportunidades reais de otimização** distribuídas em 5 eixos arquiteturais:

1. **Hidratação e Cache de Firestore (Maior impacto em latência e custo):**
   - `getAllCareers` ([`Getters/index.ts`](../../src/common/helpers/Getters/index.ts)) ainda hidrata **todas as 4 subcoleções (`matches`, `players`, `table`, `academyPlayers`) de todas as temporadas de todas as carreiras** no carregamento da `CareersPage`, mesmo quando o usuário apenas visualiza a lista de cards (onde `StatsSummary` vem recolhido por padrão).
   - O cache `listCareersCache` é apenas em memória e invalida uma carreira inteira quando `updatedAt` muda, re-buscando todas as temporadas históricas inalteradas. Além disso, `getCareerById` não consulta `listCareersCache`.
   - `useCareers` ([`UseCareer/index.ts`](../../src/common/hooks/Career/UseCareer/index.ts)) não compartilha estado via Context/Store global: cada página/hook que o monta cria uma nova inscrição `onAuthStateChanged` + `onSnapshot`.
   - Módulos mais recentes (`ServiceClubBadges`, `AcademyTab/useAcademyTabData`, `GroupCareerPage`) disparam leituras redundantes ao Firestore sem reaproveitar dados já carregados em memória ou sem cache local.

2. **Bundle Inicial e Code Splitting (`vite.config.ts` e `App.tsx`):**
   - Embora `react-world-flags` tenha sido isolado, o chunk principal `dist/assets/index-qqOgirES.js` ainda possui **2.141.849 bytes (~2,14 MB)** sem gzip.
   - Isso ocorre porque [`vite.config.ts`](../../vite.config.ts) não define `manualChunks` (misturando `firebase`, `swiper`, `@dnd-kit`, `react-router-dom`, `date-fns` e código da aplicação em um único arquivo) e porque `Season` e `Geral` (`SectionView` + todas as abas de clube) são importados estaticamente em `App.tsx`, penalizando o carregamento inicial da rota `/` (`Welcome`).

3. **Processamento em Memória e Complexidade Algorítmica:**
   - Em [`mergeMatchStats/index.ts`](../../src/common/stats/helpers/mergeMatchStats/index.ts), `getUnifiedPlayerLeagueStats` reconstrói `uniqueMatchesMap` e varre todas as partidas para cada jogador ($O(P \times M \times L)$ por temporada), e `filterSupersededPlayers` executa comparação quadrática $O(N^2)$.
   - `useSeasonView` (`useAggregatedPlayers`) e `useSectionView` (`augmentCareerWithMatchStats`) executam agregações sobre a carreira em sequência na abertura de `Geral`/`Season`.

4. **Renderização React e Re-renders em Listas:**
   - Varredura completa em `src/` confirmou **zero usos de `React.memo`** em componentes de lista (`CareerCard`, `MatchCard`, `PlayerCard`, itens de `PlayerStatsList`). Qualquer alteração de estado no componente pai re-renderiza todos os cards filhos.

5. **Cloud Functions, APIs Externas e Higiene:**
   - [`functions/src/index.ts`](../../functions/src/index.ts) implementa `manualRecursiveDelete` sequencial (documento por documento) em vez de `admin.firestore().recursiveDelete(careerRef)`, elevando o risco de timeout em carreiras grandes.
   - [`FootballDataService`](../../src/common/services/FootballDataService/index.ts) baixa a lista de 500 times (`/api/football-data/teams?limit=500`) a cada busca sem cache em memória/sessão.
   - [`index.html`](../../index.html) referencia `href="reset.css"` com caminho relativo.

---

## 3. Escopo Efetivamente Investigado e Limitações

- **Investigado por inspeção direta de código:**
  - Camada de serviços e getters: `Getters`, `ServiceCareer`, `ServiceCareerGroup`, `ServiceSeasons`, `ServiceMatches`, `ServiceTable`, `ServiceClubBadges`, `ServiceProposals`, `ServiceFinance`, `AcademyService`, `FootballDataService`.
  - Hooks e contextos: `UseCareer`, `UseSeasonView`, `UseSeasonData`, `UseAggregatedPlayers`, `UseOpenTransfersModal`, `useSectionView`, `useSectionCareer`, `useAcademyTabData`, `useScrollAnchorRestore`, `SeasonThemeContext`, `PlayerGroupStatsContext`.
  - Páginas e abas: `App.tsx`, `CareersPage`, `GroupCareerPage`, `Season`, `Geral`, `Academy`, `Match`, `ComparePlayers`, `SquadTab`, `AllMatchesTab`, `StatsTab_Club`, `BestPlayersTab`, `CuriositiesTab`, `TableTab`, `FinanceTab`, `AcademyTab`.
  - Infraestrutura: `vite.config.ts`, `index.html`, `package.json`, `functions/src/index.ts`, tamanhos reais dos arquivos em `dist/assets/`.
- **Não investigado em runtime nesta etapa (por restrição de não executar benchmarks repetidos sem justificativa nem alterar código):**
  - Profiling de renderizações frame-a-frame de `LineupTab` durante drag-and-drop com `@dnd-kit` em dispositivos móveis reais.
  - Tempo exato de execução de `deleteCareerRecursive` no Firestore Emulator com perfil `large`.
  - Distribuição interna detalhada (treemap) dos 2,14 MB de `dist/assets/index-qqOgirES.js` via `rollup-plugin-visualizer` (inferida a partir do baseline da Etapa 7E e das importações estáticas atuais).

---

## 4. Documentação Complementar desta Auditoria

- [`optimization-opportunities.md`](./optimization-opportunities.md): Catálogo detalhado das 13 oportunidades (OPT-01 a OPT-13), com causa raiz, abordagem, efeitos colaterais, riscos e impacto financeiro.
- [`execution-and-validation-plan.md`](./execution-and-validation-plan.md): Plano sequencial em etapas (Etapa 8A em diante), dependências, estratégia de validação, riscos e critérios objetivos de conclusão.
