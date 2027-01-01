import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  existsSync,
  mkdirSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import path from "node:path";
import { loadGuard } from "./protected-user-guard.cjs";
import { resolveJava21Env } from "./java-runtime.mjs";
loadGuard();
const root = fileURLToPath(new URL("../../", import.meta.url));
const baseEnv = {
  ...process.env,
  GCLOUD_PROJECT: "demo-career-tracker-integration",
  GOOGLE_CLOUD_PROJECT: "demo-career-tracker-integration",
  FIRESTORE_EMULATOR_HOST: "127.0.0.1:8089",
  FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9098",
  FIREBASE_EMULATORS_PATH: path.join(root, ".test-tools/emulators"),
  XDG_CONFIG_HOME: path.join(root, ".test-tools/config"),
  CI: "true",
  FIREBASE_CLI_DISABLE_UPDATE_CHECK: "true",
  SHARED_CATALOG_UID: process.env.SHARED_CATALOG_UID || "emulator-fixture-b",
  CLOUDINARY_CLOUD_NAME:
    process.env.CLOUDINARY_CLOUD_NAME || "demo-emulator-cloud",
  CLOUDINARY_API_KEY: process.env.CLOUDINARY_API_KEY || "demo-emulator-api-key",
  CLOUDINARY_API_SECRET:
    process.env.CLOUDINARY_API_SECRET || "demo-emulator-secret-for-tests-only",
  TEST_INTEGRATION_COVERAGE: process.argv.includes("--coverage") ? "1" : "0",
};
for (const key of [
  "FIREBASE_TOKEN",
  "GOOGLE_APPLICATION_CREDENTIALS",
  "GOOGLE_OAUTH_ACCESS_TOKEN",
  "NODE_OPTIONS",
  "DEBUG",
])
  delete baseEnv[key];
baseEnv.TEST_EMULATOR_ENABLED = "1";
baseEnv.TEST_ALL_COVERAGE = process.argv.includes("--all-coverage") ? "1" : "0";
baseEnv.TEST_VITEST_ARGS = JSON.stringify(
  process.argv
    .slice(2)
    .filter(
      (arg) => !["--coverage", "--all-coverage", "--start"].includes(arg),
    ),
);
const { env } = resolveJava21Env(root, baseEnv);
mkdirSync(env.XDG_CONFIG_HOME, { recursive: true });
const guard = path.join(root, "tests/integration/network-guard.cjs");
env.NODE_OPTIONS = `--require "${guard.split(path.sep).join("/")}"`;
const cli = path.join(
  root,
  "tests/emulator-tools/node_modules/firebase-tools/lib/bin/firebase.js",
);
if (!existsSync(cli))
  throw new Error("Run npm ci --prefix tests/emulator-tools first");
const functionsDir = path.join(root, "functions");
const functionsTsc = path.join(
  functionsDir,
  "node_modules",
  "typescript",
  "bin",
  "tsc",
);
if (!existsSync(functionsTsc))
  throw new Error("Run npm ci --prefix functions first");
const functionsBuild = spawnSync(
  process.execPath,
  [functionsTsc, "-p", path.join(functionsDir, "tsconfig.json")],
  { cwd: functionsDir, stdio: "inherit", env },
);
if (functionsBuild.status !== 0)
  throw new Error(
    `Functions build failed with exit code ${functionsBuild.status ?? 1}`,
  );
const dummyJsonPath = path.join(root, "functions", "dummy.json");
const secretLocalPath = path.join(root, "functions", ".secret.local");
let createdSecretLocal = false;
try {
  const crypto = await import("node:crypto");
  const { privateKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  const dummyCreds = {
    type: "service_account",
    project_id: "demo-career-tracker-integration",
    private_key_id: "a",
    private_key: privateKey,
    client_email: "fake@demo.iam.gserviceaccount.com",
    client_id: "1",
    auth_uri: "https://accounts.google.com/o/oauth2/auth",
    token_uri: "https://oauth2.googleapis.com/token",
    auth_provider_x509_cert_url: "https://www.googleapis.com/oauth2/v1/certs",
    client_x509_cert_url:
      "https://www.googleapis.com/robot/v1/metadata/x509/fake%40demo.iam.gserviceaccount.com",
  };
  writeFileSync(dummyJsonPath, JSON.stringify(dummyCreds, null, 2));
  env.GOOGLE_APPLICATION_CREDENTIALS = dummyJsonPath;

  if (!existsSync(secretLocalPath)) {
    const dummySecretLines = [
      `CLOUDINARY_API_SECRET=${baseEnv.CLOUDINARY_API_SECRET}`,
      `FOOTBALL_DATA_API_TOKEN=${process.env.FOOTBALL_DATA_API_TOKEN || "demo-emulator-token-for-tests-only"}`,
    ].join("\n");
    writeFileSync(secretLocalPath, `${dummySecretLines}\n`);
    createdSecretLocal = true;
  }
} catch (e) {
  console.warn("Failed to generate ephemeral credentials", e);
}

const isStart = process.argv.includes("--start");
const isE2e = process.argv.includes("--e2e");
const child = spawn(
  process.execPath,
  isStart
    ? [
        cli,
        "emulators:start",
        "--only",
        "firestore,auth,functions",
        "--project",
        env.GCLOUD_PROJECT,
        "--config",
        "firebase.test.json",
      ]
    : [
        cli,
        "emulators:exec",
        "--only",
        "firestore,auth,functions",
        "--project",
        env.GCLOUD_PROJECT,
        "--config",
        "firebase.test.json",
        isE2e
          ? "npx playwright test"
          : "node tests/integration/run-vitest.mjs",
      ],
  { cwd: root, stdio: "inherit", env },
);
const cleanup = () => {
  try {
    rmSync(dummyJsonPath, { force: true });
    if (createdSecretLocal) {
      rmSync(secretLocalPath, { force: true });
    }
  } catch (e) {}
};
process.on("exit", cleanup);
child.on("exit", (code) => {
  cleanup();
  process.exitCode = code ?? 1;
});
process.on("SIGINT", () => {
  try {
    child.kill("SIGINT");
  } catch (e) {}
  cleanup();
  process.exit(130);
});
process.on("SIGTERM", () => {
  try {
    child.kill("SIGTERM");
  } catch (e) {}
  cleanup();
  process.exit(143);
});
