import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ROOT = path.resolve(__dirname, "..");

const normalizePosixPath = (value) => value.replace(/\\/g, "/");

const sha256File = (filePath) => {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
};

const stripJsComments = (source) =>
  source
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:\\])\/\/.*$/gm, "$1 ");

const escapeRegExp = (value) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const extractExportedSymbols = (tsSource) => {
  const symbols = [];
  const regex =
    /\bexport\s+(?:async\s+)?(?:function|const|class)\s+([a-zA-Z0-9_$]+)/g;
  let match;
  while ((match = regex.exec(tsSource)) !== null) {
    symbols.push(match[1]);
  }
  return symbols;
};

const walkFilesRecursive = (dirPath, baseDir = dirPath) => {
  if (!fs.existsSync(dirPath)) {
    return [];
  }
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  const results = [];
  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFilesRecursive(fullPath, baseDir));
    } else if (entry.isFile()) {
      results.push(normalizePosixPath(path.relative(baseDir, fullPath)));
    }
  }
  return results.sort();
};

function parseSemverTuple(raw) {
  if (typeof raw !== "string") return null;
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/.exec(
    raw.trim(),
  );
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    pre: match[4] || "",
  };
}

function compareSemverCore(a, b) {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  return a.patch - b.patch;
}

function satisfiesSingleSemverClause(actual, clause) {
  const trimmed = clause.trim();
  if (!trimmed || trimmed === "*" || trimmed.toLowerCase() === "latest") {
    return false;
  }

  if (trimmed.startsWith("^")) {
    const base = parseSemverTuple(trimmed.slice(1));
    if (!base) return false;
    if (actual.pre && actual.pre !== base.pre) return false;
    if (base.major > 0) {
      return actual.major === base.major && compareSemverCore(actual, base) >= 0;
    }
    if (base.minor > 0) {
      return (
        actual.major === 0 &&
        actual.minor === base.minor &&
        actual.patch >= base.patch
      );
    }
    return compareSemverCore(actual, base) === 0;
  }

  if (trimmed.startsWith("~")) {
    const base = parseSemverTuple(trimmed.slice(1));
    if (!base) return false;
    if (actual.pre && actual.pre !== base.pre) return false;
    return (
      actual.major === base.major &&
      actual.minor === base.minor &&
      actual.patch >= base.patch
    );
  }

  const cmpMatch = /^(>=|<=|>|<|=)?\s*(.+)$/.exec(trimmed);
  if (!cmpMatch) return false;
  const op = cmpMatch[1] || "=";
  const base = parseSemverTuple(cmpMatch[2]);
  if (!base) return false;
  if (actual.pre !== base.pre) return false;
  const cmp = compareSemverCore(actual, base);
  if (op === "=") return cmp === 0;
  if (op === ">=") return cmp >= 0;
  if (op === "<=") return cmp <= 0;
  if (op === ">") return cmp > 0;
  if (op === "<") return cmp < 0;
  return false;
}

export function isCompatibleTypeScriptVersion(actualVersion, declaredRange) {
  const actual = parseSemverTuple(actualVersion);
  if (!actual || typeof declaredRange !== "string" || !declaredRange.trim()) {
    return false;
  }
  const orBranches = declaredRange.split("||").map((b) => b.trim()).filter(Boolean);
  if (orBranches.length === 0) return false;
  return orBranches.some((branch) => {
    const clauses = branch.split(/\s+/).filter(Boolean);
    return (
      clauses.length > 0 &&
      clauses.every((clause) => satisfiesSingleSemverClause(actual, clause))
    );
  });
}

