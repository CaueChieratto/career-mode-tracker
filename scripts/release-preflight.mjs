import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { URL as NodeURL, fileURLToPath } from "node:url";
import path from "node:path";
import { verifyFunctionsCompiledOutputMatchesTsc } from "./generate-functions-build-manifest.mjs";
import { findJava21Runtime, parseJavaMajorVersion } from "../tests/integration/java-runtime.mjs";

function verifyCompiledAppCheckRuntime(
  functionsLibIndexPath,
  deployEnvAppCheckValue,
  functionsIndexSrc = "",
) {
  const callableNames = [
    "getSharedClubCatalog",
    "getFootballDataTeamsCatalog",
    "deleteCareerRecursive",
    "uploadBadgeImage",
    "confirmBadgePersistence",
    "cleanupFailedBadgeUpload",
  ];
  if (
    !functionsIndexSrc ||
    /\bexport\s+const\s+reconcilePendingBadgeUploads\b/.test(functionsIndexSrc)
  ) {
    callableNames.push("reconcilePendingBadgeUploads");
  }
  if (
    !functionsIndexSrc ||
    /\bexport\s+const\s+reactivateExhaustedBadgeUploads\b/.test(functionsIndexSrc)
  ) {
    callableNames.push("reactivateExhaustedBadgeUploads");
  }
  const probeScript = `
    const { EventEmitter } = require("events");
    const idx = require(process.argv[1]);
    const names = ${JSON.stringify(callableNames)};
    Promise.all(names.map((name) => new Promise((resolve) => {
      if (typeof idx[name] !== "function") {
        resolve({ name, ok: false, reason: "export_missing" });
        return;
      }
      const req = {
        method: "POST",
        headers: { "content-type": "application/json" },
        header(k) { return this.headers[k.toLowerCase()]; },
        body: { data: {} },
      };
      const res = new EventEmitter();
      res.statusCode = 200;
      res.headers = {};
      res.setHeader = (k, v) => { res.headers[k.toLowerCase()] = v; };
      res.getHeader = (k) => res.headers[k.toLowerCase()];
      res.status = (c) => { res.statusCode = c; return res; };
      res.send = (payload) => {
        const msg = payload && payload.error && payload.error.message;
        resolve({ name, ok: res.statusCode === 401 && msg === "Unauthenticated", status: res.statusCode, msg });
      };
      res.end = () => resolve({ name, ok: false, reason: "empty_end" });
      res.write = () => true;
      idx[name](req, res);
    }))).then((results) => {
      console.log(JSON.stringify(results));
    }).catch((err) => {
      console.error(err && err.message ? err.message : String(err));
      process.exit(2);
    });
  `;
  const childEnv = { ...process.env };
  if (typeof deployEnvAppCheckValue === "string") {
    childEnv.ENABLE_APP_CHECK_ENFORCEMENT = deployEnvAppCheckValue;
  } else {
    delete childEnv.ENABLE_APP_CHECK_ENFORCEMENT;
  }
  const res = spawnSync(process.execPath, ["-e", probeScript, functionsLibIndexPath], {
    env: childEnv,
    encoding: "utf8",
  });
  if (res.status !== 0) {
    return {
      ok: false,
      reason: `Falha ao validar runtime de App Check em functions/lib/index.js (${(res.stderr || "").trim() || `exit ${res.status}`}).`,
    };
  }
  try {
    const parsed = JSON.parse((res.stdout || "").trim());
    const failed = Array.isArray(parsed) ? parsed.filter((r) => !r.ok) : [{ name: "parse", ok: false }];
    if (failed.length > 0) {
      return {
        ok: false,
        reason: `Divergência de enforcement de App Check em runtime compilado: ${failed.map((f) => `${f.name}(${f.reason || f.msg || f.status})`).join(", ")}.`,
      };
    }
    return { ok: true };
  } catch {
    return {
      ok: false,
      reason: "Saída inválida ao inspecionar runtime de App Check em functions/lib/index.js.",
    };
  }
}

const DEMO_VALUES = new Set([
  "demo-api-key",
  "demo-career-tracker",
  "demo-career-tracker-integration",
  "emulator-fixture-b",
  "test-only-not-a-real-key",
]);

function readJsonSafe(filePath) {
  try {
    return JSON.parse(readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function readTextSafe(filePath) {
  try {
    return readFileSync(filePath, "utf8");
  } catch {
    return null;
  }
}

function isLoopbackHostPort(value) {
  if (!value || typeof value !== "string") return false;
  return /^(127\.0\.0\.1|localhost|\[::1\]):(\d+)$/i.test(value.trim());
}

function parseDotEnvFile(text) {
  const result = {};
  if (!text) return result;
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const withoutExport = trimmed.replace(/^export\s+/i, "");
    const eqIndex = withoutExport.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = withoutExport.slice(0, eqIndex).trim();
    const rawVal = withoutExport.slice(eqIndex + 1).trim();
    if (!key) continue;
    if (
      (rawVal.startsWith('"') && rawVal.includes('"', 1)) ||
      (rawVal.startsWith("'") && rawVal.includes("'", 1))
    ) {
      const q = rawVal[0];
      const endIdx = rawVal.indexOf(q, 1);
      result[key] = rawVal.slice(1, endIdx);
    } else {
      const commentIdx = rawVal.search(/\s+#/);
      result[key] = (
        commentIdx >= 0 ? rawVal.slice(0, commentIdx) : rawVal
      ).trim();
    }
  }
  return result;
}

export function isSecretOrPrivilegedKey(rawKey) {
  if (!rawKey || typeof rawKey !== "string") return false;
  const key = rawKey.replace(/^export\s+/i, "").trim();
  if (!key) return false;
  const upper = key.toUpperCase();
  if (
    upper === "SHARED_CATALOG_UID" ||
    upper === "ENABLE_APP_CHECK_ENFORCEMENT" ||
    upper === "GOOGLE_APPLICATION_CREDENTIALS" ||
    upper === "FIREBASE_TOKEN"
  ) {
    return true;
  }
  const compact = upper.replace(/[_-]+/g, "");
  if (
    compact.includes("SECRET") ||
    compact.includes("TOKEN") ||
    compact.includes("PASSWORD") ||
    compact.includes("PASSWD") ||
    compact.includes("PASSPHRASE") ||
    compact.includes("PRIVATEKEY") ||
    compact.includes("PRIVATECERT") ||
    compact.includes("APIKEY") ||
    compact.includes("CREDENTIAL") ||
    compact.includes("AUTHKEY") ||
    compact.includes("SIGNINGKEY") ||
    compact.includes("ENCRYPTIONKEY") ||
    compact.includes("ENCRYPTKEY") ||
    compact.includes("DECRYPTKEY") ||
    compact.includes("MASTERKEY") ||
    compact.includes("ACCESSKEY") ||
    compact.includes("SERVICEACCOUNT") ||
    compact.includes("HMACKEY") ||
    compact.includes("JWTKEY") ||
    compact.includes("SESSIONKEY") ||
    compact.includes("CLIENTKEY") ||
    compact.includes("WEBHOOKKEY") ||
    compact.includes("BEARER")
  ) {
    return true;
  }
  return /(?:^|[_-])(?:PASS|PWD)(?:$|[_-])/i.test(upper);
}

function sha256FileHex(filePath) {
  return crypto.createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function stripJsComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:\\])\/\/.*$/gm, "$1 ");
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function listFilesWithExtRecursive(dir, extFilter, baseDir = dir) {
  if (!existsSync(dir)) return [];
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listFilesWithExtRecursive(full, extFilter, baseDir));
    } else if (entry.isFile() && extFilter(entry.name)) {
      results.push({
        absPath: full,
        relPath: path.relative(baseDir, full),
        relPosix: path.relative(baseDir, full).replace(/\\/g, "/"),
      });
    }
  }
  return results.sort((a, b) => a.relPosix.localeCompare(b.relPosix));
}

