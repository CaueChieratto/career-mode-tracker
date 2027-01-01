import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import {
  extractSharedClubCatalogFromCareers,
  sanitizeSafeBadgeUrl,
} from "../../functions/src/sharedClubCatalog";
import {
  CLOUDINARY_MAX_IMAGE_SIZE_BYTES,
  handleUploadBadgeImageRequest,
  type DistributedRateLimiter,
  type UploadReceiptStore,
} from "../../functions/src/cloudinaryUpload";
import {
  getNormalizedSpecialUserId,
  isSpecialUserUid,
} from "../common/services/Auth/specialUser";
// @ts-expect-error ESM script module without .d.ts
import { evaluateReleasePreflight } from "../../scripts/release-preflight.mjs";
// @ts-expect-error ESM script module without .d.ts
import { generateFunctionsBuildManifest } from "../../scripts/generate-functions-build-manifest.mjs";
// @ts-expect-error ESM script module without .d.ts
import { auditFirestoreRulesContent, runRulesVerifyCli } from "../../scripts/verify-firestore-rules.mjs";

const sharpLib = createRequire(path.resolve(process.cwd(), "functions/package.json"))("sharp");

async function createValidPngBuffer(size = 32): Promise<Buffer> {
  return sharpLib({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: { r: 0, g: 77, b: 152, alpha: 1 },
    },
  })
    .png()
    .toBuffer();
}

function createNoopLimiter(): DistributedRateLimiter {
  return {
    acquire: vi.fn().mockResolvedValue("noop-lease-1"),
    release: vi.fn().mockResolvedValue(undefined),
  };
}

function createNoopReceiptStore(): UploadReceiptStore {
  return {
    createPending: vi.fn().mockResolvedValue(undefined),
    beginPersistence: vi.fn().mockResolvedValue(undefined),
    commitPersistence: vi.fn().mockResolvedValue(undefined),
    acquireCleanup: vi.fn().mockResolvedValue({ outcome: "already_cleaned" as const }),
    confirmCleanupStillLocked: vi.fn().mockResolvedValue(true),
    markReferenced: vi.fn().mockResolvedValue(undefined),
    finishCleanup: vi.fn().mockResolvedValue(undefined),
  };
}

