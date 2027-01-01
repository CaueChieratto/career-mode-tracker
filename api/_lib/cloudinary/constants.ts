import type { Timestamp } from "firebase-admin/firestore";

export const CLOUDINARY_MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024; // Limite de seleção no cliente: 5 MiB
export const CLOUDINARY_VERCEL_MAX_TRANSPORT_BYTES = 4 * 1024 * 1024; // Teto seguro abaixo de 4.5 MB do Vercel Hobby
export const CLOUDINARY_MAX_BASE64_CHARS = 5_592_408; // ~4 MiB decodificado
export const CLOUDINARY_MAX_IMAGE_WIDTH = 4096;
export const CLOUDINARY_MAX_IMAGE_HEIGHT = 4096;
export const CLOUDINARY_MAX_IMAGE_PIXELS =
  CLOUDINARY_MAX_IMAGE_WIDTH * CLOUDINARY_MAX_IMAGE_HEIGHT;

export const CLOUDINARY_ALLOWED_FORMATS = ["png", "jpg", "jpeg", "webp"] as const;
export const CLOUDINARY_ALLOWED_PURPOSES = [
  "clubBadge",
  "careerBadge",
  "teamBadge",
  "editTeamsBadge",
] as const;
export const CLOUDINARY_CAREER_BOUND_PURPOSES = new Set<CloudinaryUploadPurpose>([
  "careerBadge",
  "teamBadge",
  "editTeamsBadge",
]);

export const CLOUDINARY_RATE_LIMIT_WINDOW_MS = 60_000;
export const CLOUDINARY_RATE_LIMIT_MAX_PER_WINDOW = 10;
export const CLOUDINARY_RATE_LIMIT_MAX_CONCURRENT = 2;
export const CLOUDINARY_RATE_LIMIT_LOCK_TTL_MS = 45_000;
export const CLOUDINARY_RATE_LIMIT_RECORD_TTL_MS = 24 * 60 * 60 * 1000;
export const CLOUDINARY_CLEANUP_RATE_LIMIT_MAX_PER_WINDOW = 15;
export const CLOUDINARY_CLEANUP_RATE_LIMIT_MAX_CONCURRENT = 2;
export const CLOUDINARY_RECEIPT_TTL_MS = 24 * 60 * 60 * 1000;
export const CLOUDINARY_PERSISTING_LOCK_TTL_MS = 45_000;
export const CLOUDINARY_PERSISTING_MAX_RENEWALS = 4;
export const CLOUDINARY_UPLOAD_TIMEOUT_MS = 20_000;
export const CLOUDINARY_MAX_RECOVERY_ATTEMPTS = 5;
export const CLOUDINARY_RECOVERY_BASE_BACKOFF_MS = 30_000;
export const CLOUDINARY_RECOVERY_MAX_BACKOFF_MS = 15 * 60_000;
export const CLOUDINARY_ABANDONED_PENDING_TTL_MS = 10 * 60_000;
export const CLOUDINARY_RECOVERY_BATCH_LIMIT = 25;
export const CLOUDINARY_RECOVERY_MAX_SCAN_DOCS = 250;
export const CLOUDINARY_MAX_RECOVERY_REACTIVATIONS = 2;
export const CLOUDINARY_REACTIVATION_COOLDOWN_MS = 30 * 60_000;
export const CLOUDINARY_SCHEDULER_CURSOR_LEASE_TTL_MS = 60_000;
export const CLOUDINARY_MAX_PERSISTED_USER_CURSORS = 500;

export type DetectedImageFormat = "png" | "jpeg" | "webp";
export type CloudinaryUploadPurpose =
  (typeof CLOUDINARY_ALLOWED_PURPOSES)[number];

export interface UploadBadgeImageResult {
  secureUrl: string;
  publicId: string;
  format: string;
  bytes: number;
}

export interface ConfirmBadgePersistenceResult {
  ok: boolean;
  publicId: string;
  persistenceToken?: string;
  expiresAtMs?: number;
}

export interface CleanupFailedBadgeUploadResult {
  deleted: boolean;
  status: "deleted" | "not_found" | "already_cleaned";
  publicId: string;
}

export interface DistributedRateLimitRecord {
  windowStartMs: number;
  count: number;
  inFlight: number;
  inFlightUpdatedAtMs: number;
  activeLeases?: Record<string, number>;
  expiresAt?: Timestamp;
  expiresAtMs: number;
}

export interface DistributedRateLimiter {
  acquire(uid: string, nowMs: number, leaseId?: string): Promise<string>;
  release(uid: string, leaseId: string, nowMs: number): Promise<void>;
}

export type UploadReceiptState =
  | "reserved"
  | "upload_started"
  | "upload_failed"
  | "pending_persistence"
  | "persisting"
  | "confirmed"
  | "cleaning_in_progress"
  | "compensation_pending"
  | "cleanup_failed"
  | "cleanup_exhausted"
  | "cleaned";

