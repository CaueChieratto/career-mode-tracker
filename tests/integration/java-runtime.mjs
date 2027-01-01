import { spawnSync, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

export const MIN_JAVA_MAJOR = 25;

export const TEMURIN_25_WIN_X64 = {
  version: "25.0.5.1+2",
  directoryName: "jre25",
  fileName: "OpenJDK25U-jre_x64_windows_hotspot_25.0.5.1_2.zip",
  url: "https://github.com/adoptium/temurin25-binaries/releases/download/jdk-25.0.5.1%2B2/OpenJDK25U-jre_x64_windows_hotspot_25.0.5.1_2.zip",
  sha256: "3260a1b9899f30ac80d737daafc053042c525249f52d066101fbf81d78d73f25",
};

export function javaExecutableName(platform = process.platform) {
  return platform === "win32" ? "java.exe" : "java";
}

export function parseJavaMajorVersion(versionOutput) {
  if (!versionOutput || typeof versionOutput !== "string") return null;
  const quoted = versionOutput.match(/version\s+"([^"]+)"/i);
  const raw = quoted ? quoted[1] : versionOutput.trim();
  const match = raw.match(/^(\d+)(?:\.(\d+))?/);
  if (!match) return null;
  const first = Number(match[1]);
  const second = match[2] ? Number(match[2]) : null;
  if (!Number.isFinite(first)) return null;
  // Java 8 prints "1.8.0_x"
  if (first === 1 && second !== null && Number.isFinite(second)) {
    return second;
  }
  return first;
}