describe("Fase D33/D35 — Remediação de Segurança e Hardening", () => {
  const tempDirs: string[] = [];

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  describe("1. sharedClubCatalog — Sanitização de URLs de escudos", () => {
    it("rejeita javascript:, data:, vbscript:, caracteres de controle e esquemas mascarados, preservando URLs válidas", () => {
      expect(sanitizeSafeBadgeUrl("javascript:alert(1)")).toBe("");
      expect(sanitizeSafeBadgeUrl("java\tscript:alert(1)")).toBe("");
      expect(sanitizeSafeBadgeUrl("javascript\n:alert(1)")).toBe("");
      expect(sanitizeSafeBadgeUrl("data:text/html,<script>alert(1)</script>")).toBe("");
      expect(sanitizeSafeBadgeUrl("data:image/svg+xml;base64,PHN2Zz4=")).toBe("");
      expect(sanitizeSafeBadgeUrl("data:image/png;base64,AAAA")).toBe("");
      expect(sanitizeSafeBadgeUrl("vbscript:msgbox(1)")).toBe("");
      expect(sanitizeSafeBadgeUrl("//evil.example.com/badge.png")).toBe("");
      expect(sanitizeSafeBadgeUrl("https://user:pass@evil.example.com/a.png")).toBe("");

      expect(
        sanitizeSafeBadgeUrl("https://res.cloudinary.com/club/image/upload/v1/barca.png"),
      ).toBe("https://res.cloudinary.com/club/image/upload/v1/barca.png");
      expect(sanitizeSafeBadgeUrl("assets/fcb.png")).toBe("assets/fcb.png");
      expect(sanitizeSafeBadgeUrl("/badges/fcb.png")).toBe("/badges/fcb.png");
    });

    it("sanitiza URLs de escudos também no fallback de season.table quando clube existente está sem badge", () => {
      const catalog = extractSharedClubCatalogFromCareers([
        {
          clubName: "FC Barcelona",
          teamBadge: "https://crests.football-data.org/81.png",
          colorsTeams: ["#004d98", "#a50044"],
          clubData: [
            {
              teams: [
                { name: "Clube Malicioso", badge: "" },
                { name: "Clube Válido", badge: "" },
                {
                  name: "Clube Com Escudo",
                  badge: "https://res.cloudinary.com/demo/image/upload/ok.png",
                },
              ],
              table: [
                { name: "Clube Malicioso", badge: "javascript:alert(1)" },
                {
                  name: "Clube Malicioso SVG",
                  badge: "data:image/svg+xml;base64,PHN2Zz4=",
                },
                {
                  name: "Clube Válido",
                  badge: "https://res.cloudinary.com/demo/image/upload/valid.png",
                },
                { name: "Clube Com Escudo", badge: "javascript:alert(2)" },
              ],
            },
          ],
        },
      ]);

      expect(catalog["clube malicioso"]?.badge).toBe("");
      expect(catalog["clube malicioso svg"]).toBeUndefined();
      expect(catalog["clube valido"]?.badge).toBe(
        "https://res.cloudinary.com/demo/image/upload/valid.png",
      );
      expect(catalog["clube com escudo"]?.badge).toBe(
        "https://res.cloudinary.com/demo/image/upload/ok.png",
      );
    });
  });

  describe("2. Consistência fail-closed de VITE_SPECIAL_USER_ID", () => {
    it("rejeita UID ou VITE_SPECIAL_USER_ID ausente, vazio ou com espaços e normaliza valores válidos", () => {
      expect(getNormalizedSpecialUserId(undefined)).toBeNull();
      expect(getNormalizedSpecialUserId("")).toBeNull();
      expect(getNormalizedSpecialUserId("   \t\n ")).toBeNull();
      expect(getNormalizedSpecialUserId("  uid-special  ")).toBe("uid-special");

      expect(isSpecialUserUid(undefined, undefined)).toBe(false);
      expect(isSpecialUserUid("", "")).toBe(false);
      expect(isSpecialUserUid("   ", "   ")).toBe(false);
      expect(isSpecialUserUid("uid-1", "   ")).toBe(false);
      expect(isSpecialUserUid("other-user", "uid-special")).toBe(false);
      expect(isSpecialUserUid("uid-special", "  uid-special ")).toBe(true);
    });
  });

  describe("3. Auditoria estática estrutural de firestore.rules", () => {
    it("rejeita subcoleção permissiva, || true, ausência de /databases/{database}/documents e helpers não comprováveis", () => {
      const mixedPermissive = `
        rules_version = '2';
        service cloud.firestore {
          match /databases/{database}/documents {
            match /users/{uid}/careers/{careerId} {
              allow read, write: if request.auth != null && request.auth.uid == uid;
            }
            match /users/{uid}/leaked/{docId} {
              allow read: if request.auth != null;
            }
          }
        }
      `;
      expect(auditFirestoreRulesContent(mixedPermissive, "exported.rules").valid).toBe(false);

      const missingRoot = `
        rules_version = '2';
        service cloud.firestore {
          match /users/{uid}/{rest=**} {
            allow read, write: if request.auth != null && request.auth.uid == uid;
          }
        }
      `;
      expect(auditFirestoreRulesContent(missingRoot, "exported.rules").valid).toBe(false);

      const orTrueRules = `
        rules_version = '2';
        service cloud.firestore {
          match /databases/{database}/documents {
            match /users/{uid}/{rest=**} {
              allow read, write: if (request.auth != null && request.auth.uid == uid) || true;
            }
          }
        }
      `;
      expect(auditFirestoreRulesContent(orTrueRules, "exported.rules").valid).toBe(false);

      const customHelperRules = `
        rules_version = '2';
        service cloud.firestore {
          match /databases/{database}/documents {
            match /users/{uid}/{rest=**} {
              allow read, write: if isCustomOwner(uid);
            }
          }
        }
      `;
      const helperRes = auditFirestoreRulesContent(customHelperRules, "exported.rules");
      expect(helperRes.valid).toBe(false);
      expect(helperRes.conclusive).toBe(false);

      const bomValidRules = `\uFEFFrules_version = '2';
        service cloud.firestore {
          match /databases/{database}/documents {
            match /users/{uid}/{rest=**} {
              allow read, write: if request.auth != null && request.auth.uid == uid;
            }
          }
        }`;
      const okRes = auditFirestoreRulesContent(bomValidRules, "exported.rules");
      expect(okRes.valid).toBe(true);
      expect(okRes.conclusive).toBe(true);
    });

    it("remove arquivos temporários mesmo quando --emulator falha antes de iniciar o Firebase CLI", () => {
      const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cmt-d33-rules-"));
      tempDirs.push(tempRoot);

      fs.mkdirSync(
        path.join(tempRoot, "functions", "node_modules", "typescript", "bin"),
        { recursive: true },
      );
      fs.writeFileSync(
        path.join(
          tempRoot,
          "functions",
          "node_modules",
          "typescript",
          "bin",
          "tsc",
        ),
        "process.exit(2);\n",
      );
      fs.writeFileSync(
        path.join(tempRoot, "firebase.test.json"),
        JSON.stringify({ functions: { source: "functions" } }),
      );
      fs.writeFileSync(
        path.join(tempRoot, "strict.rules"),
        `rules_version = '2';
         service cloud.firestore {
           match /databases/{database}/documents {
             match /users/{uid}/{rest=**} {
               allow read, write: if request.auth != null && request.auth.uid == uid;
             }
           }
         }`,
      );

      const prevJavaHome = process.env.JAVA_HOME;
      const prevPath = process.env.PATH;
      process.env.JAVA_HOME = "";
      process.env.PATH = path.dirname(process.execPath);
      try {
        expect(() =>
          runRulesVerifyCli(["--rules=strict.rules", "--emulator"], tempRoot),
        ).toThrow(/JAVA_25_REQUIRED/);
      } finally {
        if (prevJavaHome === undefined) delete process.env.JAVA_HOME;
        else process.env.JAVA_HOME = prevJavaHome;
        if (prevPath === undefined) delete process.env.PATH;
        else process.env.PATH = prevPath;
      }
      expect(
        fs.existsSync(path.join(tempRoot, "firebase.rules-check.tmp")),
      ).toBe(false);
      expect(
        fs.existsSync(
          path.join(tempRoot, ".test-tools", "rules-check", "staged.rules"),
        ),
      ).toBe(false);
      expect(
        fs.existsSync(path.join(tempRoot, "functions", "dummy.json")),
      ).toBe(false);
    });
  });

  describe("4. release-preflight.mjs — fail-closed em produção", () => {
    function setupFakeProdRoot(distScriptContent: string | null): string {
      const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cmt-d33-pf-"));
      tempDirs.push(tempRoot);
      fs.mkdirSync(path.join(tempRoot, "functions", "lib"), { recursive: true });
      fs.mkdirSync(path.join(tempRoot, "functions", "src"), { recursive: true });
      fs.mkdirSync(path.join(tempRoot, "functions", "node_modules"), { recursive: true });
      const realTsDir = path.resolve(process.cwd(), "functions", "node_modules", "typescript");
      fs.symlinkSync(realTsDir, path.join(tempRoot, "functions", "node_modules", "typescript"), "junction");
      fs.writeFileSync(
        path.join(tempRoot, "functions", "package.json"),
        JSON.stringify({ engines: { node: "22" }, devDependencies: { typescript: "^7.0.2" } }),
      );
      fs.writeFileSync(
        path.join(tempRoot, "functions", "tsconfig.json"),
        JSON.stringify({ compilerOptions: { module: "commonjs", target: "ES2022", outDir: "lib", rootDir: "src", sourceMap: true }, include: ["src"] }),
      );
      fs.writeFileSync(
        path.join(tempRoot, "functions", "src", "index.ts"),
        [
          'declare const process: { env: Record<string, string | undefined> };',
          'const defineSecret = (_s: string) => _s;',
          'defineSecret("FOOTBALL_DATA_API_TOKEN");',
          'defineSecret("CLOUDINARY_API_SECRET");',
          "const enforceAppCheckInProd = process.env.ENABLE_APP_CHECK_ENFORCEMENT === 'true';",
          '// .region("us-central1")',
          '// .region("us-central1")',
          '// .region("us-central1")',
          '// .region("us-central1")',
          '// .region("us-central1")',
          '// .region("us-central1")',
          "void enforceAppCheckInProd;",
          "// enforceAppCheck: enforceAppCheckInProd",
          "// enforceAppCheck: enforceAppCheckInProd",
          "// enforceAppCheck: enforceAppCheckInProd",
          "// enforceAppCheck: enforceAppCheckInProd",
          "// enforceAppCheck: enforceAppCheckInProd",
          "// enforceAppCheck: enforceAppCheckInProd",
          "export const getSharedClubCatalog = 1;",
          "export const getFootballDataTeamsCatalog = 1;",
          "export const deleteCareerRecursive = 1;",
          "export const uploadBadgeImage = 1;",
          "export const confirmBadgePersistence = 1;",
          "export const cleanupFailedBadgeUpload = 1;",
        ].join("\n"),
      );
      const tsPkg = JSON.parse(fs.readFileSync(path.join(realTsDir, "package.json"), "utf8"));
      const tscJs = path.resolve(realTsDir, typeof tsPkg.bin === "string" ? tsPkg.bin : tsPkg.bin.tsc);
      execFileSync(process.execPath, [tscJs, "-p", path.join(tempRoot, "functions", "tsconfig.json")], { stdio: "pipe" });
      generateFunctionsBuildManifest(tempRoot);
      fs.writeFileSync(
        path.join(tempRoot, "functions", ".env.career-mode-tracker-30015"),
        [
          "SHARED_CATALOG_UID=real-shared-uid-prod",
          "CLOUDINARY_CLOUD_NAME=prod-club-badges",
          "CLOUDINARY_API_KEY=998877665544",
          "ENABLE_APP_CHECK_ENFORCEMENT=true",
        ].join("\n"),
      );
      fs.writeFileSync(
        path.join(tempRoot, "firebase.json"),
        JSON.stringify({
          functions: { source: "functions" },
          firestore: { rules: "firestore.rules" },
        }),
      );
      fs.writeFileSync(
        path.join(tempRoot, ".firebaserc"),
        JSON.stringify({
          projects: { default: "career-mode-tracker-30015" },
        }),
      );
      fs.writeFileSync(
        path.join(tempRoot, "firestore.rules"),
        "rules_version = '2'; service cloud.firestore { match /databases/{database}/documents { match /users/{uid}/{r=**} { allow read, write: if request.auth != null && request.auth.uid == uid; } } }",
      );
      if (distScriptContent !== null) {
        fs.mkdirSync(path.join(tempRoot, "dist", "assets"), { recursive: true });
        fs.writeFileSync(
          path.join(tempRoot, "dist", "assets", "index-prod.js"),
          distScriptContent,
        );
      }
      return tempRoot;
    }

    const baseProdEnv = {
      VITE_FIREBASE_API_KEY: "AIzaPublicKeyExample",
      VITE_FIREBASE_AUTH_DOMAIN: "career-mode-tracker.firebaseapp.com",
      VITE_FIREBASE_PROJECT_ID: "career-mode-tracker-30015",
      VITE_FIREBASE_STORAGE_BUCKET: "career-mode-tracker-30015.appspot.com",
      VITE_FIREBASE_MESSAGING_SENDER_ID: "1234567890",
      VITE_FIREBASE_APP_ID: "1:1234567890:web:abc",
      VITE_FIREBASE_APPCHECK_SITE_KEY: "6LePublicSiteKeyExample",
      SHARED_CATALOG_UID: "real-shared-uid-prod",
      PREFLIGHT_FOOTBALL_DATA_SECRET_READY: "true",
      CLOUDINARY_CLOUD_NAME: "prod-club-badges",
      CLOUDINARY_API_KEY: "998877665544",
      PREFLIGHT_CLOUDINARY_SECRET_READY: "true",
      VITE_CLOUDINARY_CLOUD_NAME: "prod-club-badges",
      ENABLE_APP_CHECK_ENFORCEMENT: "true",
    };

    it("bloqueia produção quando dist/assets está ausente ou contém Emulator/portas/preset unsigned", () => {
      const missingDist = setupFakeProdRoot(null);
      expect(
        evaluateReleasePreflight({
          mode: "production",
          rootDir: missingDist,
          env: baseProdEnv,
        }).ok,
      ).toBe(false);

      const demoRoot = setupFakeProdRoot(
        'console.log("127.0.0.1:8089");',
      );
      const demoRes = evaluateReleasePreflight({
        mode: "production",
        rootDir: demoRoot,
        env: baseProdEnv,
      });
      expect(demoRes.ok).toBe(false);
      expect(demoRes.blockers.some((b: string) => b.includes("Emulator/demo"))).toBe(
        true,
      );

      const cleanRoot = setupFakeProdRoot('const hostCheck = x === "127.0.0.1"; console.log(hostCheck);');
      expect(
        evaluateReleasePreflight({
          mode: "production",
          rootDir: cleanRoot,
          env: {
            ...baseProdEnv,
            VITE_CLOUDINARY_UPLOAD_PRESET: "legacy_unsigned_preset",
          },
        }).ok,
      ).toBe(false);

      expect(
        evaluateReleasePreflight({
          mode: "production",
          rootDir: cleanRoot,
          env: baseProdEnv,
        }).ok,
      ).toBe(true);
    }, 15000);
  });

  describe("5. Backend uploadBadgeImage — proxy server-to-server Cloudinary", () => {
    it("realiza upload server-to-server e valida parâmetros sem expor segredos", async () => {
      const pngBuffer = await createValidPngBuffer(32);
      const fetcher = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          secure_url:
            "https://res.cloudinary.com/prod-badges/image/upload/v1/cmt/users/barca-user-1/badges/badge_uuidfixed.png",
          public_id: "cmt/users/barca-user-1/badges/badge_uuidfixed",
          format: "png",
          resource_type: "image",
          bytes: pngBuffer.length,
        }),
      });

      const res = await handleUploadBadgeImageRequest({
        auth: { uid: "barca-user-1" },
        data: {
          imageBase64: pngBuffer.toString("base64"),
          purpose: "clubBadge",
          claimedMimeType: "image/png",
          claimedExtension: "png",
        },
        cloudName: "prod-badges",
        apiKey: "pub-api-key-123",
        apiSecret: "super-secret-cloudinary-key",
        rateLimiter: createNoopLimiter(),
        receiptStore: createNoopReceiptStore(),
        fetcher,
        generateId: () => "uuidfixed",
      });

      expect(res.secureUrl).toContain(
        "/prod-badges/image/upload/v1/cmt/users/barca-user-1/badges/badge_uuidfixed.png",
      );
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(res)).not.toContain("super-secret-cloudinary-key");
      expect(JSON.stringify(res)).not.toContain("pub-api-key-123");
      expect(
        CLOUDINARY_MAX_IMAGE_SIZE_BYTES,
      ).toBe(5 * 1024 * 1024);
    });
  });
});
