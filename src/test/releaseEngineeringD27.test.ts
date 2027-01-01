import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";
// @ts-expect-error ESM script module without .d.ts
import { evaluateReleasePreflight } from "../../scripts/release-preflight.mjs";
// @ts-expect-error ESM script module without .d.ts
import { auditFirestoreRulesContent } from "../../scripts/verify-firestore-rules.mjs";
// @ts-expect-error ESM script module without .d.ts
import { parseJavaMajorVersion, buildJavaMissingMessage } from "../../tests/integration/java-runtime.mjs";

const rootDir = fileURLToPath(new URL("../../", import.meta.url));

describe("Fase D27 — Release Preflight, Regras Firestore e Runtime Java", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir && fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });
  it("parseJavaMajorVersion interpreta Java 8, 17, 21 e 25 corretamente", () => {
    expect(parseJavaMajorVersion('java version "1.8.0_51"')).toBe(8);
    expect(parseJavaMajorVersion('openjdk version "17.0.11" 2024-04-16')).toBe(17);
    expect(parseJavaMajorVersion('openjdk version "21.0.13.1" 2026-04-21')).toBe(21);
    expect(parseJavaMajorVersion('openjdk version "25.0.5.1" 2026-10-20')).toBe(25);
    expect(parseJavaMajorVersion("")).toBeNull();
  });

  it("buildJavaMissingMessage orienta claramente quando Java 25 está ausente", () => {
    const msg = buildJavaMissingMessage([{ javaCmd: "java", major: 21 }]);
    expect(msg).toContain("JAVA_25_REQUIRED");
    expect(msg).toContain("Java 21");
  });

  it("evaluateReleasePreflight aprova modo test quando isolado sem vazar secrets", () => {
    const res = evaluateReleasePreflight({
      mode: "test",
      rootDir,
      env: { NODE_ENV: "test" },
    });
    expect(res.ok).toBe(true);
    expect(res.blockers).toEqual([]);
  });

  it("evaluateReleasePreflight rejeita VITE_FOOTBALL_DATA_API_TOKEN mesmo em dev/test", () => {
    const res = evaluateReleasePreflight({
      mode: "test",
      rootDir,
      env: { VITE_FOOTBALL_DATA_API_TOKEN: "exposed-secret-value" },
    });
    expect(res.ok).toBe(false);
    expect(res.blockers.some((b: string) => b.includes("VITE_FOOTBALL_DATA_API_TOKEN"))).toBe(true);
    expect(JSON.stringify(res)).not.toContain("exposed-secret-value");
  });

  it("evaluateReleasePreflight falha fechado em modo production quando faltam pré-requisitos externos reais e quando firestore.rules está ausente", () => {
    const res = evaluateReleasePreflight({
      mode: "production",
      rootDir,
      env: {
        VITE_USE_FIREBASE_EMULATOR: "true",
        GCLOUD_PROJECT: "demo-career-tracker-integration",
      },
    });
    expect(res.ok).toBe(false);
    expect(
      res.checks.find(
        (c: { id: string; status: string }) => c.id === "firestore-rules-production",
      )?.status,
    ).toBe("pass");
    expect(res.blockers.some((b: string) => b.includes("Emulator"))).toBe(true);
    expect(res.blockers.some((b: string) => b.includes("SHARED_CATALOG_UID"))).toBe(true);
    expect(res.blockers.some((b: string) => b.includes("FOOTBALL_DATA_API_TOKEN"))).toBe(true);

    // Garante que o preflight continua bloqueando produção se firestore.rules não existir
    const noRulesRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cmt-d27-norules-"));
    tempDirs.push(noRulesRoot);
    fs.mkdirSync(path.join(noRulesRoot, "api", "cron"), { recursive: true });
    fs.writeFileSync(
      path.join(noRulesRoot, "vercel.json"),
      JSON.stringify({
        rewrites: [{ source: "/((?!api/).*)", destination: "/index.html" }],
        crons: [{ path: "/api/cron/reconcile-badges", schedule: "0 4 * * *" }],
      }),
    );
    const noRulesRes = evaluateReleasePreflight({
      mode: "production",
      rootDir: noRulesRoot,
      env: {},
    });
    expect(noRulesRes.ok).toBe(false);
    expect(
      noRulesRes.blockers.some((b: string) => b.includes("firestore.rules")),
    ).toBe(true);
  });

  it("auditFirestoreRulesContent rejeita ruleset sintético de teste e regras abertas if true", () => {
    const syntheticPath = path.join(rootDir, "tests/integration/firestore.test.rules");
    const syntheticRes = auditFirestoreRulesContent(
      "// INFRASTRUCTURE TEST RULES ONLY\nrules_version = '2';",
      syntheticPath,
    );
    expect(syntheticRes.valid).toBe(false);

    const openRes = auditFirestoreRulesContent(
      "rules_version = '2';\nservice cloud.firestore { match /{document=**} { allow read, write: if true; } }",
      path.join(rootDir, "firestore.rules"),
    );
    expect(openRes.valid).toBe(false);
    expect(openRes.findings.some((f: string) => f.includes("if true"))).toBe(true);

    const validStrictRes = auditFirestoreRulesContent(
      "rules_version = '2';\nservice cloud.firestore { match /databases/{database}/documents { match /users/{uid}/{rest=**} { allow read, write: if request.auth != null && request.auth.uid == uid; } } }",
      path.join(rootDir, "exported.rules"),
    );
    expect(validStrictRes.valid).toBe(true);
    expect(validStrictRes.sha256).toHaveLength(64);
  });
});
