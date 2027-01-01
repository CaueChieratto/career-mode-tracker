import { ApiError } from "../errors.js";
import {
  isVercelRuntimeEnvironment,
  resolveFirebaseProjectId,
} from "../firebaseAdmin.js";
import type {
  DistributedRateLimiter,
  UploadReceiptRecord,
  UploadReceiptStore,
} from "./constants.js";

const localDevReceipts = new Map<string, UploadReceiptRecord>();

export function resetLocalDevCloudinaryReceiptsForTest(): void {
  localDevReceipts.clear();
}

export function createLocalDevNoAdminFallbackDeps(bearerToken: string | null): {
  rateLimiter: DistributedRateLimiter;
  receiptStore: UploadReceiptStore;
  verifyCareerOwnership: (uid: string, careerId: string) => Promise<boolean>;
  isBadgeStillReferenced: (uid: string, publicId: string) => Promise<boolean>;
} {
  return {
    rateLimiter: {
      acquire: async (_uid, nowMs, leaseId) => leaseId || `local-${nowMs}`,
      release: async () => {},
    },
    receiptStore: {
      reserveUpload: async (record) => {
        localDevReceipts.set(`${record.uid}:${record.publicId}`, { ...record });
      },
      completeUpload: async ({ uid, publicId, secureUrl, nowMs }) => {
        const key = `${uid}:${publicId}`;
        const existing = localDevReceipts.get(key);
        if (existing) {
          localDevReceipts.set(key, {
            ...existing,
            secureUrl,
            state: "pending_persistence",
            updatedAtMs: nowMs,
          });
        }
      },
      markUploadFailed: async ({ uid, publicId, nowMs }) => {
        const key = `${uid}:${publicId}`;
        const existing = localDevReceipts.get(key);
        if (existing) {
          localDevReceipts.set(key, {
            ...existing,
            state: "upload_failed",
            updatedAtMs: nowMs,
          });
        }
      },
      markCompensationPending: async ({ uid, publicId, nowMs }) => {
        const key = `${uid}:${publicId}`;
        const existing = localDevReceipts.get(key);
        if (existing) {
          localDevReceipts.set(key, {
            ...existing,
            state: "compensation_pending",
            updatedAtMs: nowMs,
          });
        }
      },
      markCompensated: async ({ uid, publicId, nowMs, resultState }) => {
        const key = `${uid}:${publicId}`;
        const existing = localDevReceipts.get(key);
        if (existing) {
          localDevReceipts.set(key, {
            ...existing,
            state: resultState,
            updatedAtMs: nowMs,
          });
        }
      },
      createPending: async (record) => {
        localDevReceipts.set(`${record.uid}:${record.publicId}`, { ...record });
      },
      beginPersistence: async ({ uid, publicId, nowMs, persistenceToken }) => {
        const key = `${uid}:${publicId}`;
        const existing = localDevReceipts.get(key);
        if (!existing) {
          if (isVercelRuntimeEnvironment()) {
            localDevReceipts.set(key, {
              uid,
              publicId,
              purpose: "clubBadge",
              careerId: null,
              secureUrl: "",
              state: "persisting",
              persistenceToken,
              persistingStartedAtMs: nowMs,
              persistingLeaseExpiresAtMs: nowMs + 45_000,
              createdAtMs: nowMs,
              updatedAtMs: nowMs,
              expiresAtMs: nowMs + 86_400_000,
            });
            return;
          }
          throw new ApiError(
            "failed-precondition",
            "Recibo de envio não encontrado para iniciar persistência.",
          );
        }
        if (
          existing.state !== "pending_persistence" &&
          existing.state !== "persisting"
        ) {
          throw new ApiError(
            "failed-precondition",
            "Estado do recibo inválido para persistência.",
          );
        }
        localDevReceipts.set(key, {
          ...existing,
          state: "persisting",
          persistenceToken,
          persistingStartedAtMs: nowMs,
          persistingLeaseExpiresAtMs: nowMs + 45_000,
          updatedAtMs: nowMs,
        });
      },
      renewPersistence: async ({ uid, publicId, nowMs, persistenceToken }) => {
        const key = `${uid}:${publicId}`;
        const existing = localDevReceipts.get(key);
        if (
          !existing ||
          existing.state !== "persisting" ||
          existing.persistenceToken !== persistenceToken
        ) {
          throw new ApiError(
            "failed-precondition",
            "Lease de persistência inválido ou expirado.",
          );
        }
        const expiresAtMs = nowMs + 45_000;
        localDevReceipts.set(key, {
          ...existing,
          persistingStartedAtMs: nowMs,
          persistingLeaseExpiresAtMs: expiresAtMs,
          updatedAtMs: nowMs,
        });
        return { expiresAtMs };
      },
      commitPersistence: async ({ uid, publicId, nowMs, persistenceToken }) => {
        const key = `${uid}:${publicId}`;
        const existing = localDevReceipts.get(key);
        if (!existing && isVercelRuntimeEnvironment()) {
          return;
        }
        if (
          !existing ||
          existing.state !== "persisting" ||
          existing.persistenceToken !== persistenceToken
        ) {
          throw new ApiError(
            "failed-precondition",
            "Lease de persistência inválido para confirmar gravação.",
          );
        }
        localDevReceipts.set(key, {
          ...existing,
          state: "confirmed",
          updatedAtMs: nowMs,
        });
      },
      acquireCleanup: async ({ uid, publicId, nowMs, cleanLeaseId }) => {
        const key = `${uid}:${publicId}`;
        const existing = localDevReceipts.get(key);
        if (!existing) {
          throw new ApiError("failed-precondition", "Recibo não encontrado.");
        }
        if (existing.state === "cleaned") {
          return { outcome: "already_cleaned" };
        }
        if (existing.state === "confirmed") {
          throw new ApiError(
            "failed-precondition",
            "Imagem já confirmada em registro persistido.",
          );
        }
        const next: UploadReceiptRecord = {
          ...existing,
          state: "cleaning_in_progress",
          cleaningLeaseId: cleanLeaseId,
          cleaningStartedAtMs: nowMs,
          updatedAtMs: nowMs,
        };
        localDevReceipts.set(key, next);
        return { outcome: "acquired", receipt: next };
      },
      confirmCleanupStillLocked: async ({ uid, publicId, cleanLeaseId }) => {
        const existing = localDevReceipts.get(`${uid}:${publicId}`);
        return Boolean(existing && existing.cleaningLeaseId === cleanLeaseId);
      },
      markReferenced: async ({ uid, publicId, nowMs }) => {
        const key = `${uid}:${publicId}`;
        const existing = localDevReceipts.get(key);
        if (existing) {
          localDevReceipts.set(key, {
            ...existing,
            state: "confirmed",
            cleaningLeaseId: null,
            updatedAtMs: nowMs,
          });
        }
      },
      finishCleanup: async ({ uid, publicId, nowMs, resultState }) => {
        const key = `${uid}:${publicId}`;
        const existing = localDevReceipts.get(key);
        if (existing) {
          localDevReceipts.set(key, {
            ...existing,
            state: resultState,
            cleaningLeaseId: null,
            updatedAtMs: nowMs,
          });
        }
      },
    },
    verifyCareerOwnership: async (uid, careerId) => {
      const projectId = resolveFirebaseProjectId();
      if (!projectId || !bearerToken) return false;
      const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/users/${encodeURIComponent(uid)}/careers/${encodeURIComponent(careerId)}?mask.fieldPaths=__name__`;
      const res = await fetch(url, {
        method: "GET",
        headers: { Authorization: `Bearer ${bearerToken}` },
      });
      return res.ok;
    },
    isBadgeStillReferenced: async () => false,
  };
}