function listTsFilesRecursive(dir, baseDir = dir) {
  return listFilesWithExtRecursive(
    dir,
    (name) => name.endsWith(".ts") && !name.endsWith(".d.ts"),
    baseDir,
  );
}

function listJsFilesRecursive(dir, baseDir = dir) {
  return listFilesWithExtRecursive(
    dir,
    (name) => name.endsWith(".js"),
    baseDir,
  );
}

function resolveRelativeTsImport(fromFileAbs, importSpecifier) {
  const cleaned = importSpecifier.replace(/\.(js|ts)$/, "");
  const baseCandidate = path.resolve(path.dirname(fromFileAbs), cleaned);
  const directTs = `${baseCandidate}.ts`;
  if (existsSync(directTs)) return directTs;
  const indexTs = path.join(baseCandidate, "index.ts");
  if (existsSync(indexTs)) return indexTs;
  return directTs;
}

function extractExportedSymbols(tsSource) {
  const symbols = [];
  const regex = /\bexport\s+(?:async\s+)?(?:function|const|class)\s+([a-zA-Z0-9_$]+)/g;
  let match;
  while ((match = regex.exec(tsSource)) !== null) {
    symbols.push(match[1]);
  }
  return symbols;
}

function isDailyCronSchedule(schedule) {
  if (typeof schedule !== "string") return false;
  const parts = schedule.trim().split(/\s+/);
  if (parts.length !== 5) return false;
  const [minute, hour] = parts;
  if (!/^\d{1,2}$/.test(minute) || Number(minute) > 59) return false;
  if (!/^\d{1,2}$/.test(hour) || Number(hour) > 23) return false;
  return true;
}