function resolveLocalFunctionsTsc(functionsDir) {
  const tsconfigPath = path.join(functionsDir, "tsconfig.json");
  if (!fs.existsSync(tsconfigPath)) {
    throw new Error(
      "functions/tsconfig.json ausente; impossível validar proveniência do build das Functions.",
    );
  }

  const functionsPkgPath = path.join(functionsDir, "package.json");
  if (!fs.existsSync(functionsPkgPath)) {
    throw new Error(
      "functions/package.json ausente; não foi possível verificar a versão declarada do TypeScript.",
    );
  }

  let fnPkg;
  try {
    fnPkg = JSON.parse(fs.readFileSync(functionsPkgPath, "utf8"));
  } catch {
    throw new Error("functions/package.json inválido para verificação do compilador TypeScript.");
  }

  const declaredRange =
    typeof fnPkg?.devDependencies?.typescript === "string"
      ? fnPkg.devDependencies.typescript
      : typeof fnPkg?.dependencies?.typescript === "string"
        ? fnPkg.dependencies.typescript
        : "";
  if (!declaredRange.trim()) {
    throw new Error(
      "Dependência typescript não declarada em functions/package.json; proveniência exige compilador explícito.",
    );
  }

  const tsRoot = path.join(functionsDir, "node_modules", "typescript");
  const tsPkgPath = path.join(tsRoot, "package.json");
  if (!fs.existsSync(tsPkgPath)) {
    throw new Error(
      "Compilador TypeScript local ausente em functions/node_modules/typescript; execute `npm --prefix functions ci`.",
    );
  }

  let tsPkg;
  try {
    tsPkg = JSON.parse(fs.readFileSync(tsPkgPath, "utf8"));
  } catch {
    throw new Error("Metadados de functions/node_modules/typescript/package.json corrompidos.");
  }

  if (tsPkg?.name !== "typescript" || typeof tsPkg?.version !== "string") {
    throw new Error(
      "Pacote instalado em functions/node_modules/typescript não é uma instalação válida de TypeScript.",
    );
  }

  if (!isCompatibleTypeScriptVersion(tsPkg.version, declaredRange)) {
    throw new Error(
      `Versão incompatível do compilador TypeScript (${tsPkg.version}); functions/package.json exige "${declaredRange}".`,
    );
  }

  const binRel =
    typeof tsPkg.bin === "string" ? tsPkg.bin : tsPkg.bin?.tsc || "";
  if (!binRel || typeof binRel !== "string") {
    throw new Error(
      "Executável tsc não declarado em functions/node_modules/typescript/package.json.",
    );
  }

  const resolvedTsRoot = path.resolve(tsRoot);
  const tscJs = path.resolve(resolvedTsRoot, binRel);
  const relInsidePkg = path.relative(resolvedTsRoot, tscJs);
  if (
    !relInsidePkg ||
    relInsidePkg.startsWith("..") ||
    path.isAbsolute(relInsidePkg)
  ) {
    throw new Error(
      "Caminho de executável tsc aponta para fora de functions/node_modules/typescript.",
    );
  }

  if (!fs.existsSync(tscJs) || !fs.statSync(tscJs).isFile()) {
    throw new Error(
      "Executável tsc ausente em functions/node_modules/typescript.",
    );
  }

  const tscContent = fs.readFileSync(tscJs, "utf8");
  if (!tscContent.trim()) {
    throw new Error(
      "Executável tsc inválido (vazio) em functions/node_modules/typescript.",
    );
  }

  return {
    tsconfigPath,
    tscJs,
    compilerVersion: String(tsPkg.version),
    declaredRange: declaredRange.trim(),
  };
}

/**
 * Verifica por recompilação limpa em diretório temporário isolado se todos os .js em functions/lib/
 * correspondem byte a byte ao output atual de tsc(functions/src/*).
 * Fail-closed: falha explicitamente se tsc estiver ausente, incompatível ou falhar na compilação.
 */
export function verifyFunctionsCompiledOutputMatchesTsc(
  repoRoot = DEFAULT_ROOT,
) {
  const functionsDir = path.join(repoRoot, "functions");
  const libDir = path.join(functionsDir, "lib");
  const resolved = resolveLocalFunctionsTsc(functionsDir);

  const tmpOutDir = fs.mkdtempSync(path.join(os.tmpdir(), "cmt-fn-tsc-check-"));
  try {
    try {
      execFileSync(
        process.execPath,
        [resolved.tscJs, "-p", resolved.tsconfigPath, "--outDir", tmpOutDir],
        { stdio: "pipe" },
      );
    } catch {
      throw new Error(
        `Falha ao executar compilação independente do TypeScript (${resolved.compilerVersion}) para verificação de proveniência.`,
      );
    }

    const expectedJsFiles = walkFilesRecursive(tmpOutDir).filter((rel) =>
      rel.endsWith(".js"),
    );
    const actualJsFiles = walkFilesRecursive(libDir).filter((rel) =>
      rel.endsWith(".js"),
    );

    if (expectedJsFiles.length === 0) {
      throw new Error(
        "Compilação independente do TypeScript não produziu artefatos .js para comprovar proveniência.",
      );
    }

    if (JSON.stringify(expectedJsFiles) !== JSON.stringify(actualJsFiles)) {
      throw new Error(
        `Conjunto de arquivos .js em functions/lib diverge da compilação TypeScript atual (esperado: [${expectedJsFiles.join(", ")}], atual: [${actualJsFiles.join(", ")}]).`,
      );
    }

    for (const relJs of expectedJsFiles) {
      const expectedAbs = path.join(tmpOutDir, ...relJs.split("/"));
      const actualAbs = path.join(libDir, ...relJs.split("/"));
      if (sha256File(expectedAbs) !== sha256File(actualAbs)) {
        throw new Error(
          `Artefato compilado functions/lib/${relJs} está obsoleto ou adulterado em relação ao fonte TypeScript atual; execute \`npm --prefix functions run build\`.`,
        );
      }
    }

    return {
      checked: true,
      compilerVersion: resolved.compilerVersion,
      declaredRange: resolved.declaredRange,
      tsconfigSha256: sha256File(resolved.tsconfigPath),
    };
  } finally {
    fs.rmSync(tmpOutDir, { recursive: true, force: true });
  }
}

