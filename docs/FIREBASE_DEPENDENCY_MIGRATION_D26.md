# Migração Coordenada do Firebase e Eliminação de Vulnerabilidades `uuid` — Fase D26

**Projeto:** Career Mode Tracker  
**Branch / HEAD de referência:** `main` @ `d0614fc`  
**Resultado técnico:** **MIGRAÇÃO CONCLUÍDA E VALIDADA** — `0` vulnerabilidades na raiz e em `functions/` (`uuid` completamente removido da árvore de `functions/`), com todas as suítes (unitárias, integração no Emulator e E2E) aprovadas em duas rodadas determinísticas.

---

## 1. Diagnóstico Inicial do Ambiente

Antes das alterações da D26:
- **Node.js / npm:** `v24.20.0` / `11.8.0` (CI configurado em Node `22`).
- **`JAVA_HOME`:** vazio / não definido.
- **`java -version` no `PATH`:** `C:\ProgramData\Oracle\Java\javapath\java.exe` → `java version "1.8.0_51"` (`C:\Program Files\Java\jre1.8.0_51`).
- **Java alternativo encontrado:** `C:\Program Files\Android\Android Studio\jbr\bin\java.exe` → `openjdk version "17.0.11"`.
- **Java do Emulator local:** `.test-tools/java/jre17\bin\java.exe` → `openjdk version "17.0.11"`.
- **Firebase CLI / SDKs iniciais:**
  - `tests/emulator-tools`: `firebase-tools@14.12.0`
  - `functions`: `firebase-admin@13.10.0`, `firebase-functions@6.6.0`
  - Firestore Emulator em cache local: `v1.19.8`.

Não havia **Java 21 LTS** instalado em nenhum caminho do sistema ou do projeto.

---

## 2. Cadeia de Dependências Vulneráveis (Pré-D26)

`cd functions && npm audit --omit=dev` acusava **`8`/`9` vulnerabilidades moderadas** em **`uuid <11.1.1`** (`GHSA-w5hq-g745-h8pq`):

```text
firebase-admin@13.10.0
├── @google-cloud/firestore@7.11.6
│   └── google-gax@4.6.1
│       └── uuid@9.0.1
└── @google-cloud/storage@7.22.0
    ├── gaxios@6.7.1
    │   └── uuid@9.0.1
    └── teeny-request@9.0.0
        └── uuid@9.0.1
```

---

## 3. Matriz de Compatibilidade das Versões

| Combinação Avaliada | Compatível com `firebase-admin@14.7.0` | Compatível com `functions/src` (sem `functions.config()`) | Java Mínimo | Estado |
| --- | --- | --- | --- | --- |
| `firebase-admin@13.10.0` + `firebase-functions@6.6.0` + `firebase-tools@14.12.0` | Não (`uuid <11.1.1` permanece) | Sim | Java 17 | Stack anterior |
| `firebase-admin@14.7.0` + `firebase-functions@6.6.0` | Inválido (`peerDependencies` restringe a `firebase-admin ^11..^13`) | — | — | Rejeitada |
| `firebase-admin@14.7.0` + `firebase-functions@7.4.1` + `firebase-tools@14.12.0` | Sim | Falha no Emulator (`firebase-tools` chama `functions.config()`) | Java 17 | Incompatível |
| `firebase-admin@14.7.0` + `firebase-functions@7.4.1` + `firebase-tools@16.0.1` | Sim | Sim | Java 25 | Bloqueada por exigência JDK 25 |
| **`firebase-admin@^14.7.0` + `firebase-functions@^7.4.1` + `firebase-tools@15.40.0`** | **Sim (`uuid` ausente, `0 vulnerabilities`)** | **Sim (`v1` + `params` + Admin modular)** | **Java 21 LTS** | **Adotada na D26** |

---

## 4. Alterações Realizadas

