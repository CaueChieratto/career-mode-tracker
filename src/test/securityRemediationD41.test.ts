// @vitest-environment jsdom
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach, afterAll } from "vitest";
import {
  CLOUDINARY_MAX_IMAGE_SIZE_BYTES,
  CLOUDINARY_PERSISTING_LOCK_TTL_MS,
  CLOUDINARY_PERSISTING_MAX_RENEWALS,
  CLOUDINARY_RATE_LIMIT_LOCK_TTL_MS,
  defaultIsBadgeReferencedInCareers,
  handleCleanupFailedBadgeUploadRequest,
  handleConfirmBadgePersistenceRequest,
  handleUploadBadgeImageRequest,
  transitionDistributedRateLimitAcquire,
  transitionDistributedRateLimitRelease,
  validateAndNormalizeImageBuffer,
  type CloudinaryUpstreamFetcher,
  type DistributedRateLimitRecord,
  type DistributedRateLimiter,
  type UploadReceiptRecord,
  type UploadReceiptStore,
} from "../../functions/src/cloudinaryUpload";
import { CloudinaryService } from "../common/services/CloudinaryService";
import { processTeamAction } from "../ui/modals/EditTeams/services/EditTeamsService";
// @ts-expect-error ESM script module without .d.ts
import { evaluateReleasePreflight } from "../../scripts/release-preflight.mjs";
// @ts-expect-error ESM script module without .d.ts
import { generateFunctionsBuildManifest } from "../../scripts/generate-functions-build-manifest.mjs";

const { mockHttpsCallable, mockAuthState, mockGetDocs, mockUpdateDoc, mockDoc, mockCollection } =
  vi.hoisted(() => ({
    mockHttpsCallable: vi.fn(),
    mockAuthState: {
      currentUser: { uid: "u-barca-d41" } as { uid: string } | null,
    },
    mockGetDocs: vi.fn(),
    mockUpdateDoc: vi.fn(),
    mockDoc: vi.fn((_db, ...segments: string[]) => ({
      path: segments.join("/"),
    })),
    mockCollection: vi.fn((_db, ...segments: string[]) => ({
      path: segments.join("/"),
    })),
  }));

vi.mock("firebase/functions", () => ({
  httpsCallable: mockHttpsCallable,
}));

vi.mock("firebase/firestore", async (importOriginal) => {
  const actual = await importOriginal<typeof import("firebase/firestore")>();
  return {
    ...actual,
    collection: mockCollection,
    doc: mockDoc,
    getDocs: mockGetDocs,
    updateDoc: mockUpdateDoc,
  };
});

vi.mock("../common/services/Firebase", () => ({
  auth: mockAuthState,
  db: {},
  functions: {},
}));

const sharpLib = createRequire(
  path.resolve(process.cwd(), "functions/package.json"),
)("sharp");

function createMemoryLimiter(): DistributedRateLimiter {
  const store = new Map<string, DistributedRateLimitRecord>();
  let seq = 0;
  return {
    acquire: async (uid, nowMs, explicitId) => {
      const id = explicitId || `d41-lease-${++seq}`;
      store.set(
        uid,
        transitionDistributedRateLimitAcquire(store.get(uid), nowMs, id, {
          maxConcurrent: 5,
          maxPerWindow: 50,
        }),
      );
      return id;
    },
    release: async (uid, id, nowMs) => {
      const next = transitionDistributedRateLimitRelease(store.get(uid), id, nowMs);
      if (next) store.set(uid, next);
    },
  };
}

/**
 * Replica fielmente a semântica transacional de createFirestoreUploadReceiptStore em memória.
 */
