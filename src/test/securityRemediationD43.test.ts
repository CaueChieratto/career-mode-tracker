import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
  callableHandler: vi.fn(),
  getDocMock: vi.fn(),
  getDocsMock: vi.fn(),
  updateDocMock: vi.fn(),
  setDocMock: vi.fn(),
  docMock: vi.fn((_db: unknown, pathStr: string) => ({ path: pathStr })),
  collectionMock: vi.fn((_db: unknown, pathStr: string) => ({ path: pathStr })),
  currentUser: {
    uid: "uid_d43_tester",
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

vi.mock("firebase/firestore", () => ({
  collection: (...args: unknown[]) => hoisted.collectionMock(args[0], String(args[1])),
  doc: (...args: unknown[]) => hoisted.docMock(args[0], String(args[1])),
  getDoc: (...args: unknown[]) => hoisted.getDocMock(...args),
  getDocs: (...args: unknown[]) => hoisted.getDocsMock(...args),
  setDoc: (...args: unknown[]) => hoisted.setDocMock(...args),
  updateDoc: (...args: unknown[]) => hoisted.updateDocMock(...args),
  writeBatch: () => ({
    set: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    commit: vi.fn().mockResolvedValue(undefined),
  }),
  query: vi.fn((x: unknown) => x),
  where: vi.fn(),
  limit: vi.fn(),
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

vi.mock("../common/services/ServiceClubBadges", () => ({
  ServiceClubBadges: {
    invalidateUserCache: vi.fn(),
  },
}));

vi.mock("../common/hooks/Career/UseCareer", () => ({
  notifyCareersUpdated: vi.fn(),
}));

import {
  CLOUDINARY_ABANDONED_PENDING_TTL_MS,
  CLOUDINARY_MAX_RECOVERY_ATTEMPTS,
  CLOUDINARY_PERSISTING_LOCK_TTL_MS,
  CLOUDINARY_PERSISTING_MAX_RENEWALS,
  CLOUDINARY_RATE_LIMIT_LOCK_TTL_MS,
  CLOUDINARY_RECOVERY_BASE_BACKOFF_MS,
  computeRecoveryBackoffMs,
  handleCleanupFailedBadgeUploadRequest,
  handleConfirmBadgePersistenceRequest,
  handleReconcilePendingBadgeUploadsRequest,
  handleUploadBadgeImageRequest,
  isReceiptEligibleForRecovery,
  type UploadReceiptRecord,
  type UploadReceiptStore,
} from "../../functions/src/cloudinaryUpload";
import {
  PersistenceLeaseLostError,
  isLeaseLostError,
  withFirestoreRetry,
} from "../common/utils/firestoreRetry";
import { CloudinaryService } from "../common/services/CloudinaryService";
import { CareerBadgeService } from "../ui/modals/AddBadgeClub/services/CareerBadgeService";
import { ServiceCareer } from "../common/services/ServiceCareer";
import { processTeamAction } from "../ui/modals/EditTeams/services/EditTeamsService";
// @ts-expect-error ESM script module without .d.ts
import { generateFunctionsBuildManifest } from "../../scripts/generate-functions-build-manifest.mjs";
// @ts-expect-error ESM script module without .d.ts
import { evaluateReleasePreflight } from "../../scripts/release-preflight.mjs";

const SAMPLE_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

function createD43StrictReceiptStore(): UploadReceiptStore & {
  records: Map<string, UploadReceiptRecord>;
  getReceipt: (publicId: string) => Promise<UploadReceiptRecord | null>;
} {
  const records = new Map<string, UploadReceiptRecord>();
  const resolveExpiry = (cur: UploadReceiptRecord) =>
    typeof cur.persistingLeaseExpiresAtMs === "number"
      ? cur.persistingLeaseExpiresAtMs
      : (cur.persistingStartedAtMs ?? 0) + CLOUDINARY_PERSISTING_LOCK_TTL_MS;

  return {
    records,
    reserveUpload: async (rec) => {
      const k = `${rec.uid}:${rec.publicId}`;
      if (records.has(k)) {
        const e = new Error("already-exists") as Error & { code: string };
        e.code = "already-exists";
        throw e;
      }
      records.set(k, { ...rec, state: rec.state || "upload_started" });
    },
    completeUpload: async ({ uid, publicId, secureUrl, nowMs }) => {
      const k = `${uid}:${publicId}`;
      const cur = records.get(k);
      if (!cur || cur.uid !== uid || (cur.state !== "upload_started" && cur.state !== "reserved")) {
        const e = new Error("invalid-reserve") as Error & { code: string };
        e.code = "failed-precondition";
        throw e;
      }
      records.set(k, { ...cur, state: "pending_persistence", secureUrl, updatedAtMs: nowMs });
    },
    markUploadFailed: async ({ uid, publicId, nowMs }) => {
      const k = `${uid}:${publicId}`;
      const cur = records.get(k);
      if (cur && cur.uid === uid) {
        records.set(k, { ...cur, state: "upload_failed", updatedAtMs: nowMs });
      }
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
    markCompensated: async ({ uid, publicId, nowMs, resultState, lastRecoveryErrorCode, lastCompensationOutcome }) => {
      const k = `${uid}:${publicId}`;
      const cur = records.get(k);
      if (!cur || cur.uid !== uid) return;
      const prevAttempts = typeof cur.recoveryAttempts === "number" ? cur.recoveryAttempts : 0;
      const nextAttempts = resultState === "cleanup_failed" ? prevAttempts + 1 : prevAttempts;
      records.set(k, {
        ...cur,
        state: resultState,
        recoveryAttempts: nextAttempts,
        nextRecoveryAtMs:
          resultState === "cleanup_failed" ? nowMs + computeRecoveryBackoffMs(nextAttempts) : null,
        lastRecoveryErrorCode:
          resultState === "cleanup_failed" ? (lastRecoveryErrorCode ?? "cleanup_error") : null,
        lastCompensationOutcome:
          lastCompensationOutcome ?? (resultState === "cleaned" ? "deleted" : "failed"),
        updatedAtMs: nowMs,
      });
    },
    createPending: async (rec) => {
      records.set(`${rec.uid}:${rec.publicId}`, { ...rec });
    },
    getReceipt: async (publicId) => {
      for (const rec of records.values()) {
        if (rec.publicId === publicId) return rec;
      }
      return null;
    },
    listRecoverableReceipts: async ({ uid, nowMs, limit = 25 }) => {
      const out: UploadReceiptRecord[] = [];
      for (const rec of records.values()) {
        if (uid && rec.uid !== uid) continue;
        if (isReceiptEligibleForRecovery(rec, nowMs)) {
          out.push(rec);
          if (out.length >= limit) break;
        }
      }
      return out;
    },
    beginPersistence: async ({ uid, publicId, nowMs, persistenceToken }) => {
      const k = `${uid}:${publicId}`;
      const cur = records.get(k);
      if (!cur || cur.uid !== uid) {
        const e = new Error("missing") as Error & { code: string };
        e.code = "failed-precondition";
        throw e;
      }
      if (cur.state === "persisting" && nowMs < resolveExpiry(cur)) {
        const e = new Error("active-lease") as Error & { code: string };
        e.code = "aborted";
        throw e;
      }
      if (cur.state !== "pending_persistence" && cur.state !== "persisting") {
        const e = new Error("bad-state") as Error & { code: string };
        e.code = "failed-precondition";
        throw e;
      }
      records.set(k, {
        ...cur,
        state: "persisting",
        persistenceToken: persistenceToken.trim(),
        persistingStartedAtMs: nowMs,
        persistingLeaseExpiresAtMs: nowMs + CLOUDINARY_PERSISTING_LOCK_TTL_MS,
        persistingRenewCount: 0,
        updatedAtMs: nowMs,
      });
    },
    renewPersistence: async ({ uid, publicId, nowMs, persistenceToken }) => {
      const k = `${uid}:${publicId}`;
      const cur = records.get(k);
      if (
        !cur ||
        cur.uid !== uid ||
        cur.state !== "persisting" ||
        cur.persistenceToken !== persistenceToken.trim() ||
        nowMs >= resolveExpiry(cur) ||
        (cur.persistingRenewCount ?? 0) >= CLOUDINARY_PERSISTING_MAX_RENEWALS
      ) {
        const e = new Error("cannot-renew") as Error & { code: string };
        e.code = "failed-precondition";
        throw e;
      }
      const expiresAtMs = nowMs + CLOUDINARY_PERSISTING_LOCK_TTL_MS;
      records.set(k, {
        ...cur,
        persistingStartedAtMs: nowMs,
        persistingLeaseExpiresAtMs: expiresAtMs,
        persistingRenewCount: (cur.persistingRenewCount ?? 0) + 1,
        updatedAtMs: nowMs,
      });
      return { expiresAtMs };
    },
    commitPersistence: async ({ uid, publicId, nowMs, persistenceToken }) => {
      const k = `${uid}:${publicId}`;
      const cur = records.get(k);
      if (
        !cur ||
        cur.uid !== uid ||
        cur.state !== "persisting" ||
        cur.persistenceToken !== persistenceToken.trim() ||
        nowMs >= resolveExpiry(cur)
      ) {
        const e = new Error("cannot-commit") as Error & { code: string };
        e.code = "failed-precondition";
        throw e;
      }
      records.set(k, {
        ...cur,
        state: "confirmed",
        persistenceToken: null,
        persistingStartedAtMs: null,
        persistingLeaseExpiresAtMs: null,
        persistingRenewCount: 0,
        updatedAtMs: nowMs,
      });
    },
    acquireCleanup: async ({ uid, publicId, cleanLeaseId, nowMs, persistenceToken }) => {
      const k = `${uid}:${publicId}`;
      const cur = records.get(k);
      if (!cur) {
        const e = new Error("missing") as Error & { code: string };
        e.code = "failed-precondition";
        throw e;
      }
      if (cur.uid !== uid || cur.publicId !== publicId) {
        const e = new Error("denied") as Error & { code: string };
        e.code = "permission-denied";
        throw e;
      }
      if (cur.state === "cleaned") {
        return { outcome: "already_cleaned" } as const;
      }
      if (cur.state === "confirmed") {
        const e = new Error("confirmed") as Error & { code: string };
        e.code = "failed-precondition";
        throw e;
      }
      if (
        cur.state === "persisting" &&
        nowMs < resolveExpiry(cur) &&
        (!persistenceToken || cur.persistenceToken !== persistenceToken)
      ) {
        const e = new Error("persisting") as Error & { code: string };
        e.code = "failed-precondition";
        throw e;
      }
      if (
        cur.state === "cleaning_in_progress" &&
        typeof cur.cleaningStartedAtMs === "number" &&
        nowMs - cur.cleaningStartedAtMs < CLOUDINARY_RATE_LIMIT_LOCK_TTL_MS
      ) {
        const e = new Error("cleaning") as Error & { code: string };
        e.code = "aborted";
        throw e;
      }
      if (
        (cur.state === "upload_started" || cur.state === "reserved") &&
        nowMs - (cur.updatedAtMs || cur.createdAtMs) < CLOUDINARY_ABANDONED_PENDING_TTL_MS
      ) {
        const e = new Error("uploading") as Error & { code: string };
        e.code = "aborted";
        throw e;
      }
      const next: UploadReceiptRecord = {
        ...cur,
        state: "cleaning_in_progress",
        cleaningLeaseId: cleanLeaseId,
        cleaningStartedAtMs: nowMs,
        updatedAtMs: nowMs,
      };
      records.set(k, next);
      return { outcome: "acquired", receipt: next } as const;
    },
    confirmCleanupStillLocked: async ({ uid, publicId, cleanLeaseId }) => {
      const cur = records.get(`${uid}:${publicId}`);
      return Boolean(
        cur &&
          cur.uid === uid &&
          cur.state === "cleaning_in_progress" &&
          cur.cleaningLeaseId === cleanLeaseId,
      );
    },
    markReferenced: async ({ uid, publicId, cleanLeaseId, nowMs }) => {
      const k = `${uid}:${publicId}`;
      const cur = records.get(k);
      if (cur && cur.uid === uid && cur.cleaningLeaseId === cleanLeaseId) {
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
      if (cur && cur.uid === uid && cur.cleaningLeaseId === cleanLeaseId) {
        const prevAttempts = typeof cur.recoveryAttempts === "number" ? cur.recoveryAttempts : 0;
        const nextAttempts = resultState === "cleanup_failed" ? prevAttempts + 1 : prevAttempts;
        records.set(k, {
          ...cur,
          state: resultState,
          cleaningLeaseId: null,
          cleaningStartedAtMs: null,
          recoveryAttempts: nextAttempts,
          nextRecoveryAtMs:
            resultState === "cleanup_failed" ? nowMs + computeRecoveryBackoffMs(nextAttempts) : null,
          lastRecoveryErrorCode:
            resultState === "cleanup_failed" ? (lastRecoveryErrorCode ?? "cleanup_error") : null,
          lastCompensationOutcome:
            lastCompensationOutcome ?? (resultState === "cleaned" ? "deleted" : "failed"),
          updatedAtMs: nowMs,
        });
      }
    },
  };
}

const tempDirs: string[] = [];

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  hoisted.currentUser = { uid: "uid_d43_tester" };
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Fase D43 — Correção dos Achados Independentes D42", () => {
  describe("D42-N1 — Reconciliação durável de recibos órfãos e semântica de compensação", () => {
    it("diferencia compensação bem-sucedida, falha HTTP (compensation_failed) e resultado ambíguo/timeout (unknown)", async () => {
      const uid = "uid_comp_sem";
      const receiptStore = createD43StrictReceiptStore();
      const t0 = 1_700_000_000_000;

      const failingCompleteStore: UploadReceiptStore = {
        ...receiptStore,
        completeUpload: async () => {
          throw new Error("firestore write lost");
        },
      };

      // 1. Timeout na Cloudinary destroy -> throw unknown SEM "operação compensada"
      await expect(
        handleUploadBadgeImageRequest({
          auth: { uid },
          data: { imageBase64: SAMPLE_PNG_BASE64, purpose: "clubBadge" },
          cloudName: "demo-cloud",
          apiKey: "key",
          apiSecret: "secret",
          receiptStore: failingCompleteStore,
          rateLimiter: {
            acquire: async () => "rl-1",
            release: async () => undefined,
          },
          now: () => t0,
          generateId: () => "comp1",
          fetcher: async (url) => {
            if (url.endsWith("/image/upload")) {
              return {
                ok: true,
                status: 200,
                json: async () => ({
                  secure_url: `https://res.cloudinary.com/demo-cloud/image/upload/v1/cmt/users/${uid}/badges/badge_comp1.png`,
                  public_id: `cmt/users/${uid}/badges/badge_comp1`,
                  format: "png",
                  resource_type: "image",
                  bytes: 120,
                }),
              };
            }
            const err = new Error("Abort timeout");
            err.name = "AbortError";
            throw err;
          },
        }),
      ).rejects.toMatchObject({
        code: "unavailable",
        details: { compensationStatus: "unknown" },
      });

      // 2. Erro HTTP 502 na Cloudinary destroy -> compensation_failed SEM "operação compensada"
      try {
        await handleUploadBadgeImageRequest({
          auth: { uid },
          data: { imageBase64: SAMPLE_PNG_BASE64, purpose: "clubBadge" },
          cloudName: "demo-cloud",
          apiKey: "key",
          apiSecret: "secret",
          receiptStore: failingCompleteStore,
          rateLimiter: {
            acquire: async () => "rl-2",
            release: async () => undefined,
          },
          now: () => t0,
          generateId: () => "comp2",
          fetcher: async (url) => {
            if (url.endsWith("/image/upload")) {
              return {
                ok: true,
                status: 200,
                json: async () => ({
                  secure_url: `https://res.cloudinary.com/demo-cloud/image/upload/v1/cmt/users/${uid}/badges/badge_comp2.png`,
                  public_id: `cmt/users/${uid}/badges/badge_comp2`,
                  format: "png",
                  resource_type: "image",
                  bytes: 120,
                }),
              };
            }
            return {
              ok: false,
              status: 502,
              json: async () => ({ error: { message: "bad gateway" } }),
            };
          },
        });
        throw new Error("should have rejected");
      } catch (err: unknown) {
        const httpErr = err as { message: string; details?: { compensationStatus?: string } };
        expect(httpErr.message).not.toContain("compensado com segurança");
        expect(httpErr.details?.compensationStatus).toBe("compensation_failed");
      }

      // 3. Compensação bem-sucedida ("ok") declara compensado com segurança e grava estado cleaned
      try {
        await handleUploadBadgeImageRequest({
          auth: { uid },
          data: { imageBase64: SAMPLE_PNG_BASE64, purpose: "clubBadge" },
          cloudName: "demo-cloud",
          apiKey: "key",
          apiSecret: "secret",
          receiptStore: failingCompleteStore,
          rateLimiter: {
            acquire: async () => "rl-3",
            release: async () => undefined,
          },
          now: () => t0,
          generateId: () => "comp3",
          fetcher: async (url) => {
            if (url.endsWith("/image/upload")) {
              return {
                ok: true,
                status: 200,
                json: async () => ({
                  secure_url: `https://res.cloudinary.com/demo-cloud/image/upload/v1/cmt/users/${uid}/badges/badge_comp3.png`,
                  public_id: `cmt/users/${uid}/badges/badge_comp3`,
                  format: "png",
                  resource_type: "image",
                  bytes: 120,
                }),
              };
            }
            return {
              ok: true,
              status: 200,
              json: async () => ({ result: "ok" }),
            };
          },
        });
        throw new Error("should have rejected");
      } catch (err: unknown) {
        const httpErr = err as { message: string };
        expect(httpErr.message).toContain("compensado com segurança");
      }
      const cleanedRec = await receiptStore.getReceipt(`cmt/users/${uid}/badges/badge_comp3`);
      expect(cleanedRec?.state).toBe("cleaned");
    });

    it("reconcilia recibos upload_started expirados, compensation_pending e cleanup_failed com isolamento estrito por UID e proteção de ativos referenciados", async () => {
      const store = createD43StrictReceiptStore();
      const t0 = 1_700_000_000_000;
      const uidA = "uid_user_a";
      const uidB = "uid_user_b";

      const startedOrphanId = `cmt/users/${uidA}/badges/badge_started_orphan`;
      const pendingCompId = `cmt/users/${uidA}/badges/badge_pending_comp`;
      const referencedId = `cmt/users/${uidA}/badges/badge_still_referenced`;
      const userBOtherId = `cmt/users/${uidB}/badges/badge_user_b_orphan`;

      await store.reserveUpload!({
        uid: uidA,
        publicId: startedOrphanId,
        secureUrl: "",
        purpose: "clubBadge",
        careerId: null,
        state: "upload_started",
        persistenceToken: null,
        persistingStartedAtMs: null,
        persistingLeaseExpiresAtMs: null,
        persistingRenewCount: 0,
        cleaningLeaseId: null,
        cleaningStartedAtMs: null,
        createdAtMs: t0 - CLOUDINARY_ABANDONED_PENDING_TTL_MS - 5_000,
        updatedAtMs: t0 - CLOUDINARY_ABANDONED_PENDING_TTL_MS - 5_000,
        expiresAtMs: t0 + 86_400_000,
      });

      await store.reserveUpload!({
        uid: uidA,
        publicId: pendingCompId,
        secureUrl: `https://res.cloudinary.com/demo-cloud/image/upload/v1/${pendingCompId}.png`,
        purpose: "careerBadge",
        careerId: "c-1",
        state: "compensation_pending",
        persistenceToken: null,
        persistingStartedAtMs: null,
        persistingLeaseExpiresAtMs: null,
        persistingRenewCount: 0,
        cleaningLeaseId: null,
        cleaningStartedAtMs: null,
        createdAtMs: t0 - 60_000,
        updatedAtMs: t0 - 60_000,
        expiresAtMs: t0 + 86_400_000,
      });

      await store.reserveUpload!({
        uid: uidA,
        publicId: referencedId,
        secureUrl: `https://res.cloudinary.com/demo-cloud/image/upload/v1/${referencedId}.png`,
        purpose: "teamBadge",
        careerId: "c-1",
        state: "cleanup_failed",
        persistenceToken: null,
        persistingStartedAtMs: null,
        persistingLeaseExpiresAtMs: null,
        persistingRenewCount: 0,
        cleaningLeaseId: null,
        cleaningStartedAtMs: null,
        recoveryAttempts: 1,
        nextRecoveryAtMs: t0 - 1_000,
        createdAtMs: t0 - 120_000,
        updatedAtMs: t0 - 60_000,
        expiresAtMs: t0 + 86_400_000,
      });

      await store.reserveUpload!({
        uid: uidB,
        publicId: userBOtherId,
        secureUrl: "",
        purpose: "clubBadge",
        careerId: null,
        state: "compensation_pending",
        persistenceToken: null,
        persistingStartedAtMs: null,
        persistingLeaseExpiresAtMs: null,
        persistingRenewCount: 0,
        cleaningLeaseId: null,
        cleaningStartedAtMs: null,
        createdAtMs: t0 - 60_000,
        updatedAtMs: t0 - 60_000,
        expiresAtMs: t0 + 86_400_000,
      });

      await expect(
        handleReconcilePendingBadgeUploadsRequest({
          mode: "user",
          auth: { uid: uidA },
          data: { publicId: userBOtherId },
          cloudName: "demo-cloud",
          apiKey: "k",
          apiSecret: "s",
          receiptStore: store,
        }),
      ).rejects.toMatchObject({ code: "invalid-argument" });

      const destroyedPublicIds: string[] = [];
      const userSummary = await handleReconcilePendingBadgeUploadsRequest({
        mode: "user",
        auth: { uid: uidA },
        cloudName: "demo-cloud",
        apiKey: "k",
        apiSecret: "s",
        receiptStore: store,
        rateLimiter: { acquire: async () => "rl-u", release: async () => undefined },
        isBadgeStillReferenced: async (_u, pid) => pid === referencedId,
        now: () => t0,
        fetcher: async (_url, init) => {
          const body = init?.body as FormData | undefined;
          const pidValue = body && typeof body.get === "function" ? body.get("public_id") : null;
          if (typeof pidValue === "string") destroyedPublicIds.push(pidValue);
          return {
            ok: true,
            status: 200,
            json: async () => ({ result: "ok" }),
          };
        },
      });

      expect(userSummary).toEqual({
        scanned: 3,
        cleaned: 2,
        notFound: 0,
        referencedPromoted: 1,
        failed: 0,
        deferred: 0,
      });
      expect(destroyedPublicIds.sort()).toEqual([pendingCompId, startedOrphanId].sort());
      expect((await store.getReceipt(referencedId))?.state).toBe("confirmed");
      expect((await store.getReceipt(userBOtherId))?.state).toBe("compensation_pending");

      const scheduledSummary = await handleReconcilePendingBadgeUploadsRequest({
        mode: "scheduled",
        cloudName: "demo-cloud",
        apiKey: "k",
        apiSecret: "s",
        receiptStore: store,
        isBadgeStillReferenced: async () => false,
        now: () => t0 + 1_000,
        fetcher: async () => ({
          ok: true,
          status: 200,
          json: async () => ({ result: "not found" }),
        }),
      });
      expect(scheduledSummary.notFound).toBe(1);
      expect((await store.getReceipt(userBOtherId))?.state).toBe("cleaned");
    });

    it("aplica backoff exponencial em falhas ambíguas e respeita limite máximo de tentativas sem loop infinito", async () => {
      const store = createD43StrictReceiptStore();
      const t0 = 1_700_000_000_000;
      const uid = "uid_backoff";
      const pid = `cmt/users/${uid}/badges/badge_retry_cap`;

      await store.reserveUpload!({
        uid,
        publicId: pid,
        secureUrl: "",
        purpose: "clubBadge",
        careerId: null,
        state: "compensation_pending",
        persistenceToken: null,
        persistingStartedAtMs: null,
        persistingLeaseExpiresAtMs: null,
        persistingRenewCount: 0,
        cleaningLeaseId: null,
        cleaningStartedAtMs: null,
        createdAtMs: t0 - 1_000,
        updatedAtMs: t0 - 1_000,
        expiresAtMs: t0 + 86_400_000,
      });

      let cursorMs = t0;
      for (let attempt = 1; attempt <= CLOUDINARY_MAX_RECOVERY_ATTEMPTS; attempt += 1) {
        const res = await handleReconcilePendingBadgeUploadsRequest({
          mode: "scheduled",
          cloudName: "demo-cloud",
          apiKey: "k",
          apiSecret: "s",
          receiptStore: store,
          isBadgeStillReferenced: async () => false,
          now: () => cursorMs,
          fetcher: async () => ({
            ok: false,
            status: 503,
            json: async () => ({ error: { message: "service unavailable" } }),
          }),
        });
        expect(res.failed).toBe(1);

        const rec = await store.getReceipt(pid);
        expect(rec?.state).toBe("cleanup_failed");
        expect(rec?.recoveryAttempts).toBe(attempt);
        expect(rec?.lastRecoveryErrorCode).toBe("http_error");

        if (attempt < CLOUDINARY_MAX_RECOVERY_ATTEMPTS) {
          const expectedBackoff = computeRecoveryBackoffMs(attempt);
          expect(expectedBackoff).toBeGreaterThanOrEqual(CLOUDINARY_RECOVERY_BASE_BACKOFF_MS);
          expect(isReceiptEligibleForRecovery(rec!, cursorMs + 1)).toBe(false);
          cursorMs = (rec?.nextRecoveryAtMs ?? cursorMs) + 1;
          expect(isReceiptEligibleForRecovery(rec!, cursorMs)).toBe(true);
        } else {
          expect(isReceiptEligibleForRecovery(rec!, cursorMs + 999_999_999)).toBe(false);
        }
      }

      const finalScan = await handleReconcilePendingBadgeUploadsRequest({
        mode: "scheduled",
        cloudName: "demo-cloud",
        apiKey: "k",
        apiSecret: "s",
        receiptStore: store,
        now: () => cursorMs + 999_999_999,
      });
      expect(finalScan.scanned).toBe(0);
    });

    it("mantém bloqueio se cleanup for acionado para asset ainda dentro do lease ativo de persistência", async () => {
      const store = createD43StrictReceiptStore();
      const t0 = 1_700_000_000_000;
      const uid = "uid_lease_guard";
      const pid = `cmt/users/${uid}/badges/badge_lease_guard`;

      await store.reserveUpload!({
        uid,
        publicId: pid,
        secureUrl: `https://res.cloudinary.com/demo-cloud/image/upload/v1/${pid}.png`,
        purpose: "clubBadge",
        careerId: null,
        state: "pending_persistence",
        persistenceToken: null,
        persistingStartedAtMs: null,
        persistingLeaseExpiresAtMs: null,
        persistingRenewCount: 0,
        cleaningLeaseId: null,
        cleaningStartedAtMs: null,
        createdAtMs: t0,
        updatedAtMs: t0,
        expiresAtMs: t0 + 86_400_000,
      });

      const begin = await handleConfirmBadgePersistenceRequest({
        auth: { uid },
        data: { publicId: pid, phase: "begin" },
        receiptStore: store,
        now: () => t0 + 100,
      });
      expect(begin.persistenceToken).toBeTruthy();

      await expect(
        handleCleanupFailedBadgeUploadRequest({
          auth: { uid },
          data: { publicId: pid },
          cloudName: "demo-cloud",
          apiKey: "k",
          apiSecret: "s",
          receiptStore: store,
          rateLimiter: { acquire: async () => "rl", release: async () => undefined },
          isBadgeStillReferenced: async () => false,
          now: () => t0 + CLOUDINARY_PERSISTING_LOCK_TTL_MS - 1_000,
        }),
      ).rejects.toMatchObject({ code: "failed-precondition" });
    });

    it("index.ts das Cloud Functions exporta reconcilePendingBadgeUploads (com App Check) e reconcileOrphanBadgeReceiptsScheduled", () => {
      const indexSrc = fs.readFileSync(
        path.resolve(process.cwd(), "functions/src/index.ts"),
        "utf8",
      );
      expect(indexSrc).toContain("export const reconcilePendingBadgeUploads");
      expect(indexSrc).toContain("export const reconcileOrphanBadgeReceiptsScheduled");
      expect(indexSrc).toContain('.pubsub.schedule("every 15 minutes")');
    });
  });

  describe("D42-N2 — Abortar retry no Firestore em perda de lease e limpar heartbeat sem callbacks tardios", () => {
    it("withFirestoreRetry aborta antes da escrita inicial, entre retries e jamais tenta novamente após PersistenceLeaseLostError", async () => {
      let abortedBeforeAttempt = true;
      const writeFn = vi.fn().mockResolvedValue("ok");

      // 1. Perda de lease antes mesmo da tentativa 0 -> ZERO execuções de writeFn
      await expect(
        withFirestoreRetry(writeFn, 3, 1, undefined, {
          beforeAttempt: () => {
            if (abortedBeforeAttempt) {
              throw new PersistenceLeaseLostError("lease perdido antes da escrita");
            }
          },
        }),
      ).rejects.toBeInstanceOf(PersistenceLeaseLostError);
      expect(writeFn).not.toHaveBeenCalled();

      // 2. Erro transitório ("unavailable") na tentativa 0 + perda de lease detectada antes da tentativa 1 -> aborta retry
      abortedBeforeAttempt = false;
      let attempts = 0;
      const retryThenAbortFn = vi.fn(async () => {
        attempts += 1;
        abortedBeforeAttempt = true;
        const err = new Error("unavailable") as Error & { code: string };
        err.code = "unavailable";
        throw err;
      });

      await expect(
        withFirestoreRetry(retryThenAbortFn, 3, 1, undefined, {
          beforeAttempt: () => {
            if (abortedBeforeAttempt) {
              throw new PersistenceLeaseLostError("lease expirado durante backoff");
            }
          },
        }),
      ).rejects.toBeInstanceOf(PersistenceLeaseLostError);
      expect(retryThenAbortFn).toHaveBeenCalledTimes(1);
      expect(attempts).toBe(1);

      // 3. Rejeição direta com PersistenceLeaseLostError dentro de fn NÃO é reexecutada
      const directLeaseLossFn = vi.fn(async () => {
        throw new PersistenceLeaseLostError("rejeição direta de lease");
      });
      await expect(withFirestoreRetry(directLeaseLossFn, 5, 1)).rejects.toSatisfy(
        (err: unknown) => isLeaseLostError(err),
      );
      expect(directLeaseLossFn).toHaveBeenCalledTimes(1);
    });

    it("CloudinaryService.commitBadgePersistenceByUrl propaga PersistenceLeaseLostError e bloqueia callbacks tardios de renew após fechamento da sessão", async () => {
      vi.useFakeTimers();

      const cloudName =
        (import.meta as { env?: Record<string, string | undefined> }).env
          ?.VITE_CLOUDINARY_CLOUD_NAME?.trim() || "demo-cloud";
      const publicId = "cmt/users/uid_d43_tester/badges/badge_lease_hb";
      const expectedUrl = `https://res.cloudinary.com/${cloudName}/image/upload/v1/${publicId}.png`;
      let rejectLateRenew: ((err: Error) => void) | undefined;
      let renewCallCount = 0;

      hoisted.callableHandler.mockImplementation((name: string, payload: { phase?: string }) => {
        if (name === "uploadBadgeImage") {
          return Promise.resolve({
            data: {
              secureUrl: expectedUrl,
              publicId,
              format: "png",
              bytes: 120,
            },
          });
        }
        if (name === "confirmBadgePersistence" && payload.phase === "begin") {
          return Promise.resolve({
            data: { ok: true, persistenceToken: "tok-session-1", renewCount: 0 },
          });
        }
        if (name === "confirmBadgePersistence" && payload.phase === "renew") {
          renewCallCount += 1;
          return new Promise((_resolve, reject) => {
            rejectLateRenew = reject;
          });
        }
        if (name === "confirmBadgePersistence" && payload.phase === "commit") {
          return Promise.reject(
            Object.assign(new Error("aborted: persistence lease mismatch"), {
              code: "functions/aborted",
            }),
          );
        }
        return Promise.resolve({ data: {} });
      });

      const pngBytes = Uint8Array.from(atob(SAMPLE_PNG_BASE64), (c) => c.charCodeAt(0));
      const pngFile = new File([pngBytes], "badge.png", { type: "image/png" });
      const badgeUrl = await CloudinaryService.uploadImage(pngFile, { purpose: "clubBadge" });

      await CloudinaryService.beginBadgePersistenceByUrl(badgeUrl);
      expect(CloudinaryService.isBadgePersistenceLeaseLost(badgeUrl)).toBe(false);

      // Dispara 1º tick de heartbeat (PERSISTING_HEARTBEAT_INTERVAL_MS = 20s) deixando renew em voo
      await vi.advanceTimersByTimeAsync(20_000);
      expect(renewCallCount).toBe(1);

      // commit que falha com "aborted" deve encerrar o timer E propagar PersistenceLeaseLostError
      await expect(CloudinaryService.commitBadgePersistenceByUrl(badgeUrl)).rejects.toBeInstanceOf(
        PersistenceLeaseLostError,
      );

      // Nova sessão na mesma URL: rejeição tardia do renew da sessão anterior NÃO contamina a sessão atual
      await CloudinaryService.beginBadgePersistenceByUrl(badgeUrl);
      expect(CloudinaryService.isBadgePersistenceLeaseLost(badgeUrl)).toBe(false);
      (rejectLateRenew as ((err: Error) => void) | undefined)?.(
        new Error("aborted: stale late failure from session 1"),
      );
      await Promise.resolve();
      await Promise.resolve();
      expect(CloudinaryService.isBadgePersistenceLeaseLost(badgeUrl)).toBe(false);

      CloudinaryService.stopBadgePersistenceHeartbeat(badgeUrl);
      const countAfterStop = renewCallCount;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(renewCallCount).toBe(countAfterStop);
    });

    it("CareerBadgeService, ServiceCareer e EditTeamsService abortam em perda de lease e sempre param o heartbeat em finally", async () => {
      const uid = "uid_d43_tester";
      const cloudName =
        (import.meta as { env?: Record<string, string | undefined> }).env
          ?.VITE_CLOUDINARY_CLOUD_NAME?.trim() || "demo-cloud";
      const badgeUrl = (folder: "teams" | "careers" | "edit-teams", id: string) =>
        `https://res.cloudinary.com/${cloudName}/image/upload/v1/cmt/users/${uid}/${folder}/badge_${id}.png`;

      const beginSpy = vi
        .spyOn(CloudinaryService, "beginBadgePersistenceByUrl")
        .mockResolvedValue(undefined);
      const stopSpy = vi
        .spyOn(CloudinaryService, "stopBadgePersistenceHeartbeat")
        .mockImplementation(() => undefined);
      const assertLeaseSpy = vi
        .spyOn(CloudinaryService, "assertBadgePersistenceLeaseActive")
        .mockImplementation(() => {
          throw new PersistenceLeaseLostError("lease perdido antes de persistir no Firestore");
        });

      // 1. CareerBadgeService.updateTeamBadge
      hoisted.getDocMock.mockResolvedValueOnce({
        exists: () => true,
        data: () => ({
          clubData: [{ id: "1", teams: [{ name: "FC Barcelona", badge: "old" }] }],
        }),
      });
      await expect(
        CareerBadgeService.updateTeamBadge({
          careerId: "career-1",
          seasonId: "1",
          teamName: "FC Barcelona",
          imageUrl: badgeUrl("teams", "t1"),
        }),
      ).rejects.toBeInstanceOf(PersistenceLeaseLostError);
      expect(hoisted.updateDocMock).not.toHaveBeenCalled();
      expect(stopSpy).toHaveBeenCalledTimes(1);

      // 2. ServiceCareer.editCareer
      await expect(
        ServiceCareer.editCareer("career-1", ["#a50044"], badgeUrl("careers", "c1"), "FC Barcelona"),
      ).rejects.toBeInstanceOf(PersistenceLeaseLostError);
      expect(hoisted.updateDocMock).not.toHaveBeenCalled();
      expect(stopSpy).toHaveBeenCalledTimes(2);

      // 3. EditTeamsService.processTeamAction
      hoisted.getDocsMock.mockResolvedValueOnce({
        docs: [
          {
            id: "career-1",
            ref: { path: `users/${uid}/careers/career-1` },
            data: () => ({
              clubData: [{ id: "1", teams: [{ name: "FC Barcelona", badge: "old" }] }],
            }),
          },
        ],
      });
      const uploadSpy = vi
        .spyOn(CloudinaryService, "uploadImage")
        .mockResolvedValueOnce(badgeUrl("edit-teams", "e1"));

      await expect(
        processTeamAction(
          {
            name: "FC Barcelona",
            originalName: "FC Barcelona",
            badge: "old",
            originalBadge: "old",
            file: new File(["png"], "escudo.png", { type: "image/png" }),
          },
          false,
        ),
      ).rejects.toBeInstanceOf(PersistenceLeaseLostError);
      expect(uploadSpy).toHaveBeenCalledTimes(1);
      expect(hoisted.updateDocMock).not.toHaveBeenCalled();
      expect(stopSpy).toHaveBeenCalledTimes(3);

      beginSpy.mockRestore();
      stopSpy.mockRestore();
      assertLeaseSpy.mockRestore();
      uploadSpy.mockRestore();
    });
  });

  describe("D42-N3 — Integridade de functions/lib por SHA-256, artefatos órfãos/aninhados e functions/.env", () => {
    const realTsDir = path.resolve(process.cwd(), "functions", "node_modules", "typescript");
    let cachedBaseRoot: string | null = null;

    afterAll(() => {
      if (cachedBaseRoot && fs.existsSync(cachedBaseRoot)) {
        fs.rmSync(cachedBaseRoot, { recursive: true, force: true });
        cachedBaseRoot = null;
      }
    });

    function ensureCompiledBaseRepo(): string {
      if (cachedBaseRoot && fs.existsSync(cachedBaseRoot)) {
        return cachedBaseRoot;
      }
      const tpl = fs.mkdtempSync(path.join(os.tmpdir(), "cmt-d43-tpl-"));
      fs.mkdirSync(path.join(tpl, "functions", "src", "nested"), { recursive: true });
      fs.mkdirSync(path.join(tpl, "functions", "lib", "nested"), { recursive: true });
      fs.mkdirSync(path.join(tpl, "functions", "node_modules"), { recursive: true });
      fs.mkdirSync(path.join(tpl, "dist", "assets"), { recursive: true });

      fs.writeFileSync(
        path.join(tpl, "firebase.json"),
        JSON.stringify({ functions: { source: "functions" }, firestore: { rules: "firestore.rules" } }),
      );
      fs.writeFileSync(
        path.join(tpl, "firestore.rules"),
        "rules_version = '2'; service cloud.firestore { match /databases/{d}/documents { match /users/{u}/{r=**} { allow read, write: if request.auth.uid == u; } } }",
      );
      fs.writeFileSync(
        path.join(tpl, "functions", "package.json"),
        JSON.stringify({
          engines: { node: "22" },
          devDependencies: { typescript: "^7.0.2" },
        }),
      );
      fs.writeFileSync(
        path.join(tpl, "functions", "tsconfig.json"),
        JSON.stringify({
          compilerOptions: {
            module: "commonjs",
            target: "ES2022",
            outDir: "lib",
            rootDir: "src",
            sourceMap: true,
          },
          include: ["src"],
        }),
      );
      fs.symlinkSync(
        realTsDir,
        path.join(tpl, "functions", "node_modules", "typescript"),
        "junction",
      );
      fs.writeFileSync(
        path.join(tpl, ".firebaserc"),
        JSON.stringify({ projects: { default: "career-mode-tracker-30015" } }),
      );
      fs.writeFileSync(
        path.join(tpl, "functions", ".env.career-mode-tracker-30015"),
        [
          "SHARED_CATALOG_UID=uid-catalog-prod",
          "CLOUDINARY_CLOUD_NAME=prod-cloud-real",
          "CLOUDINARY_API_KEY=prod-api-key",
          "ENABLE_APP_CHECK_ENFORCEMENT=true",
        ].join("\n"),
      );
      fs.writeFileSync(
        path.join(tpl, "dist", "assets", "index-ok.js"),
        'console.log("ok");\n',
      );

      const helperModules = [
        { rel: "sharedClubCatalog", exportName: "sharedClubCatalogHelper" },
        { rel: "footballDataCatalog", exportName: "footballDataCatalogHelper" },
        { rel: "deleteCareer", exportName: "deleteCareerHelper" },
        { rel: "cloudinaryUpload", exportName: "cloudinaryUploadHelper" },
        { rel: "nested/subHelper", exportName: "nestedSubHelper" },
      ];
      for (const m of helperModules) {
        fs.writeFileSync(
          path.join(tpl, "functions", "src", `${m.rel}.ts`),
          `export const ${m.exportName} = 1;\n`,
        );
      }

      const callableNames = [
        "getSharedClubCatalog",
        "getFootballDataTeamsCatalog",
        "deleteCareerRecursive",
        "uploadBadgeImage",
        "confirmBadgePersistence",
        "cleanupFailedBadgeUpload",
        "reconcilePendingBadgeUploads",
      ];
      fs.writeFileSync(
        path.join(tpl, "functions", "src", "index.ts"),
        [
          'declare const process: { env: Record<string, string | undefined> };',
          'import { sharedClubCatalogHelper } from "./sharedClubCatalog";',
          'import { footballDataCatalogHelper } from "./footballDataCatalog";',
          'import { deleteCareerHelper } from "./deleteCareer";',
          'import { cloudinaryUploadHelper } from "./cloudinaryUpload";',
          'import { nestedSubHelper } from "./nested/subHelper";',
          'const defineSecret = (_s: string) => _s;',
          'defineSecret("FOOTBALL_DATA_API_TOKEN");',
          'defineSecret("CLOUDINARY_API_SECRET");',
          'const _marker = "firebase-functions/v1"; void _marker;',
          'const enforceAppCheckInProd = process.env.ENABLE_APP_CHECK_ENFORCEMENT === "true";',
          ...callableNames.map(
            (fn) =>
              `// .region("us-central1")\n// enforceAppCheck: enforceAppCheckInProd\nexport const ${fn} = (_req: unknown, res: any) => { if (process.env.ENABLE_APP_CHECK_ENFORCEMENT === "true") { res.status(401).send({ error: { message: "Unauthenticated" } }); } else { res.status(200).send({ result: {} }); } };`,
          ),
          "export const reconcileOrphanBadgeReceiptsScheduled = () => 1;",
          "void [sharedClubCatalogHelper, footballDataCatalogHelper, deleteCareerHelper, cloudinaryUploadHelper, nestedSubHelper];",
        ].join("\n"),
      );

      const tsPkg = JSON.parse(fs.readFileSync(path.join(realTsDir, "package.json"), "utf8"));
      const tscJs = path.resolve(realTsDir, typeof tsPkg.bin === "string" ? tsPkg.bin : tsPkg.bin.tsc);
      execFileSync(process.execPath, [tscJs, "-p", path.join(tpl, "functions", "tsconfig.json")], {
        stdio: "pipe",
      });
      generateFunctionsBuildManifest(tpl);
      cachedBaseRoot = tpl;
      return tpl;
    }

    beforeAll(() => {
      ensureCompiledBaseRepo();
    });

    function buildManifestVerifiedMockRepo() {
      const tpl = ensureCompiledBaseRepo();
      const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cmt-d43-pf-"));
      tempDirs.push(tempRoot);
      fs.cpSync(tpl, tempRoot, {
        recursive: true,
        filter: (src) => !src.includes(`${path.sep}node_modules`),
      });
      fs.mkdirSync(path.join(tempRoot, "functions", "node_modules"), { recursive: true });
      fs.symlinkSync(
        realTsDir,
        path.join(tempRoot, "functions", "node_modules", "typescript"),
        "junction",
      );

      const validEnv = {
        VITE_FIREBASE_API_KEY: "AIzaRealProd",
        VITE_FIREBASE_AUTH_DOMAIN: "career-mode-tracker-30015.firebaseapp.com",
        VITE_FIREBASE_PROJECT_ID: "career-mode-tracker-30015",
        VITE_FIREBASE_STORAGE_BUCKET: "career-mode-tracker-30015.appspot.com",
        VITE_FIREBASE_MESSAGING_SENDER_ID: "1234567890",
        VITE_FIREBASE_APP_ID: "1:123:web:abc",
        VITE_FIREBASE_APPCHECK_SITE_KEY: "6LeSiteKey",
        VITE_CLOUDINARY_CLOUD_NAME: "prod-cloud-real",
        PREFLIGHT_FOOTBALL_DATA_SECRET_READY: "true",
        PREFLIGHT_CLOUDINARY_SECRET_READY: "true",
      };

      return { tempRoot, validEnv };
    }

    it("aprova build íntegro com build-manifest.json válido e reprova adulteração de .ts/.js mesmo falsificando mtime", () => {
      const { tempRoot, validEnv } = buildManifestVerifiedMockRepo();
      const baseRes = evaluateReleasePreflight({ mode: "production", rootDir: tempRoot, env: validEnv });
      expect(baseRes.ok).toBe(true);

      const nestedTs = path.join(tempRoot, "functions", "src", "nested", "subHelper.ts");
      const oldDate = new Date(Date.now() - 120_000);
      fs.writeFileSync(nestedTs, 'export const nestedSubHelper = 2; // modified without rebuild\n');
      fs.utimesSync(nestedTs, oldDate, oldDate);

      const staleHashRes = evaluateReleasePreflight({
        mode: "production",
        rootDir: tempRoot,
        env: validEnv,
      });
      expect(staleHashRes.ok).toBe(false);
      expect(staleHashRes.blockers.some((b: string) => b.includes("SHA-256"))).toBe(true);
    });

    it("reprova .js órfão em functions/lib sem fonte .ts correspondente", () => {
      const orphanRepo = buildManifestVerifiedMockRepo();
      fs.writeFileSync(
        path.join(orphanRepo.tempRoot, "functions", "lib", "staleOrphan.js"),
        "exports.stale = true;\n",
      );
      const orphanRes = evaluateReleasePreflight({
        mode: "production",
        rootDir: orphanRepo.tempRoot,
        env: orphanRepo.validEnv,
      });
      expect(orphanRes.ok).toBe(false);
      expect(orphanRes.blockers.some((b: string) => b.includes("órfão"))).toBe(true);
    });

    it("reprova build com .js.map sem build-manifest.json", () => {
      const noManifestRepo = buildManifestVerifiedMockRepo();
      fs.unlinkSync(
        path.join(noManifestRepo.tempRoot, "functions", "lib", "build-manifest.json"),
      );
      const noManifestRes = evaluateReleasePreflight({
        mode: "production",
        rootDir: noManifestRepo.tempRoot,
        env: noManifestRepo.validEnv,
      });
      expect(noManifestRes.ok).toBe(false);
      expect(noManifestRes.blockers.some((b: string) => b.includes("build-manifest.json"))).toBe(true);
    });

    it("reprova export comentado mesmo removendo .js.map e build-manifest.json", () => {
      const commentRepo = buildManifestVerifiedMockRepo();
      for (const file of fs.readdirSync(path.join(commentRepo.tempRoot, "functions", "lib"), {
        recursive: true,
        withFileTypes: true,
      })) {
        if (file.isFile() && (file.name.endsWith(".map") || file.name === "build-manifest.json")) {
          fs.unlinkSync(path.join(file.parentPath, file.name));
        }
      }
      const libIdx = path.join(commentRepo.tempRoot, "functions", "lib", "index.js");
      fs.writeFileSync(
        libIdx,
        fs
          .readFileSync(libIdx, "utf8")
          .replace("//# sourceMappingURL=index.js.map", "")
          .replace(/\bexports\.cleanupFailedBadgeUpload\b/g, "exports.__commentedOutCleanup"),
      );
      const commentRes = evaluateReleasePreflight({
        mode: "production",
        rootDir: commentRepo.tempRoot,
        env: commentRepo.validEnv,
      });
      expect(commentRes.ok).toBe(false);
      expect(commentRes.blockers.some((b: string) => b.includes("cleanupFailedBadgeUpload"))).toBe(true);
    });

    it("rejeita chaves secretas/privilegiadas em functions/.env genérico junto com .env.<projectId> sem imprimir valores, permitindo chave pública não sensível", () => {
      const { tempRoot, validEnv } = buildManifestVerifiedMockRepo();
      const secretSentinel = `TOP_SECRET_${crypto.randomBytes(6).toString("hex")}`;

      fs.writeFileSync(
        path.join(tempRoot, "functions", ".env"),
        `CUSTOM_WEBHOOK_SECRET=${secretSentinel}\n`,
      );
      const secretRes = evaluateReleasePreflight({
        mode: "production",
        rootDir: tempRoot,
        env: validEnv,
      });
      expect(secretRes.ok).toBe(false);
      expect(secretRes.blockers.some((b: string) => b.includes("CUSTOM_WEBHOOK_SECRET"))).toBe(true);
      expect(JSON.stringify(secretRes)).not.toContain(secretSentinel);

      fs.writeFileSync(
        path.join(tempRoot, "functions", ".env"),
        "PUBLIC_LOG_FORMAT=json\n",
      );
      const publicOkRes = evaluateReleasePreflight({
        mode: "production",
        rootDir: tempRoot,
        env: validEnv,
      });
      expect(publicOkRes.ok).toBe(true);
    });
  });
});