1. **Runtime Java 21 LTS isolado (`.gitignore` / fora de configurações globais):**
   - Instalado o pacote oficial portátil **Eclipse Temurin 21 LTS** (`jdk-21.0.13.1+2` — `OpenJDK21U-jre_x64_windows_hotspot_21.0.13.1_2.zip`, SHA-256 verificado: `e15ee1e54a5a3b38027a09cedfa87bc3348d7dd3ce50866dd3d9671d7fffc6c1`) em `.test-tools/java/jre21`, preservando `.test-tools/java/jre17`.
2. **Cloud Functions (`functions/package.json` e `functions/package-lock.json`):**
   - Atualizado para `"firebase-admin": "^14.7.0"` (`14.7.0`) e `"firebase-functions": "^7.4.1"` (`7.4.1`).
   - APIs verificadas em `functions/src/`: `firebase-admin/app`, `firebase-admin/firestore`, `firebase-functions/v1` e `firebase-functions/params` (`defineSecret`), **0** usos de `functions.config()`.
3. **Firebase CLI de Emulação (`tests/emulator-tools/package.json` e `package-lock.json`):**
   - Atualizado de `firebase-tools@14.12.0` para `firebase-tools@15.40.0` (Firestore Emulator `1.22.0` verificado por SHA-256 via `prepare-emulators.mjs`).
4. **Harness de Emulação (`tests/integration/run-emulators.mjs` e `tests/integration/network-guard.cjs`):**
   - `run-emulators.mjs`: prioriza `jre21` / `jdk21` em `.test-tools/java/` e define `env.JAVA_HOME` + `env.PATH`.
   - `network-guard.cjs`: no processo pai do Emulator CLI (`process.env.VITEST !== "true"`), permite `fetch` exclusivamente em loopback (`http://127.0.0.1` / `localhost` / `::1`) nas portas efêmeras de descoberta `8000–9999` usadas pelo `firebase-tools@15.40.0` (`detectFromPort` / `quitquitquit`), mantendo processos Vitest (`VITEST === "true"`) restritos estritamente às portas `8089, 9098, 5002, 4410, 4510` e bloqueando qualquer rede externa.
5. **CI (`.github/workflows/ci.yml`):**
   - Adicionado `npm --prefix functions ci` no job `frontend-quality` para que `typecheck:tests` e `test:run` (que importam `functions/src/*` e `firebase-functions` / `firebase-admin`) resolvam exatamente as versões instaladas de `functions/` em runners limpos.
   - Mantido `actions/setup-java@v4` (`java-version: "21"`) nos jobs `integration-emulators` e `e2e-playwright` e `npm audit --omit=dev` estrito em `frontend-quality` e `functions-quality`.
6. **Testes e Documentação:**
   - Adicionado `src/test/functionsSdkMigrationD26.test.ts` (2 testes) validando inicialização das 3 callables exportadas sem `functions.config()` e validação de secrets/parâmetros.
   - Atualizado `docs/CLOUD_FUNCTIONS.md`.

---

## 5. Eliminação de `uuid` e Auditoria Pós-Migração

- `npm audit --omit=dev` (raiz): **`0` vulnerabilidades**.
- `cd functions && npm audit`: **`0` vulnerabilidades**.
- `cd functions && npm audit --omit=dev`: **`0` vulnerabilidades**.
- `cd functions && npm ls uuid --all`: **`-- (empty)`** (`uuid` não está mais presente na árvore instalada de `functions/`).
- `cd functions && npm ls firebase-admin firebase-functions`: `firebase-admin@14.7.0`, `firebase-functions@7.4.1`.
- `cd tests/emulator-tools && npm ls firebase-tools`: `firebase-tools@15.40.0`.

> Nota: `tests/emulator-tools` (`firebase-tools@15.40.0`, ferramenta de desenvolvimento exclusiva de emulação local/CI e não incluída no deploy ou bundle de produção) não integra os artefatos publicados; `npm audit --omit=dev` da raiz e de `functions/` retornam `0` vulnerabilidades.