export interface ReconcilePendingBadgeUploadsResult {
  scanned: number;
  cleaned: number;
  notFound: number;
  referencedPromoted: number;
  failed: number;
  deferred: number;
}

export interface ReactivateExhaustedBadgeReceiptsResult {
  scanned: number;
  reactivated: number;
  skippedCooldown: number;
  skippedMaxReactivations: number;
}

export interface UploadReceiptRecord {
  uid: string;
  publicId: string;
  secureUrl: string;
  purpose: CloudinaryUploadPurpose;
  careerId: string | null;
  state: UploadReceiptState;
  persistenceToken?: string | null;
  persistingStartedAtMs?: number | null;
  persistingLeaseExpiresAtMs?: number | null;
  persistingRenewCount?: number;
  cleaningLeaseId?: string | null;
  cleaningStartedAtMs?: number | null;
  recoveryAttempts?: number;
  lastRecoveryErrorCode?: string | null;
  nextRecoveryAtMs?: number | null;
  cleanupExhaustedAtMs?: number | null;
  reactivationCount?: number;
  lastReactivatedAtMs?: number | null;
  lastCompensationOutcome?:
    | "deleted"
    | "not_found"
    | "pending"
    | "failed"
    | "unknown"
    | null;
  createdAtMs: number;
  updatedAtMs: number;
  expiresAt?: Timestamp;
  expiresAtMs: number;
}

export interface UploadReceiptStore {
  reserveUpload?: (record: UploadReceiptRecord) => Promise<void>;
  completeUpload?: (options: {
    uid: string;
    publicId: string;
    secureUrl: string;
    nowMs: number;
  }) => Promise<void>;
  markUploadFailed?: (options: {
    uid: string;
    publicId: string;
    nowMs: number;
  }) => Promise<void>;
  markCompensationPending?: (options: {
    uid: string;
    publicId: string;
    secureUrl: string;
    purpose: CloudinaryUploadPurpose;
    careerId: string | null;
    nowMs: number;
  }) => Promise<void>;
  markCompensated?: (options: {
    uid: string;
    publicId: string;
    nowMs: number;
    resultState: "cleaned" | "cleanup_failed";
    lastRecoveryErrorCode?: string | null;
    nextRecoveryAtMs?: number | null;
    lastCompensationOutcome?:
      | "deleted"
      | "not_found"
      | "pending"
      | "failed"
      | "unknown"
      | null;
    incrementRecoveryAttempt?: boolean;
  }) => Promise<void>;
  listRecoverableReceipts?: (options: {
    uid?: string;
    nowMs: number;
    limit?: number;
  }) => Promise<UploadReceiptRecord[]>;
  reactivateExhaustedReceipts?: (options: {
    uid?: string;
    nowMs: number;
    limit?: number;
    cooldownMs?: number;
    maxReactivations?: number;
  }) => Promise<ReactivateExhaustedBadgeReceiptsResult>;
  createPending: (record: UploadReceiptRecord) => Promise<void>;
  beginPersistence: (options: {
    uid: string;
    publicId: string;
    nowMs: number;
    persistenceToken: string;
  }) => Promise<void>;
  renewPersistence?: (options: {
    uid: string;
    publicId: string;
    nowMs: number;
    persistenceToken: string;
  }) => Promise<{ expiresAtMs: number }>;
  commitPersistence: (options: {
    uid: string;
    publicId: string;
    nowMs: number;
    persistenceToken: string;
  }) => Promise<void>;
  acquireCleanup: (options: {
    uid: string;
    publicId: string;
    nowMs: number;
    cleanLeaseId: string;
    persistenceToken?: string;
    imageUrl?: string;
  }) => Promise<
    | { outcome: "already_cleaned" }
    | { outcome: "acquired"; receipt: UploadReceiptRecord }
  >;
  confirmCleanupStillLocked: (options: {
    uid: string;
    publicId: string;
    cleanLeaseId: string;
  }) => Promise<boolean>;
  markReferenced: (options: {
    uid: string;
    publicId: string;
    cleanLeaseId: string;
    nowMs: number;
  }) => Promise<void>;
  finishCleanup: (options: {
    uid: string;
    publicId: string;
    cleanLeaseId: string;
    nowMs: number;
    resultState: "cleaned" | "cleanup_failed";
    lastRecoveryErrorCode?: string | null;
    lastCompensationOutcome?:
      | "deleted"
      | "not_found"
      | "pending"
      | "failed"
      | "unknown"
      | null;
  }) => Promise<void>;
}

export type CloudinaryUpstreamFetcher = (
  url: string,
  init: {
    method: "POST";
    body: FormData;
    signal: AbortSignal;
  },
) => Promise<{
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}>;

export const EXTENSION_BY_DETECTED: Record<
  DetectedImageFormat,
  readonly string[]
> = {
  png: ["png"],
  jpeg: ["jpg", "jpeg"],
  webp: ["webp"],
};

export const MIME_BY_DETECTED: Record<DetectedImageFormat, string> = {
  png: "image/png",
  jpeg: "image/jpeg",
  webp: "image/webp",
};
