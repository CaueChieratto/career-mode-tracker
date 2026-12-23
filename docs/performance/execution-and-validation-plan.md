# Plano de Execução, Estratégia de Validação e Critérios de Conclusão (Etapas 8A–8F)

Este plano organiza as 13 oportunidades documentadas em [`optimization-opportunities.md`](./optimization-opportunities.md) em etapas independentes e incrementais, minimizando risco de regressão e isolando a origem de qualquer eventual falha.

> [!IMPORTANT]
> **Regra de execução:** Nenhuma etapa deve ser executada simultaneamente com outra de alto risco. Cada etapa só avança para a próxima após aprovação integral dos testes unitários, de integração (Emulator) e checagens de tipo/lint/build.

---

## 1. Visão Geral das Etapas e Dependências

```mermaid
flowchart LR
    E8A["Etapa 8A: Higiene, APIs e Cloud Function<br/>(OPT-08, OPT-10, OPT-11, OPT-12, OPT-13)"]
    E8B["Etapa 8B: Bundle e Code Splitting<br/>(OPT-06)"]
    E8C["Etapa 8C: Cache de Escudos e AcademyTab<br/>(OPT-03, OPT-04)"]
    E8D["Etapa 8D: Store Compartilhado de Carreiras e Grupo<br/>(OPT-02, OPT-05)"]
    E8E["Etapa 8E: Hidratação Sob Demanda e Cache Granular<br/>(OPT-01)"]
    E8F["Etapa 8F: Otimização Algorítmica e Memoização<br/>(OPT-07, OPT-09)"]

    E8A --> E8B --> E8C --> E8D --> E8E --> E8F
```

*Justificativa da ordem:*
- **8A** e **8B** têm baixo risco funcional e entregam ganhos imediatos em rede, build e segurança contra timeout em Cloud Functions.
- **8C** elimina leituras redundantes pontuais (`ServiceClubBadges`, `AcademyTab`) antes de mexer no núcleo de hidratação.
- **8D** consolida a instância única de `useCareers()` e corrige o fluxo de `GroupCareerPage`, criando a base segura para **8E** (hidratação sob demanda em `Getters`), que é a mudança arquitetural mais sensível.
- **8F** otimiza CPU e renderização (`mergeMatchStats` + `React.memo`) sobre dados já estáveis.

---

## 2. Detalhamento das Etapas

### Etapa 8A — Higiene, Cache de API Externa e Cloud Function
- **Escopo:** `OPT-13` (`reset.css` em `index.html`), `OPT-12` (`SquadTab` consumir `SeasonThemeContext`), `OPT-08` (cache em `FootballDataService`), `OPT-11` (`getPlayerAnnotationsAcrossSeasons` paralelo) e `OPT-10` (`deleteCareerRecursive` usando `admin.firestore().recursiveDelete`).
- **Dependências:** Nenhuma.
- **Testes antes/depois:**
  - `npm run typecheck`, `npm run typecheck:tests`, `npm run lint`, `npm run test:run`, `cd functions && npm run build`.
  - Novos testes unitários: cache e deduplicação em `FootballDataService`; precedência em `getPlayerAnnotationsAcrossSeasons`.
  - Teste de integração no Emulator para `deleteCareerRecursive` (ou validação em `functions/`).
- **Critério de conclusão:** Todos os checks acima com exit code 0; `FootballDataService` dispara apenas 1 `fetch` em chamadas repetidas; `functions` compila sem erros.

### Etapa 8B — Otimização de Bundle e Code Splitting (`OPT-06`)
- **Escopo:** Configurar `build.rollupOptions.output.manualChunks` em `vite.config.ts` (`vendor-firebase`, `vendor-react`, `vendor-ui`) e aplicar `React.lazy` + `Suspense` em `Season` e `Geral` no `src/App.tsx`.
- **Dependências:** Nenhuma (idealmente após 8A).
- **Testes antes/depois:**
  - Comparar tamanho dos chunks em `dist/assets/` via `npm run build` antes e depois.
  - `npm run test:run` e `npm run test:integration`.
  - Navegação automatizada em `vite preview` (Playwright) verificando que `/` (`Welcome`) não carrega chunks de `Season`/`Geral` e que transições `CareersPage → Season` e `Career → Geral` funcionam sem erro de console.
