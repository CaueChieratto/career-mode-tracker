import { randomUUID } from "node:crypto";
import { Timestamp } from "firebase-admin/firestore";
import { ApiError } from "../errors.js";
import { getAdminFirestore } from "../firebaseAdmin.js";
import {
  CLOUDINARY_RATE_LIMIT_LOCK_TTL_MS,
  CLOUDINARY_RATE_LIMIT_MAX_CONCURRENT,
  CLOUDINARY_RATE_LIMIT_MAX_PER_WINDOW,
  CLOUDINARY_RATE_LIMIT_RECORD_TTL_MS,
  CLOUDINARY_RATE_LIMIT_WINDOW_MS,
  type DistributedRateLimitRecord,
  type DistributedRateLimiter,
} from "./constants.js";
import { sanitizeUidSegment } from "./imageValidation.js";

function pruneActiveLeases(
  current: Partial<DistributedRateLimitRecord> | undefined,
  nowMs: number,
): Record<string, number> {
  const active: Record<string, number> = {};
  const rawLeases = current?.activeLeases;
  if (rawLeases && typeof rawLeases === "object" && !Array.isArray(rawLeases)) {
    for (const [k, startedAt] of Object.entries(rawLeases)) {
      if (
        typeof startedAt === "number" &&
        Number.isFinite(startedAt) &&
        nowMs - startedAt < CLOUDINARY_RATE_LIMIT_LOCK_TTL_MS
      ) {
        active[k] = startedAt;
      }
    }
    return active;
  }

  const legacyInFlight =
    typeof current?.inFlight === "number" &&
    Number.isFinite(current.inFlight) &&
    current.inFlight > 0 &&
    typeof current.inFlightUpdatedAtMs === "number" &&
    nowMs - current.inFlightUpdatedAtMs < CLOUDINARY_RATE_LIMIT_LOCK_TTL_MS
      ? current.inFlight
      : 0;
  for (let i = 0; i < legacyInFlight; i += 1) {
    active[`legacy_${i}`] = current?.inFlightUpdatedAtMs ?? nowMs;
  }
  return active;
}

export function transitionDistributedRateLimitAcquire(
  current: Partial<DistributedRateLimitRecord> | undefined,
  nowMs: number,
  leaseId: string = randomUUID(),
  limits: { maxConcurrent: number; maxPerWindow: number } = {
    maxConcurrent: CLOUDINARY_RATE_LIMIT_MAX_CONCURRENT,
    maxPerWindow: CLOUDINARY_RATE_LIMIT_MAX_PER_WINDOW,
  },
): DistributedRateLimitRecord {
  const prevWindowStart =
    typeof current?.windowStartMs === "number" ? current.windowStartMs : 0;
  const expiredWindow =
    !prevWindowStart || nowMs - prevWindowStart >= CLOUDINARY_RATE_LIMIT_WINDOW_MS;

  const windowStartMs = expiredWindow ? nowMs : prevWindowStart;
  const count = expiredWindow
    ? 0
    : typeof current?.count === "number"
      ? current.count
      : 0;

  const activeLeases = pruneActiveLeases(current, nowMs);
  const currentInFlight = Object.keys(activeLeases).length;

  if (currentInFlight >= limits.maxConcurrent) {
    throw new ApiError(
      "resource-exhausted",
      "Já existem solicitações em andamento para sua conta. Aguarde alguns instantes.",
    );
  }

  if (count >= limits.maxPerWindow) {
    throw new ApiError(
      "resource-exhausted",
      "Limite de solicitações por minuto atingido. Tente novamente em instantes.",
    );
  }

  activeLeases[leaseId] = nowMs;
  const expiresAtMs = nowMs + CLOUDINARY_RATE_LIMIT_RECORD_TTL_MS;

  return {
    windowStartMs,
    count: count + 1,
    inFlight: Object.keys(activeLeases).length,
    inFlightUpdatedAtMs: nowMs,
    activeLeases,
    expiresAt: Timestamp.fromMillis(expiresAtMs),
    expiresAtMs,
  };
}

export function transitionDistributedRateLimitRelease(
  current: Partial<DistributedRateLimitRecord> | undefined,
  leaseId: string,
  nowMs: number,
): DistributedRateLimitRecord | undefined {
  if (!current) return undefined;
  const activeLeases = pruneActiveLeases(current, nowMs);
  delete activeLeases[leaseId];
  const expiresAtMs =
    typeof current.expiresAtMs === "number"
      ? current.expiresAtMs
      : nowMs + CLOUDINARY_RATE_LIMIT_RECORD_TTL_MS;

  return {
    windowStartMs:
      typeof current.windowStartMs === "number" ? current.windowStartMs : nowMs,
    count: typeof current.count === "number" ? current.count : 0,
    inFlight: Object.keys(activeLeases).length,
    inFlightUpdatedAtMs: nowMs,
    activeLeases,
    expiresAt:
      current.expiresAt instanceof Timestamp
        ? current.expiresAt
        : Timestamp.fromMillis(expiresAtMs),
    expiresAtMs,
  };
}

export function createFirestoreDistributedRateLimiter(
  bucketDocName: "cloudinaryUpload" | "cloudinaryCleanup" = "cloudinaryUpload",
  limits: { maxConcurrent: number; maxPerWindow: number } = {
    maxConcurrent: CLOUDINARY_RATE_LIMIT_MAX_CONCURRENT,
    maxPerWindow: CLOUDINARY_RATE_LIMIT_MAX_PER_WINDOW,
  },
): DistributedRateLimiter {
  return {
    acquire: async (uid: string, nowMs: number, explicitLeaseId?: string) => {
      const leaseId = explicitLeaseId || randomUUID();
      const db = getAdminFirestore();
      const docRef = db
        .collection("_rateLimits")
        .doc(bucketDocName)
        .collection("users")
        .doc(sanitizeUidSegment(uid));

      await db.runTransaction(async (tx) => {
        const snap = await tx.get(docRef);
        const data = snap.exists
          ? (snap.data() as Partial<DistributedRateLimitRecord>)
          : undefined;
        const next = transitionDistributedRateLimitAcquire(
          data,
          nowMs,
          leaseId,
          limits,
        );
        tx.set(docRef, next);
      });
      return leaseId;
    },
    release: async (uid: string, leaseId: string, nowMs: number) => {
      const db = getAdminFirestore();
      const docRef = db
        .collection("_rateLimits")
        .doc(bucketDocName)
        .collection("users")
        .doc(sanitizeUidSegment(uid));

      await db.runTransaction(async (tx) => {
        const snap = await tx.get(docRef);
        if (!snap.exists) return;
        const data = snap.data() as Partial<DistributedRateLimitRecord>;
        const next = transitionDistributedRateLimitRelease(
          data,
          leaseId,
          nowMs,
        );
        if (next) {
          tx.set(docRef, next);
        }
      });
    },
  };
}
