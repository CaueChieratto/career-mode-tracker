import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash, generateKeyPairSync } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { resolveJava21Env } from "../tests/integration/java-runtime.mjs";

const rootDir = import.meta.url.startsWith("file:")
  ? fileURLToPath(new URL("../", import.meta.url))
  : process.cwd();

function toPosixPath(value) {
  return value.split(path.sep).join("/");
}

export function buildRulesCheckFirebaseConfig({
  baseConfig,
  configDir,
  absRulesPath,
  projectRoot = rootDir,
}) {
  const nextConfig = { ...baseConfig };
  nextConfig.firestore = {
    ...(baseConfig.firestore || {}),
    rules: toPosixPath(path.relative(configDir, absRulesPath)),
  };
  if (baseConfig.functions?.source) {
    const absFunctionsSource = path.resolve(
      projectRoot,
      baseConfig.functions.source,
    );
    nextConfig.functions = {
      ...baseConfig.functions,
      source: toPosixPath(path.relative(configDir, absFunctionsSource)),
    };
  }
  return nextConfig;
}

function stripRulesComments(source) {
  let result = "";
  let inSingle = false;
  let inDouble = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    const next = source[i + 1];

    if (inLineComment) {
      if (ch === "\n") {
        inLineComment = false;
        result += ch;
      }
      continue;
    }
    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i += 1;
      } else if (ch === "\n") {
        result += ch;
      }
      continue;
    }
    if (!inSingle && !inDouble) {
      if (ch === "/" && next === "/") {
        inLineComment = true;
        i += 1;
        continue;
      }
      if (ch === "/" && next === "*") {
        inBlockComment = true;
        i += 1;
        continue;
      }
    }
    if (ch === "'" && !inDouble && source[i - 1] !== "\\") {
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle && source[i - 1] !== "\\") {
      inDouble = !inDouble;
    }
    result += ch;
  }

  return result;
}

function extractScopedAllowStatements(strippedRules) {
  const stack = [];
  const allowStatements = [];
  let tokenBuffer = "";
  let unbalanced = false;
  let inSingle = false;
  let inDouble = false;

  for (let i = 0; i < strippedRules.length; i += 1) {
    const ch = strippedRules[i];
    if (ch === "'" && !inDouble && strippedRules[i - 1] !== "\\") {
      inSingle = !inSingle;
      tokenBuffer += ch;
      continue;
    }
    if (ch === '"' && !inSingle && strippedRules[i - 1] !== "\\") {
      inDouble = !inDouble;
      tokenBuffer += ch;
      continue;
    }
    if (inSingle || inDouble) {
      tokenBuffer += ch;
      continue;
    }

    if (ch === "{") {
      const header = tokenBuffer.trim();
      if (/^match\s+/i.test(header)) {
        const rest = strippedRules.slice(i + 1);
        const wildcardMatch = /^([a-zA-Z_][a-zA-Z0-9_=*.-]*)\}/.exec(rest);
        if (wildcardMatch) {
          tokenBuffer += `{${wildcardMatch[1]}}`;
          i += wildcardMatch[1].length + 1;
          continue;
        }
      }
      const matchClause = /\bmatch\s+(.+)$/.exec(header);
      stack.push({
        kind: matchClause ? "match" : header.startsWith("service ") ? "service" : "other",
        path: matchClause ? matchClause[1].trim() : "",
      });
      tokenBuffer = "";
    } else if (ch === "}") {
      if (stack.length === 0) {
        unbalanced = true;
        break;
      }
      stack.pop();
      tokenBuffer = "";
    } else if (ch === ";") {
      const stmt = tokenBuffer.trim();
      if (/^allow\s+/i.test(stmt)) {
        const matchPaths = stack
          .filter((frame) => frame.kind === "match")
          .map((frame) => frame.path);
        allowStatements.push({ stmt, matchPaths });
      }
      tokenBuffer = "";
    } else {
      tokenBuffer += ch;
    }
  }

  if (stack.length !== 0 || inSingle || inDouble) {
    unbalanced = true;
  }

  return { unbalanced, allowStatements };
}

