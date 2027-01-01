import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
// @ts-expect-error ESM script module without .d.ts
import { evaluateReleasePreflight } from "../../scripts/release-preflight.mjs";
// @ts-expect-error ESM script module without .d.ts
import { buildRulesCheckFirebaseConfig } from "../../scripts/verify-firestore-rules.mjs";

const rootDir = fileURLToPath(new URL("../../", import.meta.url));

describe("Fase D31 — Scripts de Preflight e Verificação de Regras", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it("buildRulesCheckFirebaseConfig resolve caminhos relativos POSIX dentro de projectRoot", () => {
    const projectRoot = path.resolve("repo-root");
    const absRulesPath = path.join(
      projectRoot,
      ".test-tools",
      "rules-check",
      "staged.rules",
    );

    const resolved = buildRulesCheckFirebaseConfig({
      baseConfig: {
        functions: { source: "functions" },
        emulators: { firestore: { port: 8089 } },
      },
      configDir: projectRoot,
      absRulesPath,
      projectRoot,
    });

    expect(resolved.firestore.rules).toBe(".test-tools/rules-check/staged.rules");
    expect(resolved.functions.source).toBe("functions");
    expect(resolved.firestore.rules).not.toMatch(/^\.\./);
    expect(resolved.firestore.rules).not.toContain("\\");
    expect(resolved.functions.source).not.toContain("\\");
  });

  it("evaluateReleasePreflight rejeita VITE_CLOUDINARY_API_SECRET e vazamento de chaves privadas no bundle dist/", () => {
    const envRes = evaluateReleasePreflight({
      mode: "test",
      rootDir,
      env: { VITE_CLOUDINARY_API_SECRET: "super-secret-value-123" },
    });
    expect(envRes.ok).toBe(false);
    expect(
      envRes.blockers.some((b: string) =>
        b.includes("VITE_CLOUDINARY_API_SECRET"),
      ),
    ).toBe(true);
    expect(JSON.stringify(envRes)).not.toContain("super-secret-value-123");

    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cmt-d31-preflight-"));
    tempDirs.push(tempRoot);
    fs.mkdirSync(path.join(tempRoot, "functions", "lib"), { recursive: true });
    fs.mkdirSync(path.join(tempRoot, "dist", "assets"), { recursive: true });
    fs.writeFileSync(
      path.join(tempRoot, "functions", "package.json"),
      JSON.stringify({ engines: { node: "22" } }),
    );
    fs.writeFileSync(path.join(tempRoot, "functions", "lib", "index.js"), "");
    fs.writeFileSync(
      path.join(tempRoot, "firebase.json"),
      JSON.stringify({
        functions: { source: "functions" },
        firestore: { rules: "firestore.rules" },
      }),
    );
    fs.writeFileSync(
      path.join(tempRoot, "firestore.rules"),
      "rules_version = '2'; service cloud.firestore { match /databases/{database}/documents { match /users/{uid}/{r=**} { allow read, write: if request.auth != null && request.auth.uid == uid; } } }",
    );
    fs.writeFileSync(
      path.join(tempRoot, "dist", "assets", "index-test.js"),
      'console.log("-----BEGIN PRIVATE KEY-----");',
    );

    const bundleRes = evaluateReleasePreflight({
      mode: "production",
      rootDir: tempRoot,
      env: {
        VITE_FIREBASE_API_KEY: "AIzaPublicKeyExample",
        VITE_FIREBASE_AUTH_DOMAIN: "career-mode-tracker.firebaseapp.com",
        VITE_FIREBASE_PROJECT_ID: "career-mode-tracker-30015",
        VITE_FIREBASE_STORAGE_BUCKET: "career-mode-tracker-30015.appspot.com",
        VITE_FIREBASE_MESSAGING_SENDER_ID: "1234567890",
        VITE_FIREBASE_APP_ID: "1:1234567890:web:abc",
        VITE_FIREBASE_APPCHECK_SITE_KEY: "6LePublicSiteKeyExample",
        SHARED_CATALOG_UID: "real-shared-uid-prod",
        PREFLIGHT_FOOTBALL_DATA_SECRET_READY: "true",
      },
    });

    expect(bundleRes.ok).toBe(false);
    expect(
      bundleRes.blockers.some((b: string) => b.includes("dist/assets")),
    ).toBe(true);
  });
});
