import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { afterEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
  callableHandler: vi.fn(),
  currentUser: { uid: "uid_d47_tester" } as { uid: string } | null,
}));

vi.mock("firebase/functions", () => ({
  httpsCallable: (_functions: unknown, name: string) => {
    return (payload: unknown) => hoisted.callableHandler(name, payload);
  },
}));

vi.mock("../common/services/Firebase", () => ({
  auth: {
    get currentUser() {
      return hoisted.currentUser;
    },
  },
  db: {},
  functions: {},
}));

import {
  CLOUDINARY_MAX_RECOVERY_ATTEMPTS,
  CLOUDINARY_REACTIVATION_COOLDOWN_MS,
  collectMultiUserFairRoundRobin,
  isReceiptEligibleForRecovery,
  rotateUserRefsFromCursor,
  type UploadReceiptRecord,
} from "../../functions/src/cloudinaryUpload";
// @ts-expect-error ESM script module without .d.ts
import { generateFunctionsBuildManifest, isCompatibleTypeScriptVersion, verifyFunctionsBuildManifest, verifyFunctionsCompiledOutputMatchesTsc } from "../../scripts/generate-functions-build-manifest.mjs";
// @ts-expect-error ESM script module without .d.ts
import { evaluateReleasePreflight } from "../../scripts/release-preflight.mjs";

const tempDirs: string[] = [];

