import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
  callableHandler: vi.fn(),
  currentUser: { uid: "uid_d49_tester" } as { uid: string } | null,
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
  collectMultiUserFairRoundRobin,
  isReceiptEligibleForRecovery,
  rotateUserRefsFromCursor,
  type MultiUserRoundRobinProgress,
  type UploadReceiptRecord,
} from "../../functions/src/cloudinaryUpload";
// @ts-expect-error ESM script module without .d.ts
import { generateFunctionsBuildManifest } from "../../scripts/generate-functions-build-manifest.mjs";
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

describe("Fase D49 — Remediação Final dos Achados D48", () => {
  describe("D48-N1 — Preflight production e manifesto fail-closed sem contorno por ausência de .js.map", () => {
    const realTsDir = path.resolve(process.cwd(), "functions", "node_modules", "typescript");
    let baseTplRoot: string | null = null;

    beforeAll(() => {
      const tpl = fs.mkdtempSync(path.join(os.tmpdir(), "cmt-d49-tpl-"));
      const fnDir = path.join(tpl, "functions");
      fs.mkdirSync(path.join(fnDir, "src"), { recursive: true });
      fs.mkdirSync(path.join(fnDir, "lib"), { recursive: true });
      fs.mkdirSync(path.join(fnDir, "node_modules"), { recursive: true });
      fs.mkdirSync(path.join(tpl, "dist", "assets"), { recursive: true });
      fs.symlinkSync(realTsDir, path.join(fnDir, "node_modules", "typescript"), "junction");

      fs.writeFileSync(
        path.join(tpl, "firebase.json"),
        JSON.stringify({ functions: { source: "functions" }, firestore: { rules: "firestore.rules" } }),
      );
      fs.writeFileSync(
        path.join(tpl, "firestore.rules"),
        "rules_version = '2'; service cloud.firestore { match /databases/{d}/documents { match /users/{u}/{r=**} { allow read, write: if request.auth.uid == u; } } }",
      );
      fs.writeFileSync(
        path.join(tpl, ".firebaserc"),
        JSON.stringify({ projects: { default: "career-mode-tracker-30015" } }),
      );
      fs.writeFileSync(
        path.join(tpl, "dist", "assets", "index-prod.js"),
        'console.log("clean prod");\n',
      );
      fs.writeFileSync(
        path.join(fnDir, ".env.career-mode-tracker-30015"),
        [
          "SHARED_CATALOG_UID=uid-prod",
          "CLOUDINARY_CLOUD_NAME=prod-cloud",
          "CLOUDINARY_API_KEY=prod-key",
          "ENABLE_APP_CHECK_ENFORCEMENT=true",
        ].join("\n"),
      );
      fs.writeFileSync(
        path.join(fnDir, "package.json"),
        JSON.stringify({ name: "functions", engines: { node: "22" }, devDependencies: { typescript: "^7.0.2" } }),
      );
      fs.writeFileSync(
        path.join(fnDir, "tsconfig.json"),
        JSON.stringify({ compilerOptions: { module: "commonjs", target: "ES2022", outDir: "lib", rootDir: "src", strict: true, sourceMap: true }, include: ["src"] }),
      );
      const mods = ["sharedClubCatalog", "footballDataCatalog", "deleteCareer", "cloudinaryUpload"];
      for (const m of mods) {
        fs.writeFileSync(path.join(fnDir, "src", `${m}.ts`), `export const ${m}Fn = (): number => 1;\n`);
      }
      const cbs = [
        "getSharedClubCatalog",
        "getFootballDataTeamsCatalog",
        "deleteCareerRecursive",
        "uploadBadgeImage",
        "confirmBadgePersistence",
        "cleanupFailedBadgeUpload",
        "reconcilePendingBadgeUploads",
        "reactivateExhaustedBadgeUploads",
      ];
      fs.writeFileSync(
        path.join(fnDir, "src", "index.ts"),
        [
          'declare const process: { env: Record<string, string | undefined> };',
          ...mods.map((m) => `import { ${m}Fn } from "./${m}";`),
          'const defineSecret = (_s: string) => _s;',
          'defineSecret("FOOTBALL_DATA_API_TOKEN"); defineSecret("CLOUDINARY_API_SECRET");',
          'const _marker = "firebase-functions/v1"; void _marker;',
          'const enforceAppCheckInProd = process.env.ENABLE_APP_CHECK_ENFORCEMENT === "true";',
          ...cbs.map(
            (c) =>
              `// .region("us-central1")\n// enforceAppCheck: enforceAppCheckInProd\nexport const ${c} = (_req: unknown, res: any) => { if (process.env.ENABLE_APP_CHECK_ENFORCEMENT === "true") { res.status(401).send({ error: { message: "Unauthenticated" } }); } else { res.status(200).send({}); } };`,
          ),
          "export const reconcileOrphanBadgeReceiptsScheduled = () => 1;",
          `void [${mods.map((m) => `${m}Fn`).join(", ")}];`,
        ].join("\n"),
      );

      const tsPkg = JSON.parse(fs.readFileSync(path.join(realTsDir, "package.json"), "utf8"));
      const tscJs = path.resolve(realTsDir, typeof tsPkg.bin === "string" ? tsPkg.bin : tsPkg.bin.tsc);
      execFileSync(process.execPath, [tscJs, "-p", path.join(fnDir, "tsconfig.json")], { stdio: "pipe" });
      generateFunctionsBuildManifest(tpl);
      baseTplRoot = tpl;
    });

    afterAll(() => {
      if (baseTplRoot && fs.existsSync(baseTplRoot)) {
        fs.rmSync(baseTplRoot, { recursive: true, force: true });
        baseTplRoot = null;
      }
    });

    const prodEnv = {
      VITE_FIREBASE_API_KEY: "AIzaRealProd",
      VITE_FIREBASE_AUTH_DOMAIN: "career-mode-tracker-30015.firebaseapp.com",
      VITE_FIREBASE_PROJECT_ID: "career-mode-tracker-30015",
      VITE_FIREBASE_STORAGE_BUCKET: "b",
      VITE_FIREBASE_MESSAGING_SENDER_ID: "1",
      VITE_FIREBASE_APP_ID: "1:1:web:1",
      VITE_FIREBASE_APPCHECK_SITE_KEY: "s",
      VITE_CLOUDINARY_CLOUD_NAME: "prod-cloud",
      PREFLIGHT_FOOTBALL_DATA_SECRET_READY: "true",
      PREFLIGHT_CLOUDINARY_SECRET_READY: "true",
    };

    function clonePreparedRepo(): string {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), "cmt-d49-repo-"));
      tempDirs.push(root);
      fs.cpSync(baseTplRoot!, root, {
        recursive: true,
        filter: (src) => !src.includes(`${path.sep}node_modules`),
      });
      fs.mkdirSync(path.join(root, "functions", "node_modules"), { recursive: true });
      fs.symlinkSync(realTsDir, path.join(root, "functions", "node_modules", "typescript"), "junction");
      return root;
    }

    it("aprova build legítimo com manifesto tsc-verified válido", () => {
      const root = clonePreparedRepo();
      const res = evaluateReleasePreflight({ mode: "production", rootDir: root, env: prodEnv });
      expect(res.ok).toBe(true);
      expect(res.blockers).toEqual([]);
    });

    it("reprova manifesto ausente e reprova contorno D48-N1 (manifesto + .js.map removidos + JS adulterado + tsc ausente)", () => {
      // 1. Apenas manifesto ausente (com .js.map presentes)
      const noManifest = clonePreparedRepo();
      fs.unlinkSync(path.join(noManifest, "functions", "lib", "build-manifest.json"));
      const r1 = evaluateReleasePreflight({ mode: "production", rootDir: noManifest, env: prodEnv });
      expect(r1.ok).toBe(false);
      expect(r1.blockers.some((b: string) => /build-manifest\.json/i.test(b))).toBe(true);

      // 2. Vetor adverso completo da D48: remove manifesto E todos .js.map, adultera corpo preservando exports e remove tsc
      const bypassRepo = clonePreparedRepo();
      const libDir = path.join(bypassRepo, "functions", "lib");
      fs.unlinkSync(path.join(libDir, "build-manifest.json"));
      for (const f of fs.readdirSync(libDir)) {
        if (f.endsWith(".map")) fs.unlinkSync(path.join(libDir, f));
        if (f.endsWith(".js")) {
          const p = path.join(libDir, f);
          let txt = fs.readFileSync(p, "utf8").replace(/\/\/# sourceMappingURL=.*\r?\n?/g, "");
          if (f === "cloudinaryUpload.js") {
            txt += "\nexports.extraBackdoor = true;\n";
          }
          fs.writeFileSync(p, txt);
        }
      }
      fs.rmSync(path.join(bypassRepo, "functions", "node_modules"), { recursive: true, force: true });

      const rBypass = evaluateReleasePreflight({ mode: "production", rootDir: bypassRepo, env: prodEnv });
      expect(rBypass.ok).toBe(false);
      expect(rBypass.blockers.some((b: string) => /build-manifest\.json/i.test(b))).toBe(true);
    });

    it("reprova sourcemaps ausentes (divergindo da compilação) e JS adulterado mantendo os mesmos exports", () => {
      // 1. Sourcemaps removidos sem atualizar manifesto -> reprova
      const noMaps = clonePreparedRepo();
      const libDir = path.join(noMaps, "functions", "lib");
      for (const f of fs.readdirSync(libDir)) {
        if (f.endsWith(".map")) fs.unlinkSync(path.join(libDir, f));
      }
      const rNoMaps = evaluateReleasePreflight({ mode: "production", rootDir: noMaps, env: prodEnv });
      expect(rNoMaps.ok).toBe(false);

      // 2. JS adulterado mantendo exatamente os mesmos exports
      const tampered = clonePreparedRepo();
      const cuJs = path.join(tampered, "functions", "lib", "cloudinaryUpload.js");
      fs.writeFileSync(
        cuJs,
        fs.readFileSync(cuJs, "utf8").replace("=> 1;", "=> 999;"),
      );
      const rTampered = evaluateReleasePreflight({
        mode: "production",
        rootDir: tampered,
        env: prodEnv,
        verifyTsc: false, // Parâmetro externo não desabilita verificação obrigatória
      } as unknown as Record<string, unknown>);
      expect(rTampered.ok).toBe(false);
    });

    it("reprova TypeScript ausente, proveniência incorreta e tsconfigSha256 divergente", () => {
      // 1. TypeScript ausente
      const noTs = clonePreparedRepo();
      fs.rmSync(path.join(noTs, "functions", "node_modules"), { recursive: true, force: true });
      const rNoTs = evaluateReleasePreflight({ mode: "production", rootDir: noTs, env: prodEnv });
      expect(rNoTs.ok).toBe(false);

      // 2. Proveniência structural-verified no manifesto
      const badProv = clonePreparedRepo();
      const mp = path.join(badProv, "functions", "lib", "build-manifest.json");
      const m = JSON.parse(fs.readFileSync(mp, "utf8"));
      m.provenance.mode = "structural-verified";
      fs.writeFileSync(mp, `${JSON.stringify(m, null, 2)}\n`);
      const rBadProv = evaluateReleasePreflight({ mode: "production", rootDir: badProv, env: prodEnv });
      expect(rBadProv.ok).toBe(false);
      expect(rBadProv.blockers.some((b: string) => /tsc-verified/i.test(b))).toBe(true);

      // 3. tsconfigSha256 divergente
      const badTsHash = clonePreparedRepo();
      const mp2 = path.join(badTsHash, "functions", "lib", "build-manifest.json");
      const m2 = JSON.parse(fs.readFileSync(mp2, "utf8"));
      m2.provenance.tsconfigSha256 = "f".repeat(64);
      fs.writeFileSync(mp2, `${JSON.stringify(m2, null, 2)}\n`);
      const rBadTsHash = evaluateReleasePreflight({ mode: "production", rootDir: badTsHash, env: prodEnv });
      expect(rBadTsHash.ok).toBe(false);
      expect(rBadTsHash.blockers.some((b: string) => /tsconfig\.json/i.test(b))).toBe(true);
    });
  });

  describe("D48-N2 & D48-N3 — Progresso durável intra-usuário em frotas 80/100+ usuários e resiliência", () => {
    type FakeUser = { id: string; path: string };
    type FakeDoc = { id: string; data: UploadReceiptRecord };

    function makeDoc(uid: string, docId: string, eligible: boolean, nowMs: number): FakeDoc {
      return {
        id: docId,
        data: {
          uid,
          publicId: `cmt/users/${uid}/badges/badge_${docId}`,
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

    it("resolve integralmente a sonda adversa D48 (80 usuários × 8 inelegíveis + 1 elegível em <=5 execuções)", async () => {
      const t0 = 1_785_000_000_000;
      const userIds = Array.from({ length: 80 }, (_, i) => `u_${String(i).padStart(3, "0")}`);
      const userRefs: FakeUser[] = userIds.map((id) => ({ id, path: `users/${id}` }));
      const docsByUser = new Map<string, FakeDoc[]>(
        userIds.map((uid) => [
          uid,
          [
            ...Array.from({ length: 8 }, (_, j) => makeDoc(uid, `d_${String(j).padStart(2, "0")}`, false, t0)),
            makeDoc(uid, "d_99", true, t0),
          ],
        ]),
      );

      let lastUserId: string | null = null;
      let userDocCursors: Record<string, string> = {};
      const cleaned = new Set<string>();
      const readsPerRun: number[] = [];

      for (let run = 0; run < 5; run += 1) {
        const batch: UploadReceiptRecord[] = [];
        const progressOut: MultiUserRoundRobinProgress = {
          lastVisitedUserId: lastUserId,
          userDocCursors: { ...userDocCursors },
          scannedDocs: 0,
        };
        const sum: {
          lastVisitedUserId: string | null;
          scannedDocs: number;
          nextUserDocCursors: Record<string, string>;
        } = await collectMultiUserFairRoundRobin<FakeUser, FakeDoc, UploadReceiptRecord>({
          userRefs,
          lastUserId,
          initialUserDocCursors: userDocCursors,
          limit: 25,
          maxScanBudget: 250,
          singleUserPageSize: 50,
          isMultiUser: true,
          fetchUserPage: async (u, cursor, pageLimit) => {
            const list = docsByUser.get(u.id) ?? [];
            const cursorId = typeof cursor === "string" ? cursor : cursor ? cursor.id : null;
            const filtered = cursorId ? list.filter((d) => d.id > cursorId) : list;
            return filtered.slice(0, pageLimit);
          },
          extractItemsFromDocs: (_u, docs) =>
            docs
              .filter((d) => isReceiptEligibleForRecovery(d.data, t0))
              .map((d) => ({ docId: d.id, item: d.data })),
          onEmitItem: (_u, item) => {
            batch.push(item);
          },
          shouldStop: () => batch.length >= 25,
          progressOut,
        });

        expect(sum.scannedDocs).toBeLessThanOrEqual(250);
        readsPerRun.push(sum.scannedDocs);
        for (const item of batch) {
          const key = `${item.uid}:${item.publicId}`;
          expect(cleaned.has(key)).toBe(false);
          cleaned.add(key);
          docsByUser.set(
            item.uid,
            (docsByUser.get(item.uid) ?? []).filter((d) => d.data.publicId !== item.publicId),
          );
        }
        lastUserId = sum.lastVisitedUserId;
        userDocCursors = sum.nextUserDocCursors;
      }

      expect(cleaned.size).toBe(80);
      // Varredura final sem orçamento reduzido exaure todos os usuários restantes e zera todos os userDocCursors
      const drain: {
        lastVisitedUserId: string | null;
        scannedDocs: number;
        nextUserDocCursors: Record<string, string>;
      } = await collectMultiUserFairRoundRobin<FakeUser, FakeDoc, UploadReceiptRecord>({
        userRefs,
        lastUserId,
        initialUserDocCursors: userDocCursors,
        limit: 25,
        maxScanBudget: 800,
        singleUserPageSize: 50,
        isMultiUser: true,
        fetchUserPage: async (u, cursor, pageLimit) => {
          const list = docsByUser.get(u.id) ?? [];
          const cursorId = typeof cursor === "string" ? cursor : cursor ? cursor.id : null;
          const filtered = cursorId ? list.filter((d) => d.id > cursorId) : list;
          return filtered.slice(0, pageLimit);
        },
        extractItemsFromDocs: (_u, docs) =>
          docs
            .filter((d) => isReceiptEligibleForRecovery(d.data, t0))
            .map((d) => ({ docId: d.id, item: d.data })),
        onEmitItem: () => {},
        shouldStop: () => false,
      });
      expect(Object.keys(drain.nextUserDocCursors)).toHaveLength(0);
    });

    it("escala para 100 usuários com adições dinâmicas, remoções, usuários vazios, docs deletados e páginas parciais", async () => {
      const t0 = 1_785_000_000_000;
      const userIds = Array.from({ length: 100 }, (_, i) => `f_${String(i).padStart(3, "0")}`);
      let userRefs: FakeUser[] = userIds.map((id) => ({ id, path: `users/${id}` }));
      const docsByUser = new Map<string, FakeDoc[]>();
      for (let i = 0; i < userIds.length; i += 1) {
        const uid = userIds[i];
        if (i % 10 === 0) {
          // 10 usuários vazios
          docsByUser.set(uid, []);
        } else {
          docsByUser.set(uid, [
            ...Array.from({ length: 8 }, (_, j) => makeDoc(uid, `d_${String(j).padStart(2, "0")}`, false, t0)),
            makeDoc(uid, "d_99", true, t0),
          ]);
        }
      }

      let lastUserId: string | null = null;
      let userDocCursors: Record<string, string> = {};
      const expectedTotal = 90 + 2; // +2 dinâmicos inseridos na execução 2
      const cleaned = new Set<string>();
      const failedReads = new Set<string>();

      for (let run = 0; run < 8; run += 1) {
        if (run === 1) {
          // Exclui o exato documento cursor d_04 de alguns usuários e remove usuário f_001
          for (const targetUid of ["f_002", "f_003", "f_012"]) {
            docsByUser.set(
              targetUid,
              (docsByUser.get(targetUid) ?? []).filter((d) => d.id !== "d_04"),
            );
          }
          userRefs = userRefs.filter((r) => r.id !== "f_001");
          docsByUser.delete("f_001");
          // Adiciona 2 novos usuários dinamicamente
          for (const dynUid of ["f_new_1", "f_new_2"]) {
            userRefs.push({ id: dynUid, path: `users/${dynUid}` });
            docsByUser.set(dynUid, [makeDoc(dynUid, "d_00", true, t0)]);
          }
        }

        const batch: UploadReceiptRecord[] = [];
        const sum: {
          lastVisitedUserId: string | null;
          scannedDocs: number;
          nextUserDocCursors: Record<string, string>;
        } = await collectMultiUserFairRoundRobin<FakeUser, FakeDoc, UploadReceiptRecord>({
          userRefs,
          lastUserId,
          initialUserDocCursors: userDocCursors,
          limit: 25,
          maxScanBudget: 250,
          singleUserPageSize: 50,
          isMultiUser: true,
          fetchUserPage: async (u, cursor, pageLimit) => {
            // Falha isolada única em f_005 na run 0 (deve recuperar em execução posterior!)
            if (run === 0 && u.id === "f_005") {
              failedReads.add(u.id);
              throw new Error("Simulated transient user read error");
            }
            const list = docsByUser.get(u.id) ?? [];
            const cursorId = typeof cursor === "string" ? cursor : cursor ? cursor.id : null;
            const filtered = cursorId ? list.filter((d) => d.id > cursorId) : list;
            return filtered.slice(0, pageLimit);
          },
          extractItemsFromDocs: (_u, docs) =>
            docs
              .filter((d) => isReceiptEligibleForRecovery(d.data, t0))
              .map((d) => ({ docId: d.id, item: d.data })),
          onEmitItem: (_u, item) => {
            batch.push(item);
          },
          shouldStop: () => batch.length >= 25,
        });

        expect(sum.scannedDocs).toBeLessThanOrEqual(250);
        for (const item of batch) {
          const k = `${item.uid}:${item.publicId}`;
          expect(cleaned.has(k)).toBe(false);
          cleaned.add(k);
          docsByUser.set(
            item.uid,
            (docsByUser.get(item.uid) ?? []).filter((d) => d.data.publicId !== item.publicId),
          );
        }
        lastUserId = sum.lastVisitedUserId;
        userDocCursors = sum.nextUserDocCursors;
        if (cleaned.size >= expectedTotal - 1) break;
      }

      // Todos os 89 elegíveis restantes originais + 2 dinâmicos = 91 foram limpos (f_001 foi removido)
      expect(failedReads.has("f_005")).toBe(true);
      expect(cleaned.size).toBe(91);
      expect([...cleaned].some((k) => k.startsWith("f_005:"))).toBe(true);
      expect([...cleaned].some((k) => k.startsWith("f_new_1:"))).toBe(true);
      expect([...cleaned].some((k) => k.startsWith("f_new_2:"))).toBe(true);
    });

    it("preserva cursor exato quando página possui múltiplos itens elegíveis parcialmente emitidos", async () => {
      const t0 = 1_785_000_000_000;
      const userRefs: FakeUser[] = [
        { id: "u1", path: "users/u1" },
        { id: "u2", path: "users/u2" },
      ];
      // u1 tem 1 inelegível + 4 elegíveis em sequência na mesma página; limit=2 encerra no 1º round após emitir 1 de u1 e 1 de u2
      const docsByUser = new Map<string, FakeDoc[]>([
        [
          "u1",
          [
            makeDoc("u1", "d_01", false, t0),
            makeDoc("u1", "d_02", true, t0),
            makeDoc("u1", "d_03", true, t0),
            makeDoc("u1", "d_04", true, t0),
            makeDoc("u1", "d_05", true, t0),
          ],
        ],
        ["u2", [makeDoc("u2", "d_01", true, t0)]],
      ]);

      let lastUserId: string | null = null;
      let userDocCursors: Record<string, string> = {};
      const emittedAll: string[] = [];

      for (let run = 0; run < 3; run += 1) {
        const batch: UploadReceiptRecord[] = [];
        const sum: {
          lastVisitedUserId: string | null;
          scannedDocs: number;
          nextUserDocCursors: Record<string, string>;
        } = await collectMultiUserFairRoundRobin<FakeUser, FakeDoc, UploadReceiptRecord>({
          userRefs,
          lastUserId,
          initialUserDocCursors: userDocCursors,
          limit: 2,
          maxScanBudget: 50,
          singleUserPageSize: 10,
          isMultiUser: true,
          fetchUserPage: async (u, cursor, pageLimit) => {
            const list = docsByUser.get(u.id) ?? [];
            const cursorId = typeof cursor === "string" ? cursor : cursor ? cursor.id : null;
            const filtered = cursorId ? list.filter((d) => d.id > cursorId) : list;
            return filtered.slice(0, pageLimit);
          },
          extractItemsFromDocs: (_u, docs) =>
            docs
              .filter((d) => isReceiptEligibleForRecovery(d.data, t0))
              .map((d) => ({ docId: d.id, item: d.data })),
          onEmitItem: (_u, item) => {
            batch.push(item);
          },
          shouldStop: () => batch.length >= 2,
        });

        for (const it of batch) {
          emittedAll.push(`${it.uid}:${it.publicId}`);
          docsByUser.set(
            it.uid,
            (docsByUser.get(it.uid) ?? []).filter((d) => d.data.publicId !== it.publicId),
          );
        }
        lastUserId = sum.lastVisitedUserId;
        userDocCursors = sum.nextUserDocCursors;
      }

      // Garante zero omissão e zero duplicação em 3 execuções curtas
      expect(emittedAll).toHaveLength(5);
      expect(new Set(emittedAll).size).toBe(5);
      expect(rotateUserRefsFromCursor(userRefs, lastUserId)).toHaveLength(2);
    });

    it("mantém progressOut consistente após interrupção parcial no meio do round-robin e conclui na execução seguinte", async () => {
      const t0 = 1_785_000_000_000;
      const userRefs: FakeUser[] = [
        { id: "u1", path: "users/u1" },
        { id: "u2", path: "users/u2" },
        { id: "u3", path: "users/u3" },
      ];
      const docsByUser = new Map<string, FakeDoc[]>([
        ["u1", [makeDoc("u1", "d_01", true, t0), makeDoc("u1", "d_02", true, t0)]],
        ["u2", [makeDoc("u2", "d_01", true, t0), makeDoc("u2", "d_02", true, t0)]],
        ["u3", [makeDoc("u3", "d_01", true, t0)]],
      ]);

      const emitted = new Set<string>();
      const progressOut: MultiUserRoundRobinProgress = {
        lastVisitedUserId: null,
        userDocCursors: {},
        scannedDocs: 0,
      };

      await expect(
        collectMultiUserFairRoundRobin<FakeUser, FakeDoc, UploadReceiptRecord>({
          userRefs,
          lastUserId: null,
          initialUserDocCursors: {},
          limit: 10,
          maxScanBudget: 50,
          singleUserPageSize: 10,
          isMultiUser: true,
          fetchUserPage: async (u, cursor, pageLimit) => {
            const list = docsByUser.get(u.id) ?? [];
            const cursorId = typeof cursor === "string" ? cursor : cursor ? cursor.id : null;
            const filtered = cursorId ? list.filter((d) => d.id > cursorId) : list;
            return filtered.slice(0, pageLimit);
          },
          extractItemsFromDocs: (_u, docs) =>
            docs
              .filter((d) => isReceiptEligibleForRecovery(d.data, t0))
              .map((d) => ({ docId: d.id, item: d.data })),
          onEmitItem: (_u, item) => {
            if (item.uid === "u2") {
              throw new Error("Simulated mid-batch interruption");
            }
            emitted.add(`${item.uid}:${item.publicId}`);
            docsByUser.set(
              item.uid,
              (docsByUser.get(item.uid) ?? []).filter((d) => d.data.publicId !== item.publicId),
            );
          },
          shouldStop: () => false,
          progressOut,
        }),
      ).rejects.toThrow("Simulated mid-batch interruption");

      // u1 já havia emitido d_01; u2 interrompeu antes de concluir -> retomada a partir de progressOut não pula u2/d_01
      const resumed = await collectMultiUserFairRoundRobin<FakeUser, FakeDoc, UploadReceiptRecord>({
        userRefs,
        lastUserId: progressOut.lastVisitedUserId,
        initialUserDocCursors: progressOut.userDocCursors,
        limit: 10,
        maxScanBudget: 50,
        singleUserPageSize: 10,
        isMultiUser: true,
        fetchUserPage: async (u, cursor, pageLimit) => {
          const list = docsByUser.get(u.id) ?? [];
          const cursorId = typeof cursor === "string" ? cursor : cursor ? cursor.id : null;
          const filtered = cursorId ? list.filter((d) => d.id > cursorId) : list;
          return filtered.slice(0, pageLimit);
        },
        extractItemsFromDocs: (_u, docs) =>
          docs
            .filter((d) => isReceiptEligibleForRecovery(d.data, t0))
            .map((d) => ({ docId: d.id, item: d.data })),
        onEmitItem: (_u, item) => {
          emitted.add(`${item.uid}:${item.publicId}`);
        },
        shouldStop: () => false,
      });

      expect(resumed.scannedDocs).toBeGreaterThan(0);
      expect(emitted.size).toBe(5);
      expect([...emitted]).toEqual(
        expect.arrayContaining([
          "u1:cmt/users/u1/badges/badge_d_01",
          "u1:cmt/users/u1/badges/badge_d_02",
          "u2:cmt/users/u2/badges/badge_d_01",
          "u2:cmt/users/u2/badges/badge_d_02",
          "u3:cmt/users/u3/badges/badge_d_01",
        ]),
      );
    });
  });
});