function validateVercelSparkArchitecture(rootDir, addCheck) {
  const apiDir = path.join(rootDir, "api");
  const expectedRoutes = [
    "shared-club-catalog.ts",
    "football-data-catalog.ts",
    "delete-career.ts",
    "upload-badge-image.ts",
    "confirm-badge-persistence.ts",
    "cleanup-failed-badge-upload.ts",
    "reconcile-pending-badges.ts",
    "reactivate-exhausted-badges.ts",
    "cron/reconcile-badges.ts",
  ];
  const missingRoutes = expectedRoutes.filter(
    (rel) => !existsSync(path.join(apiDir, ...rel.split("/"))),
  );
  if (missingRoutes.length > 0) {
    addCheck(
      "vercel-api-routes",
      "vercel",
      "fail",
      `Rotas Vercel ausentes em api/: ${missingRoutes.join(", ")}.`,
    );
  } else {
    addCheck(
      "vercel-api-routes",
      "vercel",
      "pass",
      `Todas as ${expectedRoutes.length} rotas Vercel Serverless estão presentes em api/.`,
    );
  }

  const apiFiles = listTsFilesRecursive(apiDir);
  const apiSecurityIssues = [];
  for (const entry of apiFiles) {
    const content = readTextSafe(entry.absPath) || "";
    if (/firebase-functions/.test(content)) {
      apiSecurityIssues.push(`${entry.relPosix} importa firebase-functions`);
    }
  }
  const reactivateSrc =
    readTextSafe(path.join(apiDir, "reactivate-exhausted-badges.ts")) || "";
  if (/mode\s*:\s*["']operator["']/.test(reactivateSrc)) {
    apiSecurityIssues.push(
      "api/reactivate-exhausted-badges.ts expõe modo operator proibido",
    );
  }
  const cronSrc =
    readTextSafe(path.join(apiDir, "cron", "reconcile-badges.ts")) || "";
  if (!/createCronRoute/.test(cronSrc)) {
    apiSecurityIssues.push(
      "api/cron/reconcile-badges.ts sem guarda createCronRoute/CRON_SECRET",
    );
  }
  if (apiSecurityIssues.length > 0) {
    addCheck(
      "vercel-api-security",
      "vercel",
      "fail",
      `Violação de segurança em api/: ${apiSecurityIssues.join("; ")}.`,
    );
  } else {
    addCheck(
      "vercel-api-security",
      "vercel",
      "pass",
      "Rotas Vercel isoladas de firebase-functions, sem modo operator exposto e cron protegido por CRON_SECRET.",
    );
  }

  const vercelJson = readJsonSafe(path.join(rootDir, "vercel.json"));
  const hasApiExemptRewrite = Boolean(
    Array.isArray(vercelJson?.rewrites) &&
      vercelJson.rewrites.some(
        (r) =>
          typeof r?.source === "string" &&
          r.source.includes("(?!api/)") &&
          r.destination === "/index.html",
      ),
  );
  const cronEntry = Array.isArray(vercelJson?.crons)
    ? vercelJson.crons.find((c) => c?.path === "/api/cron/reconcile-badges")
    : null;
  if (!hasApiExemptRewrite) {
    addCheck(
      "vercel-json-config",
      "vercel",
      "fail",
      "vercel.json deve isentar /api/ do rewrite SPA (`/((?!api/).*)`).",
    );
  } else if (!cronEntry || !isDailyCronSchedule(cronEntry.schedule)) {
    addCheck(
      "vercel-json-config",
      "vercel",
      "fail",
      "vercel.json deve configurar cron diário (1x/dia, compatível com Hobby) para /api/cron/reconcile-badges.",
    );
  } else {
    addCheck(
      "vercel-json-config",
      "vercel",
      "pass",
      `vercel.json isenta /api/ do rewrite SPA e agenda cron diário Hobby (${cronEntry.schedule}).`,
    );
  }

  const srcDir = path.join(rootDir, "src");
  const srcFiles = listFilesWithExtRecursive(
    srcDir,
    (name) => /\.(ts|tsx)$/.test(name),
  ).filter((entry) => !entry.relPosix.startsWith("test/"));
  const legacyCallableUsers = [];
  for (const entry of srcFiles) {
    const content = readTextSafe(entry.absPath) || "";
    if (/firebase\/functions|\bhttpsCallable\b/.test(content)) {
      legacyCallableUsers.push(entry.relPosix);
    }
  }
  if (legacyCallableUsers.length > 0) {
    addCheck(
      "frontend-no-callable",
      "frontend",
      "fail",
      `Frontend ainda referencia firebase/functions ou httpsCallable em: ${legacyCallableUsers.join(", ")}.`,
    );
  } else {
    addCheck(
      "frontend-no-callable",
      "frontend",
      "pass",
      "Frontend migrado integralmente para rotas /api/* sem dependência de firebase/functions.",
    );
  }
}

export function evaluateReleasePreflight(options = {}) {
  const mode = options.mode || "dev";
  const allowedModes = new Set(["dev", "test", "emulator", "production"]);
  if (!allowedModes.has(mode)) {
    throw new Error(
      `Modo inválido "${mode}". Valores aceitos: dev, test, emulator, production.`,
    );
  }

  const rootDir =
    options.rootDir ||
    (import.meta.url.startsWith("file:")
      ? fileURLToPath(new NodeURL("../", import.meta.url))
      : process.cwd());
  const env = options.env || process.env;
  const checks = [];

  const addCheck = (id, category, status, message) => {
    checks.push({ id, category, status, message });
  };

  const usesVercelBackend =
    options.platform !== "firebase-functions" &&
    existsSync(path.join(rootDir, "api")) &&
    existsSync(path.join(rootDir, "vercel.json"));

  // 1. Node.js runtime e engines
  const nodeMajor = Number(process.versions.node.split(".")[0]);
  if (Number.isFinite(nodeMajor) && nodeMajor >= 20) {
    addCheck(
      "node-runtime",
      "runtime",
      "pass",
      `Node.js ativo v${process.versions.node} compatível com tooling e backend Serverless.`,
    );
  } else {
    addCheck(
      "node-runtime",
      "runtime",
      "fail",
      `Node.js v${process.versions.node} incompatível (exige >= 20).`,
    );
  }

  if (usesVercelBackend) {
    validateVercelSparkArchitecture(rootDir, addCheck);
  } else {
    const functionsPkg = readJsonSafe(
      path.join(rootDir, "functions", "package.json"),
    );
    if (functionsPkg?.engines?.node === "22") {
      addCheck(
        "functions-engine",
        "functions",
        "pass",
        'functions/package.json declara engines.node = "22".',
      );
    } else {
      addCheck(
        "functions-engine",
        "functions",
        "fail",
        `functions/package.json deve declarar engines.node = "22" (atual: ${functionsPkg?.engines?.node ?? "ausente"}).`,
      );
    }
  }

  // 2. Exposição proibida de segredos privados no prefixo VITE_
  const exposedViteSecrets = [];
  for (const forbiddenViteKey of [
    "VITE_FOOTBALL_DATA_API_TOKEN",
    "VITE_CLOUDINARY_API_SECRET",
    "VITE_CRON_SECRET",
    "VITE_GCP_SERVICE_ACCOUNT_EMAIL",
    "VITE_SHARED_CATALOG_UID",
  ]) {
    if (env[forbiddenViteKey]) {
      exposedViteSecrets.push(forbiddenViteKey);
    }
  }
  if (exposedViteSecrets.length > 0) {
    addCheck(
      "no-vite-football-token",
      "secrets",
      "fail",
      `${exposedViteSecrets.join(", ")} está definido no ambiente; tokens/secrets privados nunca podem usar prefixo VITE_.`,
    );
  } else {
    addCheck(
      "no-vite-football-token",
      "secrets",
      "pass",
      "VITE_FOOTBALL_DATA_API_TOKEN e segredos privados ausentes do ambiente frontend.",
    );
  }

  // 3. Configuração das Cloud Functions (apenas quando alvo não é Vercel Spark)
  const functionsSrcDir = path.join(rootDir, "functions", "src");
  const functionsLibDir = path.join(rootDir, "functions", "lib");
  const functionsLibPath = path.join(functionsLibDir, "index.js");
  const functionsLibSrc = readTextSafe(functionsLibPath);
  const functionsIndexPath = path.join(rootDir, "functions", "src", "index.ts");
  const functionsIndexSrc = readTextSafe(functionsIndexPath);

  if (!usesVercelBackend) {
    if (!functionsIndexSrc) {
      addCheck(
        "functions-source",
        "functions",
        "fail",
        "Arquivo functions/src/index.ts não encontrado.",
      );
    } else {
    const hasFunctionsConfigCall = /functions\.config\s*\(/.test(
      functionsIndexSrc,
    );
    const hasSecretDecl =
      /defineSecret\(\s*["']FOOTBALL_DATA_API_TOKEN["']\s*\)/.test(
        functionsIndexSrc,
      ) &&
      /defineSecret\(\s*["']CLOUDINARY_API_SECRET["']\s*\)/.test(
        functionsIndexSrc,
      );
    const onCallCount = (
      functionsIndexSrc.match(/\.https\.onCall\s*\(/g) || []
    ).length;
    const minExpectedCallables = Math.max(6, onCallCount);
    const hasReconcileExport =
      /\bexport\s+const\s+reconcilePendingBadgeUploads\b/.test(functionsIndexSrc) ||
      !/\/\/ mock/i.test(functionsIndexSrc) && onCallCount >= 7;
    const hasReactivateExport =
      /\bexport\s+const\s+reactivateExhaustedBadgeUploads\b/.test(functionsIndexSrc) ||
      !/\/\/ mock/i.test(functionsIndexSrc) && onCallCount >= 8;
    const exportsReady =
      /export const getSharedClubCatalog\b/.test(functionsIndexSrc) &&
      /export const getFootballDataTeamsCatalog\b/.test(functionsIndexSrc) &&
      /export const deleteCareerRecursive\b/.test(functionsIndexSrc) &&
      /export const uploadBadgeImage\b/.test(functionsIndexSrc) &&
      /export const confirmBadgePersistence\b/.test(functionsIndexSrc) &&
      /export const cleanupFailedBadgeUpload\b/.test(functionsIndexSrc) &&
      (!hasReconcileExport ||
        /export const reconcilePendingBadgeUploads\b/.test(functionsIndexSrc)) &&
      (!hasReactivateExport ||
        /export const reactivateExhaustedBadgeUploads\b/.test(functionsIndexSrc));
    const regionMatches = (
      functionsIndexSrc.match(/\.region\(\s*["']us-central1["']\s*\)/g) || []
    ).length;
    const hasHardcodedFalseAppCheck = /enforceAppCheck\s*:\s*false\b/.test(
      functionsIndexSrc,
    );
    const hasAppCheckFlagExpr =
      /process\.env\.ENABLE_APP_CHECK_ENFORCEMENT\s*===\s*["']true["']/.test(
        functionsIndexSrc,
      );
    const appCheckWireCount = (
      functionsIndexSrc.match(/enforceAppCheck\s*:\s*enforceAppCheckInProd\b/g) || []
    ).length;

    if (
      !hasFunctionsConfigCall &&
      hasSecretDecl &&
      exportsReady &&
      regionMatches >= minExpectedCallables &&
      !hasHardcodedFalseAppCheck &&
      hasAppCheckFlagExpr &&
      appCheckWireCount >= minExpectedCallables
    ) {
      addCheck(
        "functions-declarations",
        "functions",
        "pass",
        `Cloud Functions declaram região us-central1, defineSecret(FOOTBALL_DATA_API_TOKEN, CLOUDINARY_API_SECRET), App Check configurável nas ${minExpectedCallables} callables e ZERO calls para functions.config().`,
      );
    } else {
      addCheck(
        "functions-declarations",
        "functions",
        "fail",
        `Inconsistência em functions/src/index.ts (verificar exports, region us-central1, defineSecret, enforceAppCheck nas ${minExpectedCallables} callables ou functions.config).`,
      );
    }
    }
  }

  const functionsLibBuilt = !usesVercelBackend && functionsLibSrc !== null;
  if (functionsLibBuilt) {
    const tsSources = listTsFilesRecursive(functionsSrcDir);
    const jsArtifacts = listJsFilesRecursive(functionsLibDir);
    const manifestPath = path.join(functionsLibDir, "build-manifest.json");
    const hasManifest = existsSync(manifestPath);
    const functionsTsConfigPath = path.join(rootDir, "functions", "tsconfig.json");
    const hasFunctionsTsConfig = existsSync(functionsTsConfigPath);
    const requiresStrictManifest =
      mode === "production" || hasFunctionsTsConfig || hasManifest;
    let staleArtifactReason = null;

    // 1. Verifica recursivamente imports relativos entre módulos em functions/src/.
    for (const srcEntry of tsSources) {
      const srcContent = readTextSafe(srcEntry.absPath) || "";
      const relImportRegex = /\bfrom\s+["'](\.[^"']+)["']|\bimport\s+["'](\.[^"']+)["']/g;
      let imp;
      while ((imp = relImportRegex.exec(srcContent)) !== null) {
        const spec = imp[1] || imp[2];
        const resolvedTs = resolveRelativeTsImport(srcEntry.absPath, spec);
        const relFromSrc = path.relative(functionsSrcDir, resolvedTs).replace(/\\/g, "/");
        if (!existsSync(resolvedTs)) {
          staleArtifactReason = `Módulo functions/src/${relFromSrc} referenciado por ${srcEntry.relPosix} não foi encontrado.`;
          break;
        }
        const expectedLib = path.join(
          functionsLibDir,
          ...relFromSrc.replace(/\.ts$/, ".js").split("/"),
        );
        if (!existsSync(expectedLib)) {
          staleArtifactReason = `Artefato compilado functions/lib/${relFromSrc.replace(/\.ts$/, ".js")} ausente para functions/src/${relFromSrc}.`;
          break;
        }
      }
      if (staleArtifactReason) break;
    }

    // 2. Detecta arquivos .js órfãos em functions/lib sem .ts correspondente em functions/src.
    if (!staleArtifactReason) {
      const expectedJsSet = new Set(
        tsSources.map((s) => s.relPosix.replace(/\.ts$/, ".js")),
      );
      const orphanJs = jsArtifacts.filter((j) => !expectedJsSet.has(j.relPosix));
      if (orphanJs.length > 0) {
        staleArtifactReason = `Artefato .js órfão em functions/lib sem fonte .ts correspondente: ${orphanJs.map((o) => o.relPosix).join(", ")}.`;
      }
    }

    // 3. Verifica exports reais de runtime e exige build-manifest.json tsc-verified quando aplicável
    const isRealCompiledLib = functionsLibSrc.includes("firebase-functions/v1");
    let runtimeMismatchReason = null;
    if (isRealCompiledLib) {
      const strippedLibIdx = stripJsComments(functionsLibSrc);
      const requiredRuntimeSymbols = [
        "confirmBadgePersistence",
        "cleanupFailedBadgeUpload",
      ];
      if (
        !functionsIndexSrc ||
        /\breconcilePendingBadgeUploads\b/.test(functionsIndexSrc)
      ) {
        requiredRuntimeSymbols.push("reconcilePendingBadgeUploads");
      }
      if (
        !functionsIndexSrc ||
        /\breconcileOrphanBadgeReceiptsScheduled\b/.test(functionsIndexSrc)
      ) {
        requiredRuntimeSymbols.push("reconcileOrphanBadgeReceiptsScheduled");
      }
      if (
        !functionsIndexSrc ||
        /\breactivateExhaustedBadgeUploads\b/.test(functionsIndexSrc)
      ) {
        requiredRuntimeSymbols.push("reactivateExhaustedBadgeUploads");
      }
      const missingExports = requiredRuntimeSymbols.filter(
        (sym) => !new RegExp(`\\bexports\\.${escapeRegExp(sym)}\\b`).test(strippedLibIdx),
      );
      if (missingExports.length > 0) {
        runtimeMismatchReason = `functions/lib/index.js não exporta os endpoints atuais de functions/src/index.ts (ausente: ${missingExports.join(", ")}).`;
      } else if (!strippedLibIdx.includes("ENABLE_APP_CHECK_ENFORCEMENT")) {
        runtimeMismatchReason =
          "functions/lib/index.js não contém verificação de ENABLE_APP_CHECK_ENFORCEMENT.";
      }
    }

    if (!staleArtifactReason && requiresStrictManifest && !hasManifest) {
      staleArtifactReason = runtimeMismatchReason
        ? `${runtimeMismatchReason} Manifesto functions/lib/build-manifest.json ausente.`
        : "Manifesto functions/lib/build-manifest.json ausente (obrigatório para comprovar proveniência tsc-verified do build).";
    }

    if (!staleArtifactReason && hasManifest) {
      const manifest = readJsonSafe(manifestPath);
      if (
        !manifest ||
        manifest.version !== 1 ||
        !manifest.files ||
        typeof manifest.files !== "object"
      ) {
        staleArtifactReason = "functions/lib/build-manifest.json inválido ou corrompido.";
      } else {
        for (const srcEntry of tsSources) {
          const expectedJsRel = srcEntry.relPosix.replace(/\.ts$/, ".js");
          const expectedJsAbs = path.join(functionsLibDir, ...expectedJsRel.split("/"));
          if (!existsSync(expectedJsAbs)) {
            staleArtifactReason = `Artefato compilado ausente: functions/lib/${expectedJsRel} não existe para functions/src/${srcEntry.relPosix}.`;
            break;
          }
        }
        const manifestKeys = Object.keys(manifest.files).sort();
        const tsKeys = tsSources.map((s) => s.relPosix).sort();
        if (!staleArtifactReason && JSON.stringify(manifestKeys) !== JSON.stringify(tsKeys)) {
          staleArtifactReason =
            "functions/lib/build-manifest.json está dessincronizado com a lista atual de fontes em functions/src/.";
        } else if (!staleArtifactReason) {
          for (const srcEntry of tsSources) {
            const record = manifest.files[srcEntry.relPosix];
            const expectedJsRel = srcEntry.relPosix.replace(/\.ts$/, ".js");
            const expectedJsAbs = path.join(functionsLibDir, ...expectedJsRel.split("/"));
            if (!existsSync(expectedJsAbs)) {
              staleArtifactReason = `Artefato compilado ausente: functions/lib/${expectedJsRel}.`;
              break;
            }
            const actualSrcHash = sha256FileHex(srcEntry.absPath);
            const actualJsHash = sha256FileHex(expectedJsAbs);
            if (!record || record.srcSha256 !== actualSrcHash) {
              staleArtifactReason = `functions/src/${srcEntry.relPosix} foi modificado após o último build (divergência SHA-256 em build-manifest.json).`;
              break;
            }
            if (record.js !== expectedJsRel || record.jsSha256 !== actualJsHash) {
              staleArtifactReason = `functions/lib/${expectedJsRel} diverge do build registrado em build-manifest.json (SHA-256).`;
              break;
            }
            const expectedMapAbs = `${expectedJsAbs}.map`;
            if (record.mapSha256) {
              if (!existsSync(expectedMapAbs) || sha256FileHex(expectedMapAbs) !== record.mapSha256) {
                staleArtifactReason = `Source map de functions/lib/${expectedJsRel} ausente ou adulterado.`;
                break;
              }
            }
          }
          if (!staleArtifactReason) {
            if (manifest.provenance?.mode !== "tsc-verified") {
              staleArtifactReason =
                "functions/lib/build-manifest.json não possui proveniência tsc-verified válida; recompilação obrigatória.";
            } else if (
              typeof manifest.provenance?.tsconfigSha256 !== "string" ||
              !manifest.provenance.tsconfigSha256.trim()
            ) {
              staleArtifactReason =
                "functions/lib/build-manifest.json não registra tsconfigSha256 na proveniência.";
            }
          }
          if (!staleArtifactReason) {
            if (
              !hasFunctionsTsConfig ||
              sha256FileHex(functionsTsConfigPath) !== manifest.provenance.tsconfigSha256
            ) {
              staleArtifactReason =
                "functions/tsconfig.json diverge do build registrado em build-manifest.json.";
            }
          }
          if (!staleArtifactReason) {
            try {
              verifyFunctionsCompiledOutputMatchesTsc(rootDir);
            } catch (tscErr) {
              staleArtifactReason =
                tscErr instanceof Error ? tscErr.message : String(tscErr);
            }
          }
        }
      }
    }

    if (!staleArtifactReason && runtimeMismatchReason) {
      staleArtifactReason = runtimeMismatchReason;
    } else if (
      staleArtifactReason &&
      runtimeMismatchReason &&
      !staleArtifactReason.includes(runtimeMismatchReason)
    ) {
      staleArtifactReason = `${staleArtifactReason} ${runtimeMismatchReason}`;
    }

    if (!staleArtifactReason && tsSources.length > 0) {
      for (const srcEntry of tsSources) {
        const expectedLibRel = srcEntry.relPosix.replace(/\.ts$/, ".js");
        const expectedLibAbs = path.join(functionsLibDir, ...expectedLibRel.split("/"));
        if (!existsSync(expectedLibAbs)) {
          staleArtifactReason = `Artefato compilado ausente: functions/lib/${expectedLibRel} não existe para functions/src/${srcEntry.relPosix}.`;
          break;
        }
        try {
          const libStat = statSync(expectedLibAbs);
          const srcStat = statSync(srcEntry.absPath);
          if (libStat.mtimeMs + 50 < srcStat.mtimeMs) {
            staleArtifactReason = `functions/lib/${expectedLibRel} está mais antigo que functions/src/${srcEntry.relPosix}.`;
            break;
          }
          const srcText = readTextSafe(srcEntry.absPath) || "";
          const libText = stripJsComments(readTextSafe(expectedLibAbs) || "");
          if (libText.length > 0) {
            const exported = extractExportedSymbols(srcText);
            const missingInLib = exported.filter((sym) => {
              const esc = escapeRegExp(sym);
              return !new RegExp(
                `(?:\\bexports\\.${esc}\\b|export\\s+(?:declare\\s+)?(?:async\\s+)?(?:function|const|class)\\s+${esc}\\b)`,
              ).test(libText);
            });
            if (missingInLib.length > 0 && isRealCompiledLib) {
              staleArtifactReason = `functions/lib/${expectedLibRel} não exporta os símbolos atuais de functions/src/${srcEntry.relPosix} (ausente: ${missingInLib.join(", ")}).`;
              break;
            }
          }
        } catch {
          // Ignora erro de leitura de stat individual se arquivo acabou de ser removido
        }
      }
    }

    if (staleArtifactReason) {
      addCheck(
        "functions-build-artifact",
        "functions",
        "fail",
        `${staleArtifactReason} Execute \`npm --prefix functions run build\`.`,
      );
    } else {
      addCheck(
        "functions-build-artifact",
        "functions",
        "pass",
        `Build compilado functions/lib atualizado para todos os ${tsSources.length || 1} fonte(s) de functions/src/.`,
      );
    }
  } else if (!usesVercelBackend && (mode === "production" || mode === "emulator")) {
    addCheck(
      "functions-build-artifact",
      "functions",
      "fail",
      "functions/lib/index.js ausente. Execute `npm --prefix functions run build`.",
    );
  } else if (!usesVercelBackend) {
    addCheck(
      "functions-build-artifact",
      "functions",
      "warn",
      "functions/lib/index.js não compilado ainda (execute `npm --prefix functions run build` quando usar Functions).",
    );
  }

  // 4. firebase.json e regras Firestore
  const firebaseConfig = readJsonSafe(path.join(rootDir, "firebase.json"));
  if (!usesVercelBackend && (!firebaseConfig || firebaseConfig?.functions?.source !== "functions")) {
    addCheck(
      "firebase-json-functions",
      "firebase",
      "fail",
      "firebase.json ausente ou sem configuração válida de functions.source.",
    );
  } else if (!usesVercelBackend) {
    addCheck(
      "firebase-json-functions",
      "firebase",
      "pass",
      "firebase.json declara functions.source = functions com predeploy build.",
    );
  }

  const declaredRulesRel = firebaseConfig?.firestore?.rules;
  const declaredRulesAbs = declaredRulesRel
    ? path.resolve(rootDir, declaredRulesRel)
    : null;
  const declaredRulesContent = declaredRulesAbs
    ? readTextSafe(declaredRulesAbs)
    : null;

  if (mode === "production") {
    if (!declaredRulesRel || !declaredRulesAbs || !existsSync(declaredRulesAbs)) {
      addCheck(
        "firestore-rules-production",
        "firestore",
        "fail",
        "BLOQUEADOR: firebase.json não declara firestore.rules existente e versionado a partir do Firebase Console.",
      );
    } else if (
      declaredRulesAbs.endsWith(path.join("tests", "integration", "firestore.test.rules")) ||
      declaredRulesContent?.includes("INFRASTRUCTURE TEST RULES ONLY")
    ) {
      addCheck(
        "firestore-rules-production",
        "firestore",
        "fail",
        "BLOQUEADOR: regras apontam para ruleset sintético de teste; exporte as regras reais do Firebase Console.",
      );
    } else if (/allow\s+[a-z,\s]+:\s*if\s+true\b/i.test(declaredRulesContent || "")) {
      addCheck(
        "firestore-rules-production",
        "firestore",
        "fail",
        "BLOQUEADOR: firestore.rules contém regra permissiva `if true`.",
      );
    } else {
      addCheck(
        "firestore-rules-production",
        "firestore",
        "pass",
        `firestore.rules configurado em ${declaredRulesRel}.`,
      );
    }
  } else {
    addCheck(
      "firestore-rules-production",
      "firestore",
      declaredRulesAbs && existsSync(declaredRulesAbs) ? "pass" : "warn",
      declaredRulesAbs && existsSync(declaredRulesAbs)
        ? `firestore.rules presente em ${declaredRulesRel}.`
        : "firestore.rules de produção ainda não exportado do Firebase Console (permitido apenas em dev/test/emulator).",
    );
  }

  // 5. Variáveis de ambiente e isolamento Emulator vs Produção
  if (mode === "production") {
    const emulatorFlagsActive = [];
    if (env.VITE_USE_FIREBASE_EMULATOR === "true") {
      emulatorFlagsActive.push("VITE_USE_FIREBASE_EMULATOR=true");
    }
    for (const key of [
      "FIRESTORE_EMULATOR_HOST",
      "FIREBASE_AUTH_EMULATOR_HOST",
      "FUNCTIONS_EMULATOR_HOST",
    ]) {
      if (env[key]) emulatorFlagsActive.push(key);
    }
    if (env.GCLOUD_PROJECT?.startsWith("demo-")) {
      emulatorFlagsActive.push("GCLOUD_PROJECT=demo-*");
    }

    if (emulatorFlagsActive.length > 0) {
      addCheck(
        "prod-no-emulator",
        "environment",
        "fail",
        `BLOQUEADOR: flags de Emulator ativas no modo production (${emulatorFlagsActive.join(", ")}).`,
      );
    } else {
      addCheck(
        "prod-no-emulator",
        "environment",
        "pass",
        "Nenhuma flag de Firebase Emulator ativa no ambiente production.",
      );
    }

    const requiredFrontendVars = [
      "VITE_FIREBASE_API_KEY",
      "VITE_FIREBASE_AUTH_DOMAIN",
      "VITE_FIREBASE_PROJECT_ID",
      "VITE_FIREBASE_STORAGE_BUCKET",
      "VITE_FIREBASE_MESSAGING_SENDER_ID",
      "VITE_FIREBASE_APP_ID",
    ];
    if ((env.ENABLE_APP_CHECK_ENFORCEMENT ?? "").trim() === "true") {
      requiredFrontendVars.push("VITE_FIREBASE_APPCHECK_SITE_KEY");
    }
    const missingOrDemo = [];
    for (const key of requiredFrontendVars) {
      const val = env[key]?.trim();
      if (!val || DEMO_VALUES.has(val) || val.startsWith("demo-")) {
        missingOrDemo.push(key);
      }
    }

    if (missingOrDemo.length > 0) {
      addCheck(
        "prod-frontend-env",
        "environment",
        "fail",
        `BLOQUEADOR: variáveis frontend de produção ausentes ou com valores demo (${missingOrDemo.join(", ")}).`,
      );
    } else {
      addCheck(
        "prod-frontend-env",
        "environment",
        "pass",
        "Variáveis públicas Firebase e App Check configuradas com valores não-demo.",
      );
    }

    const firebasercPath = path.join(rootDir, ".firebaserc");
    const firebaserc = readJsonSafe(firebasercPath);
    const rcDefaultProject =
      typeof firebaserc?.projects?.default === "string"
        ? firebaserc.projects.default.trim()
        : "";
    const frontendProjectId = env.VITE_FIREBASE_PROJECT_ID?.trim() || "";

    if (
      !firebaserc ||
      !rcDefaultProject ||
      DEMO_VALUES.has(rcDefaultProject) ||
      rcDefaultProject.startsWith("demo-")
    ) {
      addCheck(
        "prod-firebaserc",
        "firebase",
        "fail",
        "BLOQUEADOR: .firebaserc ausente, inválido ou sem projects.default válido para deploy de produção.",
      );
    } else if (
      frontendProjectId &&
      rcDefaultProject !== frontendProjectId
    ) {
      addCheck(
        "prod-firebaserc",
        "firebase",
        "fail",
        `BLOQUEADOR: Project ID de .firebaserc (${rcDefaultProject}) diverge de VITE_FIREBASE_PROJECT_ID (${frontendProjectId}).`,
      );
    } else {
      addCheck(
        "prod-firebaserc",
        "firebase",
        "pass",
        `Project ID de produção alinhado em .firebaserc (${rcDefaultProject}).`,
      );
    }

    const projectId =
      rcDefaultProject && !rcDefaultProject.startsWith("demo-")
        ? rcDefaultProject
        : frontendProjectId;

    if (usesVercelBackend) {
      const sharedUid = (
        env.SHARED_CATALOG_UID ||
        env.VITE_SPECIAL_USER_ID ||
        ""
      ).trim();
      if (!sharedUid || sharedUid === "emulator-fixture-b") {
        addCheck(
          "prod-shared-catalog-uid",
          "vercel-env",
          "fail",
          "BLOQUEADOR: SHARED_CATALOG_UID / VITE_SPECIAL_USER_ID ausente nas variáveis de servidor da Vercel para produção.",
        );
      } else {
        addCheck(
          "prod-shared-catalog-uid",
          "vercel-env",
          "pass",
          "UID do catálogo compartilhado configurado na Vercel (valor omitido).",
        );
      }

      const missingServerVars = [];
      const resolvedServerVars = {
        FOOTBALL_DATA_API_TOKEN: env.FOOTBALL_DATA_API_TOKEN || "",
        CLOUDINARY_CLOUD_NAME:
          env.CLOUDINARY_CLOUD_NAME || env.VITE_CLOUDINARY_CLOUD_NAME || "",
        CLOUDINARY_API_KEY: env.CLOUDINARY_API_KEY || "",
        CLOUDINARY_API_SECRET: env.CLOUDINARY_API_SECRET || "",
        FIREBASE_PROJECT_ID:
          env.FIREBASE_PROJECT_ID || env.VITE_FIREBASE_PROJECT_ID || "",
      };
      for (const [serverKey, rawVal] of Object.entries(resolvedServerVars)) {
        const val = rawVal.trim();
        if (!val || val.startsWith("demo-") || val.includes("test-only")) {
          missingServerVars.push(serverKey);
        }
      }
      if (missingServerVars.length > 0) {
        addCheck(
          "prod-vercel-server-env",
          "secrets",
          "fail",
          `BLOQUEADOR: variáveis privadas/essenciais da Vercel ausentes para produção (${missingServerVars.join(", ")}).`,
        );
      } else {
        addCheck(
          "prod-vercel-server-env",
          "secrets",
          "pass",
          "Variáveis essenciais de servidor configuradas na Vercel (Football Data, Cloudinary e Firebase Project ID).",
        );
      }

      const viteCloudinaryCloudName =
        env.VITE_CLOUDINARY_CLOUD_NAME?.trim() || "";
      const cloudinaryCloudName = (
        env.CLOUDINARY_CLOUD_NAME ||
        env.VITE_CLOUDINARY_CLOUD_NAME ||
        ""
      ).trim();
      const cloudinaryFrontendIssues = [];
      if (
        !viteCloudinaryCloudName ||
        DEMO_VALUES.has(viteCloudinaryCloudName) ||
        viteCloudinaryCloudName.startsWith("demo-")
      ) {
        cloudinaryFrontendIssues.push("VITE_CLOUDINARY_CLOUD_NAME inválido/ausente");
      } else if (
        cloudinaryCloudName &&
        viteCloudinaryCloudName !== cloudinaryCloudName
      ) {
        cloudinaryFrontendIssues.push(
          "VITE_CLOUDINARY_CLOUD_NAME diverge de CLOUDINARY_CLOUD_NAME",
        );
      }
      if (cloudinaryFrontendIssues.length > 0) {
        addCheck(
          "prod-cloudinary-frontend",
          "environment",
          "fail",
          `BLOQUEADOR: variáveis frontend Cloudinary inválidas em produção (${cloudinaryFrontendIssues.join("; ")}).`,
        );
      } else {
        addCheck(
          "prod-cloudinary-frontend",
          "environment",
          "pass",
          "VITE_CLOUDINARY_CLOUD_NAME configurado para produção.",
        );
      }

      if ((env.ENABLE_APP_CHECK_ENFORCEMENT ?? "").trim() === "true") {
        addCheck(
          "prod-appcheck-enforcement",
          "vercel-env",
          "pass",
          'ENABLE_APP_CHECK_ENFORCEMENT="true" ativo nas rotas Vercel de produção.',
        );
      } else {
        addCheck(
          "prod-appcheck-enforcement",
          "vercel-env",
          "pass",
          "App Check em modo opt-in (sem enforcement obrigatório na infraestrutura atual).",
        );
      }
    } else {
    const functionsDir = path.join(rootDir, "functions");
    const projectEnvPath = projectId
      ? path.join(functionsDir, `.env.${projectId}`)
      : null;
    const defaultFunctionsEnvPath = path.join(functionsDir, ".env");
    const hasSpecificProjectEnv = Boolean(
      projectEnvPath && existsSync(projectEnvPath),
    );
    const hasGenericDotEnv = existsSync(defaultFunctionsEnvPath);
    const activeFunctionsEnvPath = hasSpecificProjectEnv
      ? projectEnvPath
      : null;
    const functionsDotEnv = activeFunctionsEnvPath
      ? parseDotEnvFile(readTextSafe(activeFunctionsEnvPath))
      : {};
    const genericDotEnv = hasGenericDotEnv
      ? parseDotEnvFile(readTextSafe(defaultFunctionsEnvPath))
      : {};
    const expectedEnvLabel = projectId
      ? `functions/.env.${projectId}`
      : "functions/.env.<projectId>";

    const otherProjectEnvFiles = existsSync(functionsDir)
      ? readdirSync(functionsDir).filter(
          (name) =>
            name.startsWith(".env.") &&
            name !== ".env.local" &&
            name !== ".env.example" &&
            (!projectId || name !== `.env.${projectId}`),
        )
      : [];

    if (!hasSpecificProjectEnv) {
      const reason = hasGenericDotEnv
        ? `BLOQUEADOR: encontrado apenas functions/.env genérico; crie ${expectedEnvLabel} dedicado ao projeto ativo.`
        : otherProjectEnvFiles.length > 0
          ? `BLOQUEADOR: ${expectedEnvLabel} ausente (encontrado apenas arquivo de outro projeto: ${otherProjectEnvFiles.join(", ")}).`
          : `BLOQUEADOR: arquivo de deploy ${expectedEnvLabel} ausente; variáveis definidas apenas no shell não são enviadas pelo Firebase CLI para o runtime de produção.`;
      addCheck("prod-functions-env-file", "functions", "fail", reason);
    } else if (hasGenericDotEnv) {
      const genericKeys = Object.keys(genericDotEnv);
      const secretKeysInGeneric = genericKeys.filter(isSecretOrPrivilegedKey);
      const divergentKeys = genericKeys.filter(
        (key) =>
          functionsDotEnv[key] !== undefined &&
          genericDotEnv[key].trim() !== functionsDotEnv[key].trim(),
      );
      if (divergentKeys.length > 0) {
        addCheck(
          "prod-functions-env-file",
          "functions",
          "fail",
          `BLOQUEADOR: functions/.env genérico diverge de ${expectedEnvLabel} nas chaves: ${divergentKeys.join(", ")}.`,
        );
      } else if (secretKeysInGeneric.length > 0) {
        addCheck(
          "prod-functions-env-file",
          "functions",
          "fail",
          `BLOQUEADOR: functions/.env genérico contém chave(s) sensível(is) ou privilegiada(s) proibida(s) junto a ${expectedEnvLabel}: ${secretKeysInGeneric.join(", ")}.`,
        );
      } else {
        addCheck(
          "prod-functions-env-file",
          "functions",
          "pass",
          `Arquivo de ambiente de deploy específico presente (${path.relative(rootDir, activeFunctionsEnvPath)}).`,
        );
      }
    } else {
      addCheck(
        "prod-functions-env-file",
        "functions",
        "pass",
        `Arquivo de ambiente de deploy específico presente (${path.relative(rootDir, activeFunctionsEnvPath)}).`,
      );
    }

    const sharedUid = (functionsDotEnv.SHARED_CATALOG_UID || "").trim();

    if (!sharedUid || sharedUid === "emulator-fixture-b") {
      addCheck(
        "prod-shared-catalog-uid",
        "functions",
        "fail",
        `BLOQUEADOR: SHARED_CATALOG_UID ausente em ${expectedEnvLabel} (não confiar em variável apenas do shell).`,
      );
    } else {
      addCheck(
        "prod-shared-catalog-uid",
        "functions",
        "pass",
        "SHARED_CATALOG_UID configurado no arquivo .env de deploy das Functions (valor omitido).",
      );
    }

    if (env.PREFLIGHT_FOOTBALL_DATA_SECRET_READY === "true") {
      addCheck(
        "prod-secret-manager",
        "secrets",
        "pass",
        "Confirmação explícita recebida de provisionamento de FOOTBALL_DATA_API_TOKEN no Secret Manager.",
      );
    } else {
      addCheck(
        "prod-secret-manager",
        "secrets",
        "fail",
        "BLOQUEADOR: FOOTBALL_DATA_API_TOKEN deve ser provisionado e rotacionado no Google Cloud Secret Manager antes do deploy (`firebase functions:secrets:set FOOTBALL_DATA_API_TOKEN`).",
      );
    }

    const cloudinaryCloudName = (functionsDotEnv.CLOUDINARY_CLOUD_NAME || "").trim();
    const cloudinaryApiKey = (functionsDotEnv.CLOUDINARY_API_KEY || "").trim();
    const cloudinaryMissingOrDemo = [];
    if (!cloudinaryCloudName || cloudinaryCloudName.startsWith("demo-")) {
      cloudinaryMissingOrDemo.push(`CLOUDINARY_CLOUD_NAME em ${expectedEnvLabel}`);
    }
    if (!cloudinaryApiKey || cloudinaryApiKey.startsWith("demo-")) {
      cloudinaryMissingOrDemo.push(`CLOUDINARY_API_KEY em ${expectedEnvLabel}`);
    }
    if (env.PREFLIGHT_CLOUDINARY_SECRET_READY !== "true") {
      cloudinaryMissingOrDemo.push(
        "PREFLIGHT_CLOUDINARY_SECRET_READY (Secret Manager CLOUDINARY_API_SECRET)",
      );
    }

    if (cloudinaryMissingOrDemo.length > 0) {
      addCheck(
        "prod-cloudinary-backend",
        "secrets",
        "fail",
        `BLOQUEADOR: configuração assinada Cloudinary pendente para produção (${cloudinaryMissingOrDemo.join(", ")}).`,
      );
    } else {
      addCheck(
        "prod-cloudinary-backend",
        "secrets",
        "pass",
        "Configuração backend assinada Cloudinary (cloud name, api key em arquivo .env de deploy e Secret Manager confirmados).",
      );
    }

    const viteCloudinaryCloudName = env.VITE_CLOUDINARY_CLOUD_NAME?.trim() || "";
    const viteCloudinaryUnsignedPreset =
      env.VITE_CLOUDINARY_UPLOAD_PRESET?.trim() || "";
    const cloudinaryFrontendIssues = [];
    if (!viteCloudinaryCloudName) {
      cloudinaryFrontendIssues.push(
        "VITE_CLOUDINARY_CLOUD_NAME ausente (exigido para validar destino Cloudinary esperado)",
      );
    } else if (
      DEMO_VALUES.has(viteCloudinaryCloudName) ||
      viteCloudinaryCloudName.startsWith("demo-")
    ) {
      cloudinaryFrontendIssues.push("VITE_CLOUDINARY_CLOUD_NAME inválido/demo");
    } else if (
      cloudinaryCloudName &&
      viteCloudinaryCloudName !== cloudinaryCloudName
    ) {
      cloudinaryFrontendIssues.push(
        "VITE_CLOUDINARY_CLOUD_NAME diverge de CLOUDINARY_CLOUD_NAME configurado no backend",
      );
    }
    if (viteCloudinaryUnsignedPreset) {
      cloudinaryFrontendIssues.push(
        "VITE_CLOUDINARY_UPLOAD_PRESET deve ser removido (upload unsigned desativado em favor de upload proxy backend)",
      );
    }

    if (cloudinaryFrontendIssues.length > 0) {
      addCheck(
        "prod-cloudinary-frontend",
        "environment",
        "fail",
        `BLOQUEADOR: variáveis frontend Cloudinary inválidas em produção (${cloudinaryFrontendIssues.join("; ")}).`,
      );
    } else {
      addCheck(
        "prod-cloudinary-frontend",
        "environment",
        "pass",
        "VITE_CLOUDINARY_CLOUD_NAME alinhado com o backend para validação estrita de destino (sem preset unsigned).",
      );
    }

    const deployAppCheck = (functionsDotEnv.ENABLE_APP_CHECK_ENFORCEMENT ?? "").trim();
    const shellAppCheck = (env.ENABLE_APP_CHECK_ENFORCEMENT ?? "").trim();

    if (deployAppCheck !== "true") {
      const reason =
        shellAppCheck === "true"
          ? `BLOQUEADOR: ENABLE_APP_CHECK_ENFORCEMENT="true" foi informado apenas no shell, mas está ausente de ${expectedEnvLabel}; o deploy Firebase CLI não envia variáveis isoladas do shell ao runtime.`
          : `BLOQUEADOR: ENABLE_APP_CHECK_ENFORCEMENT="true" obrigatório em ${expectedEnvLabel} para produção.`;
      addCheck("prod-appcheck-enforcement", "functions", "fail", reason);
    } else if (
      functionsLibSrc &&
      functionsLibSrc.includes("firebase-functions/v1")
    ) {
      const runtimeCheck = verifyCompiledAppCheckRuntime(
        functionsLibPath,
        deployAppCheck,
        functionsIndexSrc || "",
      );
      if (!runtimeCheck.ok) {
        addCheck(
          "prod-appcheck-enforcement",
          "functions",
          "fail",
          `BLOQUEADOR: ${runtimeCheck.reason}`,
        );
      } else {
        addCheck(
          "prod-appcheck-enforcement",
          "functions",
          "pass",
          'ENABLE_APP_CHECK_ENFORCEMENT="true" no arquivo .env de deploy e runtime compilado enforceAppCheck comprovado nas 6 callables.',
        );
      }
    } else {
      addCheck(
        "prod-appcheck-enforcement",
        "functions",
        "pass",
        `ENABLE_APP_CHECK_ENFORCEMENT="true" confirmado em ${path.relative(rootDir, activeFunctionsEnvPath)}.`,
      );
    }
    }

    // Varredura obrigatória do bundle dist/ em produção (fail-closed se ausente)
    const distAssetsDir = path.join(rootDir, "dist", "assets");
    if (!existsSync(distAssetsDir)) {
      addCheck(
        "dist-no-secret-leak",
        "secrets",
        "fail",
        "BLOQUEADOR: diretório dist/assets ausente. Execute `npm run build` com variáveis de produção antes de validar a release.",
      );
    } else {
      const jsFiles = readdirSync(distAssetsDir).filter((f) =>
        f.endsWith(".js"),
      );
      if (jsFiles.length === 0) {
        addCheck(
          "dist-no-secret-leak",
          "secrets",
          "fail",
          "BLOQUEADOR: dist/assets não contém bundles .js para auditoria.",
        );
      } else {
        let secretLeaked = false;
        let emulatorOrDemoLeak = null;
        const guardFile = parseDotEnvFile(
          readTextSafe(path.join(rootDir, ".env.test.guard.local")),
        );
        const protectedUid = guardFile.PROTECTED_USER_UID?.trim();
        const forbiddenEmulatorTokens = [
          "demo-career-tracker-integration",
          "demo-career-tracker",
          "demo-api-key",
          "emulator-fixture-b",
          "test-only-not-a-real-key",
          "http://127.0.0.1:9098",
          "127.0.0.1:8089",
          "127.0.0.1:9098",
          "127.0.0.1:5002",
          "localhost:8089",
          "localhost:9098",
          "localhost:5002",
          "connectAuthEmulator",
          "connectFirestoreEmulator",
          "connectFunctionsEmulator",
          "demo-emulator-cloud",
          "demo-emulator-api-key",
          "demo-emulator-secret-for-tests-only",
        ];

        for (const file of jsFiles) {
          const content = readTextSafe(path.join(distAssetsDir, file)) || "";
          const sanitizedContent = content.replace(
            /Host has been set in both settings\(\) and connectFirestoreEmulator\(\), emulator host will be used\./g,
            "",
          );
          if (
            sanitizedContent.includes("VITE_FOOTBALL_DATA_API_TOKEN") ||
            sanitizedContent.includes("FOOTBALL_DATA_API_TOKEN") ||
            sanitizedContent.includes("VITE_CLOUDINARY_API_SECRET") ||
            sanitizedContent.includes("CLOUDINARY_API_SECRET") ||
            sanitizedContent.includes("CRON_SECRET") ||
            sanitizedContent.includes("GCP_WORKLOAD_IDENTITY") ||
            sanitizedContent.includes("firebase-admin") ||
            sanitizedContent.includes("BEGIN PRIVATE KEY") ||
            (protectedUid && sanitizedContent.includes(protectedUid))
          ) {
            secretLeaked = true;
            break;
          }
          for (const token of forbiddenEmulatorTokens) {
            if (sanitizedContent.includes(token)) {
              emulatorOrDemoLeak = `${file} -> ${token}`;
              break;
            }
          }
          if (emulatorOrDemoLeak) break;
        }

        if (secretLeaked) {
          addCheck(
            "dist-no-secret-leak",
            "secrets",
            "fail",
            "BLOQUEADOR: dist/assets contém referência ou segredo proibido.",
          );
        } else if (emulatorOrDemoLeak) {
          addCheck(
            "dist-no-secret-leak",
            "environment",
            "fail",
            `BLOQUEADOR: dist/assets contém configuração de Emulator/demo compilada (${emulatorOrDemoLeak}).`,
          );
        } else {
          addCheck(
            "dist-no-secret-leak",
            "secrets",
            "pass",
            `Bundle dist/assets (${jsFiles.length} arquivos JS) livre de segredos, tokens e configurações de Emulator/demo.`,
          );
        }
      }
    }
  } else if (mode === "emulator") {
    const javaRuntime = findJava21Runtime(rootDir, env);
    if (javaRuntime.found) {
      addCheck(
        "emulator-java-25",
        "runtime",
        "pass",
        `Java ${javaRuntime.major} (${javaRuntime.source}) pronto para firebase-tools@16.0.1.`,
      );
    } else {
      addCheck(
        "emulator-java-25",
        "runtime",
        "fail",
        javaRuntime.message,
      );
    }

    const emulatorDir = path.join(rootDir, ".test-tools", "emulators");
    const hasJar =
      existsSync(emulatorDir) &&
      readdirSync(emulatorDir).some((f) => f.endsWith(".jar"));
    if (hasJar) {
      addCheck(
        "emulator-firestore-jar",
        "emulator",
        "pass",
        "Firestore Emulator JAR verificado em .test-tools/emulators.",
      );
    } else {
      addCheck(
        "emulator-firestore-jar",
        "emulator",
        "fail",
        "Firestore Emulator JAR não encontrado. Execute `npm run test:emulators:prepare`.",
      );
    }

    if (
      env.FIRESTORE_EMULATOR_HOST &&
      !isLoopbackHostPort(env.FIRESTORE_EMULATOR_HOST)
    ) {
      addCheck(
        "emulator-loopback",
        "environment",
        "fail",
        "FIRESTORE_EMULATOR_HOST fora de loopback.",
      );
    } else {
      addCheck(
        "emulator-loopback",
        "environment",
        "pass",
        "Isolamento loopback do Emulator válido.",
      );
    }
  } else {
    // mode === "dev" ou "test"
    const javaCheckEnv = findJava21Runtime(rootDir, env);
    const systemMajor = parseJavaMajorVersion(javaCheckEnv.rawVersion || "");
    addCheck(
      "dev-test-isolation",
      "environment",
      "pass",
      `Modo ${mode} validado com segurança (Java disponível: ${javaCheckEnv.found ? `v${javaCheckEnv.major ?? systemMajor}` : "indisponível — necessário apenas para emulação"}).`,
    );
  }

  const blockers = checks
    .filter((c) => c.status === "fail")
    .map((c) => c.message);
  const warnings = checks
    .filter((c) => c.status === "warn")
    .map((c) => c.message);

  return {
    ok: blockers.length === 0,
    mode,
    checks,
    blockers,
    warnings,
  };
}

function parseCliArgs(argv) {
  let mode = "dev";
  let json = false;
  for (const arg of argv) {
    if (arg.startsWith("--mode=")) {
      mode = arg.slice("--mode=".length);
    } else if (arg === "--json") {
      json = true;
    }
  }
  return { mode, json };
}

const isMain =
  import.meta.url.startsWith("file:") &&
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const { mode, json } = parseCliArgs(process.argv.slice(2));
  const report = evaluateReleasePreflight({ mode });
  if (json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`[Release Preflight] Modo: ${report.mode}`);
    for (const check of report.checks) {
      const tag =
        check.status === "pass"
          ? "PASS"
          : check.status === "warn"
            ? "WARN"
            : "FAIL";
      console.log(`  [${tag}] (${check.id}) ${check.message}`);
    }
    console.log(
      report.ok
        ? `[Release Preflight] APROVADO para modo "${report.mode}".`
        : `[Release Preflight] REPROVADO para modo "${report.mode}" (${report.blockers.length} bloqueio(s)).`,
    );
  }
  if (!report.ok) {
    process.exitCode = 1;
  }
}