function assertStructuralCorrespondenceBeforeManifest(
  srcDir,
  libDir,
  tsFiles,
  options = {},
) {
  for (const relSrc of tsFiles) {
    const relJs = relSrc.replace(/\.ts$/, ".js");
    const srcAbs = path.join(srcDir, ...relSrc.split("/"));
    const jsAbs = path.join(libDir, ...relJs.split("/"));
    if (!fs.existsSync(jsAbs)) {
      throw new Error(
        `Artefato compilado ausente para functions/src/${relSrc}: esperado functions/lib/${relJs}`,
      );
    }

    if (!options.allowNewerSourceMtime) {
      const srcStat = fs.statSync(srcAbs);
      const jsStat = fs.statSync(jsAbs);
      if (srcStat.mtimeMs > jsStat.mtimeMs + 50) {
        throw new Error(
          `Fonte functions/src/${relSrc} foi modificado após functions/lib/${relJs}; recompilação TypeScript obrigatória antes de gerar o manifesto.`,
        );
      }
    }

    const srcText = fs.readFileSync(srcAbs, "utf8");
    const strippedJs = stripJsComments(fs.readFileSync(jsAbs, "utf8"));
    const exported = extractExportedSymbols(srcText);
    if (exported.length > 0 && strippedJs.trim().length > 0) {
      const missing = exported.filter((sym) => {
        const esc = escapeRegExp(sym);
        return !new RegExp(
          `(?:\\bexports\\.${esc}\\b|export\\s+(?:declare\\s+)?(?:async\\s+)?(?:function|const|class)\\s+${esc}\\b)`,
        ).test(strippedJs);
      });
      if (missing.length > 0) {
        throw new Error(
          `Artefato functions/lib/${relJs} não reflete todos os exports de functions/src/${relSrc} (ausente: ${missing.join(", ")}); execute o build completo.`,
        );
      }
    }
  }
}

export function generateFunctionsBuildManifest(
  repoRoot = DEFAULT_ROOT,
  options = {},
) {
  const functionsDir = path.join(repoRoot, "functions");
  const srcDir = path.join(functionsDir, "src");
  const libDir = path.join(functionsDir, "lib");

  if (!fs.existsSync(srcDir) || !fs.existsSync(libDir)) {
    throw new Error(
      "functions/src ou functions/lib inexistente para gerar build-manifest.json.",
    );
  }

  const tsFiles = walkFilesRecursive(srcDir).filter(
    (relPath) => relPath.endsWith(".ts") && !relPath.endsWith(".d.ts"),
  );
  const libJsFiles = new Set(
    walkFilesRecursive(libDir).filter((relPath) => relPath.endsWith(".js")),
  );

  assertStructuralCorrespondenceBeforeManifest(srcDir, libDir, tsFiles, options);

  const expectedJsFiles = new Set();
  const files = {};

  for (const relSrc of tsFiles) {
    const relJs = relSrc.replace(/\.ts$/, ".js");
    const relMap = relSrc.replace(/\.ts$/, ".js.map");
    const srcAbs = path.join(srcDir, ...relSrc.split("/"));
    const jsAbs = path.join(libDir, ...relJs.split("/"));
    const mapAbs = path.join(libDir, ...relMap.split("/"));

    expectedJsFiles.add(relJs);
    const entry = {
      js: relJs,
      srcSha256: sha256File(srcAbs),
      jsSha256: sha256File(jsAbs),
    };
    if (fs.existsSync(mapAbs)) {
      entry.map = relMap;
      entry.mapSha256 = sha256File(mapAbs);
    }
    files[relSrc] = entry;
  }

  const orphanJsFiles = [...libJsFiles].filter(
    (relJs) => !expectedJsFiles.has(relJs),
  );
  if (orphanJsFiles.length > 0) {
    throw new Error(
      `Artefato .js órfão em functions/lib sem fonte .ts correspondente: ${orphanJsFiles.join(", ")}`,
    );
  }

  const tscVerify = verifyFunctionsCompiledOutputMatchesTsc(repoRoot);

  const tsconfigPath = path.join(functionsDir, "tsconfig.json");
  const manifest = {
    version: 1,
    provenance: {
      mode: "tsc-verified",
      compilerVersion: tscVerify.compilerVersion,
      compilerDeclaredRange: tscVerify.declaredRange,
      tsconfigSha256: sha256File(tsconfigPath),
    },
    files,
  };

  const manifestPath = path.join(libDir, "build-manifest.json");
  const tmpManifestPath = path.join(
    libDir,
    `.build-manifest.${process.pid}.${Date.now()}.tmp`,
  );
  fs.writeFileSync(
    tmpManifestPath,
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8",
  );
  fs.renameSync(tmpManifestPath, manifestPath);
  return manifestPath;
}