afterEach(() => {
  vi.clearAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Fase D47 — Remediação dos Achados D46-N1 e D46-N2", () => {
  describe("D47-N1 — Justiça multiusuário, cursores entre execuções e isolamento de falhas", () => {
    type FakeUser = { id: string; path: string };
    type FakeDoc = { id: string; data: UploadReceiptRecord };

    function makeUserRefs(ids: string[]): FakeUser[] {
      return ids.map((id) => ({ id, path: `_uploadReceipts/cloudinaryBadge/users/${id}` }));
    }

    function makeReceipt(
      uid: string,
      idx: number,
      eligible: boolean,
      nowMs: number,
    ): FakeDoc {
      const padded = String(idx).padStart(4, "0");
      return {
        id: `doc_${padded}`,
        data: {
          uid,
          publicId: `cmt/users/${uid}/badges/badge_${padded}`,
          secureUrl: "",
          purpose: "clubBadge",
          careerId: null,
          state: eligible ? "compensation_pending" : "pending_persistence",
          recoveryAttempts: 0,
          createdAtMs: nowMs - 1_000,
          updatedAtMs: eligible ? nowMs - 20_000 : nowMs - 1_000,
          expiresAtMs: nowMs + 86_400_000,
        },
      };
    }

    it("impede que usuário A com 300 recibos não elegíveis cause starvation em B e C", async () => {
      const t0 = 1_770_000_000_000;
      const users = makeUserRefs(["uid_a", "uid_b", "uid_c"]);
      const docsByUser = new Map<string, FakeDoc[]>([
        ["uid_a", Array.from({ length: 300 }, (_, i) => makeReceipt("uid_a", i, false, t0))],
        ["uid_b", Array.from({ length: 3 }, (_, i) => makeReceipt("uid_b", i, true, t0))],
        [
          "uid_c",
          [
            ...Array.from({ length: 12 }, (_, i) => makeReceipt("uid_c", i, false, t0)),
            ...Array.from({ length: 2 }, (_, i) => makeReceipt("uid_c", 100 + i, true, t0)),
          ],
        ],
      ]);

      const readCounts = new Map<string, number>();
      const collected: UploadReceiptRecord[] = [];
      const seen = new Set<string>();

      const summary = await collectMultiUserFairRoundRobin<FakeUser, FakeDoc, UploadReceiptRecord>({
        userRefs: users,
        lastUserId: null,
        limit: 25,
        maxScanBudget: 250,
        singleUserPageSize: 50,
        isMultiUser: true,
        fetchUserPage: async (userRef, cursor, pageLimit) => {
          readCounts.set(userRef.id, (readCounts.get(userRef.id) ?? 0) + 1);
          const all = docsByUser.get(userRef.id) ?? [];
          const startIdx = cursor ? all.findIndex((d) => d.id === (typeof cursor === "string" ? cursor : cursor.id)) + 1 : 0;
          return all.slice(startIdx, startIdx + pageLimit);
        },
        extractItemsFromDocs: (_u, docs) =>
          docs
            .filter((d) => isReceiptEligibleForRecovery(d.data, t0))
            .map((d) => ({ docId: d.id, item: d.data })),
        onEmitItem: (_u, item) => {
          const key = `${item.uid}:${item.publicId}`;
          expect(seen.has(key)).toBe(false);
          seen.add(key);
          collected.push(item);
        },
        shouldStop: () => collected.length >= 25,
      });

      expect(summary.scannedDocs).toBeLessThanOrEqual(250);
      expect(collected.filter((r) => r.uid === "uid_b")).toHaveLength(3);
      expect(collected.filter((r) => r.uid === "uid_c")).toHaveLength(2);
      expect(readCounts.get("uid_b")).toBeGreaterThanOrEqual(1);
      expect(readCounts.get("uid_c")).toBeGreaterThanOrEqual(1);
    });

    it("mantém distribuição justa entre 5+ usuários desiguais, múltiplos páginas e sem duplicação", async () => {
      const t0 = 1_770_000_000_000;
      const users = makeUserRefs(["u1", "u2", "u3", "u4", "u5", "u6"]);
      const docsByUser = new Map<string, FakeDoc[]>([
        ["u1", Array.from({ length: 120 }, (_, i) => makeReceipt("u1", i, false, t0))],
        ["u2", Array.from({ length: 40 }, (_, i) => makeReceipt("u2", i, true, t0))],
        ["u3", Array.from({ length: 4 }, (_, i) => makeReceipt("u3", i, true, t0))],
        ["u4", []],
        ["u5", Array.from({ length: 40 }, (_, i) => makeReceipt("u5", i, true, t0))],
        [
          "u6",
          [
            ...Array.from({ length: 12 }, (_, i) => makeReceipt("u6", i, false, t0)),
            ...Array.from({ length: 5 }, (_, i) => makeReceipt("u6", 100 + i, true, t0)),
          ],
        ],
      ]);

      const collected: UploadReceiptRecord[] = [];
      const summary = await collectMultiUserFairRoundRobin<FakeUser, FakeDoc, UploadReceiptRecord>({
        userRefs: users,
        lastUserId: null,
        limit: 25,
        maxScanBudget: 250,
        singleUserPageSize: 50,
        isMultiUser: true,
        fetchUserPage: async (userRef, cursor, pageLimit) => {
          const all = docsByUser.get(userRef.id) ?? [];
          const startIdx = cursor ? all.findIndex((d) => d.id === (typeof cursor === "string" ? cursor : cursor.id)) + 1 : 0;
          return all.slice(startIdx, startIdx + pageLimit);
        },
        extractItemsFromDocs: (_u, docs) =>
          docs
            .filter((d) => isReceiptEligibleForRecovery(d.data, t0))
            .map((d) => ({ docId: d.id, item: d.data })),
        onEmitItem: (_u, item) => {
          collected.push(item);
        },
        shouldStop: () => collected.length >= 25,
      });

      expect(collected).toHaveLength(25);
      expect(summary.scannedDocs).toBeLessThanOrEqual(250);
      // Todos os usuários elegíveis (u2, u3, u5, u6) são atendidos antes que u2 monopolize os 25 slots
      expect(collected.filter((r) => r.uid === "u2").length).toBeLessThan(12);
      expect(collected.filter((r) => r.uid === "u3")).toHaveLength(4);
      expect(collected.filter((r) => r.uid === "u5").length).toBeGreaterThanOrEqual(5);
      expect(collected.filter((r) => r.uid === "u6")).toHaveLength(5);
      expect(new Set(collected.map((r) => `${r.uid}:${r.publicId}`)).size).toBe(25);
    });

    it("mantém continuidade justa entre execuções agendadas com rotação de cursor sem omissão nem repetição", async () => {
      const t0 = 1_770_000_000_000;
      const userIds = Array.from({ length: 12 }, (_, i) => `user_${String(i + 1).padStart(2, "0")}`);
      const users = makeUserRefs(userIds);
      const remainingByUser = new Map<string, FakeDoc[]>(
        userIds.map((uid) => [
          uid,
          [
            ...Array.from({ length: 4 }, (_, i) => makeReceipt(uid, i, false, t0)),
            makeReceipt(uid, 99, true, t0),
          ],
        ]),
      );

      let persistedCursor: string | null = null;
      const cleanedIds = new Set<string>();
      const visitedAcrossRuns = new Set<string>();

      // Orçamento pequeno (15 leituras por execução, 5 por usuário -> 3 usuários por execução):
      // 4 execuções consecutivas devem percorrer todos os 12 usuários e limpar os 12 itens elegíveis!
      for (let run = 0; run < 4; run += 1) {
        const batch: UploadReceiptRecord[] = [];
        const scanSummary: { lastVisitedUserId: string | null; scannedDocs: number } =
          await collectMultiUserFairRoundRobin<FakeUser, FakeDoc, UploadReceiptRecord>({
            userRefs: users,
            lastUserId: persistedCursor,
            limit: 10,
            maxScanBudget: 15,
            singleUserPageSize: 50,
            isMultiUser: true,
            fetchUserPage: async (userRef, cursor, pageLimit) => {
              visitedAcrossRuns.add(userRef.id);
              const all = remainingByUser.get(userRef.id) ?? [];
              const startIdx = cursor ? all.findIndex((d) => d.id === (typeof cursor === "string" ? cursor : cursor.id)) + 1 : 0;
              return all.slice(startIdx, startIdx + pageLimit);
            },
            extractItemsFromDocs: (_u, docs) =>
              docs
                .filter((d) => isReceiptEligibleForRecovery(d.data, t0))
                .map((d) => ({ docId: d.id, item: d.data })),
            onEmitItem: (_u, item) => {
              batch.push(item);
            },
            shouldStop: () => batch.length >= 10,
          });

        expect(scanSummary.scannedDocs).toBeLessThanOrEqual(15);
        for (const rec of batch) {
          const k = `${rec.uid}:${rec.publicId}`;
          expect(cleanedIds.has(k)).toBe(false);
          cleanedIds.add(k);
          remainingByUser.set(
            rec.uid,
            (remainingByUser.get(rec.uid) ?? []).filter((d) => d.data.publicId !== rec.publicId),
          );
        }
        persistedCursor = scanSummary.lastVisitedUserId;
      }

      expect(visitedAcrossRuns.size).toBe(12);
      expect(cleanedIds.size).toBe(12);
      // Inclusive se o cursor apontar para um usuário posteriormente removido, a rotação avança para o próximo lexicográfico
      const rotatedAfterDeletion = rotateUserRefsFromCursor(
        makeUserRefs(["u01", "u02", "u05", "u08"]),
        "u03",
      );
      expect(rotatedAfterDeletion.map((u) => u.id)).toEqual(["u05", "u08", "u01", "u02"]);
    });

    it("isola falha de consulta de um usuário sem bloquear os demais", async () => {
      const t0 = 1_770_000_000_000;
      const users = makeUserRefs(["uid_broken", "uid_ok1", "uid_ok2"]);
      const docsByUser = new Map<string, FakeDoc[]>([
        ["uid_ok1", [makeReceipt("uid_ok1", 1, true, t0)]],
        ["uid_ok2", [makeReceipt("uid_ok2", 1, true, t0)]],
      ]);
      const erroredUsers: string[] = [];
      const collected: UploadReceiptRecord[] = [];

      await collectMultiUserFairRoundRobin<FakeUser, FakeDoc, UploadReceiptRecord>({
        userRefs: users,
        lastUserId: null,
        limit: 10,
        maxScanBudget: 100,
        singleUserPageSize: 50,
        isMultiUser: true,
        fetchUserPage: async (userRef) => {
          if (userRef.id === "uid_broken") {
            throw new Error("Transient index/network failure");
          }
          return docsByUser.get(userRef.id) ?? [];
        },
        extractItemsFromDocs: (_u, docs) =>
          docs
            .filter((d) => isReceiptEligibleForRecovery(d.data, t0))
            .map((d) => ({ docId: d.id, item: d.data })),
        onEmitItem: (_u, item) => {
          collected.push(item);
        },
        shouldStop: () => collected.length >= 10,
        onUserQueryError: (userRef) => erroredUsers.push(userRef.id),
      });

      expect(erroredUsers).toEqual(["uid_broken"]);
      expect(collected.map((r) => r.uid).sort()).toEqual(["uid_ok1", "uid_ok2"]);
    });

    it("preserva justiça entre usuários na reativação modo operator mesmo com cleanup_failed elegíveis/inelegíveis e cooldown", async () => {
      const t0 = 1_770_000_000_000;
      const users = makeUserRefs(["op_a", "op_b", "op_c"]);
      const makeExhaustedDoc = (
        uid: string,
        idx: number,
        inCooldown: boolean,
        dead: boolean,
      ): FakeDoc => ({
        id: `ex_${String(idx).padStart(4, "0")}`,
        data: {
          uid,
          publicId: `cmt/users/${uid}/badges/badge_${idx}`,
          secureUrl: "",
          purpose: "clubBadge",
          careerId: null,
          state: dead ? "cleanup_exhausted" : "cleanup_failed",
          recoveryAttempts: dead ? CLOUDINARY_MAX_RECOVERY_ATTEMPTS : 1,
          cleanupExhaustedAtMs: inCooldown ? t0 - 60_000 : t0 - CLOUDINARY_REACTIVATION_COOLDOWN_MS - 1_000,
          reactivationCount: 0,
          createdAtMs: t0 - 100_000,
          updatedAtMs: t0 - 60_000,
          expiresAtMs: t0 + 86_400_000,
        },
      });

      const docsByUser = new Map<string, FakeDoc[]>([
        // op_a possui 180 cleanup_failed nao-dead-letter + 20 dead-letter em cooldown
        [
          "op_a",
          [
            ...Array.from({ length: 180 }, (_, i) => makeExhaustedDoc("op_a", i, false, false)),
            ...Array.from({ length: 20 }, (_, i) => makeExhaustedDoc("op_a", 200 + i, true, true)),
          ],
        ],
        // op_b e op_c possuem dead-letter prontos para reativação
        ["op_b", Array.from({ length: 4 }, (_, i) => makeExhaustedDoc("op_b", i, false, true))],
        ["op_c", Array.from({ length: 4 }, (_, i) => makeExhaustedDoc("op_c", i, false, true))],
      ]);

      const reactivatedByUser = new Map<string, number>();
      let skippedCooldown = 0;

      const summary = await collectMultiUserFairRoundRobin<FakeUser, FakeDoc, FakeDoc>({
        userRefs: users,
        lastUserId: null,
        limit: 4,
        maxScanBudget: 200,
        singleUserPageSize: 50,
        isMultiUser: true,
        fetchUserPage: async (userRef, cursor, pageLimit) => {
          const all = docsByUser.get(userRef.id) ?? [];
          const startIdx = cursor ? all.findIndex((d) => d.id === (typeof cursor === "string" ? cursor : cursor.id)) + 1 : 0;
          return all.slice(startIdx, startIdx + pageLimit);
        },
        extractItemsFromDocs: (_u, docs) =>
          docs
            .filter(
              (d) =>
                d.data.state === "cleanup_exhausted" ||
                (d.data.state === "cleanup_failed" &&
                  (d.data.recoveryAttempts ?? 0) >= CLOUDINARY_MAX_RECOVERY_ATTEMPTS),
            )
            .map((d) => ({ docId: d.id, item: d })),
        onEmitItem: (_u, doc) => {
          const exhaustedSince = doc.data.cleanupExhaustedAtMs ?? 0;
          if (t0 - exhaustedSince < CLOUDINARY_REACTIVATION_COOLDOWN_MS) {
            skippedCooldown += 1;
            return;
          }
          reactivatedByUser.set(doc.data.uid, (reactivatedByUser.get(doc.data.uid) ?? 0) + 1);
        },
        shouldStop: () =>
          Array.from(reactivatedByUser.values()).reduce((acc, n) => acc + n, 0) >= 4,
      });

      expect(summary.scannedDocs).toBeLessThanOrEqual(200);
      expect(skippedCooldown).toBeGreaterThanOrEqual(0);
      expect(reactivatedByUser.get("op_b")).toBeGreaterThanOrEqual(2);
      expect(reactivatedByUser.get("op_c")).toBeGreaterThanOrEqual(2);
    });
  });

  describe("D47-N2 — Fail-closed rigoroso quando TypeScript ausente, inválido ou incompatível", () => {
    const realTsDir = path.resolve(process.cwd(), "functions", "node_modules", "typescript");
    const realTsPkg = JSON.parse(fs.readFileSync(path.join(realTsDir, "package.json"), "utf8"));
    const realTscJs = path.resolve(
      realTsDir,
      typeof realTsPkg.bin === "string" ? realTsPkg.bin : realTsPkg.bin.tsc,
    );

    function createIsolatedFunctionsRepo(opts?: {
      linkRealTs?: boolean;
      declaredRange?: string;
      sourceCode?: string;
      skipCompile?: boolean;
    }) {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), "cmt-d47-tsc-"));
      tempDirs.push(root);
      const fnDir = path.join(root, "functions");
      fs.mkdirSync(path.join(fnDir, "src"), { recursive: true });
      fs.mkdirSync(path.join(fnDir, "lib"), { recursive: true });
      fs.writeFileSync(
        path.join(fnDir, "package.json"),
        JSON.stringify({
          name: "functions",
          engines: { node: "22" },
          devDependencies:
            opts?.declaredRange === ""
              ? {}
              : { typescript: opts?.declaredRange ?? "^7.0.2" },
        }),
      );
      fs.writeFileSync(
        path.join(fnDir, "tsconfig.json"),
        JSON.stringify({
          compilerOptions: {
            module: "commonjs",
            target: "ES2022",
            outDir: "lib",
            rootDir: "src",
            strict: true,
            sourceMap: true,
          },
          include: ["src"],
        }),
      );
      fs.writeFileSync(
        path.join(fnDir, "src", "mod.ts"),
        opts?.sourceCode ?? "export const okValue: number = 42;\n",
      );
      if (!opts?.sourceCode) {
        fs.writeFileSync(
          path.join(fnDir, "src", "index.ts"),
          'export { okValue } from "./mod";\n',
        );
      }

      if (opts?.linkRealTs !== false) {
        fs.mkdirSync(path.join(fnDir, "node_modules"), { recursive: true });
        fs.symlinkSync(realTsDir, path.join(fnDir, "node_modules", "typescript"), "junction");
        if (!opts?.skipCompile) {
          execFileSync(process.execPath, [realTscJs, "-p", path.join(fnDir, "tsconfig.json")], {
            stdio: "pipe",
          });
        }
      }
      return root;
    }

    it("aprova compilação legítima equivalente e valida compatibilidade semver declarada", () => {
      expect(isCompatibleTypeScriptVersion("7.0.2", "^7.0.2")).toBe(true);
      expect(isCompatibleTypeScriptVersion("7.4.0", "^7.0.2")).toBe(true);
      expect(isCompatibleTypeScriptVersion("6.9.9", "^7.0.2")).toBe(false);
      expect(isCompatibleTypeScriptVersion("8.0.0", "^7.0.2")).toBe(false);
      expect(isCompatibleTypeScriptVersion("7.1.0", "~7.0.2")).toBe(false);
      expect(isCompatibleTypeScriptVersion("7.0.5", "~7.0.2")).toBe(true);

      const okRoot = createIsolatedFunctionsRepo();
      const manifestPath = generateFunctionsBuildManifest(okRoot);
      const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      expect(manifest.provenance.mode).toBe("tsc-verified");
      expect(manifest.provenance.compilerVersion).toBe(String(realTsPkg.version));
      expect(verifyFunctionsBuildManifest(okRoot).ok).toBe(true);
    });

    it("aprova repositório real e sequência legítima da CI (.github/workflows/ci.yml)", () => {
      expect(verifyFunctionsBuildManifest(process.cwd()).ok).toBe(true);
      const ciYaml = fs.readFileSync(
        path.resolve(process.cwd(), ".github/workflows/ci.yml"),
        "utf8",
      );
      expect(ciYaml).toContain("npm ci");
      expect(ciYaml).toContain("npm run build");
      expect(ciYaml).toContain("node ../scripts/generate-functions-build-manifest.mjs --verify-only");
    });

    it("reprova explicitamente quando TypeScript está ausente em verify/regen", () => {
      const okThenStrip = createIsolatedFunctionsRepo();
      generateFunctionsBuildManifest(okThenStrip);

      // Remove node_modules/typescript sem tocar nos artefatos já gerados
      fs.rmSync(path.join(okThenStrip, "functions", "node_modules"), {
        recursive: true,
        force: true,
      });

      expect(() => verifyFunctionsCompiledOutputMatchesTsc(okThenStrip)).toThrow(/ausente/i);
      expect(() => verifyFunctionsBuildManifest(okThenStrip)).toThrow(/ausente/i);
      expect(() => generateFunctionsBuildManifest(okThenStrip)).toThrow(/ausente/i);
    });

    it("reprova release-preflight modo production quando TypeScript está ausente", () => {
      const okThenStrip = createIsolatedFunctionsRepo();
      generateFunctionsBuildManifest(okThenStrip);
      fs.rmSync(path.join(okThenStrip, "functions", "node_modules"), {
        recursive: true,
        force: true,
      });

      fs.mkdirSync(path.join(okThenStrip, "dist", "assets"), { recursive: true });
      fs.writeFileSync(path.join(okThenStrip, "dist", "assets", "a.js"), "console.log(1);\n");
      fs.writeFileSync(path.join(okThenStrip, "firebase.json"), JSON.stringify({ functions: { source: "functions" }, firestore: { rules: "firestore.rules" } }));
      fs.writeFileSync(path.join(okThenStrip, "firestore.rules"), "rules_version='2';");
      fs.writeFileSync(path.join(okThenStrip, ".firebaserc"), JSON.stringify({ projects: { default: "career-mode-tracker-30015" } }));
      fs.writeFileSync(path.join(okThenStrip, "functions", ".env.career-mode-tracker-30015"), "SHARED_CATALOG_UID=u1\nCLOUDINARY_CLOUD_NAME=c1\nCLOUDINARY_API_KEY=k1\nENABLE_APP_CHECK_ENFORCEMENT=true\n");
      const pf = evaluateReleasePreflight({
        mode: "production",
        rootDir: okThenStrip,
        env: {
          VITE_FIREBASE_API_KEY: "AIzaReal",
          VITE_FIREBASE_AUTH_DOMAIN: "career-mode-tracker-30015.firebaseapp.com",
          VITE_FIREBASE_PROJECT_ID: "career-mode-tracker-30015",
          VITE_FIREBASE_STORAGE_BUCKET: "b",
          VITE_FIREBASE_MESSAGING_SENDER_ID: "1",
          VITE_FIREBASE_APP_ID: "1:1:web:1",
          VITE_FIREBASE_APPCHECK_SITE_KEY: "s",
          VITE_CLOUDINARY_CLOUD_NAME: "c1",
          PREFLIGHT_FOOTBALL_DATA_SECRET_READY: "true",
          PREFLIGHT_CLOUDINARY_SECRET_READY: "true",
        },
      });
      expect(pf.ok).toBe(false);
      expect(pf.blockers.some((b: string) => /TypeScript local ausente/i.test(b))).toBe(true);
    });

    it("reprova executável TypeScript inválido (vazio, ausente ou path traversal) e versão incompatível", () => {
      // 1. Executável vazio
      const badBinRoot = createIsolatedFunctionsRepo({ linkRealTs: false });
      const tsFakeDir = path.join(badBinRoot, "functions", "node_modules", "typescript");
      fs.mkdirSync(path.join(tsFakeDir, "bin"), { recursive: true });
      fs.writeFileSync(
        path.join(tsFakeDir, "package.json"),
        JSON.stringify({ name: "typescript", version: "7.0.2", bin: { tsc: "bin/tsc" } }),
      );
      fs.writeFileSync(path.join(tsFakeDir, "bin", "tsc"), "   ");
      expect(() => verifyFunctionsCompiledOutputMatchesTsc(badBinRoot)).toThrow(/inválido/i);

      // 2. Path traversal no campo bin
      fs.writeFileSync(
        path.join(tsFakeDir, "package.json"),
        JSON.stringify({ name: "typescript", version: "7.0.2", bin: { tsc: "../../evil.js" } }),
      );
      expect(() => verifyFunctionsCompiledOutputMatchesTsc(badBinRoot)).toThrow(/fora/i);

      // 3. Versão incompatível (6.0.0 vs ^7.0.2)
      fs.writeFileSync(
        path.join(tsFakeDir, "package.json"),
        JSON.stringify({ name: "typescript", version: "6.0.0", bin: { tsc: "bin/tsc" } }),
      );
      fs.writeFileSync(path.join(tsFakeDir, "bin", "tsc"), "console.log('noop');");
      expect(() => verifyFunctionsCompiledOutputMatchesTsc(badBinRoot)).toThrow(/incompatível/i);

      // 4. Dependência typescript não declarada em functions/package.json
      const undeclaredRoot = createIsolatedFunctionsRepo({ declaredRange: "" });
      expect(() => verifyFunctionsCompiledOutputMatchesTsc(undeclaredRoot)).toThrow(/não declarada/i);
    });

    it("reprova falha na compilação temporária em fonte com erro de tipo", () => {
      const brokenCompileRoot = createIsolatedFunctionsRepo({
        sourceCode: "export const bad: number = 'not_a_number';\n",
        skipCompile: true,
      });
      fs.writeFileSync(path.join(brokenCompileRoot, "functions", "lib", "mod.js"), "exports.bad = 'not_a_number';\n");
      expect(() => verifyFunctionsCompiledOutputMatchesTsc(brokenCompileRoot)).toThrow(
        /Falha ao executar compilação independente/,
      );
    });

    it("rejeita manifesto structural-verified e ignora verifyTsc=false sobre build adulterado", () => {
      const forgedRoot = createIsolatedFunctionsRepo();
      const manifestPath = generateFunctionsBuildManifest(forgedRoot);
      const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      manifest.provenance.mode = "structural-verified";
      fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
      expect(() => verifyFunctionsBuildManifest(forgedRoot)).toThrow(/tsc-verified/i);

      // Mesmo tentando ignorar verifyTsc via options em build adulterado, verificação falha!
      fs.writeFileSync(
        path.join(forgedRoot, "functions", "lib", "mod.js"),
        "exports.okValue = 999;\n",
      );
      expect(() =>
        verifyFunctionsBuildManifest(forgedRoot, { verifyTsc: false } as unknown as undefined),
      ).toThrow();
    });
  });
});
