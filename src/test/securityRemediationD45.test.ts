import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";

const functionsRequire = createRequire(path.resolve(process.cwd(), "functions/package.json"));
const functionsV1 = functionsRequire("firebase-functions/v1") as {
  https: {
    HttpsError: new (
      code: string,
      message: string,
      details?: unknown,
    ) => Error & { code: string; details?: unknown };
  };
};

const hoisted = vi.hoisted(() => ({
  callableHandler: vi.fn(),
  currentUser: {
    uid: "uid_d45_tester",
    getIdToken: async () => "test-id-token",
  } as { uid: string; getIdToken?: () => Promise<string> } | null,
}));

vi.mock("../common/services/VercelApiClient", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../common/services/VercelApiClient")>();
  return {
    ...actual,
    invokeVercelApi: (route: string, payload: unknown) => {
      const name =
        route === "/api/upload-badge-image"
          ? "uploadBadgeImage"
          : route === "/api/confirm-badge-persistence"
            ? "confirmBadgePersistence"
            : route === "/api/cleanup-failed-badge-upload"
              ? "cleanupFailedBadgeUpload"
              : route;
      return hoisted.callableHandler(name, payload).then((res: unknown) =>
        res && typeof res === "object" && "data" in res
          ? (res as { data: unknown }).data
          : res,
      );
    },
  };
});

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
  getFirebaseAppCheckToken: async () => null,
}));

import {
  CLOUDINARY_MAX_RECOVERY_ATTEMPTS,
  CLOUDINARY_MAX_RECOVERY_REACTIVATIONS,
  CLOUDINARY_PERSISTING_LOCK_TTL_MS,
  CLOUDINARY_REACTIVATION_COOLDOWN_MS,
  CLOUDINARY_RATE_LIMIT_LOCK_TTL_MS,
  computeRecoveryBackoffMs,
  handleReactivateExhaustedBadgeReceiptsRequest,
  handleReconcilePendingBadgeUploadsRequest,
  handleUploadBadgeImageRequest,
  isReceiptEligibleForRecovery,
  type ReactivateExhaustedBadgeReceiptsResult,
  type UploadReceiptRecord,
  type UploadReceiptStore,
} from "../../functions/src/cloudinaryUpload";
import {
  CloudinaryService,
  PersistenceLeaseLostError,
} from "../common/services/CloudinaryService";
// @ts-expect-error ESM script module without .d.ts
import { generateFunctionsBuildManifest, verifyFunctionsBuildManifest } from "../../scripts/generate-functions-build-manifest.mjs";
// @ts-expect-error ESM script module without .d.ts
import { evaluateReleasePreflight, isSecretOrPrivilegedKey } from "../../scripts/release-preflight.mjs";

const SAMPLE_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