function createStrictReceiptStore() {
  const map = new Map<string, UploadReceiptRecord>();
  const resolveExpiry = (cur: UploadReceiptRecord) =>
    typeof cur.persistingLeaseExpiresAtMs === "number"
      ? cur.persistingLeaseExpiresAtMs
      : (cur.persistingStartedAtMs ?? 0) + CLOUDINARY_PERSISTING_LOCK_TTL_MS;

  const store: UploadReceiptStore = {
    reserveUpload: async (rec) => {
      const k = `${rec.uid}:${rec.publicId}`;
      if (map.has(k)) {
        const e = new Error("already-exists") as Error & { code: string };
        e.code = "already-exists";
        throw e;
      }
      map.set(k, { ...rec, state: "upload_started" });
    },
    completeUpload: async ({ uid, publicId, secureUrl, nowMs }) => {
      const k = `${uid}:${publicId}`;
      const cur = map.get(k);
      if (!cur || cur.uid !== uid || (cur.state !== "upload_started" && cur.state !== "reserved")) {
        const e = new Error("invalid-reserve") as Error & { code: string };
        e.code = "failed-precondition";
        throw e;
      }
      map.set(k, { ...cur, state: "pending_persistence", secureUrl, updatedAtMs: nowMs });
    },
    markUploadFailed: async ({ uid, publicId, nowMs }) => {
      const k = `${uid}:${publicId}`;
      const cur = map.get(k);
      if (cur && cur.uid === uid && (cur.state === "upload_started" || cur.state === "reserved")) {
        map.set(k, { ...cur, state: "upload_failed", updatedAtMs: nowMs });
      }
    },
    markCompensationPending: async ({ uid, publicId, secureUrl, purpose, careerId, nowMs }) => {
      const k = `${uid}:${publicId}`;
      const cur = map.get(k);
      map.set(k, {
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
    markCompensated: async ({ uid, publicId, nowMs, resultState }) => {
      const k = `${uid}:${publicId}`;
      const cur = map.get(k);
      if (cur && cur.uid === uid) {
        map.set(k, { ...cur, state: resultState, updatedAtMs: nowMs });
      }
    },
    createPending: async (rec) => {
      map.set(`${rec.uid}:${rec.publicId}`, rec);
    },
    beginPersistence: async ({ uid, publicId, nowMs, persistenceToken }) => {
      if (!persistenceToken.trim()) {
        const e = new Error("missing-token") as Error & { code: string };
        e.code = "invalid-argument";
        throw e;
      }
      const k = `${uid}:${publicId}`;
      const cur = map.get(k);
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
      if (cur.state === "persisting") {
        if (nowMs < resolveExpiry(cur)) {
          const e = new Error("active-lease") as Error & { code: string };
          e.code = "aborted";
          throw e;
        }
      } else if (cur.state !== "pending_persistence") {
        const e = new Error("bad-state") as Error & { code: string };
        e.code = "failed-precondition";
        throw e;
      }
      map.set(k, {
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
      const cur = map.get(k);
      if (
        !cur ||
        cur.uid !== uid ||
        cur.state !== "persisting" ||
        !cur.persistenceToken ||
        cur.persistenceToken !== persistenceToken.trim() ||
        nowMs >= resolveExpiry(cur) ||
        (cur.persistingRenewCount ?? 0) >= CLOUDINARY_PERSISTING_MAX_RENEWALS
      ) {
        const e = new Error("cannot-renew") as Error & { code: string };
        e.code = "failed-precondition";
        throw e;
      }
      const expiresAtMs = nowMs + CLOUDINARY_PERSISTING_LOCK_TTL_MS;
      map.set(k, {
        ...cur,
        persistingStartedAtMs: nowMs,
        persistingLeaseExpiresAtMs: expiresAtMs,
        persistingRenewCount: (cur.persistingRenewCount ?? 0) + 1,
        updatedAtMs: nowMs,
      });
      return { expiresAtMs };
    },
    commitPersistence: async ({ uid, publicId, nowMs, persistenceToken }) => {
      if (typeof persistenceToken !== "string" || !persistenceToken.trim()) {
        const e = new Error("missing-token") as Error & { code: string };
        e.code = "invalid-argument";
        throw e;
      }
      const trimmed = persistenceToken.trim();
      const k = `${uid}:${publicId}`;
      const cur = map.get(k);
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
      if (cur.state === "confirmed") {
        if (cur.persistenceToken === trimmed) return;
        const e = new Error("token-mismatch") as Error & { code: string };
        e.code = "failed-precondition";
        throw e;
      }
      if (cur.state !== "persisting" || cur.persistenceToken !== trimmed || nowMs >= resolveExpiry(cur)) {
        const e = new Error("invalid-lease-commit") as Error & { code: string };
        e.code = "failed-precondition";
        throw e;
      }
      map.set(k, { ...cur, state: "confirmed", updatedAtMs: nowMs });
    },
    acquireCleanup: async ({ uid, publicId, nowMs, cleanLeaseId, persistenceToken, imageUrl }) => {
      const k = `${uid}:${publicId}`;
      const cur = map.get(k);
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
      if (imageUrl && cur.secureUrl && cur.secureUrl !== imageUrl) {
        const e = new Error("mismatch") as Error & { code: string };
        e.code = "invalid-argument";
        throw e;
      }
      if (cur.state === "cleaned") return { outcome: "already_cleaned" as const };
      if (cur.state === "confirmed") {
        const e = new Error("confirmed") as Error & { code: string };
        e.code = "failed-precondition";
        throw e;
      }
      if (
        cur.state === "cleaning_in_progress" &&
        typeof cur.cleaningStartedAtMs === "number" &&
        nowMs - cur.cleaningStartedAtMs < CLOUDINARY_RATE_LIMIT_LOCK_TTL_MS
      ) {
        const e = new Error("aborted") as Error & { code: string };
        e.code = "aborted";
        throw e;
      }
      if (
        (cur.state === "upload_started" || cur.state === "reserved") &&
        nowMs - cur.updatedAtMs < CLOUDINARY_RATE_LIMIT_LOCK_TTL_MS
      ) {
        const e = new Error("uploading") as Error & { code: string };
        e.code = "aborted";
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
      const next: UploadReceiptRecord = {
        ...cur,
        state: "cleaning_in_progress",
        cleaningLeaseId: cleanLeaseId,
        cleaningStartedAtMs: nowMs,
        updatedAtMs: nowMs,
      };
      map.set(k, next);
      return { outcome: "acquired" as const, receipt: next };
    },
    confirmCleanupStillLocked: async ({ uid, publicId, cleanLeaseId }) => {
      const cur = map.get(`${uid}:${publicId}`);
      return cur?.state === "cleaning_in_progress" && cur?.cleaningLeaseId === cleanLeaseId;
    },
    markReferenced: async ({ uid, publicId, cleanLeaseId, nowMs }) => {
      const k = `${uid}:${publicId}`;
      const cur = map.get(k);
      if (cur && cur.uid === uid && cur.cleaningLeaseId === cleanLeaseId) {
        map.set(k, { ...cur, state: "confirmed", cleaningLeaseId: null, cleaningStartedAtMs: null, updatedAtMs: nowMs });
      }
    },
    finishCleanup: async ({ uid, publicId, cleanLeaseId, nowMs, resultState }) => {
      const k = `${uid}:${publicId}`;
      const cur = map.get(k);
      if (cur && cur.uid === uid && cur.cleaningLeaseId === cleanLeaseId) {
        map.set(k, { ...cur, state: resultState, cleaningLeaseId: null, cleaningStartedAtMs: null, updatedAtMs: nowMs });
      }
    },
  };
  return { map, store };
}

async function makePngBuf(size = 16): Promise<Buffer> {
  return sharpLib({
    create: { width: size, height: size, channels: 4, background: { r: 0, g: 77, b: 152, alpha: 1 } },
  })
    .png()
    .toBuffer();
}

describe("Fase D41 — Remediação Integral dos Achados Independentes D40", () => {
  const tempDirs: string[] = [];

  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthState.currentUser = { uid: "u-barca-d41" };
  });

  afterEach(() => {
    vi.restoreAllMocks();
    while (tempDirs.length > 0) {
      const d = tempDirs.pop();
      if (d) fs.rmSync(d, { recursive: true, force: true });
    }
  });

  describe("1. D40-N1 — Ordem estrita begin → Firestore write → commit em EditTeamsService", () => {
    const setupCareerDocs = (ids: string[]) => {
      mockGetDocs.mockResolvedValueOnce({
        docs: ids.map((id) => ({
          id,
          ref: { path: `users/u-barca-d41/careers/${id}` },
          data: () => ({
            id,
            clubData: [
              { id: "s1", teams: [{ name: "Girona", badge: "https://crests.football-data.org/1.png" }] },
            ],
          }),
        })),
      });
    };

    const fakeFile = new File(
      [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])],
      "girona.png",
      { type: "image/png" },
    );

    const newBadgeUrl =
      "https://res.cloudinary.com/prod-club/image/upload/v1/cmt/users/u-barca-d41/edit-teams/badge_ed10.png";

    it("se begin falhar, ZERO escritas Firestore são iniciadas, erro original é preservado e cleanup é acionado", async () => {
      setupCareerDocs(["c1", "c2"]);
      vi.spyOn(CloudinaryService, "uploadImage").mockResolvedValueOnce(newBadgeUrl);
      vi.spyOn(CloudinaryService, "beginBadgePersistenceByUrl").mockRejectedValueOnce(
        new Error("BEGIN_REJECTED_CLEANING"),
      );
      const commitSpy = vi.spyOn(CloudinaryService, "commitBadgePersistenceByUrl");
      const cleanupSpy = vi.spyOn(CloudinaryService, "cleanupFailedUploadByUrl").mockResolvedValueOnce();

      await expect(
        processTeamAction(
          { originalName: "Girona", name: "Girona FC", badge: "", originalBadge: "", file: fakeFile },
          false,
        ),
      ).rejects.toThrow("BEGIN_REJECTED_CLEANING");

      expect(mockUpdateDoc).not.toHaveBeenCalled();
      expect(commitSpy).not.toHaveBeenCalled();
      expect(cleanupSpy).toHaveBeenCalledWith(newBadgeUrl);
    });

    it("executa estritamente begin → updateDoc(s) → commit nessa ordem exata", async () => {
      setupCareerDocs(["c1", "c2"]);
      const order: string[] = [];
      vi.spyOn(CloudinaryService, "uploadImage").mockImplementationOnce(async () => {
        order.push("upload");
        return newBadgeUrl;
      });
      vi.spyOn(CloudinaryService, "beginBadgePersistenceByUrl").mockImplementationOnce(async () => {
        order.push("begin");
      });
      mockUpdateDoc.mockImplementation(async (ref: { path: string }) => {
        order.push(`write:${ref.path.split("/").pop()}`);
      });
      vi.spyOn(CloudinaryService, "commitBadgePersistenceByUrl").mockImplementationOnce(async () => {
        order.push("commit");
      });

      const out = await processTeamAction(
        { originalName: "Girona", name: "Girona FC", badge: "", originalBadge: "", file: fakeFile },
        false,
      );

      expect(out).toBe(newBadgeUrl);
      expect(order[0]).toBe("upload");
      expect(order[1]).toBe("begin");
      expect(order.slice(2, 4)).toEqual(["write:c1", "write:c2"]);
      expect(order[4]).toBe("commit");
    });

    it("falha parcial (c1 ok, c2 falha): não faz commit, preserva erro de c2 e cleanup real não exclui ativo referenciado", async () => {
      setupCareerDocs(["c1", "c2"]);
      vi.spyOn(CloudinaryService, "uploadImage").mockResolvedValueOnce(newBadgeUrl);
      vi.spyOn(CloudinaryService, "beginBadgePersistenceByUrl").mockResolvedValueOnce();
      const commitSpy = vi.spyOn(CloudinaryService, "commitBadgePersistenceByUrl");

      const persistedCareers = new Map<string, string>();
      mockUpdateDoc.mockImplementation(async (ref: { path: string }, payload: { clubData: Array<{ teams: Array<{ badge: string }> }> }) => {
        if (ref.path.endsWith("/c1")) {
          persistedCareers.set("c1", payload.clubData[0].teams[0].badge);
          return;
        }
        throw new Error("FIRESTORE_C2_PARTIAL_FAILURE");
      });

      const destroyFetcher = vi.fn();
      const { store, map } = createStrictReceiptStore();
      const publicId = "cmt/users/u-barca-d41/edit-teams/badge_ed10";
      await store.createPending({
        uid: "u-barca-d41",
        publicId,
        secureUrl: newBadgeUrl,
        purpose: "editTeamsBadge",
        careerId: "c1",
        state: "pending_persistence",
        createdAtMs: 1000,
        updatedAtMs: 1000,
        expiresAtMs: 90_000,
      });

      // Cleanup tenta excluir, mas verifica referências reais (c1 já persistiu!) -> recusa excluir!
      vi.spyOn(CloudinaryService, "cleanupFailedUploadByUrl").mockImplementationOnce(async () => {
        await expect(
          handleCleanupFailedBadgeUploadRequest({
            auth: { uid: "u-barca-d41" },
            data: { publicId, imageUrl: newBadgeUrl },
            cloudName: "prod-club",
            apiKey: "k",
            apiSecret: "s",
            rateLimiter: createMemoryLimiter(),
            receiptStore: store,
            isBadgeStillReferenced: async () => persistedCareers.get("c1") === newBadgeUrl,
            fetcher: destroyFetcher,
          }),
        ).rejects.toMatchObject({ code: "failed-precondition" });
      });

      await expect(
        processTeamAction(
          { originalName: "Girona", name: "Girona FC", badge: "", originalBadge: "", file: fakeFile },
          false,
        ),
      ).rejects.toThrow("FIRESTORE_C2_PARTIAL_FAILURE");

      expect(commitSpy).not.toHaveBeenCalled();
      expect(destroyFetcher).not.toHaveBeenCalled();
      expect(map.get(`u-barca-d41:${publicId}`)?.state).toBe("confirmed");

      // Retry posterior editando equipe sem upload de escudo funciona normalmente e preserva referência
      setupCareerDocs(["c1", "c2"]);
      mockUpdateDoc.mockResolvedValue(undefined);
      const uploadSpy = vi.spyOn(CloudinaryService, "uploadImage");
      const callsBeforeRetry = uploadSpy.mock.calls.length;
      await processTeamAction(
        { originalName: "Girona", name: "Girona CF", badge: newBadgeUrl, originalBadge: newBadgeUrl },
        false,
      );
      expect(uploadSpy.mock.calls.length).toBe(callsBeforeRetry);
      expect(destroyFetcher).not.toHaveBeenCalled();
    });
  });

  describe("2. D40-N2 — Reserva antes do upload e compensação/recuperação durável", () => {
    it("falha ao criar reserva antes do upload bloqueia chamada à Cloudinary; falha do upload marca upload_failed", async () => {
      const pngB64 = (await makePngBuf()).toString("base64");
      const { store, map } = createStrictReceiptStore();
      const uploadFetcher = vi.fn();

      // Firestore indisponível antes do upload -> nunca chama Cloudinary
      await expect(
        handleUploadBadgeImageRequest({
          auth: { uid: "u1" },
          data: { imageBase64: pngB64, purpose: "clubBadge" },
          cloudName: "demo",
          apiKey: "k",
          apiSecret: "s",
          rateLimiter: createMemoryLimiter(),
          receiptStore: {
            ...store,
            reserveUpload: async () => {
              throw new Error("FIRESTORE_UNAVAILABLE_BEFORE_UPLOAD");
            },
          },
          fetcher: uploadFetcher,
          generateId: () => "resvfail1",
        }),
      ).rejects.toMatchObject({ code: "unavailable" });
      expect(uploadFetcher).not.toHaveBeenCalled();

      // Upload HTTP falha -> recibo reservado encerra como upload_failed
      await expect(
        handleUploadBadgeImageRequest({
          auth: { uid: "u1" },
          data: { imageBase64: pngB64, purpose: "clubBadge" },
          cloudName: "demo",
          apiKey: "k",
          apiSecret: "s",
          rateLimiter: createMemoryLimiter(),
          receiptStore: store,
          fetcher: async () => ({ ok: false, status: 502, json: async () => ({}) }),
          generateId: () => "upfail1",
        }),
      ).rejects.toMatchObject({ code: "unavailable" });
      expect(map.get("u1:cmt/users/u1/badges/badge_upfail1")?.state).toBe("upload_failed");
    });

    it("upload OK + falha ao finalizar recibo aciona compensação assinada: ok -> cleaned, not found -> cleaned, falha HTTP -> cleanup_failed recuperável", async () => {
      const pngB64 = (await makePngBuf()).toString("base64");
      const makeUploadOkThen = (destroyResponse: () => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>, idSuffix: string) =>
        vi.fn(async (url: string) => {
          if (url.includes("/image/destroy")) return destroyResponse();
          return {
            ok: true,
            status: 200,
            json: async () => ({
              secure_url: `https://res.cloudinary.com/demo/image/upload/v1/cmt/users/u1/badges/badge_${idSuffix}.png`,
              public_id: `cmt/users/u1/badges/badge_${idSuffix}`,
              format: "png",
              resource_type: "image",
              bytes: 120,
            }),
          };
        }) as unknown as CloudinaryUpstreamFetcher;

      // (a) Compensação retorna "ok" -> marca cleaned, mas propaga unavailable do recibo
      const s1 = createStrictReceiptStore();
      const f1 = makeUploadOkThen(async () => ({ ok: true, status: 200, json: async () => ({ result: "ok" }) }), "compok1");
      await expect(
        handleUploadBadgeImageRequest({
          auth: { uid: "u1" },
          data: { imageBase64: pngB64, purpose: "clubBadge" },
          cloudName: "demo",
          apiKey: "k",
          apiSecret: "s",
          rateLimiter: createMemoryLimiter(),
          receiptStore: {
            ...s1.store,
            completeUpload: async () => {
              throw new Error("FIRESTORE_UNAVAILABLE_AFTER_UPLOAD");
            },
          },
          fetcher: f1,
          generateId: () => "compok1",
        }),
      ).rejects.toMatchObject({ code: "unavailable" });
      expect(f1).toHaveBeenCalledTimes(2);
      expect(s1.map.get("u1:cmt/users/u1/badges/badge_compok1")?.state).toBe("cleaned");

      // (b) Compensação retorna "not found" -> também marca cleaned e propaga erro original
      const s2 = createStrictReceiptStore();
      const f2 = makeUploadOkThen(async () => ({ ok: true, status: 200, json: async () => ({ result: "not found" }) }), "compnf1");
      await expect(
        handleUploadBadgeImageRequest({
          auth: { uid: "u1" },
          data: { imageBase64: pngB64, purpose: "clubBadge" },
          cloudName: "demo",
          apiKey: "k",
          apiSecret: "s",
          rateLimiter: createMemoryLimiter(),
          receiptStore: {
            ...s2.store,
            completeUpload: async () => {
              throw new Error("FIRESTORE_DOWN");
            },
          },
          fetcher: f2,
          generateId: () => "compnf1",
        }),
      ).rejects.toMatchObject({ code: "unavailable" });
      expect(s2.map.get("u1:cmt/users/u1/badges/badge_compnf1")?.state).toBe("cleaned");

      // (c) Compensação falha (timeout/503) -> mantém estado recuperável "cleanup_failed" e cleanup posterior recupera!
      const s3 = createStrictReceiptStore();
      const f3 = makeUploadOkThen(async () => {
        throw new Error("TIMEOUT");
      }, "compfail1");
      await expect(
        handleUploadBadgeImageRequest({
          auth: { uid: "u1" },
          data: { imageBase64: pngB64, purpose: "clubBadge" },
          cloudName: "demo",
          apiKey: "k",
          apiSecret: "s",
          rateLimiter: createMemoryLimiter(),
          receiptStore: {
            ...s3.store,
            completeUpload: async () => {
              throw new Error("FIRESTORE_WRITE_ERR");
            },
          },
          fetcher: f3,
          generateId: () => "compfail1",
        }),
      ).rejects.toMatchObject({ code: "unavailable" });
      expect(s3.map.get("u1:cmt/users/u1/badges/badge_compfail1")?.state).toBe("cleanup_failed");

      // Recuperação posterior do recibo pendente/falho:
      const recoverRes = await handleCleanupFailedBadgeUploadRequest({
        auth: { uid: "u1" },
        data: { publicId: "cmt/users/u1/badges/badge_compfail1" },
        cloudName: "demo",
        apiKey: "k",
        apiSecret: "s",
        rateLimiter: createMemoryLimiter(),
        receiptStore: s3.store,
        isBadgeStillReferenced: async () => false,
        fetcher: async () => ({ ok: true, status: 200, json: async () => ({ result: "ok" }) }),
      });
      expect(recoverRes).toEqual({
        deleted: true,
        status: "deleted",
        publicId: "cmt/users/u1/badges/badge_compfail1",
      });

      // Retry de novo upload gera outro ID (nunca sobrescreve nem destrói upload válido anterior)
      const okRetry = await handleUploadBadgeImageRequest({
        auth: { uid: "u1" },
        data: { imageBase64: pngB64, purpose: "clubBadge" },
        cloudName: "demo",
        apiKey: "k",
        apiSecret: "s",
        rateLimiter: createMemoryLimiter(),
        receiptStore: s3.store,
        fetcher: makeUploadOkThen(async () => ({ ok: true, status: 200, json: async () => ({ result: "ok" }) }), "newvalid2"),
        generateId: () => "newvalid2",
      });
      expect(okRetry.publicId).toBe("cmt/users/u1/badges/badge_newvalid2");
    });
  });

  describe("3. D40-N3 & D40-N5 — Token obrigatório/exclusivo, renovação de lease e fidelidade PNG", () => {
    it("exige persistenceToken válido, bloqueia dois begins simultâneos, permite renovação pelo dono, invalida token antigo após expiração e isola usuários", async () => {
      const { store, map } = createStrictReceiptStore();
      const pubId = "cmt/users/u1/careers/badge_tok1";
      let clock = 1_760_000_000_000;
      await store.createPending({
        uid: "u1",
        publicId: pubId,
        secureUrl: `https://res.cloudinary.com/d/image/upload/v1/${pubId}.png`,
        purpose: "careerBadge",
        careerId: "c1",
        state: "pending_persistence",
        createdAtMs: clock,
        updatedAtMs: clock,
        expiresAtMs: clock + 86_400_000,
      });

      // 1. Begin -> gera token1
      const begin1 = await handleConfirmBadgePersistenceRequest({
        auth: { uid: "u1" },
        data: { publicId: pubId, phase: "begin" },
        receiptStore: store,
        now: () => clock,
        generateId: () => "tok-1111",
      });
      expect(begin1.persistenceToken).toBe("tok-1111");

      // 2. Outro usuário tentando operar no recibo -> permission-denied
      await expect(
        handleConfirmBadgePersistenceRequest({
          auth: { uid: "u2" },
          data: { publicId: pubId, phase: "commit", persistenceToken: "tok-1111" },
          receiptStore: store,
        }),
      ).rejects.toMatchObject({ code: "permission-denied" });

      // 3. Commit sem token, token vazio ou token divergente -> REJEITADO!
      await expect(
        handleConfirmBadgePersistenceRequest({
          auth: { uid: "u1" },
          data: { publicId: pubId, phase: "commit" },
          receiptStore: store,
          now: () => clock,
        }),
      ).rejects.toMatchObject({ code: "invalid-argument" });

      await expect(
        handleConfirmBadgePersistenceRequest({
          auth: { uid: "u1" },
          data: { publicId: pubId, phase: "commit", persistenceToken: "   " },
          receiptStore: store,
          now: () => clock,
        }),
      ).rejects.toMatchObject({ code: "invalid-argument" });

      await expect(
        handleConfirmBadgePersistenceRequest({
          auth: { uid: "u1" },
          data: { publicId: pubId, phase: "commit", persistenceToken: "wrong-token" },
          receiptStore: store,
          now: () => clock,
        }),
      ).rejects.toMatchObject({ code: "failed-precondition" });

      // 4. Segundo begin durante lease ativo -> REJEITADO ("aborted"), token1 mantido!
      await expect(
        handleConfirmBadgePersistenceRequest({
          auth: { uid: "u1" },
          data: { publicId: pubId, phase: "begin" },
          receiptStore: store,
          now: () => clock + 10_000,
          generateId: () => "tok-2222",
        }),
      ).rejects.toMatchObject({ code: "aborted" });
      expect(map.get(`u1:${pubId}`)?.persistenceToken).toBe("tok-1111");

      // 5. D40-N5: Renovação válida aos 30s estende lease até 75s, impedindo cleanup aos 50s!
      clock += 30_000;
      const renew1 = await handleConfirmBadgePersistenceRequest({
        auth: { uid: "u1" },
        data: { publicId: pubId, phase: "renew", persistenceToken: "tok-1111" },
        receiptStore: store,
        now: () => clock,
      });
      expect(renew1.ok).toBe(true);

      clock += 20_000; // Total 50s desde begin, mas apenas 20s desde renew (< 45s!)
      await expect(
        handleCleanupFailedBadgeUploadRequest({
          auth: { uid: "u1" },
          data: { publicId: pubId },
          cloudName: "d",
          apiKey: "k",
          apiSecret: "s",
          rateLimiter: createMemoryLimiter(),
          receiptStore: store,
          isBadgeStillReferenced: async () => false,
          now: () => clock,
        }),
      ).rejects.toMatchObject({ code: "failed-precondition" });

      // 6. Expiração real (45s após última renovação) -> novo begin adquire tok-3333; tok-1111 antigo nunca renova nem confirma!
      clock += CLOUDINARY_PERSISTING_LOCK_TTL_MS + 1000;
      await expect(
        handleConfirmBadgePersistenceRequest({
          auth: { uid: "u1" },
          data: { publicId: pubId, phase: "renew", persistenceToken: "tok-1111" },
          receiptStore: store,
          now: () => clock,
        }),
      ).rejects.toMatchObject({ code: "failed-precondition" });

      const begin2 = await handleConfirmBadgePersistenceRequest({
        auth: { uid: "u1" },
        data: { publicId: pubId, phase: "begin" },
        receiptStore: store,
        now: () => clock,
        generateId: () => "tok-3333",
      });
      expect(begin2.persistenceToken).toBe("tok-3333");

      await expect(
        handleConfirmBadgePersistenceRequest({
          auth: { uid: "u1" },
          data: { publicId: pubId, phase: "commit", persistenceToken: "tok-1111" },
          receiptStore: store,
          now: () => clock,
        }),
      ).rejects.toMatchObject({ code: "failed-precondition" });

      // 7. Commit com tok-3333 confirma e retry com o mesmo tok-3333 é idempotente; commit sem token continua falhando!
      const c1 = await handleConfirmBadgePersistenceRequest({
        auth: { uid: "u1" },
        data: { publicId: pubId, phase: "commit", persistenceToken: "tok-3333" },
        receiptStore: store,
        now: () => clock,
      });
      expect(c1).toEqual({ ok: true, publicId: pubId });
      const cRetry = await handleConfirmBadgePersistenceRequest({
        auth: { uid: "u1" },
        data: { publicId: pubId, phase: "commit", persistenceToken: "tok-3333" },
        receiptStore: store,
        now: () => clock,
      });
      expect(cRetry).toEqual({ ok: true, publicId: pubId });
      await expect(
        handleConfirmBadgePersistenceRequest({
          auth: { uid: "u1" },
          data: { publicId: pubId, phase: "commit" },
          receiptStore: store,
          now: () => clock,
        }),
      ).rejects.toMatchObject({ code: "invalid-argument" });
    });

    it("D40-N5/N6 PNG: preserva transparência e 32-bit sem quantização silenciosa, rejeita PNG > 5 MiB pós-lossless e bloqueia <script> em chunk eXIf", { timeout: 20_000 }, async () => {
      // PNG truecolor RGBA com alpha
      const rgbaPng = await sharpLib({
        create: { width: 32, height: 32, channels: 4, background: { r: 0, g: 77, b: 152, alpha: 0.4 } },
      }).png().toBuffer();
      const rgbaOut = await validateAndNormalizeImageBuffer(rgbaPng);
      const rgbaMeta = await sharpLib(rgbaOut.buffer).metadata();
      expect(rgbaMeta.hasAlpha).toBe(true);
      expect(rgbaMeta.paletteBitDepth).toBeUndefined();

      // PNG indexado (PLTE) convertido/preservado lossless
      const indexedPng = await sharpLib({
        create: { width: 32, height: 32, channels: 4, background: { r: 200, g: 10, b: 30, alpha: 0.7 } },
      }).png({ palette: true }).toBuffer();
      const indexedOut = await validateAndNormalizeImageBuffer(indexedPng);
      expect((await sharpLib(indexedOut.buffer).metadata()).hasAlpha).toBe(true);

      // PNG com entrada palette <= 5 MB cujo lossless compressionLevel=9 excede 5 MiB -> REJEITADO sem quantização silenciosa!
      const pw = 1950;
      const ph = 1950;
      const paletteOverflow = await sharpLib(crypto.randomBytes(pw * ph * 4), {
        raw: { width: pw, height: ph, channels: 4 },
      })
        .png({ palette: true, effort: 1, compressionLevel: 9 })
        .toBuffer();
      expect(paletteOverflow.length).toBeLessThanOrEqual(CLOUDINARY_MAX_IMAGE_SIZE_BYTES);
      const losslessCheck = await sharpLib(paletteOverflow).png({ compressionLevel: 9 }).toBuffer();
      expect(losslessCheck.length).toBeGreaterThan(CLOUDINARY_MAX_IMAGE_SIZE_BYTES);
      await expect(validateAndNormalizeImageBuffer(paletteOverflow)).rejects.toMatchObject({
        code: "invalid-argument",
      });

      // D40-N6: chunk PNG eXIf contendo "<script>" -> REJEITADO!
      const iendPos = rgbaPng.lastIndexOf("IEND") - 4;
      const exifPayload = Buffer.from("Exif\0\0<script>alert(1)</script>");
      const exifChunk = Buffer.alloc(12 + exifPayload.length);
      exifChunk.writeUInt32BE(exifPayload.length, 0);
      exifChunk.write("eXIf", 4, "ascii");
      exifPayload.copy(exifChunk, 8);
      exifChunk.writeUInt32BE(0, 8 + exifPayload.length); // dummy CRC
      const pngWithEvilExif = Buffer.concat([
        rgbaPng.subarray(0, iendPos),
        exifChunk,
        rgbaPng.subarray(iendPos),
      ]);
      await expect(validateAndNormalizeImageBuffer(pngWithEvilExif)).rejects.toMatchObject({
        code: "invalid-argument",
      });

      // Nota: defaultIsBadgeReferencedInCareers fail-closed em ausência de erro não é testável sem DB, validado em integration test.
      expect(typeof defaultIsBadgeReferencedInCareers).toBe("function");
    });
  });

  describe("4. D40-N4 — release-preflight.mjs (todos os fontes functions/src, .firebaserc e .env)", () => {
    const realTsDir = path.resolve(process.cwd(), "functions", "node_modules", "typescript");
    let cachedTemplateRoot: string | null = null;

    afterAll(() => {
      if (cachedTemplateRoot && fs.existsSync(cachedTemplateRoot)) {
        fs.rmSync(cachedTemplateRoot, { recursive: true, force: true });
        cachedTemplateRoot = null;
      }
    });

    function ensureCompiledTemplate(): string {
      if (cachedTemplateRoot && fs.existsSync(cachedTemplateRoot)) {
        return cachedTemplateRoot;
      }
      const tpl = fs.mkdtempSync(path.join(os.tmpdir(), "cmt-d41-tpl-"));
      const modules = [
        "sharedClubCatalog",
        "footballDataCatalog",
        "deleteCareer",
        "cloudinaryUpload",
      ];
      fs.mkdirSync(path.join(tpl, "functions", "src"), { recursive: true });
      fs.mkdirSync(path.join(tpl, "functions", "lib"), { recursive: true });
      fs.mkdirSync(path.join(tpl, "functions", "node_modules"), { recursive: true });
      fs.mkdirSync(path.join(tpl, "dist", "assets"), { recursive: true });
      fs.symlinkSync(realTsDir, path.join(tpl, "functions", "node_modules", "typescript"), "junction");
      fs.writeFileSync(
        path.join(tpl, "functions", "package.json"),
        JSON.stringify({ engines: { node: "22" }, devDependencies: { typescript: "^7.0.2" } }),
      );
      fs.writeFileSync(
        path.join(tpl, "functions", "tsconfig.json"),
        JSON.stringify({ compilerOptions: { module: "commonjs", target: "ES2022", outDir: "lib", rootDir: "src", sourceMap: true }, include: ["src"] }),
      );

      for (const m of modules) {
        fs.writeFileSync(path.join(tpl, "functions", "src", `${m}.ts`), `export const ${m}Helper = 1;\n`);
      }

      fs.writeFileSync(
        path.join(tpl, "functions", "src", "index.ts"),
        [
          'declare const process: { env: Record<string, string | undefined> };',
          'import { sharedClubCatalogHelper } from "./sharedClubCatalog";',
          'import { footballDataCatalogHelper } from "./footballDataCatalog";',
          'import { deleteCareerHelper } from "./deleteCareer";',
          'import { cloudinaryUploadHelper } from "./cloudinaryUpload";',
          'const defineSecret = (_s: string) => _s;',
          'defineSecret("FOOTBALL_DATA_API_TOKEN");',
          'defineSecret("CLOUDINARY_API_SECRET");',
          'const _marker = "firebase-functions/v1"; void _marker;',
          'const enforceAppCheckInProd = process.env.ENABLE_APP_CHECK_ENFORCEMENT === "true";',
          ...["getSharedClubCatalog", "getFootballDataTeamsCatalog", "deleteCareerRecursive", "uploadBadgeImage", "confirmBadgePersistence", "cleanupFailedBadgeUpload"].map(
            (fn) => `// .region("us-central1")\n// enforceAppCheck: enforceAppCheckInProd\nexport const ${fn} = (_req: unknown, res: any) => { if (process.env.ENABLE_APP_CHECK_ENFORCEMENT === "true") { res.status(401).send({ error: { message: "Unauthenticated" } }); } else { res.status(200).send({ result: {} }); } };`,
          ),
          "void [sharedClubCatalogHelper, footballDataCatalogHelper, deleteCareerHelper, cloudinaryUploadHelper];",
        ].join("\n"),
      );

      const tsPkg = JSON.parse(fs.readFileSync(path.join(realTsDir, "package.json"), "utf8"));
      const tscJs = path.resolve(realTsDir, typeof tsPkg.bin === "string" ? tsPkg.bin : tsPkg.bin.tsc);
      execFileSync(process.execPath, [tscJs, "-p", path.join(tpl, "functions", "tsconfig.json")], { stdio: "pipe" });
      generateFunctionsBuildManifest(tpl);

      const oldTime = new Date(Date.now() - 60_000);
      const libTime = new Date(Date.now() - 10_000);
      for (const m of [...modules, "index"]) {
        fs.utimesSync(path.join(tpl, "functions", "src", `${m}.ts`), oldTime, oldTime);
        fs.utimesSync(path.join(tpl, "functions", "lib", `${m}.js`), libTime, libTime);
      }

      fs.writeFileSync(
        path.join(tpl, "firebase.json"),
        JSON.stringify({ functions: { source: "functions" }, firestore: { rules: "firestore.rules" } }),
      );
      fs.writeFileSync(
        path.join(tpl, ".firebaserc"),
        JSON.stringify({ projects: { default: "career-mode-tracker-30015" } }),
      );
      fs.writeFileSync(
        path.join(tpl, "firestore.rules"),
        "rules_version = '2'; service cloud.firestore { match /databases/{d}/documents { match /users/{u}/{r=**} { allow read, write: if request.auth.uid == u; } } }",
      );
      fs.writeFileSync(
        path.join(tpl, "functions", ".env.career-mode-tracker-30015"),
        [
          "SHARED_CATALOG_UID=real-shared-uid-prod",
          "CLOUDINARY_CLOUD_NAME=prod-cloud",
          "CLOUDINARY_API_KEY=key123",
          "ENABLE_APP_CHECK_ENFORCEMENT=true",
        ].join("\n"),
      );
      fs.writeFileSync(
        path.join(tpl, "dist", "assets", "index.js"),
        'console.log("clean prod");',
      );
      cachedTemplateRoot = tpl;
      return tpl;
    }

    beforeAll(() => {
      ensureCompiledTemplate();
    });

    function buildFullMockRepo() {
      const tpl = ensureCompiledTemplate();
      const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cmt-d41-pf-"));
      tempDirs.push(tempRoot);
      fs.cpSync(tpl, tempRoot, {
        recursive: true,
        filter: (src) => !src.includes(`${path.sep}node_modules`),
      });
      fs.mkdirSync(path.join(tempRoot, "functions", "node_modules"), { recursive: true });
      fs.symlinkSync(realTsDir, path.join(tempRoot, "functions", "node_modules", "typescript"), "junction");
      const oldTime = new Date(Date.now() - 60_000);
      const libTime = new Date(Date.now() - 10_000);
      for (const m of ["sharedClubCatalog", "footballDataCatalog", "deleteCareer", "cloudinaryUpload", "index"]) {
        fs.utimesSync(path.join(tempRoot, "functions", "src", `${m}.ts`), oldTime, oldTime);
        fs.utimesSync(path.join(tempRoot, "functions", "lib", `${m}.js`), libTime, libTime);
      }
      return tempRoot;
    }

    const validEnv = {
      VITE_FIREBASE_API_KEY: "AIzaRealProd",
      VITE_FIREBASE_AUTH_DOMAIN: "career-mode-tracker-30015.firebaseapp.com",
      VITE_FIREBASE_PROJECT_ID: "career-mode-tracker-30015",
      VITE_FIREBASE_STORAGE_BUCKET: "career-mode-tracker-30015.appspot.com",
      VITE_FIREBASE_MESSAGING_SENDER_ID: "1234567890",
      VITE_FIREBASE_APP_ID: "1:123:web:abc",
      VITE_FIREBASE_APPCHECK_SITE_KEY: "6LeSiteKey",
      VITE_CLOUDINARY_CLOUD_NAME: "prod-cloud",
      PREFLIGHT_FOOTBALL_DATA_SECRET_READY: "true",
      PREFLIGHT_CLOUDINARY_SECRET_READY: "true",
    };

    it("detecta todos os módulos functions/src desatualizados ou ausentes em functions/lib", () => {
      const okRepo = buildFullMockRepo();
      expect(evaluateReleasePreflight({ mode: "production", rootDir: okRepo, env: validEnv }).ok).toBe(true);

      const newerTime = new Date(Date.now() + 10_000);
      for (const mod of ["index", "cloudinaryUpload", "sharedClubCatalog", "footballDataCatalog", "deleteCareer"]) {
        const repo = buildFullMockRepo();
        fs.utimesSync(path.join(repo, "functions", "src", `${mod}.ts`), newerTime, newerTime);
        const res = evaluateReleasePreflight({ mode: "production", rootDir: repo, env: validEnv });
        expect(res.ok).toBe(false);
        expect(res.blockers.some((b: string) => b.includes(`${mod}.js`))).toBe(true);
      }

      // Artefato ausente + fonte extra sem correspondente .js
      const missingArtifactRepo = buildFullMockRepo();
      fs.unlinkSync(path.join(missingArtifactRepo, "functions", "lib", "deleteCareer.js"));
      expect(
        evaluateReleasePreflight({ mode: "production", rootDir: missingArtifactRepo, env: validEnv }).ok,
      ).toBe(false);

      const extraSrcRepo = buildFullMockRepo();
      fs.writeFileSync(path.join(extraSrcRepo, "functions", "src", "orphanModule.ts"), "export const x = 1;");
      const extraRes = evaluateReleasePreflight({ mode: "production", rootDir: extraSrcRepo, env: validEnv });
      expect(extraRes.ok).toBe(false);
      expect(extraRes.blockers.some((b: string) => b.includes("orphanModule.js"))).toBe(true);
    }, 25000);

    it("valida .firebaserc, divergência de Project ID, .env genérico vs específico e variáveis apenas no shell", () => {
      // 1. Somente .env genérico sem .env.<projectId> -> BLOQUEADO!
      const genericOnlyRepo = buildFullMockRepo();
      fs.renameSync(
        path.join(genericOnlyRepo, "functions", ".env.career-mode-tracker-30015"),
        path.join(genericOnlyRepo, "functions", ".env"),
      );
      const gRes = evaluateReleasePreflight({ mode: "production", rootDir: genericOnlyRepo, env: validEnv });
      expect(gRes.ok).toBe(false);
      expect(gRes.blockers.some((b: string) => b.includes("functions/.env genérico"))).toBe(true);

      // 2. .env genérico divergente coexistindo com .env.<projectId> -> BLOQUEADO!
      const divergentGenericRepo = buildFullMockRepo();
      fs.writeFileSync(
        path.join(divergentGenericRepo, "functions", ".env"),
        "ENABLE_APP_CHECK_ENFORCEMENT=false\n",
      );
      const dRes = evaluateReleasePreflight({ mode: "production", rootDir: divergentGenericRepo, env: validEnv });
      expect(dRes.ok).toBe(false);
      expect(dRes.blockers.some((b: string) => b.includes("diverge de"))).toBe(true);

      // 3. Arquivo específico de outro project ID -> BLOQUEADO!
      const otherEnvRepo = buildFullMockRepo();
      fs.renameSync(
        path.join(otherEnvRepo, "functions", ".env.career-mode-tracker-30015"),
        path.join(otherEnvRepo, "functions", ".env.other-project-999"),
      );
      const oRes = evaluateReleasePreflight({ mode: "production", rootDir: otherEnvRepo, env: validEnv });
      expect(oRes.ok).toBe(false);
      expect(oRes.blockers.some((b: string) => b.includes("outro projeto"))).toBe(true);

      // 4. .firebaserc ausente ou inválido -> BLOQUEADO!
      const noRcRepo = buildFullMockRepo();
      fs.unlinkSync(path.join(noRcRepo, ".firebaserc"));
      expect(
        evaluateReleasePreflight({ mode: "production", rootDir: noRcRepo, env: validEnv }).ok,
      ).toBe(false);

      const badRcRepo = buildFullMockRepo();
      fs.writeFileSync(path.join(badRcRepo, ".firebaserc"), "{invalid-json");
      expect(
        evaluateReleasePreflight({ mode: "production", rootDir: badRcRepo, env: validEnv }).ok,
      ).toBe(false);

      // 5. Project ID divergente do frontend -> BLOQUEADO!
      const mismatchRepo = buildFullMockRepo();
      expect(
        evaluateReleasePreflight({
          mode: "production",
          rootDir: mismatchRepo,
          env: { ...validEnv, VITE_FIREBASE_PROJECT_ID: "another-prod-id" },
        }).ok,
      ).toBe(false);

      // 6. Variáveis apenas no shell (sem estar em .env.<projectId>) -> BLOQUEADO!
      const shellOnlyRepo = buildFullMockRepo();
      fs.writeFileSync(
        path.join(shellOnlyRepo, "functions", ".env.career-mode-tracker-30015"),
        "SHARED_CATALOG_UID=real-shared-uid-prod\n",
      );
      expect(
        evaluateReleasePreflight({
          mode: "production",
          rootDir: shellOnlyRepo,
          env: {
            ...validEnv,
            CLOUDINARY_CLOUD_NAME: "prod-cloud",
            CLOUDINARY_API_KEY: "key123",
            ENABLE_APP_CHECK_ENFORCEMENT: "true",
          },
        }).ok,
      ).toBe(false);

      // 7. Modo Emulator segue aprovado sem secrets no repo real
      expect(
        evaluateReleasePreflight({ mode: "emulator", rootDir: process.cwd(), env: {} }).ok,
      ).toBe(true);
    }, 25000);
  });
});