function extractUsersUidParamFromMatchPaths(matchPaths) {
  const joined = matchPaths
    .map((p) => p.replace(/^\/+|\/+$/g, ""))
    .filter(Boolean)
    .join("/");
  if (!/^databases\/\{database\}\/documents(?:\/|$)/.test(joined)) {
    return null;
  }
  const rest = joined.slice("databases/{database}/documents".length).replace(/^\/+/, "");
  const m = /^users\/\{([a-zA-Z_][a-zA-Z0-9_]*)\}(?:\/|$)/.exec(rest);
  return m ? m[1] : null;
}

function isInsideDatabasesDocumentsRoot(matchPaths) {
  const joined = matchPaths
    .map((p) => p.replace(/^\/+|\/+$/g, ""))
    .filter(Boolean)
    .join("/");
  return /^databases\/\{database\}\/documents(?:\/|$)/.test(joined);
}

function isAlwaysPermissiveCondition(condition) {
  const compact = condition.replace(/\s+/g, " ").trim();
  if (/^(?:\(?\s*true\s*\)?)$/i.test(compact)) return true;
  if (/(?:\|\|\s*\(?\s*true\s*\)?|\(?\s*true\s*\)?\s*\|\|)/i.test(compact)) return true;
  if (/1\s*==\s*1|true\s*==\s*true/i.test(compact)) return true;
  return false;
}

function provesStrictOwnerCondition(condition, uidParam) {
  if (!uidParam) return false;
  if (/\|\|/.test(condition)) {
    return false;
  }
  const hasAuthCheck = /request\.auth\s*!=\s*null/.test(condition);
  const uidRegex = new RegExp(
    `(?:request\\.auth\\.uid\\s*==\\s*${uidParam}\\b|\\b${uidParam}\\s*==\\s*request\\.auth\\.uid)`,
  );
  const hasUidCheck = uidRegex.test(condition);
  if (!hasAuthCheck || !hasUidCheck) return false;

  // Garante que não há chamadas ou operadores fora do padrão simples && comprovado
  const terms = condition.split("&&").map((t) => t.trim());
  const authTermOk = terms.some((t) => /^\(?request\.auth\s*!=\s*null\)?$/.test(t));
  const uidTermOk = terms.some((t) =>
    new RegExp(
      `^\\(?(?:request\\.auth\\.uid\\s*==\\s*${uidParam}|${uidParam}\\s*==\\s*request\\.auth\\.uid)\\)?$`,
    ).test(t),
  );
  return authTermOk && uidTermOk;
}

