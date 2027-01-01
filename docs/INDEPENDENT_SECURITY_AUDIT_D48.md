# D48 — Auditoria Independente das Correções D47 (READ-ONLY)

**Data:** 2026-12-31  
**Branch / HEAD:** `main` @ `d0614fc`  
**Modo:** Estritamente READ-ONLY (nenhum arquivo de código, teste, configuração, dependência ou documentação anterior foi modificado; criado exclusivamente este relatório).

---

## 1. Resumo Executivo

A auditoria independente das entregas da Fase D47 avaliou a implementação de justiça multiusuário (`D47-N1`) em [functions/src/cloudinaryUpload.ts](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/functions/src/cloudinaryUpload.ts) e o endurecimento fail-closed da proveniência de build (`D47-N2`) em [scripts/generate-functions-build-manifest.mjs](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/scripts/generate-functions-build-manifest.mjs) e [scripts/release-preflight.mjs](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/scripts/release-preflight.mjs), comparando-os às especificações D44–D47, executando sondas adversas em diretório temporário isolado (`%TEMP%`) e reexecutando todas as verificações estáticas, builds, preflights e suítes completa de unitários e integração nos Emuladores Firebase.

Os resultados mostram que `D47-N1` eliminou o starvation para cenários pequenos/médios (como 1 usuário pesado com 260–300 recibos inelegíveis e 4–5 usuários subsequentes) e `D47-N2` tornou `--verify-only` e `generateFunctionsBuildManifest` estritamente fail-closed quando `tsc` falha ou está ausente. Contudo, a auditoria independente identificou **2 achados de severidade MODERADA (`D48-N1`, `D48-N2`)**, **2 achados de severidade BAIXA (`D48-N3`, `D48-N4`)** e **1 item INFORMATIVO (`D48-N5`)**:

- **`D48-N1` (MODERADO — Contorno de proveniência no `release-preflight`):** Ao remover `functions/lib/build-manifest.json` **e** os arquivos `.js.map` (`//# sourceMappingURL=...`), [scripts/release-preflight.mjs](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/scripts/release-preflight.mjs#L485-L565) não exige manifesto nem executa `verifyFunctionsCompiledOutputMatchesTsc`, permitindo que `.js` adulterado com os mesmos exports e `typescript` ausente seja aprovado em `--mode=production` (`preflightOk: true`).
- **`D48-N2` (MODERADO — Re-escaneamento cíclico sem progresso em frotas `> 50` usuários):** `listRecoverableReceipts` (e `reactivateExhaustedReceipts`) persistem apenas o UID do usuário (`reconcileLastUserId` / `reactivateLastUserId`), descartando o cursor `startAfter` intra-usuário ao final de cada execução. Em sonda com `80` usuários possuindo `8` recibos inelegíveis antes de `1` elegível (`stepPageSize = 5`, `maxScanBudget = 250`), `5` execuções agendadas consecutivas consumiram `1.250` leituras limpando **`0` recibos**, pois cada usuário reinicia do documento `#0` ao retornar à janela.
- **`D48-N3` (BAIXO — Concorrência LWW nos cursores persistentes):** A leitura inicial + escrita tardia via `.set(..., { merge: true })` de `reconcileLastUserId` e `reactivateLastUserId` não usa transação ou lease monotônico, permitindo que execuções simultâneas (ex.: duas chamadas `mode: "operator"`) escolham o mesmo bloco inicial e o processo mais lento regrida o cursor.
- **`D48-N4` (BAIXO — Timeout sob carga paralela na adaptação D47 de `securityRemediationD43.test.ts`):** Na reexecução da suíte unitária completa (`npm run test:run`, `219` workers paralelos), o caso `securityRemediationD43.test.ts:1170` excedeu o timeout padrão de `5.000 ms` por compilar múltiplos repositórios com `execFileSync(tsc)` síncrono dentro de um único teste (`218 passed | 1 failed` / `1.967 passed | 1 failed`).
- **`D48-N5` (INFORMATIVO):** Riscos residuais prévios (`D46-N3` e `D46-N4`) mantiveram-se inalterados sem agravamento; ausência de teste de concorrência dupla sobre cursor `scheduled`/`operator` no Emulator.

---

## 2. Veredicto Geral

**NÃO APROVADO PARA PRÓXIMA ETAPA**

Conforme os critérios da seção 8, existem **2 achados de severidade MODERADA sem resolução (`D48-N1` e `D48-N2`)** além da falha por timeout (`D48-N4`) na execução completa de `npm run test:run` sob carga paralela.

---

## 3. Git Baseline e Estado Final

- **Branch / HEAD:** `main` @ `d0614fc`
- **Entradas em `git status --short` no início da D48:** `243`
- **Entradas em `git status --short` após validações e antes deste relatório:** `243`
- **Entradas em `git status --short` ao término da D48:** `244` (`+1` referente exclusivamente a `?? docs/INDEPENDENT_SECURITY_AUDIT_D48.md`).
- **Preservação:** Nenhuma alteração preexistente foi revertida, editada ou descartada (`functions/lib/` e `dist/` permanecem ignorados via `.gitignore`). Nenhum `commit`, `push`, `merge` ou `deploy` foi executado.

---

## 4. Escopo e Metodologia

1. Leitura integral das especificações e relatórios `D44`, `D45`, `D46` e `D47`.
2. Inspeção direta de `functions/src/cloudinaryUpload.ts` (`L1165–1765`), `scripts/generate-functions-build-manifest.mjs`, `scripts/release-preflight.mjs` (`L470–575`), `functions/package.json`, `functions/tsconfig.json`, `.github/workflows/ci.yml`, `src/test/securityRemediationD47.test.ts` e `tests/integration/cloudinary-upload.test.ts`.
3. Execução de script isolado temporário (`%TEMP%/d48_probe_*.mjs`, removido em `finally`) para verificação ad-hoc de vetores adversos contra `D47-N1` e `D47-N2`.
4. Reexecução completa na D48 (sobre o estado atual sem alterações) de verificações estáticas, builds, `release:preflight`, audits, testes direcionados, `npm run test:run` e `npm run test:integration`.

---

## 5. Análise Técnica Detalhada — `D47-N1` (Justiça Multiusuário)

### 5.1. O que Funciona Conforme Esperado
- **Ordenação determinística e resiliência a inserções/exclusões de UID:** `rotateUserRefsFromCursor` ([cloudinaryUpload.ts](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/functions/src/cloudinaryUpload.ts#L1170-L1185)) utiliza comparação estrita UTF-16 (`a.id < b.id ? -1 : a.id > b.id ? 1 : 0`) compatível com Firestore e busca `ref.id > lastUserId`, rotacionando corretamente mesmo quando o UID do cursor anterior foi excluído ou novos UIDs surgem (comprovado em `fivePlusDynamicUsers` ao adicionar `uF` na execução 2).
- **Limite real de leituras (`maxScanBudget`) e controle de buffer:** Em `collectMultiUserFairRoundRobin` ([L1187–1306](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/functions/src/cloudinaryUpload.ts#L1187-L1306)), `totalScannedDocs` soma `docs.length` retornado por `fetchUserPage`, limitando `fetchLimit = Math.min(stepPageSize, maxScanBudget - totalScannedDocs)` (`<= 250` em `listRecoverableReceipts`; `<= 200` em `reactivateExhaustedReceipts`). `bufferedItems` armazena apenas itens extraídos da página corrente, limitado por `maxScanBudget`.
- **Proteção contra monopolização por único usuário pesado (pequena/média frota):** Em cenários de até ~25 usuários, cada usuário avança uma página de `stepPageSize` (`5..25`) por rodada e emite no máximo `perUserRoundCap = Math.ceil(limit / Math.min(userCount, 5))`, garantindo que `uA` com 260–300 inelegíveis não impeça `uB..uF` de serem atendidos.
- **Independência entre modos e isolamento de erros:** `reconcileLastUserId` (`scheduled`) e `reactivateLastUserId` (`operator`) usam campos distintos sob `{ merge: true }`; modo `"user"` não lê nem altera nenhum cursor global e valida `uid` estrito. Erros de consulta (`fetchUserPage`) ou transação individual (`reactivateExhaustedReceipts`) são capturados por usuário sem interromper os demais.

### 5.2. Lacunas Encontradas (`D48-N2` e `D48-N3`)
1. **Re-escaneamento cíclico sem progresso em frotas `> 50` usuários (`D48-N2` Moderado):** Como `stepPageSize` cai para o piso `5` a partir de `26` usuários, qualquer frota acima de `50` usuários atinge `maxScanBudget = 250` dentro da Rodada 1 (`50 × 5 = 250`). Como apenas `reconcileLastUserId` é salvo entre execuções e `userCursors` (`startAfter`) morre ao fim da chamada, cada usuário que retorna à janela nas execuções seguintes re-lê sempre os primeiros `5` documentos; se houver `>= 5` documentos não elegíveis na frente, os elegíveis subsequentes nunca são alcançados enquanto os inelegíveis permanecerem.
2. **Concorrência de cursor (`D48-N3` Baixo):** Sem transação ou lease na atualização de `reconcileLastUserId` / `reactivateLastUserId`, duas execuções simultâneas leem a mesma posição inicial e o escritor mais lento sobrescreve o cursor (`LWW`). Note-se que os recibos em si permanecem protegidos por `acquireCleanup` (`cleaning_in_progress`) e `runTransaction` na reativação, sem risco de dupla destruição ou dupla reativação.

---

## 6. Análise Técnica Detalhada — `D47-N2` (Manifesto Fail-Closed)

### 6.1. O que Funciona Conforme Esperado
- **`scripts/generate-functions-build-manifest.mjs`:**
  - `resolveLocalFunctionsTsc` ([L142–245](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/scripts/generate-functions-build-manifest.mjs#L142-L245)) falha fechado na ausência de `tsconfig.json`, `functions/package.json`, declaração `typescript`, `functions/node_modules/typescript/package.json`, incompatibilidade semver (`isCompatibleTypeScriptVersion`), executável `tsc` ausente/vazio/fora do pacote ou erro na compilação temporária com `execFileSync` (e recusa saída vazia).
  - `generateFunctionsBuildManifest` e `verifyFunctionsBuildManifest` ([L362–539](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/scripts/generate-functions-build-manifest.mjs#L362-L539)) eliminaram completamente `tsc_unavailable` e `"structural-verified"`, exigindo `provenance.mode === "tsc-verified"`, `tsconfigSha256` íntegro, correspondência estrita sem `.js` órfãos e execução real de `verifyFunctionsCompiledOutputMatchesTsc`, ignorando eventual parâmetro `{ verifyTsc: false }`.
  - Symlinks em `functions/src` ou `functions/lib` não são tratados como arquivos regulares por `walkFilesRecursive` (`entry.isFile()`).
  - No CI (`.github/workflows/ci.yml`), o job `functions-quality` executa `npm ci`, `npm run build` e `node ../scripts/generate-functions-build-manifest.mjs --verify-only`.

### 6.2. Lacuna Encontrada (`D48-N1` Moderado)
- **Contorno em `scripts/release-preflight.mjs` quando `.js.map` e `build-manifest.json` são removidos:** Na verificação `functions-build-artifact` ([release-preflight.mjs](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/scripts/release-preflight.mjs#L485-L565)), a obrigatoriedade do manifesto e da chamada a `verifyFunctionsCompiledOutputMatchesTsc` está condicionada a `hasSourceMaps || hasManifest`. Se um artefato for gerado/alterado sem sourcemaps (ou tiver `.map` + `build-manifest.json` apagados), `evaluateReleasePreflight({ mode: "production" })` retorna `ok: true` mesmo com `functions/node_modules/typescript` ausente e `.js` adulterado mantendo os símbolos exportados. O ataque não passa em `--verify-only`, mas passa integralmente no `release-preflight --mode=production`.

---

## 7. Matriz de Regressão (`D44`, `D45`, `D46`)

| Controle Anterior | Situação na D48 | Observação Direta |
| --- | --- | --- |
| **`D44-N1`** (Dead-letter `cleanup_exhausted`, backoff, reativação) | **Preservado** | Reativação controlada, cooldown e teto validados no Emulator (`cloudinary-upload.test.ts` `8/8`). |
| **`D44-N2`** (Heartbeat, cancelamento tardio de `begin`, retenção de token em erro transitório) | **Preservado** | `securityRemediationD45.test.ts` (`35/35`) e `D43` lease checks passaram. |
| **`D44-N3`** (Detecção de secrets em `.env`) | **Preservado** | Todas as checagens de `D43`/`D45`/`D31` passaram sem exposição de valores. |
| **`D44-N4`** (`details.compensationStatus` em `HttpsError`) | **Preservado** | 3 cenários validados em `securityRemediationD45.test.ts` (`compensated`, `compensation_failed`, `unknown`). |
| **`D44-N5` / `D45`** (Proveniência SHA-256, `tsconfigSha256`, escrita atômica, CI) | **Fortalecido no manifesto; lacuna no `release-preflight` (`D48-N1`)** | `--verify-only` fail-closed confirmado; contorno sem `.map` e sem manifesto encontrado no `release-preflight`. |
| **`D46-N1`** (Starvation multiusuário) | **Parcialmente resolvido (`D48-N2`, `D48-N3`)** | Resolvido para cargas normais/poucos usuários; falha em frotas `> 50` usuários com `>= 6` inelegíveis por usuário (`totalCleaned = 0`). |
| **`D46-N2`** (Fallback `tsc_unavailable`) | **Resolvido no manifesto; contornável via `D48-N1` no preflight** | Sem retorno `{ checked: false }` no script de manifesto; pendente fechamento em `release-preflight.mjs`. |
| **`D46-N3`** (Retenção no `Map` em chamadores diretos `ServiceCareer` / `CareerBadgeService`) | **Inalterado (Baixo)** | Não agravado; proteção backend por referência preservada. |
| **`D46-N4`** (Detecção por nome em `.env`) | **Inalterado (Informativo)** | Sem regressões nem alterações. |

---

## 8. Testes e Verificações Executadas na D48 (Sobre Estado Atual)

| Comando | Resultado | Saída / Detalhes | Código |
| --- | --- | --- | --- |
| `npm run typecheck` | Aprovado | `tsc -b` (`0` erros) | `0` |
| `npm run typecheck:tests` | Aprovado | `tsc -p tsconfig.test.json --noEmit` (`0` erros) | `0` |
| `npm run lint` | Aprovado | `0` erros, `8` warnings preexistentes | `0` |
| `npm --prefix functions run build` | Aprovado | `tsc` + `build-manifest.json` (`tsc-verified`, `5` módulos) | `0` |
| `node scripts/generate-functions-build-manifest.mjs --verify-only` | Aprovado | `Verified Functions build manifest (5 modules)` | `0` |
| `npm run build` | Aprovado | Vite build concluído em `dist/` | `0` |
| `npm run release:preflight -- --mode=emulator` | Aprovado | `9 PASS`, `1 WARN` esperado | `0` |
| `npm run release:preflight -- --mode=production` | Reprovado (esperado) | `10` bloqueadores externos de produção | `1` |
| `npm audit --omit=dev` e `npm --prefix functions audit --omit=dev` | Aprovado | `found 0 vulnerabilities` em ambos | `0` |
| Suíte unitária direcionada (`D27`, `D31`, `D41`, `D43`, `D45`, `D47`) | Aprovado | **6 arquivos / 72 testes aprovados** (`27.81s`; `D43: 3812ms`) | `0` |
| `npm run test:run` (suíte unitária completa) | **Reprovado (`1` timeout)** | **218/219 arquivos aprovados; 1.967/1.968 testes aprovados** (`345.90s`) — falha por `TestTimeoutError: Test timed out in 5000ms` em `securityRemediationD43.test.ts:1170` (`D48-N4`) | `1` |
| `npm run test:integration` (suíte completa nos Emuladores reais, incluindo `cloudinary-upload.test.ts`) | Aprovado | **34/34 arquivos / 274/274 testes aprovados** (`283.46s`, `8/8` em `cloudinary-upload.test.ts`) | `0` |

---

## 9. Cenários Adversos Testados e Evidências (`%TEMP%/d48_probe_*.mjs`)

Sonda independente executada e removida após execução (`0` alterações no workspace):
1. **`cleanPass`:** Repositório temporário com compilação real `tsc` e manifesto `tsc-verified` → `--verify-only` (`ok: true`, `5` módulos) e `evaluateReleasePreflight({ mode: "production" })` (`ok: true`, `blockers: []`).
2. **`stripMapAndManifestBypass` (`D48-N1`):** Remoção de `build-manifest.json`, remoção de `.js.map` e comentários `sourceMappingURL`, remoção de `functions/node_modules/typescript` e adulteração do corpo de `functions/lib/cloudinaryUpload.js` com `exports.extraEvil = true;` → `verifyFunctionsBuildManifest` falhou (`functions/lib/build-manifest.json ausente`), **mas `evaluateReleasePreflight({ mode: "production" })` retornou `ok: true` (`functions-build-artifact: PASS`)**.
3. **`verifyTscFalseBypassAttempt`:** Alteração em `.js` + `{ verifyTsc: false }` passado para `evaluateReleasePreflight` com manifesto presente → **Bloqueado** (`divergência SHA-256`).
4. **`fleet80Users8IneligibleEach` (`D48-N2`):** `80` usuários × (`8` recibos inelegíveis + `1` elegível), `limit = 25`, `maxScanBudget = 250`, `5` execuções agendadas consecutivas → `scanned = 250` por execução (`total = 1.250` leituras), cursor girou `null -> u_049 -> u_019 -> u_069 -> u_039 -> u_009`, **`totalCleaned = 0`**.
5. **`fivePlusDynamicUsers`:** `uA` com `300` inelegíveis + `uB`..`uE` + `uF` adicionado dinamicamente na execução 2 → `uB(2)`, `uC(2)`, `uD(1)`, `uF(2)` todos processados sem starvation, respeitando `scanned <= 250`.

---

## 10. Achados Classificados por Severidade

### CRÍTICO
*(Nenhum achado identificado.)*

### ALTO
*(Nenhum achado identificado.)*

### MODERADO

#### `D48-N1` — Contorno da verificação de proveniência no `release-preflight` sem sourcemaps e sem manifesto
- **Severidade:** MODERADO
- **Arquivos e funções afetados:** [scripts/release-preflight.mjs](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/scripts/release-preflight.mjs#L485-L565) (`evaluateReleasePreflight`, check `functions-build-artifact`).
- **Evidência técnica reproduzível:** Sonda `stripMapAndManifestBypass` (`task-6418`) retornou `preflightOk: true` e `[PASS] (functions-build-artifact)` após apagar `build-manifest.json`, apagar `.js.map`, remover `functions/node_modules/typescript` e modificar o código de `functions/lib/cloudinaryUpload.js`.
- **Cenário de exploração/falha:** Compilar ou editar `functions/lib/*.js` manualmente sem gerar `.js.map` e sem `build-manifest.json`, mantendo exports e `mtime >= .ts`.
- **Impacto:** Permite que o portão de preflight de produção aprove código compilado não correspondente aos fontes TypeScript auditados, contornando a garantia `D47-N2` fora do script standalone `--verify-only`.
- **Correção recomendada:** Exigir obrigatoriamente `build-manifest.json` com `provenance.mode === "tsc-verified"` e `verifyFunctionsCompiledOutputMatchesTsc` no check `functions-build-artifact` sempre que `functions/tsconfig.json` estiver presente ou em `--mode=production` (atualizando eventual fixture legada sem `tsconfig`/manifesto como em `D41` para refletir o contrato real ou usar repositório compilado com `tsc`).

#### `D48-N2` — Starvation / re-escaneamento cíclico sem progresso intra-usuário em frotas `> 50` usuários
- **Severidade:** MODERADO
- **Arquivos e funções afetados:** [functions/src/cloudinaryUpload.ts](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/functions/src/cloudinaryUpload.ts#L1187-L1306) (`collectMultiUserFairRoundRobin`), [`listRecoverableReceipts`](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/functions/src/cloudinaryUpload.ts#L1486-L1579), [`reactivateExhaustedReceipts`](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/functions/src/cloudinaryUpload.ts#L1581-L1763).
- **Evidência técnica reproduzível:** Sonda `fleet80Users8IneligibleEach` (`task-6418`): `80` usuários com `8` inelegíveis antes do elegível obtiveram `totalCleaned = 0` em `5` execuções consecutivas (`1.250` leituras desperdiçadas reiniciando sempre na posição `0` de cada usuário quando `stepPageSize = 5` e `50` usuários consomem `250`).
- **Cenário de exploração/falha:** Frota acima de `50` usuários ativos onde cada usuário acumula `>= 5` uploads recentes (`pending_persistence`), leases ativos ou `cleanup_failed` em backoff antes de itens elegíveis antigos.
- **Impacto:** Omissão prolongada de órfãos recuperáveis (e de `cleanup_exhausted` no modo `operator` acima de `40` usuários) com desperdício recorrente de leituras Firestore sobre os mesmos primeiros `5` documentos por usuário.
- **Correção recomendada:** Persistir também o último documento intra-usuário escaneado para usuários cujo avanço foi cortado pelo orçamento global (ou segregar/indexar recibos elegíveis via consulta que evite varrer grandes filas de inelegíveis na mesma página fixa).

### BAIXO

#### `D48-N3` — Atualização LWW não transacional dos cursores persistentes sob concorrência
- **Severidade:** BAIXO
- **Arquivos e funções afetados:** [functions/src/cloudinaryUpload.ts](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/functions/src/cloudinaryUpload.ts#L1567-L1577) (`listRecoverableReceipts`), [L1750-L1760](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/functions/src/cloudinaryUpload.ts#L1750-L1760) (`reactivateExhaustedReceipts`).
- **Evidência técnica reproduzível:** Leitura de `receiptsRoot.get()` seguida ao final de `receiptsRoot.set({ ...LastUserId }, { merge: true })` sem transação nem controle de geração/lease.
- **Cenário de exploração/falha:** Duas execuções simultâneas de `mode: "operator"` ou chamadas diretas paralelas de `"scheduled"` leem o mesmo cursor inicial, duplicam leitura sobre os mesmos usuários iniciais e a mais lenta pode regredir o avanço do cursor da mais rápida.
- **Impacto:** Perda parcial da rotação entre execuções concorrentes e leituras redundantes (sem duplicação de exclusões/reativações graças às transações por recibo).
- **Correção recomendada:** Atualizar o cursor dentro de `runTransaction` comparando versão/geração ou adquirindo lease distribuído leve por modo (`scheduled` / `operator`).

#### `D48-N4` — Timeout intermitente em `securityRemediationD43.test.ts` na suíte completa paralela
- **Severidade:** BAIXO
- **Arquivos e funções afetados:** [src/test/securityRemediationD43.test.ts](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/test/securityRemediationD43.test.ts#L1170) (`reprova .js órfão, build com .js.map sem build-manifest.json e export comentado`).
- **Evidência técnica reproduzível:** Falhou com `TestTimeoutError: Test timed out in 5000ms` durante `npm run test:run` (`218/219`, exit `1`), enquanto isoladamente em execução focada passou em `3.812 ms`.
- **Cenário de falha:** Contenção de CPU nos `219` workers Vitest ao executar múltiplas compilações síncronas `execFileSync(tsc)` + sondas App Check no mesmo caso de `5s`.
- **Impacto:** Instabilidade (flakiness) no CI (`frontend-quality` executa `npm run test:run`) introduzida pela adaptação da fixture na D47.
- **Correção recomendada:** Compartilhar o build-base compilado entre os 3 subcenários ou desmembrar o teste com compilação em setup específico / timeout adequado apenas para o custo real de I/O do `tsc`.

### INFORMATIVO

#### `D48-N5` — Riscos residuais mantidos (`D46-N3`, `D46-N4`) e cobertura concorrente no Emulator
- **Severidade:** INFORMATIVO
- **Arquivos:** [ServiceCareer/index.ts](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/common/services/ServiceCareer/index.ts), [CareerBadgeService/index.ts](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/ui/modals/AddBadgeClub/services/CareerBadgeService/index.ts), [release-preflight.mjs](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/scripts/release-preflight.mjs), [tests/integration/cloudinary-upload.test.ts](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/tests/integration/cloudinary-upload.test.ts).
- **Descrição:** `D46-N3` (retenção no `Map` em chamadores diretos e toast pós-escrita em erro de `commit`) e `D46-N4` (detecção `.env` apenas por nome) permanecem preservados sem agravamento. Recomenda-se incluir teste concorrente `Promise.all` para cursores `"scheduled"`/`"operator"` no Emulator.

---

## 11. Riscos Residuais

- Concorrência entre instância do cliente (`updateDoc` em voo próximo ao fim da lease de 45s) segue mitigada no backend pela revarredura fail-closed de referências no Firestore antes de `/destroy`.
- `D46-N3` (chamadores programáticos diretos fora dos hooks de modal retendo sessão fechada até limite FIFO de `100` URLs em erro transitório de `commit`).
- Triggers `pubsub.schedule` (`reconcileOrphanBadgeReceiptsScheduled`) não são executados automaticamente no Emulator local por ausência do emulador Pub/Sub, dependendo de cobertura via `handleReconcilePendingBadgeUploadsRequest({ mode: "scheduled" })`.

---

## 12. Bloqueadores Externos de Produção (`10` reportados em `--mode=production`)

Inalterados e corretamente preservados como fail-closed:
1. `firestore-rules-production` (regras reais do Console não exportadas/referenciadas em `firebase.json`).
2. `prod-frontend-env` (`VITE_FIREBASE_*` e `VITE_FIREBASE_APPCHECK_SITE_KEY`).
3. `prod-firebaserc` (`.firebaserc` de produção).
4. `prod-functions-env-file` (`functions/.env.<projectId>`).
5. `prod-shared-catalog-uid` (`SHARED_CATALOG_UID` no `.env.<projectId>`).
6. `prod-secret-manager` (`FOOTBALL_DATA_API_TOKEN`).
7. `prod-cloudinary-backend` (`CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`).
8. `prod-cloudinary-frontend` (`VITE_CLOUDINARY_CLOUD_NAME`).
9. `prod-appcheck-enforcement` (`ENABLE_APP_CHECK_ENFORCEMENT="true"`).
10. `dist-no-secret-leak` (`dist/` local compilado com configurações de Emulator).

---

## 13. Recomendações para a Próxima Fase (D49)

1. **Corrigir `D48-N1`:** Em [scripts/release-preflight.mjs](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/scripts/release-preflight.mjs), exigir `build-manifest.json` (`tsc-verified`) e `verifyFunctionsCompiledOutputMatchesTsc` independentemente da presença de arquivos `.js.map` sempre que `functions/tsconfig.json` existir ou `mode === "production"`.
2. **Corrigir `D48-N2` (e `D48-N3`):** Introduzir progresso intra-usuário entre execuções (ou separação indexada para inelegíveis em backoff) para impedir re-escaneamento cíclico em frotas `> 50` usuários, atualizando os cursores persistentes de forma transacional/monotônica e adicionando testes de frota `> 50` usuários e de concorrência dupla sobre os cursores.
3. **Corrigir `D48-N4`:** Evitar 3 compilações `tsc` sequenciais no mesmo caso de `5s` em [src/test/securityRemediationD43.test.ts](file:///C:/Users/Hearthz%20Gaming/Desktop/pastaMae/meu/carrer-mode-tracker/src/test/securityRemediationD43.test.ts#L1170) dividindo os cenários ou clonando um único build limpo.