function createD45MemoryReceiptStore(): UploadReceiptStore & {
  records: Map<string, UploadReceiptRecord>;
} {
  const records = new Map<string, UploadReceiptRecord>();

  return {
    records,
    reserveUpload: async (rec) => {
      records.set(`${rec.uid}:${rec.publicId}`, { ...rec });
    },
    completeUpload: async ({ uid, publicId, secureUrl, nowMs }) => {
      const k = `${uid}:${publicId}`;
      const cur = records.get(k);
      if (!cur) throw new Error("missing");
      records.set(k, { ...cur, state: "pending_persistence", secureUrl, updatedAtMs: nowMs });
    },
    markUploadFailed: async ({ uid, publicId, nowMs }) => {
      const k = `${uid}:${publicId}`;
      const cur = records.get(k);
      if (cur) records.set(k, { ...cur, state: "upload_failed", updatedAtMs: nowMs });
    },
    markCompensationPending: async ({ uid, publicId, secureUrl, purpose, careerId, nowMs }) => {
      const k = `${uid}:${publicId}`;
      const cur = records.get(k);
      records.set(k, {
        ...(cur ?? {
          uid,
          publicId,
          purpose,
          careerId,
          createdAtMs: nowMs,
          expiresAtMs: nowMs + 86_400_000,
        }),
        secureUrl: secureUrl || cur?.secureUrl || "",
        state: "compensation_pending",
        updatedAtMs: nowMs,
      });
    },
    markCompensated: async ({
      uid,
      publicId,
      nowMs,
      resultState,
      lastRecoveryErrorCode,
      nextRecoveryAtMs,
      lastCompensationOutcome,
      incrementRecoveryAttempt,
    }) => {
      const k = `${uid}:${publicId}`;
      const cur = records.get(k);
      if (!cur) return;
      const prev = typeof cur.recoveryAttempts === "number" ? cur.recoveryAttempts : 0;
      const next = incrementRecoveryAttempt ? prev + 1 : prev;
      const exhausted = resultState === "cleanup_failed" && next >= CLOUDINARY_MAX_RECOVERY_ATTEMPTS;
      records.set(k, {
        ...cur,
        state: exhausted ? "cleanup_exhausted" : resultState,
        recoveryAttempts: next,
        nextRecoveryAtMs: exhausted ? null : (nextRecoveryAtMs ?? null),
        cleanupExhaustedAtMs: exhausted ? nowMs : null,
        lastRecoveryErrorCode: lastRecoveryErrorCode ?? null,
        lastCompensationOutcome: lastCompensationOutcome ?? null,
        updatedAtMs: nowMs,
      });
    },
    listRecoverableReceipts: async ({ uid, nowMs, limit = 25 }) => {
      const out: UploadReceiptRecord[] = [];
      for (const cur of records.values()) {
        if (uid && cur.uid !== uid) continue;
        if (isReceiptEligibleForRecovery(cur, nowMs)) {
          out.push(cur);
          if (out.length >= limit) break;
        }
      }
      return out;
    },
    reactivateExhaustedReceipts: async ({
      uid,
      nowMs,
      limit = 25,
      cooldownMs = CLOUDINARY_REACTIVATION_COOLDOWN_MS,
      maxReactivations = CLOUDINARY_MAX_RECOVERY_REACTIVATIONS,
    }): Promise<ReactivateExhaustedBadgeReceiptsResult> => {
      const res: ReactivateExhaustedBadgeReceiptsResult = {
        scanned: 0,
        reactivated: 0,
        skippedCooldown: 0,
        skippedMaxReactivations: 0,
      };
      for (const [k, cur] of records.entries()) {
        if (res.reactivated >= limit) break;
        if (uid && cur.uid !== uid) continue;
        const attempts = cur.recoveryAttempts ?? 0;
        const isDead =
          cur.state === "cleanup_exhausted" ||
          (cur.state === "cleanup_failed" && attempts >= CLOUDINARY_MAX_RECOVERY_ATTEMPTS);
        if (!isDead) continue;
        res.scanned += 1;
        const reactCount = cur.reactivationCount ?? 0;
        if (reactCount >= maxReactivations) {
          res.skippedMaxReactivations += 1;
          continue;
        }
        const exhaustedSince = cur.cleanupExhaustedAtMs ?? cur.updatedAtMs ?? 0;
        if (nowMs - exhaustedSince < cooldownMs) {
          res.skippedCooldown += 1;
          continue;
        }
        records.set(k, {
          ...cur,
          state: "compensation_pending",
          recoveryAttempts: 0,
          nextRecoveryAtMs: nowMs,
          cleanupExhaustedAtMs: null,
          reactivationCount: reactCount + 1,
          lastReactivatedAtMs: nowMs,
          lastRecoveryErrorCode: "reactivated",
          updatedAtMs: nowMs,
        });
        res.reactivated += 1;
      }
      return res;
    },
    createPending: async (rec) => {
      records.set(`${rec.uid}:${rec.publicId}`, { ...rec });
    },
    beginPersistence: async ({ uid, publicId, nowMs, persistenceToken }) => {
      const k = `${uid}:${publicId}`;
      const cur = records.get(k);
      if (!cur) throw new functionsV1.https.HttpsError("failed-precondition", "missing");
      records.set(k, {
        ...cur,
        state: "persisting",
        persistenceToken,
        persistingStartedAtMs: nowMs,
        persistingLeaseExpiresAtMs: nowMs + CLOUDINARY_PERSISTING_LOCK_TTL_MS,
      });
    },
    commitPersistence: async ({ uid, publicId, nowMs, persistenceToken }) => {
      const k = `${uid}:${publicId}`;
      const cur = records.get(k);
      if (!cur || cur.persistenceToken !== persistenceToken) {
        throw new functionsV1.https.HttpsError("failed-precondition", "bad");
      }
      records.set(k, { ...cur, state: "confirmed", updatedAtMs: nowMs });
    },
    acquireCleanup: async ({ uid, publicId, nowMs, cleanLeaseId }) => {
      const k = `${uid}:${publicId}`;
      const cur = records.get(k);
      if (!cur) throw new functionsV1.https.HttpsError("failed-precondition", "missing");
      if (cur.state === "cleaned") return { outcome: "already_cleaned" as const };
      if (cur.state === "confirmed" || cur.state === "cleanup_exhausted") {
        throw new functionsV1.https.HttpsError("failed-precondition", "locked");
      }
      if (
        cur.state === "cleaning_in_progress" &&
        nowMs - (cur.cleaningStartedAtMs ?? 0) < CLOUDINARY_RATE_LIMIT_LOCK_TTL_MS
      ) {
        throw new functionsV1.https.HttpsError("aborted", "concurrent");
      }
      const next: UploadReceiptRecord = {
        ...cur,
        state: "cleaning_in_progress",
        cleaningLeaseId: cleanLeaseId,
        cleaningStartedAtMs: nowMs,
        updatedAtMs: nowMs,
      };
      records.set(k, next);
      return { outcome: "acquired" as const, receipt: next };
    },
    confirmCleanupStillLocked: async ({ uid, publicId, cleanLeaseId }) => {
      const cur = records.get(`${uid}:${publicId}`);
      return Boolean(
        cur && cur.state === "cleaning_in_progress" && cur.cleaningLeaseId === cleanLeaseId,
      );
    },
    markReferenced: async ({ uid, publicId, cleanLeaseId, nowMs }) => {
      const k = `${uid}:${publicId}`;
      const cur = records.get(k);
      if (cur && cur.cleaningLeaseId === cleanLeaseId) {
        records.set(k, {
          ...cur,
          state: "confirmed",
          cleaningLeaseId: null,
          cleaningStartedAtMs: null,
          updatedAtMs: nowMs,
        });
      }
    },
    finishCleanup: async ({
      uid,
      publicId,
      cleanLeaseId,
      nowMs,
      resultState,
      lastRecoveryErrorCode,
      lastCompensationOutcome,
    }) => {
      const k = `${uid}:${publicId}`;
      const cur = records.get(k);
      if (!cur || cur.cleaningLeaseId !== cleanLeaseId) return;
      const prev = cur.recoveryAttempts ?? 0;
      const next = resultState === "cleanup_failed" ? prev + 1 : prev;
      const exhausted =
        resultState === "cleanup_failed" && next >= CLOUDINARY_MAX_RECOVERY_ATTEMPTS;
      records.set(k, {
        ...cur,
        state: exhausted ? "cleanup_exhausted" : resultState,
        cleaningLeaseId: null,
        cleaningStartedAtMs: null,
        recoveryAttempts: next,
        nextRecoveryAtMs:
          resultState === "cleanup_failed" && !exhausted
            ? nowMs + computeRecoveryBackoffMs(next)
            : null,
        cleanupExhaustedAtMs: exhausted ? nowMs : null,
        lastRecoveryErrorCode:
          resultState === "cleanup_failed" ? (lastRecoveryErrorCode ?? "err") : null,
        lastCompensationOutcome: lastCompensationOutcome ?? null,
        updatedAtMs: nowMs,
      });
    },
  };
}