- **Critério de conclusão:** Chunk inicial de `Welcome` reduzido substancialmente frente aos 2,14 MB atuais; zero erros de carregamento dinâmico em rotas SPA; suítes unitária e de integração 100% aprovadas.

### Etapa 8C — Eliminação de Leituras Redundantes em Escudos e Aba Base (`OPT-03`, `OPT-04`)
- **Escopo:**
  - Cache + deduplicação em `ServiceClubBadges` (`resolveClubBadge`, `resolveClubColors`, `getAvailableClubsCatalog`), com invalidação nas mutações de `ServiceCareer`.
  - Reaproveitamento de `season.academyPlayers` e `season.players` já hidratados em `useAcademyTabData` (buscando apenas `academyTournaments` ou campos ausentes).
- **Dependências:** Nenhuma.
- **Testes antes/depois:**
  - Testes unitários com mock de `getDocs` para `ServiceClubBadges` e `useAcademyTabData`.
  - Teste de integração no Emulator validando atualização após promover/editar jogador na Base e retornar à aba `AcademyTab`.
- **Critério de conclusão:** Redução comprovada de queries ao abrir `AcademyTab` (de 3 para 1 por temporada quando já hidratado) e de `getDocs` em `ServiceClubBadges` (máximo 1 leitura por catálogo na sessão até invalidação).

### Etapa 8D — Store Compartilhado de `useCareers` e Cache em `GroupCareer` (`OPT-02`, `OPT-05`)
- **Escopo:**
  - Transformar `useCareers` em consumidor de um `CareersProvider` / store compartilhado (único `onSnapshot` ativo durante a sessão autenticada, mantendo `notifyCareersUpdated` compatível).
  - Fazer `getCareerById` consultar `listCareersCache` e evitar re-busca redundante em `GroupCareerPage` quando `location.state.save` já estiver hidratado.
- **Dependências:** 8C concluída.
- **Testes antes/depois:**
  - `src/test/useCareers.test.ts` e `src/test/seasonAddCacheHydration.test.ts`.
  - `npm run test:integration` (especialmente `groups.test.ts`).
  - Medição no Emulator da jornada `CareersPage → Season → ComparePlayers → Season` e `CareersPage → CareerGroup`, comparando contagem de `onSnapshot` e `getDocs`.
- **Critério de conclusão:** Apenas 1 `onSnapshot` de `careers` ativo ao navegar entre rotas; `CareersPage → CareerGroup` sem re-hidratação redundante; todos os testes unitários e de integração aprovados.

### Etapa 8E — Hidratação Sob Demanda e Cache Granular por Temporada (`OPT-01`)
- **Escopo:**
  - Separar carregamento de metadados das carreiras (`CareersPage`) da hidratação completa de subcoleções (`matches`, `players`, `table`, `academyPlayers`).
  - Hidratar sob demanda ao expandir `StatsSummary`, ao entrar em uma carreira/temporada (`Season`, `Geral`, `Academy`, `ComparePlayers`) ou ao executar `ServiceSeasons.addSeason`.
  - Granularizar o cache por `(careerId, seasonId)` usando marcador de atualização por temporada, evitando re-hidratar temporadas passadas quando a temporada ativa é modificada.
- **Dependências:** 8D concluída (store compartilhado facilita guardar o estado hidratado por temporada).
- **Testes antes/depois:**
  - **Medição obrigatória de performance (Playwright + Firebase Emulator)** nos perfis `small`, `medium` e `large` para `Login → CareersPage`, `CareersPage → Career`, `Career → Season` e `Season → salvar partida`.
  - `npm run test:run` e `npm run test:integration` completos.