export function verifyFunctionsBuildManifest(
  repoRoot = DEFAULT_ROOT,
) {
  const functionsDir = path.join(repoRoot, "functions");
  const srcDir = path.join(functionsDir, "src");
  const libDir = path.join(functionsDir, "lib");
  const manifestPath = path.join(libDir, "build-manifest.json");

  if (!fs.existsSync(manifestPath)) {
    throw new Error("functions/lib/build-manifest.json ausente.");
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  if (
    !manifest ||
    manifest.version !== 1 ||
    !manifest.files ||
    typeof manifest.files !== "object"
  ) {
    throw new Error("functions/lib/build-manifest.json inválido ou corrompido.");
  }

  if (manifest.provenance?.mode !== "tsc-verified") {
    throw new Error(
      "functions/lib/build-manifest.json não possui proveniência tsc-verified válida; modo estrutural ou ausente não é aceito.",
    );
  }

  if (
    typeof manifest.provenance?.tsconfigSha256 !== "string" ||
    !manifest.provenance.tsconfigSha256.trim()
  ) {
    throw new Error(
      "functions/lib/build-manifest.json sem hash SHA-256 de functions/tsconfig.json na proveniência.",
    );
  }

  const tsFiles = walkFilesRecursive(srcDir).filter(
    (relPath) => relPath.endsWith(".ts") && !relPath.endsWith(".d.ts"),
  );
  const libJsFiles = walkFilesRecursive(libDir).filter((relPath) =>
    relPath.endsWith(".js"),
  );

  const manifestKeys = Object.keys(manifest.files).sort();
  if (JSON.stringify(manifestKeys) !== JSON.stringify(tsFiles)) {
    throw new Error(
      "functions/lib/build-manifest.json dessincronizado com os fontes em functions/src/.",
    );
  }

  const expectedJsSet = new Set(tsFiles.map((s) => s.replace(/\.ts$/, ".js")));
  const orphanJs = libJsFiles.filter((j) => !expectedJsSet.has(j));
  if (orphanJs.length > 0) {
    throw new Error(
      `Artefato .js órfão em functions/lib sem fonte .ts correspondente: ${orphanJs.join(", ")}`,
    );
  }

  const tsconfigPath = path.join(functionsDir, "tsconfig.json");
  if (
    manifest.provenance?.tsconfigSha256 &&
    (!fs.existsSync(tsconfigPath) ||
      sha256File(tsconfigPath) !== manifest.provenance.tsconfigSha256)
  ) {
    throw new Error(
      "functions/tsconfig.json foi alterado após geração de build-manifest.json.",
    );
  }

  for (const relSrc of tsFiles) {
    const rec = manifest.files[relSrc];
    const relJs = relSrc.replace(/\.ts$/, ".js");
    const srcAbs = path.join(srcDir, ...relSrc.split("/"));
    const jsAbs = path.join(libDir, ...relJs.split("/"));
    if (!fs.existsSync(jsAbs)) {
      throw new Error(`Artefato compilado ausente: functions/lib/${relJs}`);
    }
    if (!rec || rec.srcSha256 !== sha256File(srcAbs)) {
      throw new Error(
        `functions/src/${relSrc} modificado após último build (divergência SHA-256).`,
      );
    }
    if (rec.js !== relJs || rec.jsSha256 !== sha256File(jsAbs)) {
      throw new Error(
        `functions/lib/${relJs} diverge de build-manifest.json (SHA-256).`,
      );
    }
    const mapAbs = `${jsAbs}.map`;
    if (rec.mapSha256) {
      if (!fs.existsSync(mapAbs) || sha256File(mapAbs) !== rec.mapSha256) {
        throw new Error(
          `Source map de functions/lib/${relJs} ausente ou adulterado.`,
        );
      }
    }
  }

  verifyFunctionsCompiledOutputMatchesTsc(repoRoot);

  return { ok: true, count: tsFiles.length, manifestPath };
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(__filename)
) {
  const args = process.argv.slice(2);
  const verifyOnly = args.includes("--verify-only");
  const rootArg = args.find((a) => !a.startsWith("--"));
  const customRoot = rootArg ? path.resolve(rootArg) : DEFAULT_ROOT;
  if (verifyOnly) {
    const res = verifyFunctionsBuildManifest(customRoot);
    console.log(
      `Verified Functions build manifest (${res.count} modules): ${path.relative(customRoot, res.manifestPath)}`,
    );
  } else {
    const manifestPath = generateFunctionsBuildManifest(customRoot);
    console.log(
      `Generated Functions build manifest: ${path.relative(customRoot, manifestPath)}`,
    );
  }
}