const tempDirs: string[] = [];

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  hoisted.currentUser = { uid: "uid_d45_tester" };
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Fase D45 — Remediação dos Achados D44-N1 a D44-N5", () => {
  describe("D44-N1 — Dead-letter explícito, reativação controlada e resiliência em lote", () => {
    it("transiciona para cleanup_exhausted na 5ª falha, aplica cooldown e teto de reativações e isola falhas individuais no lote", async () => {
      const store = createD45MemoryReceiptStore();
      const uid = "uid_dlq";
      const t0 = 1_700_000_000_000;
      const pidDead = `cmt/users/${uid}/badges/badge_dlq1`;
      const pidGood = `cmt/users/${uid}/badges/badge_good1`;
      const pidRef = `cmt/users/${uid}/badges/badge_ref1`;

      await store.createPending({
        uid,
        publicId: pidDead,
        secureUrl: "",
        purpose: "clubBadge",
        careerId: null,
        state: "compensation_pending",
        createdAtMs: t0 - 10_000,
        updatedAtMs: t0 - 10_000,
        expiresAtMs: t0 + 86_400_000,
      });
      await store.createPending({
        uid,
        publicId: pidGood,
        secureUrl: "",
        purpose: "clubBadge",
        careerId: null,
        state: "compensation_pending",
        createdAtMs: t0 - 10_000,
        updatedAtMs: t0 - 10_000,
        expiresAtMs: t0 + 86_400_000,
      });
      await store.createPending({
        uid,
        publicId: pidRef,
        secureUrl: "",
        purpose: "clubBadge",
        careerId: null,
        state: "compensation_pending",
        createdAtMs: t0 - 10_000,
        updatedAtMs: t0 - 10_000,
        expiresAtMs: t0 + 86_400_000,
      });

      // Na 1ª execução: pidDead falha (HTTP 502), pidGood limpa, pidRef promove por referência — falha não interrompe demais
      let cursor = t0;
      const batch1 = await handleReconcilePendingBadgeUploadsRequest({
        mode: "user",
        auth: { uid },
        cloudName: "demo-cloud",
        apiKey: "k",
        apiSecret: "s",
        receiptStore: store,
        rateLimiter: { acquire: async () => "rl", release: async () => undefined },
        isBadgeStillReferenced: async (_u, pid) => pid === pidRef,
        now: () => cursor,
        fetcher: async (_url, init) => {
          const pid = String((init?.body as FormData).get("public_id"));
          if (pid === pidDead) {
            return { ok: false, status: 502, json: async () => ({ error: "bad gw" }) };
          }
          return { ok: true, status: 200, json: async () => ({ result: "ok" }) };
        },
      });
      expect(batch1).toEqual({
        scanned: 3,
        cleaned: 1,
        notFound: 0,
        referencedPromoted: 1,
        failed: 1,
        deferred: 0,
      });

      // Mais 4 falhas levando pidDead a cleanup_exhausted na 5ª
      for (let i = 2; i <= CLOUDINARY_MAX_RECOVERY_ATTEMPTS; i += 1) {
        const rec = store.records.get(`${uid}:${pidDead}`)!;
        cursor = (rec.nextRecoveryAtMs ?? cursor) + 10;
        await handleReconcilePendingBadgeUploadsRequest({
          mode: "scheduled",
          cloudName: "demo-cloud",
          apiKey: "k",
          apiSecret: "s",
          receiptStore: store,
          isBadgeStillReferenced: async () => false,
          now: () => cursor,
          fetcher: async () => ({ ok: false, status: 502, json: async () => ({}) }),
        });
      }
      const exhaustedRec = store.records.get(`${uid}:${pidDead}`)!;
      expect(exhaustedRec.state).toBe("cleanup_exhausted");
      expect(exhaustedRec.recoveryAttempts).toBe(CLOUDINARY_MAX_RECOVERY_ATTEMPTS);
      expect(isReceiptEligibleForRecovery(exhaustedRec, cursor + 999_999)).toBe(false);

      // Reativação antes do cooldown de 30min é bloqueada com skippedCooldown
      const earlyReact = await handleReactivateExhaustedBadgeReceiptsRequest({
        mode: "user",
        auth: { uid },
        receiptStore: store,
        rateLimiter: { acquire: async () => "rl", release: async () => undefined },
        now: () => cursor + 60_000,
      });
      expect(earlyReact.reactivated).toBe(0);
      expect(earlyReact.skippedCooldown).toBe(1);

      // Reativação 1 e 2 respeitam cooldown, limpam em 2ª execução e teto de 2 bloqueia 3ª reativação (sem loop infinito)
      for (let react = 1; react <= CLOUDINARY_MAX_RECOVERY_REACTIVATIONS; react += 1) {
        cursor += CLOUDINARY_REACTIVATION_COOLDOWN_MS + 1_000;
        const okReact = await handleReactivateExhaustedBadgeReceiptsRequest({
          mode: "user",
          auth: { uid },
          receiptStore: store,
          rateLimiter: { acquire: async () => "rl", release: async () => undefined },
          now: () => cursor,
        });
        expect(okReact.reactivated).toBe(1);
        expect(store.records.get(`${uid}:${pidDead}`)?.reactivationCount).toBe(react);

        for (let a = 1; a <= CLOUDINARY_MAX_RECOVERY_ATTEMPTS; a += 1) {
          cursor = (store.records.get(`${uid}:${pidDead}`)?.nextRecoveryAtMs ?? cursor) + 5;
          await handleReconcilePendingBadgeUploadsRequest({
            mode: "scheduled",
            cloudName: "demo-cloud",
            apiKey: "k",
            apiSecret: "s",
            receiptStore: store,
            isBadgeStillReferenced: async () => false,
            now: () => cursor,
            fetcher: async () => ({ ok: false, status: 503, json: async () => ({}) }),
          });
        }
      }

      // 3ª tentativa de reativação após atingir CLOUDINARY_MAX_RECOVERY_REACTIVATIONS (2) -> negada permanentemente!
      const cappedReact = await handleReactivateExhaustedBadgeReceiptsRequest({
        mode: "user",
        auth: { uid },
        receiptStore: store,
        rateLimiter: { acquire: async () => "rl", release: async () => undefined },
        now: () => cursor + CLOUDINARY_REACTIVATION_COOLDOWN_MS * 10,
      });
      expect(cappedReact.reactivated).toBe(0);
      expect(cappedReact.skippedMaxReactivations).toBe(1);

      // Payload arbitrário em mode: "user" é rejeitado
      await expect(
        handleReactivateExhaustedBadgeReceiptsRequest({
          mode: "user",
          auth: { uid },
          data: { uid: "other" },
          receiptStore: store,
        }),
      ).rejects.toMatchObject({ code: "invalid-argument" });
    });
  });

  describe("D44-N2 — Corridas de cancelamento no begin em voo e retenção de token em erro transitório de commit", () => {
    function getTestUrl(id: string) {
      const cloudName =
        (import.meta as { env?: Record<string, string | undefined> }).env
          ?.VITE_CLOUDINARY_CLOUD_NAME?.trim() || "demo-cloud";
      return {
        publicId: `cmt/users/uid_d45_tester/badges/badge_${id}`,
        url: `https://res.cloudinary.com/${cloudName}/image/upload/v1/cmt/users/uid_d45_tester/badges/badge_${id}.png`,
      };
    }

    it("aborto antes da resposta tardia de begin rejeita com PersistenceLeaseLostError e não inicia timer de heartbeat", async () => {
      vi.useFakeTimers();
      const { publicId, url } = getTestUrl("latebegin");
      let resolveBegin!: (val: unknown) => void;
      let renewCalls = 0;

      hoisted.callableHandler.mockImplementation((name: string, payload: { phase?: string }) => {
        if (name === "uploadBadgeImage") {
          return Promise.resolve({ data: { secureUrl: url, publicId, format: "png", bytes: 90 } });
        }
        if (name === "confirmBadgePersistence" && payload.phase === "begin") {
          return new Promise((resolve) => {
            resolveBegin = resolve;
          });
        }
        if (name === "confirmBadgePersistence" && payload.phase === "renew") {
          renewCalls += 1;
          return Promise.resolve({ data: { ok: true } });
        }
        return Promise.resolve({ data: {} });
      });

      const file = new File([Uint8Array.from(atob(SAMPLE_PNG_BASE64), (c) => c.charCodeAt(0))], "a.png", {
        type: "image/png",
      });
      const uploadedUrl = await CloudinaryService.uploadImage(file, { purpose: "clubBadge" });

      const beginPromise = CloudinaryService.beginBadgePersistenceByUrl(uploadedUrl);
      // Cancela enquanto begin ainda está em voo
      CloudinaryService.stopBadgePersistenceHeartbeat(uploadedUrl);
      resolveBegin({ data: { ok: true, persistenceToken: "tok-late-1" } });

      await expect(beginPromise).rejects.toBeInstanceOf(PersistenceLeaseLostError);
      await vi.advanceTimersByTimeAsync(80_000);
      expect(renewCalls).toBe(0);
    });

    it("erro transitório de commit retém persistenceToken para retry ou compensação com cleanupFailedUploadByUrl", async () => {
      const { publicId, url } = getTestUrl("transient");
      let commitAttempt = 0;
      const cleanupPayloads: Array<{ publicId: string; persistenceToken?: string }> = [];

      hoisted.callableHandler.mockImplementation((name: string, payload: Record<string, unknown>) => {
        if (name === "uploadBadgeImage") {
          return Promise.resolve({ data: { secureUrl: url, publicId, format: "png", bytes: 90 } });
        }
        if (name === "confirmBadgePersistence" && payload.phase === "begin") {
          return Promise.resolve({ data: { ok: true, persistenceToken: "tok-retain-77" } });
        }
        if (name === "confirmBadgePersistence" && payload.phase === "commit") {
          commitAttempt += 1;
          if (commitAttempt === 1) {
            return Promise.reject(
              Object.assign(new Error("unavailable"), { code: "functions/unavailable" }),
            );
          }
          if (commitAttempt === 2) {
            return Promise.reject(
              Object.assign(new Error("unavailable again"), { code: "functions/unavailable" }),
            );
          }
          return Promise.resolve({ data: { ok: true, publicId } });
        }
        if (name === "cleanupFailedBadgeUpload") {
          cleanupPayloads.push(payload as { publicId: string; persistenceToken?: string });
          return Promise.reject(new Error("cleanup temporary net err"));
        }
        return Promise.resolve({ data: {} });
      });

      const file = new File([Uint8Array.from(atob(SAMPLE_PNG_BASE64), (c) => c.charCodeAt(0))], "a.png", {
        type: "image/png",
      });
      const u1 = await CloudinaryService.uploadImage(file, { purpose: "clubBadge" });
      await CloudinaryService.beginBadgePersistenceByUrl(u1);

      // 1º commit falha transitoriamente -> retém token! cleanupFailedUploadByUrl envia persistenceToken (mesmo se cleanup falhar)
      await expect(CloudinaryService.commitBadgePersistenceByUrl(u1)).rejects.toThrow("unavailable");
      await CloudinaryService.cleanupFailedUploadByUrl(u1);
      expect(cleanupPayloads).toHaveLength(1);
      expect(cleanupPayloads[0]).toMatchObject({
        publicId,
        imageUrl: u1,
        persistenceToken: "tok-retain-77",
      });

      // Cenário de retry bem-sucedido após erro transitório
      const u2 = await CloudinaryService.uploadImage(file, { purpose: "clubBadge" });
      await CloudinaryService.beginBadgePersistenceByUrl(u2);
      commitAttempt = 0; // chamada 1 abaixo -> erro transitório unavailable
      await expect(CloudinaryService.commitBadgePersistenceByUrl(u2)).rejects.toThrow("unavailable");
      commitAttempt = 2; // próxima tentativa -> sucesso ok
      await expect(CloudinaryService.commitBadgePersistenceByUrl(u2)).resolves.toBeUndefined();
      // Depois de encerramento definitivo, stop limpa sem erro
      CloudinaryService.stopBadgePersistenceHeartbeat(u2);
    });
  });

  describe("D44-N3 — Detecção robusta de secrets no preflight (com/sem separadores e caixa mista)", () => {
    it.each([
      "PRIVATE_KEY",
      "PRIVATEKEY",
      "private-key",
      "jwtPrivateKey",
      "ENCRYPTION_KEY",
      "ENCRYPTIONKEY",
      "encryption-key",
      "PASSPHRASE",
      "DB_PASSPHRASE",
      "API_SECRET",
      "APISECRET",
      "ACCESS_TOKEN",
      "ACCESSTOKEN",
      "SERVICE_ACCOUNT",
      "SERVICEACCOUNT",
      "WEBHOOK_KEY",
      "MASTER_KEY",
      "HMACKEY",
      "ADMIN_PASS",
    ])("classifica variante sensível %s como bloqueada", (keyName) => {
      expect(isSecretOrPrivilegedKey(keyName)).toBe(true);
    });

    it.each([
      "PUBLIC_LOG_FORMAT",
      "LOG_LEVEL",
      "DEFAULT_LANGUAGE",
      "APP_TIMEZONE",
      "MAX_RETRY_COUNT",
      "UI_THEME_KEY",
      "APP_LOCALE_KEY",
      "FEATURE_FLAG_X",
    ])("permite variável pública legítima %s sem falso positivo", (keyName) => {
      expect(isSecretOrPrivilegedKey(keyName)).toBe(false);
    });

    it("bloqueia variantes sem sublinhado em functions/.env sem imprimir o valor do secret", () => {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cmt-d45-env-"));
      tempDirs.push(tmp);

      fs.mkdirSync(path.join(tmp, "functions", "src"), { recursive: true });
      fs.mkdirSync(path.join(tmp, "functions", "lib"), { recursive: true });
      fs.mkdirSync(path.join(tmp, "dist", "assets"), { recursive: true });
      fs.writeFileSync(path.join(tmp, "firebase.json"), JSON.stringify({ functions: { source: "functions" }, firestore: { rules: "firestore.rules" } }));
      fs.writeFileSync(path.join(tmp, "firestore.rules"), "rules_version='2';");
      fs.writeFileSync(path.join(tmp, ".firebaserc"), JSON.stringify({ projects: { default: "career-mode-tracker-30015" } }));
      fs.writeFileSync(
        path.join(tmp, "functions", "package.json"),
        JSON.stringify({ engines: { node: "22" }, devDependencies: { typescript: "^7.0.2" } }),
      );
      fs.writeFileSync(
        path.join(tmp, "functions", "tsconfig.json"),
        JSON.stringify({ compilerOptions: { module: "commonjs", target: "ES2022", outDir: "lib", rootDir: "src", sourceMap: true }, include: ["src"] }),
      );
      const realTsDir = path.resolve(process.cwd(), "functions", "node_modules", "typescript");
      fs.mkdirSync(path.join(tmp, "functions", "node_modules"), { recursive: true });
      fs.symlinkSync(realTsDir, path.join(tmp, "functions", "node_modules", "typescript"), "junction");
      fs.writeFileSync(path.join(tmp, "functions", ".env.career-mode-tracker-30015"), "SHARED_CATALOG_UID=u1\nCLOUDINARY_CLOUD_NAME=c1\nCLOUDINARY_API_KEY=k1\nENABLE_APP_CHECK_ENFORCEMENT=true\n");
      fs.writeFileSync(path.join(tmp, "dist", "assets", "a.js"), "console.log(1);\n");
      const mods = ["sharedClubCatalog", "footballDataCatalog", "deleteCareer", "cloudinaryUpload"];
      for (const m of mods) {
        fs.writeFileSync(path.join(tmp, "functions", "src", `${m}.ts`), `export const ${m}Fn = 1;\n`);
      }
      const cbs = ["getSharedClubCatalog", "getFootballDataTeamsCatalog", "deleteCareerRecursive", "uploadBadgeImage", "confirmBadgePersistence", "cleanupFailedBadgeUpload", "reconcilePendingBadgeUploads", "reactivateExhaustedBadgeUploads"];
      fs.writeFileSync(path.join(tmp, "functions", "src", "index.ts"), [
        'declare const process: { env: Record<string, string | undefined> };',
        ...mods.map((m) => `import { ${m}Fn } from "./${m}";`),
        'const defineSecret = (_s: string) => _s;',
        'defineSecret("FOOTBALL_DATA_API_TOKEN"); defineSecret("CLOUDINARY_API_SECRET");',
        'const _marker = "firebase-functions/v1"; void _marker;',
        'const enforceAppCheckInProd = process.env.ENABLE_APP_CHECK_ENFORCEMENT === "true";',
        ...cbs.map((c) => `// .region("us-central1")\n// enforceAppCheck: enforceAppCheckInProd\nexport const ${c} = (_req: unknown, res: any) => { if (process.env.ENABLE_APP_CHECK_ENFORCEMENT === "true") { res.status(401).send({ error: { message: "Unauthenticated" } }); } else { res.status(200).send({}); } };`),
        "export const reconcileOrphanBadgeReceiptsScheduled = 1;",
        `void [${mods.map((m) => `${m}Fn`).join(", ")}];`,
      ].join("\n"));
      const tsPkg = JSON.parse(fs.readFileSync(path.join(realTsDir, "package.json"), "utf8"));
      const tscJs = path.resolve(realTsDir, typeof tsPkg.bin === "string" ? tsPkg.bin : tsPkg.bin.tsc);
      execFileSync(process.execPath, [tscJs, "-p", path.join(tmp, "functions", "tsconfig.json")], { stdio: "pipe" });
      generateFunctionsBuildManifest(tmp);

      const sentinel = `TOP_${crypto.randomBytes(6).toString("hex")}`;
      fs.writeFileSync(path.join(tmp, "functions", ".env"), `PASSPHRASE=${sentinel}\n`);
      const res = evaluateReleasePreflight({
        mode: "production",
        rootDir: tmp,
        env: {
          VITE_FIREBASE_API_KEY: "AIza",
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
      expect(res.ok).toBe(false);
      expect(res.blockers.some((b: string) => b.includes("PASSPHRASE"))).toBe(true);
      expect(JSON.stringify(res)).not.toContain(sentinel);
    }, 15_000);
  });

  describe("D44-N4 — Preservação de details.compensationStatus quando completeUpload lança HttpsError", () => {
    it.each([
      {
        label: "compensação bem-sucedida",
        destroyMode: "ok" as const,
        expectedComp: "compensated",
      },
      {
        label: "falha HTTP na compensação",
        destroyMode: "http" as const,
        expectedComp: "compensation_failed",
      },
      {
        label: "timeout na compensação",
        destroyMode: "timeout" as const,
        expectedComp: "unknown",
      },
    ])(
      "preserva código original da HttpsError e anexa compensationStatus=$expectedComp ($label)",
      async ({ destroyMode, expectedComp }) => {
        const uid = "uid_https_err_comp";
        const baseStore = createD45MemoryReceiptStore();
        const httpErrStore: UploadReceiptStore = {
          ...baseStore,
          completeUpload: async () => {
            throw new functionsV1.https.HttpsError(
              "failed-precondition",
              "Estado inválido de reserva.",
              { publicId: "must-strip", reason: "state_mismatch" },
            );
          },
        };

        try {
          await handleUploadBadgeImageRequest({
            auth: { uid },
            data: { imageBase64: SAMPLE_PNG_BASE64, purpose: "clubBadge" },
            cloudName: "demo-cloud",
            apiKey: "k",
            apiSecret: "s",
            receiptStore: httpErrStore,
            rateLimiter: { acquire: async () => "rl", release: async () => undefined },
            generateId: () => `err_${destroyMode}`,
            fetcher: async (url) => {
              if (url.endsWith("/image/upload")) {
                return {
                  ok: true,
                  status: 200,
                  json: async () => ({
                    secure_url: `https://res.cloudinary.com/demo-cloud/image/upload/v1/cmt/users/${uid}/badges/badge_err_${destroyMode}.png`,
                    public_id: `cmt/users/${uid}/badges/badge_err_${destroyMode}`,
                    format: "png",
                    resource_type: "image",
                    bytes: 120,
                  }),
                };
              }
              if (destroyMode === "timeout") {
                const e = new Error("Abort timeout");
                e.name = "AbortError";
                throw e;
              }
              if (destroyMode === "http") {
                return { ok: false, status: 503, json: async () => ({}) };
              }
              return { ok: true, status: 200, json: async () => ({ result: "ok" }) };
            },
          });
          throw new Error("should throw");
        } catch (err: unknown) {
          const e = err as { code: string; details?: Record<string, unknown> };
          expect(e.code).toBe("failed-precondition");
          expect(e.details?.compensationStatus).toBe(expectedComp);
          expect(e.details?.reason).toBe("state_mismatch");
          expect(e.details?.publicId).toBeUndefined();
        }
      },
    );
  });

  describe("D44-N5 — Proveniência do manifesto SHA-256, bloqueio de regeneração isolada e CI", () => {
    it("aprova build real do repositório e confere etapa --verify-only no CI", () => {
      const verified = verifyFunctionsBuildManifest(process.cwd());
      expect(verified.ok).toBe(true);
      expect(verified.count).toBeGreaterThanOrEqual(5);

      const ciSrc = fs.readFileSync(
        path.resolve(process.cwd(), ".github/workflows/ci.yml"),
        "utf8",
      );
      expect(ciSrc).toContain("npm run build");
      expect(ciSrc).toContain("node ../scripts/generate-functions-build-manifest.mjs --verify-only");
    });

    it("bloqueia verifyFunctionsBuildManifest e regeneração manual após alteração em fonte isolado", () => {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cmt-d45-man-"));
      tempDirs.push(tmp);
      fs.mkdirSync(path.join(tmp, "functions", "src"), { recursive: true });
      fs.mkdirSync(path.join(tmp, "functions", "lib"), { recursive: true });
      fs.writeFileSync(
        path.join(tmp, "functions", "package.json"),
        JSON.stringify({ engines: { node: "22" }, devDependencies: { typescript: "^7.0.2" } }),
      );
      fs.writeFileSync(
        path.join(tmp, "functions", "tsconfig.json"),
        JSON.stringify({ compilerOptions: { module: "commonjs", target: "ES2022", outDir: "lib", rootDir: "src", sourceMap: true }, include: ["src"] }),
      );
      const realTsDir = path.resolve(process.cwd(), "functions", "node_modules", "typescript");
      fs.mkdirSync(path.join(tmp, "functions", "node_modules"), { recursive: true });
      fs.symlinkSync(realTsDir, path.join(tmp, "functions", "node_modules", "typescript"), "junction");

      const tsPath = path.join(tmp, "functions", "src", "mod.ts");
      fs.writeFileSync(tsPath, "export const alpha = 1;\n");
      const tsPkg = JSON.parse(fs.readFileSync(path.join(realTsDir, "package.json"), "utf8"));
      const tscJs = path.resolve(realTsDir, typeof tsPkg.bin === "string" ? tsPkg.bin : tsPkg.bin.tsc);
      execFileSync(process.execPath, [tscJs, "-p", path.join(tmp, "functions", "tsconfig.json")], { stdio: "pipe" });
      const tOld = new Date(Date.now() - 30_000);
      fs.utimesSync(tsPath, tOld, tOld);

      generateFunctionsBuildManifest(tmp);
      expect(verifyFunctionsBuildManifest(tmp).ok).toBe(true);

      // Edita fonte adicionando symbol sem recompilar -> verify e regen manual falham
      fs.writeFileSync(tsPath, "export const alpha = 1;\nexport const beta = 2;\n");
      expect(() => verifyFunctionsBuildManifest(tmp)).toThrow();
      expect(() => generateFunctionsBuildManifest(tmp)).toThrow();

      // Mesmo mantendo mtime antigo -> regen manual falha
      fs.utimesSync(tsPath, tOld, tOld);
      expect(() => generateFunctionsBuildManifest(tmp)).toThrow();
    });
  });
});