---

## 6. Resultados das Validações (D26 vs Baseline D25)

| # | Verificação | Resultado D26 | Baseline D25 | Status |
| --- | --- | --- | --- | --- |
| 1 | `npm run typecheck` | Código `0` | Código `0` | Aprovado |
| 2 | `npm run typecheck:tests` | Código `0` | Código `0` | Aprovado |
| 3 | `npm run lint` | `0 errors, 8 warnings` | `0 errors, 8 warnings` | Aprovado |
| 4 | `npm run build` | `✓ built in 15.69s` | `✓ built in 15.72s` | Aprovado |
| 5 | `cd functions && npm run build` | Código `0` | Código `0` | Aprovado |
| 6a | `npm run test:run` (Rodada 1) | `206` arquivos, `1.858/1.858` (`222.35s`) | `1.856/1.856` | +2 novos testes D26 |
| 6b | `npm run test:run` (Rodada 2) | `206` arquivos, `1.858/1.858` (`222.34s`) | `1.856/1.856` | 100% determinístico |
| 7a | `npm run test:integration` (Rodada 1) | `32` arquivos, `254/254` (`207.31s`) | `254/254` | Aprovado |
| 7b | `npm run test:integration` (Rodada 2) | `32` arquivos, `254/254` (`208.51s`) | `254/254` | 100% determinístico |
| 8 | `npm run test:e2e` | `3/3` aprovados (`23.2s`) | `3/3` | Aprovado |
| 9 | `npm audit --omit=dev` (raiz) | `0` vulnerabilidades | `0` vulnerabilidades | Limpo |
| 10 | `cd functions && npm audit` | **`0` vulnerabilidades** | `9 moderate` (`uuid`) | **Eliminadas** |
| 11 | `cd functions && npm audit --omit=dev` | **`0` vulnerabilidades** | `9 moderate` (`uuid`) | **Eliminadas** |

---

## 7. Procedimento para Reproduzir o Ambiente Local

1. Instalar dependências:
   - `npm ci`
   - `npm --prefix functions ci`
   - `npm --prefix tests/emulator-tools ci`
2. Garantir **Java 21 LTS** no `PATH` ou extrair o binário portátil Eclipse Temurin 21 LTS (`OpenJDK21U-jre_x64_windows_hotspot_21.0.13.1_2.zip`, SHA-256 `e15ee1e54a5a3b38027a09cedfa87bc3348d7dd3ce50866dd3d9671d7fffc6c1`) para `.test-tools/java/jre21`.
3. Baixar e verificar integridade do Firestore Emulator (`v1.22.0`):
   - `node tests/integration/prepare-emulators.mjs`
4. Executar validações completas:
   - `npm run typecheck && npm run typecheck:tests && npm run lint && npm run build && npm --prefix functions run build`
   - `npm run test:run && npm run test:integration && npm run test:e2e`

---

## 8. Plano de Rollback (Exclusivo D26)

Caso seja necessário reverter somente as alterações da D26 sem afetar D1–D25:
1. Restaurar versões em `functions/package.json` (`firebase-admin: ^13.10.0`, `firebase-functions: ^6.6.0`) e `tests/emulator-tools/package.json` (`firebase-tools: 14.12.0`), regenerando os respectivos `package-lock.json` (`npm install`).
2. Reverter o bloco de seleção de `jre21`/`JAVA_HOME` em `tests/integration/run-emulators.mjs` (o diretório `.test-tools/java/jre17` permanece preservado) e a permissão de discovery `8000–9999` em `tests/integration/network-guard.cjs`.
3. Remover `npm --prefix functions ci` de `frontend-quality` em `.github/workflows/ci.yml` e excluir `src/test/functionsSdkMigrationD26.test.ts` e `docs/FIREBASE_DEPENDENCY_MIGRATION_D26.md`, restaurando a nota anterior em `docs/CLOUD_FUNCTIONS.md`.