export function auditFirestoreRulesContent(content, rulesPath = "") {
  const findings = [];
  const warnings = [];
  const normalizedPath = path.resolve(rulesPath || "");
  const syntheticTestRulesPath = path.resolve(
    rootDir,
    "tests/integration/firestore.test.rules",
  );

  if (normalizedPath === syntheticTestRulesPath) {
    findings.push(
      "Regras sintéticas de infraestrutura (tests/integration/firestore.test.rules) NÃO são regras de produção.",
    );
  }

  if (content.includes("INFRASTRUCTURE TEST RULES ONLY")) {
    findings.push(
      "Arquivo contém marcador INFRASTRUCTURE TEST RULES ONLY; exporte as regras reais do Firebase Console.",
    );
  }

  const normalizedContent = content.replace(/^\uFEFF/, "");
  const stripped = stripRulesComments(normalizedContent);

  if (/rules_version\s*=\s*['"]2['"]\s*;/.test(stripped) === false) {
    findings.push("É obrigatório declarar `rules_version = '2';`.");
  }

  if (/service\s+cloud\.firestore\s*\{/.test(stripped) === false) {
    findings.push("Bloco `service cloud.firestore { ... }` não encontrado.");
  }

  if (/SPECIAL_USER|specialUserId/.test(normalizedContent)) {
    warnings.push(
      "Possível exceção antiga para usuário especial encontrada; catálogo compartilhado agora usa Cloud Function getSharedClubCatalog.",
    );
  }

  const { unbalanced, allowStatements } = extractScopedAllowStatements(stripped);
  let conclusive = true;

  if (unbalanced) {
    conclusive = false;
    findings.push(
      "Estrutura de chaves ou aspas desbalanceada em firestore.rules; verificação inconclusiva.",
    );
  }

  if (allowStatements.length === 0) {
    conclusive = false;
    findings.push(
      "Nenhuma regra `allow` explícita encontrada em firestore.rules.",
    );
  }

  for (const { stmt, matchPaths } of allowStatements) {
    const scopeLabel = matchPaths.join(" -> ") || "<raiz>";
    const ifMatch = /^allow\s+([a-z,\s]+)\s*:\s*if\s+([\s\S]+)$/i.exec(stmt);
    if (!ifMatch) {
      conclusive = false;
      findings.push(
        `Declaração \`${stmt}\` em \`${scopeLabel}\` não possui guarda explícita \`if ...\`.`,
      );
      continue;
    }

    const condition = ifMatch[2].trim();
    if (isAlwaysPermissiveCondition(condition)) {
      findings.push(
        `Regra aberta detectada em \`${scopeLabel}\` (\`${stmt}\`): viola o isolamento estrito por UID autenticado.`,
      );
      continue;
    }

    if (/^\(?request\.auth\s*!=\s*null\)?$/i.test(condition)) {
      findings.push(
        `Regra em \`${scopeLabel}\` exige apenas autenticação sem verificar propriedade de UID.`,
      );
      continue;
    }

    if (!isInsideDatabasesDocumentsRoot(matchPaths)) {
      findings.push(
        `Regra em \`${scopeLabel}\` está fora do escopo raiz obrigatório \`match /databases/{database}/documents\`.`,
      );
      continue;
    }

    const uidParam = extractUsersUidParamFromMatchPaths(matchPaths);
    if (!provesStrictOwnerCondition(condition, uidParam)) {
      conclusive = false;
      findings.push(
        `Não foi possível comprovar estaticamente o isolamento por UID no bloco \`${scopeLabel}\` (\`${stmt}\`).`,
      );
    }
  }

  const sha256 = createHash("sha256").update(content, "utf8").digest("hex");
  return {
    valid: findings.length === 0 && conclusive,
    conclusive,
    checkedRulesCount: allowStatements.length,
    sha256,
    findings,
    warnings,
  };
}

function parseArgs(argv) {
  let rules = "";
  let executeEmulator = false;
  for (const arg of argv) {
    if (arg.startsWith("--rules=")) {
      rules = arg.slice("--rules=".length);
    } else if (arg === "--emulator") {
      executeEmulator = true;
    }
  }
  return { rules, executeEmulator };
}

const isMain =
  import.meta.url.startsWith("file:") &&
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

export function runRulesVerifyCli(
  argv = process.argv.slice(2),
  customRootDir = rootDir,
) {
  const { rules, executeEmulator } = parseArgs(argv);
  if (!rules) {
    console.error(
      "Uso: node scripts/verify-firestore-rules.mjs --rules=<caminho-do-firestore.rules> [--emulator]",
    );
    return 1;
  }

  const absRules = path.resolve(customRootDir, rules);
  if (!existsSync(absRules)) {
    console.error(`Arquivo de regras não encontrado: ${absRules}`);
    return 1;
  }

  const content = readFileSync(absRules, "utf8");
  const audit = auditFirestoreRulesContent(content, absRules);
  console.log(`[Firestore Rules Audit] Arquivo: ${absRules}`);
  console.log(`[Firestore Rules Audit] SHA-256: ${audit.sha256}`);
  for (const w of audit.warnings) console.warn(`  [WARN] ${w}`);
  for (const f of audit.findings) console.error(`  [FAIL] ${f}`);

  if (!audit.valid) {
    return 1;
  }

  if (executeEmulator) {
    const tempDir = path.join(customRootDir, ".test-tools", "rules-check");
    mkdirSync(tempDir, { recursive: true });
    // Firebase CLI exige que config e caminhos de rules/functions fiquem dentro de rootDir.
    const tempConfigPath = path.join(customRootDir, "firebase.rules-check.tmp");
    const stagedRulesPath = path.join(tempDir, "staged.rules");
    const functionsDir = path.join(customRootDir, "functions");
    const dummyJsonPath = path.join(functionsDir, "dummy.json");

    try {
      const functionsTsc = path.join(
        functionsDir,
        "node_modules",
        "typescript",
        "bin",
        "tsc",
      );
      if (!existsSync(functionsTsc)) {
        console.error(
          "Execute `npm --prefix functions ci` antes de validar regras no Emulator.",
        );
        return 1;
      }

      writeFileSync(stagedRulesPath, content.replace(/^\uFEFF/, ""), "utf8");
      const baseTestConfig = JSON.parse(
        readFileSync(path.join(customRootDir, "firebase.test.json"), "utf8"),
      );
      const resolvedConfig = buildRulesCheckFirebaseConfig({
        baseConfig: baseTestConfig,
        configDir: customRootDir,
        absRulesPath: stagedRulesPath,
        projectRoot: customRootDir,
      });
      writeFileSync(tempConfigPath, JSON.stringify(resolvedConfig, null, 2));

      const baseEnv = {
        ...process.env,
        GCLOUD_PROJECT: "demo-career-tracker-integration",
        GOOGLE_CLOUD_PROJECT: "demo-career-tracker-integration",
        FIRESTORE_EMULATOR_HOST: "127.0.0.1:8089",
        FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9098",
        FIREBASE_EMULATORS_PATH: path.join(
          customRootDir,
          ".test-tools",
          "emulators",
        ),
        XDG_CONFIG_HOME: path.join(customRootDir, ".test-tools", "config"),
        CI: "true",
        FIREBASE_CLI_DISABLE_UPDATE_CHECK: "true",
        SHARED_CATALOG_UID:
          process.env.SHARED_CATALOG_UID || "emulator-fixture-b",
        TEST_EMULATOR_ENABLED: "1",
        TEST_VITEST_ARGS: JSON.stringify([
          "tests/integration/firestore-rules-matrix.test.ts",
        ]),
      };
      for (const key of [
        "FIREBASE_TOKEN",
        "GOOGLE_APPLICATION_CREDENTIALS",
        "GOOGLE_OAUTH_ACCESS_TOKEN",
        "NODE_OPTIONS",
        "DEBUG",
      ]) {
        delete baseEnv[key];
      }

      const { env } = resolveJava21Env(customRootDir, baseEnv);
      mkdirSync(env.XDG_CONFIG_HOME, { recursive: true });
      const guard = path.join(
        customRootDir,
        "tests/integration/network-guard.cjs",
      );
      env.NODE_OPTIONS = `--require "${toPosixPath(guard)}"`;

      const functionsBuild = spawnSync(
        process.execPath,
        [functionsTsc, "-p", path.join(functionsDir, "tsconfig.json")],
        { cwd: functionsDir, stdio: "inherit", env },
      );
      if (functionsBuild.status !== 0) {
        return functionsBuild.status ?? 1;
      }

      const { privateKey } = generateKeyPairSync("rsa", {
        modulusLength: 2048,
        privateKeyEncoding: { type: "pkcs8", format: "pem" },
      });
      writeFileSync(
        dummyJsonPath,
        JSON.stringify(
          {
            type: "service_account",
            project_id: "demo-career-tracker-integration",
            private_key_id: "a",
            private_key: privateKey,
            client_email: "fake@demo.iam.gserviceaccount.com",
            client_id: "1",
            auth_uri: "https://accounts.google.com/o/oauth2/auth",
            token_uri: "https://oauth2.googleapis.com/token",
            auth_provider_x509_cert_url:
              "https://www.googleapis.com/oauth2/v1/certs",
            client_x509_cert_url:
              "https://www.googleapis.com/robot/v1/metadata/x509/fake%40demo.iam.gserviceaccount.com",
          },
          null,
          2,
        ),
      );
      env.GOOGLE_APPLICATION_CREDENTIALS = dummyJsonPath;

      const cli = path.join(
        customRootDir,
        "tests/emulator-tools/node_modules/firebase-tools/lib/bin/firebase.js",
      );
      const res = spawnSync(
        process.execPath,
        [
          cli,
          "emulators:exec",
          "--only",
          "firestore,auth,functions",
          "--project",
          "demo-career-tracker-integration",
          "--config",
          toPosixPath(path.relative(customRootDir, tempConfigPath)),
          "node tests/integration/run-vitest.mjs",
        ],
        { cwd: customRootDir, stdio: "inherit", env },
      );
      return res.status ?? 1;
    } finally {
      rmSync(tempConfigPath, { force: true });
      rmSync(stagedRulesPath, { force: true });
      rmSync(dummyJsonPath, { force: true });
    }
  } else {
    console.log(
      "[Firestore Rules Audit] Auditoria estática aprovada. Para validar no Emulator, adicione `--emulator`.",
    );
    return 0;
  }
}

if (isMain) {
  process.exitCode = runRulesVerifyCli(process.argv.slice(2), rootDir);
}