- **Critério de conclusão:**
  - `Login → CareersPage` no perfil `large` deixa de saturar o limite de 30 s observado no baseline e reduz leituras iniciais de subcoleções a zero (até demanda explícita).
  - Atualização na temporada ativa não re-busca subcoleções de temporadas anteriores.
  - Zero regressões em `StatsSummary`, `addSeason`, `Geral`, `Players`, `ComparePlayers` e `Academy`.

### Etapa 8F — Otimização Algorítmica e Memoização de Listas (`OPT-07`, `OPT-09`)
- **Escopo:**
  - Refatorar `getUnifiedPlayerLeagueStats` e `filterSupersededPlayers` em `mergeMatchStats/index.ts` para indexação $O(M \times L + P)$ e $O(N)$, eliminando recálculo duplo entre `useSeasonView` e `useSectionView`.
  - Aplicar `React.memo` com callbacks estabilizados nos cards de listas (`CareerCard`, `MatchCard`, `PlayerStatsList`, `SquadTab`).
- **Dependências:** 8E concluída (dados estáveis).
- **Testes antes/depois:**
  - Criar testes de equivalência estrita (`toEqual`) comparando saída de `augmentCareerWithMatchStats` e `filterSupersededPlayers` antes vs. depois com fixture `large` e casos de borda (`playedWithUs`, `absorbContracts`, `matchByIdentity`).
  - Medir tempo de execução das funções puras em benchmark Vitest/Node e `actualDuration` / contagem de commits no React Profiler.
- **Critério de conclusão:** Saída 100% idêntica nos testes de equivalência; redução mensurável no tempo de agregação em `large` e no número de re-renders de cards filhos ao interagir com modais/filtros.

---

## 3. Riscos Críticos e Cuidados Obrigatórios

1. **Dados parciais em `career.clubData` (Etapa 8E):**
   - `ServiceSeasons.addSeason` verifica `previousSeason.academyPlayers === undefined` e aborta se não carregado; `Geral`, `ComparePlayers` e `StatsSummary` dependem de todas as temporadas. Qualquer hidratação lazy **deve** expor uma função explícita de garantia (`ensureCareerHydrated` / `ensureSeasonHydrated`) antes dessas operações.
2. **Invalidação de cache (Etapas 8C, 8D, 8E):**
   - Mutações locais (salvar partida, promover jogador da base, editar clube, criar temporada) devem atualizar ou invalidar exatamente a chave afetada no cache granular, sob risco de exibir placares ou elencos desatualizados.
3. **Preservação de contratos de DOM e testes:**
   - Não alterar `data-testid`, `id` ou comportamento de modais/toasts usados nas suítes em `src/test/` e `tests/integration/`.
4. **Isolamento absoluto do Firebase:**
   - Toda medição e validação deve ocorrer exclusivamente contra os emuladores locais (`demo-career-tracker-integration` em `127.0.0.1`), preservando `.env.test.guard.local` e todos os assets em `public/`.

---

## 4. Matriz Resumida de Validação por Tipo

| Verificação | Comando / Ferramenta | Etapas Aplicáveis |
| :--- | :--- | :--- |
| Checagem de tipos e lint | `npm run typecheck`, `npm run typecheck:tests`, `npm run lint` | Todas (8A–8F) |
| Testes unitários | `npm run test:run` | Todas (8A–8F) |
| Testes de integração (Emulator) | `npm run test:integration` | Todas (8A–8F) |
| Build de produção e tamanho de chunks | `npm run build` + inspeção de `dist/assets/` | 8B (e verificação final em todas) |
| Build de Cloud Functions | `cd functions && npm run build` | 8A |
| Medição de queries, tempos e React Profiler | Scripts em `tests/performance/` com Emulators | 8D, 8E, 8F (e bundle runtime em 8B) |