export function inspectJavaExecutable(javaCmd) {
  try {
    const res = spawnSync(javaCmd, ["-version"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    if (res.error) return null;
    const output = `${res.stderr || ""}\n${res.stdout || ""}`.trim();
    const major = parseJavaMajorVersion(output);
    return {
      javaCmd,
      major,
      rawVersion: output.split(/\r?\n/)[0] || "unknown",
    };
  } catch {
    return null;
  }
}

export function buildJavaMissingMessage(detected = []) {
  const detectedSummary =
    detected.length > 0
      ? `Versões encontradas: ${detected.map((d) => `${d.javaCmd} (Java ${d.major ?? "?"})`).join(", ")}.`
      : "Nenhum executável Java encontrado no PATH, JAVA_HOME ou .test-tools/java.";

  return [
    `JAVA_25_REQUIRED: Firebase Emulator (firebase-tools@16.0.1) exige Java >= ${MIN_JAVA_MAJOR} (LTS).`,
    detectedSummary,
    process.platform === "win32"
      ? `Para provisionar Java ${MIN_JAVA_MAJOR} LTS portátil em Windows x64 com verificação SHA-256, execute: node tests/integration/prepare-emulators.mjs --install-java`
      : `Em Linux/macOS, instale Eclipse Temurin ${MIN_JAVA_MAJOR} LTS (ex.: via actions/setup-java@v4, sdkman ou gerenciador de pacotes) e defina JAVA_HOME ou PATH.`,
  ].join(" ");
}

export function findJava21Runtime(rootDir, baseEnv = process.env) {
  const execName = javaExecutableName(process.platform);
  const candidates = [];

  const portableDir = path.join(rootDir, ".test-tools", "java");
  if (existsSync(portableDir)) {
    const entries = readdirSync(portableDir).sort((a, b) => {
      const aRank = /jre25|jdk-?25/i.test(a) ? 0 : 1;
      const bRank = /jre25|jdk-?25/i.test(b) ? 0 : 1;
      return aRank - bRank || a.localeCompare(b);
    });
    for (const entry of entries) {
      const javaHome = path.join(portableDir, entry);
      const javaCmd = path.join(javaHome, "bin", execName);
      if (existsSync(javaCmd)) {
        candidates.push({ source: "portable", javaHome, javaCmd });
      }
    }
  }

  const envJavaHome = baseEnv.JAVA_HOME?.trim();
  if (envJavaHome) {
    const javaCmd = path.join(envJavaHome, "bin", execName);
    if (existsSync(javaCmd)) {
      candidates.push({ source: "JAVA_HOME", javaHome: envJavaHome, javaCmd });
    }
  }

  candidates.push({
    source: "PATH",
    javaHome: null,
    javaCmd: execName,
  });

  const detected = [];
  for (const candidate of candidates) {
    const info = inspectJavaExecutable(candidate.javaCmd);
    if (!info) continue;
    detected.push(info);
    if (info.major !== null && info.major >= MIN_JAVA_MAJOR) {
      const resolvedBin = path.isAbsolute(candidate.javaCmd)
        ? path.dirname(candidate.javaCmd)
        : null;
      const resolvedHome =
        candidate.javaHome || (resolvedBin ? path.dirname(resolvedBin) : null);
      return {
        found: true,
        source: candidate.source,
        javaHome: resolvedHome,
        binDir: resolvedBin,
        javaCmd: candidate.javaCmd,
        major: info.major,
        rawVersion: info.rawVersion,
      };
    }
  }

  return {
    found: false,
    detected,
    message: buildJavaMissingMessage(detected),
  };
}

export function assertJava21Runtime(rootDir, baseEnv = process.env) {
  const runtime = findJava21Runtime(rootDir, baseEnv);
  if (!runtime.found) {
    throw new Error(runtime.message);
  }
  return runtime;
}

export function resolveJava21Env(rootDir, baseEnv = process.env) {
  const runtime = assertJava21Runtime(rootDir, baseEnv);
  const nextEnv = { ...baseEnv };
  if (runtime.javaHome && runtime.binDir) {
    nextEnv.JAVA_HOME = runtime.javaHome;
    nextEnv.PATH = `${runtime.binDir}${path.delimiter}${nextEnv.PATH || nextEnv.Path || ""}`;
    delete nextEnv.Path;
  }
  return { env: nextEnv, runtime };
}

export const findJavaRuntime = findJava21Runtime;
export const assertJavaRuntime = assertJava21Runtime;
export const resolveJavaEnv = resolveJava21Env;

export async function ensurePortableJava25Windows(rootDir) {
  const existing = findJava21Runtime(rootDir, process.env);
  if (existing.found && existing.source === "portable") {
    return existing;
  }

  if (process.platform !== "win32" || process.arch !== "x64") {
    if (existing.found) return existing;
    throw new Error(
      `Provisionamento automático suporta apenas Windows x64. ${buildJavaMissingMessage(existing.detected || [])}`,
    );
  }

  const javaRoot = path.join(rootDir, ".test-tools", "java");
  const extractTemp = path.join(javaRoot, "_tmp_jre25");
  const targetDir = path.join(javaRoot, TEMURIN_25_WIN_X64.directoryName);
  const zipPath = path.join(javaRoot, TEMURIN_25_WIN_X64.fileName);

  mkdirSync(javaRoot, { recursive: true });

  const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

  const response = await fetch(TEMURIN_25_WIN_X64.url, {
    signal: AbortSignal.timeout(180_000),
  });
  if (!response.ok) {
    throw new Error(`JAVA_DOWNLOAD_FAILED:${response.status}`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  const actualHash = sha256(bytes);
  if (actualHash !== TEMURIN_25_WIN_X64.sha256) {
    throw new Error(
      `JAVA_CHECKSUM_MISMATCH: esperado ${TEMURIN_25_WIN_X64.sha256}, recebido ${actualHash}`,
    );
  }
  writeFileSync(zipPath, bytes);

  rmSync(extractTemp, { recursive: true, force: true });
  rmSync(targetDir, { recursive: true, force: true });
  mkdirSync(extractTemp, { recursive: true });

  try {
    execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${extractTemp.replace(/'/g, "''")}' -Force`,
      ],
      { stdio: "inherit", windowsHide: true },
    );

    const extractedEntries = readdirSync(extractTemp);
    const innerDir = extractedEntries.find((entry) =>
      existsSync(path.join(extractTemp, entry, "bin", "java.exe")),
    );
    if (!innerDir) {
      throw new Error("JAVA_EXTRACT_INVALID: bin/java.exe não encontrado após extração.");
    }

    execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `Move-Item -LiteralPath '${path.join(extractTemp, innerDir).replace(/'/g, "''")}' -Destination '${targetDir.replace(/'/g, "''")}'`,
      ],
      { stdio: "inherit", windowsHide: true },
    );
  } finally {
    rmSync(extractTemp, { recursive: true, force: true });
    rmSync(zipPath, { force: true });
  }

  const verified = findJava21Runtime(rootDir, process.env);
  if (!verified.found) {
    throw new Error("JAVA_25_VERIFY_FAILED após instalação portátil.");
  }
  return verified;
}

export const ensurePortableJava21Windows = ensurePortableJava25Windows;
