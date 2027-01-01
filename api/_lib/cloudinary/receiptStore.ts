import { randomUUID } from "node:crypto";
import {
  FieldPath,
  Timestamp,
  type DocumentReference,
  type Firestore,
  type QueryDocumentSnapshot,
} from "firebase-admin/firestore";
import { ApiError } from "../errors.js";
import { getAdminFirestore } from "../firebaseAdmin.js";
import {
  CLOUDINARY_ABANDONED_PENDING_TTL_MS,
  CLOUDINARY_MAX_PERSISTED_USER_CURSORS,
  CLOUDINARY_MAX_RECOVERY_ATTEMPTS,
  CLOUDINARY_MAX_RECOVERY_REACTIVATIONS,
  CLOUDINARY_PERSISTING_LOCK_TTL_MS,
  CLOUDINARY_PERSISTING_MAX_RENEWALS,
  CLOUDINARY_RATE_LIMIT_LOCK_TTL_MS,
  CLOUDINARY_REACTIVATION_COOLDOWN_MS,
  CLOUDINARY_RECEIPT_TTL_MS,
  CLOUDINARY_RECOVERY_BASE_BACKOFF_MS,
  CLOUDINARY_RECOVERY_BATCH_LIMIT,
  CLOUDINARY_RECOVERY_MAX_BACKOFF_MS,
  CLOUDINARY_RECOVERY_MAX_SCAN_DOCS,
  CLOUDINARY_SCHEDULER_CURSOR_LEASE_TTL_MS,
  type ReactivateExhaustedBadgeReceiptsResult,
  type UploadReceiptRecord,
  type UploadReceiptState,
  type UploadReceiptStore,
} from "./constants.js";
import {
  extractReceiptIdFromPublicId,
  sanitizeUidSegment,
} from "./imageValidation.js";

export interface MultiUserSchedulerCursorState {
  generation: number;
  lastUserId: string | null;
  userDocCursors: Record<string, string>;
  activeLeaseId: string | null;
  leaseExpiresAtMs: number | null;
  updatedAtMs: number;
}

export interface MultiUserRoundRobinProgress {
  lastVisitedUserId: string | null;
  userDocCursors: Record<string, string>;
  scannedDocs: number;
}

export function computeRecoveryBackoffMs(attemptsAfterIncrement: number): number {
  const exponent = Math.max(0, attemptsAfterIncrement - 1);
  return Math.min(
    CLOUDINARY_RECOVERY_MAX_BACKOFF_MS,
    CLOUDINARY_RECOVERY_BASE_BACKOFF_MS * Math.pow(2, exponent),
  );
}

export function resolvePersistingLeaseExpiry(
  cur: Partial<UploadReceiptRecord>,
): number {
  if (
    typeof cur.persistingLeaseExpiresAtMs === "number" &&
    Number.isFinite(cur.persistingLeaseExpiresAtMs)
  ) {
    return cur.persistingLeaseExpiresAtMs;
  }
  const startedAt =
    typeof cur.persistingStartedAtMs === "number"
      ? cur.persistingStartedAtMs
      : 0;
  return startedAt + CLOUDINARY_PERSISTING_LOCK_TTL_MS;
}

export function isReceiptEligibleForRecovery(
  cur: Partial<UploadReceiptRecord> | undefined,
  nowMs: number,
): boolean {
  if (
    !cur ||
    typeof cur.uid !== "string" ||
    !cur.uid.trim() ||
    typeof cur.publicId !== "string" ||
    !cur.publicId.trim()
  ) {
    return false;
  }
  const state = cur.state;
  if (
    state === "confirmed" ||
    state === "cleaned" ||
    state === "cleanup_exhausted"
  ) {
    return false;
  }
  if (typeof cur.expiresAtMs === "number" && nowMs > cur.expiresAtMs) {
    return false;
  }
  const attempts =
    typeof cur.recoveryAttempts === "number" ? cur.recoveryAttempts : 0;
  if (attempts >= CLOUDINARY_MAX_RECOVERY_ATTEMPTS) {
    return false;
  }
  if (typeof cur.nextRecoveryAtMs === "number" && nowMs < cur.nextRecoveryAtMs) {
    return false;
  }

  const updatedAtMs = typeof cur.updatedAtMs === "number" ? cur.updatedAtMs : 0;
  if (state === "upload_started" || state === "reserved") {
    return nowMs - updatedAtMs >= CLOUDINARY_RATE_LIMIT_LOCK_TTL_MS;
  }
  if (state === "cleaning_in_progress") {
    const cleanStarted =
      typeof cur.cleaningStartedAtMs === "number"
        ? cur.cleaningStartedAtMs
        : updatedAtMs;
    return nowMs - cleanStarted >= CLOUDINARY_RATE_LIMIT_LOCK_TTL_MS;
  }
  if (state === "persisting") {
    return nowMs >= resolvePersistingLeaseExpiry(cur);
  }
  if (state === "pending_persistence") {
    return nowMs - updatedAtMs >= CLOUDINARY_ABANDONED_PENDING_TTL_MS;
  }
  return (
    state === "upload_failed" ||
    state === "compensation_pending" ||
    state === "cleanup_failed"
  );
}

export function rotateUserRefsFromCursor<T extends { id: string }>(
  userRefs: T[],
  lastUserId: string | null | undefined,
): T[] {
  const sorted = [...userRefs].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
  if (!lastUserId || sorted.length <= 1) return sorted;
  const nextIdx = sorted.findIndex((ref) => ref.id > lastUserId);
  if (nextIdx <= 0) return sorted;
  return [...sorted.slice(nextIdx), ...sorted.slice(0, nextIdx)];
}

export async function collectMultiUserFairRoundRobin<
  TUser extends { id: string; path: string },
  TDoc extends { id: string },
  TItem,
>(options: {
  userRefs: TUser[];
  lastUserId: string | null;
  initialUserDocCursors?: Record<string, string>;
  limit: number;
  maxScanBudget: number;
  singleUserPageSize: number;
  isMultiUser: boolean;
  fetchUserPage: (
    userRef: TUser,
    cursor: TDoc | string | null,
    pageLimit: number,
  ) => Promise<TDoc[]>;
  extractItemsFromDocs: (
    userRef: TUser,
    docs: TDoc[],
  ) => Array<{ docId: string; item: TItem }>;
  onEmitItem: (userRef: TUser, item: TItem) => Promise<void> | void;
  shouldStop: () => boolean;
  onUserQueryError?: (userRef: TUser, error: unknown) => void;
  progressOut?: MultiUserRoundRobinProgress;
}): Promise<{
  lastVisitedUserId: string | null;
  scannedDocs: number;
  nextUserDocCursors: Record<string, string>;
}> {
  const orderedUsers = options.isMultiUser
    ? rotateUserRefsFromCursor(options.userRefs, options.lastUserId)
    : [...options.userRefs];

  const nextUserDocCursors: Record<string, string> = {};
  if (options.initialUserDocCursors) {
    for (const [k, v] of Object.entries(options.initialUserDocCursors)) {
      if (typeof v === "string" && v.trim()) {
        nextUserDocCursors[k] = v;
      }
    }
  }

  if (orderedUsers.length === 0 || options.limit <= 0) {
    if (options.progressOut) {
      options.progressOut.lastVisitedUserId = null;
      options.progressOut.scannedDocs = 0;
      options.progressOut.userDocCursors = nextUserDocCursors;
    }
    return { lastVisitedUserId: null, scannedDocs: 0, nextUserDocCursors };
  }

  const stepPageSize = !options.isMultiUser
    ? options.singleUserPageSize
    : Math.max(
        5,
        Math.min(
          25,
          Math.floor(
            options.maxScanBudget / Math.max(orderedUsers.length * 2, 2),
          ),
        ),
      );

  const perUserRoundCap = !options.isMultiUser
    ? options.limit
    : Math.max(1, Math.ceil(options.limit / Math.min(orderedUsers.length, 5)));

  const userCursors = new Map<string, TDoc | string | null>();
  for (const u of orderedUsers) {
    const saved = nextUserDocCursors[u.id];
    if (saved) userCursors.set(u.path, saved);
  }

  const exhaustedUsers = new Set<string>();
  const bufferedItems = new Map<
    string,
    Array<{ docId: string; prevCursor: string | null; item: TItem }>
  >();

  let totalScannedDocs = 0;
  let lastVisitedUserId: string | null = null;

  const syncProgressOut = () => {
    if (options.progressOut) {
      options.progressOut.lastVisitedUserId = lastVisitedUserId;
      options.progressOut.scannedDocs = totalScannedDocs;
      options.progressOut.userDocCursors = { ...nextUserDocCursors };
    }
  };

  while (!options.shouldStop()) {
    let progressedThisRound = false;

    for (const userRef of orderedUsers) {
      if (options.shouldStop()) break;
      const pathKey = userRef.path;
      const buf = bufferedItems.get(pathKey) ?? [];

      if (
        buf.length === 0 &&
        !exhaustedUsers.has(pathKey) &&
        totalScannedDocs < options.maxScanBudget
      ) {
        const remainingBudget = options.maxScanBudget - totalScannedDocs;
        const fetchLimit = Math.min(stepPageSize, remainingBudget);
        if (fetchLimit > 0) {
          try {
            const rawCursor = userCursors.get(pathKey) ?? null;
            const prevCursorId =
              typeof rawCursor === "string"
                ? rawCursor
                : rawCursor
                  ? rawCursor.id
                  : null;
            const docs = await options.fetchUserPage(
              userRef,
              rawCursor,
              fetchLimit,
            );
            lastVisitedUserId = userRef.id;
            if (docs.length === 0) {
              exhaustedUsers.add(pathKey);
              delete nextUserDocCursors[userRef.id];
            } else {
              progressedThisRound = true;
              totalScannedDocs += docs.length;
              const pageLastDoc = docs[docs.length - 1];
              userCursors.set(pathKey, pageLastDoc);

              const extracted = options.extractItemsFromDocs(userRef, docs);
              const extractedById = new Map<string, TItem>();
              for (const entry of extracted) {
                extractedById.set(entry.docId, entry.item);
              }

              let rollingPrevId: string | null = prevCursorId;
              for (const d of docs) {
                const matched = extractedById.get(d.id);
                if (matched !== undefined) {
                  buf.push({
                    docId: d.id,
                    prevCursor: rollingPrevId,
                    item: matched,
                  });
                }
                rollingPrevId = d.id;
              }
              if (buf.length > 0) bufferedItems.set(pathKey, buf);
              if (docs.length < fetchLimit) exhaustedUsers.add(pathKey);

              if (buf.length > 0) {
                if (buf[0].prevCursor) {
                  nextUserDocCursors[userRef.id] = buf[0].prevCursor;
                } else {
                  delete nextUserDocCursors[userRef.id];
                }
              } else if (exhaustedUsers.has(pathKey)) {
                delete nextUserDocCursors[userRef.id];
              } else {
                nextUserDocCursors[userRef.id] = pageLastDoc.id;
              }
            }
            syncProgressOut();
          } catch (error) {
            lastVisitedUserId = userRef.id;
            exhaustedUsers.add(pathKey);
            syncProgressOut();
            options.onUserQueryError?.(userRef, error);
          }
        }
      }

      let emittedFromUser = 0;
      while (
        buf.length > 0 &&
        emittedFromUser < perUserRoundCap &&
        !options.shouldStop()
      ) {
        const entry = buf.shift()!;
        await options.onEmitItem(userRef, entry.item);
        emittedFromUser += 1;
        progressedThisRound = true;
        lastVisitedUserId = userRef.id;

        if (buf.length > 0) {
          if (buf[0].prevCursor) {
            nextUserDocCursors[userRef.id] = buf[0].prevCursor;
          } else {
            delete nextUserDocCursors[userRef.id];
          }
        } else if (exhaustedUsers.has(pathKey)) {
          delete nextUserDocCursors[userRef.id];
        } else {
          const curDoc = userCursors.get(pathKey);
          const curId =
            typeof curDoc === "string" ? curDoc : curDoc ? curDoc.id : null;
          if (curId) nextUserDocCursors[userRef.id] = curId;
        }
        syncProgressOut();
      }

      if (buf.length === 0) bufferedItems.delete(pathKey);
    }

    if (!progressedThisRound) break;
  }

  syncProgressOut();
  return { lastVisitedUserId, scannedDocs: totalScannedDocs, nextUserDocCursors };
}

function normalizeCoordinatorCursorState(
  raw: unknown,
): MultiUserSchedulerCursorState {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      generation: 0,
      lastUserId: null,
      userDocCursors: {},
      activeLeaseId: null,
      leaseExpiresAtMs: null,
      updatedAtMs: 0,
    };
  }
  const obj = raw as Record<string, unknown>;
  const userDocCursors: Record<string, string> = {};
  if (
    obj.userDocCursors &&
    typeof obj.userDocCursors === "object" &&
    !Array.isArray(obj.userDocCursors)
  ) {
    for (const [k, v] of Object.entries(
      obj.userDocCursors as Record<string, unknown>,
    )) {
      if (typeof k === "string" && k.trim() && typeof v === "string" && v.trim()) {
        userDocCursors[k] = v.trim();
      }
    }
  }
  return {
    generation:
      typeof obj.generation === "number" && Number.isFinite(obj.generation)
        ? obj.generation
        : 0,
    lastUserId:
      typeof obj.lastUserId === "string" && obj.lastUserId.trim()
        ? obj.lastUserId.trim()
        : null,
    userDocCursors,
    activeLeaseId:
      typeof obj.activeLeaseId === "string" && obj.activeLeaseId.trim()
        ? obj.activeLeaseId.trim()
        : null,
    leaseExpiresAtMs:
      typeof obj.leaseExpiresAtMs === "number" &&
      Number.isFinite(obj.leaseExpiresAtMs)
        ? obj.leaseExpiresAtMs
        : null,
    updatedAtMs:
      typeof obj.updatedAtMs === "number" && Number.isFinite(obj.updatedAtMs)
        ? obj.updatedAtMs
        : 0,
  };
}

function pruneAndCapUserDocCursors(
  cursors: Record<string, string>,
  activeUserIds: Set<string>,
): Record<string, string> {
  const result: Record<string, string> = {};
  const entries = Object.entries(cursors).filter(
    ([uidKey, docId]) =>
      activeUserIds.has(uidKey) && typeof docId === "string" && docId.trim(),
  );
  const limited =
    entries.length > CLOUDINARY_MAX_PERSISTED_USER_CURSORS
      ? entries.slice(0, CLOUDINARY_MAX_PERSISTED_USER_CURSORS)
      : entries;
  for (const [uidKey, docId] of limited) {
    result[uidKey] = docId;
  }
  return result;
}

async function acquireMultiUserCoordinatorLease(options: {
  db: Firestore;
  receiptsRoot: DocumentReference;
  stateKey: "reconcileCursorState" | "reactivateCursorState";
  legacyLastUserKey: "reconcileLastUserId" | "reactivateLastUserId";
  leaseId: string;
  nowMs: number;
}): Promise<{
  holdsLease: boolean;
  expectedGeneration: number;
  lastUserId: string | null;
  userDocCursors: Record<string, string>;
}> {
  try {
    return await options.db.runTransaction(async (tx) => {
      const snap = await tx.get(options.receiptsRoot);
      const data = snap.data() as Record<string, unknown> | undefined;
      const cur = normalizeCoordinatorCursorState(data?.[options.stateKey]);
      const fallbackLastUid =
        !cur.lastUserId &&
        typeof data?.[options.legacyLastUserKey] === "string" &&
        String(data?.[options.legacyLastUserKey]).trim()
          ? String(data?.[options.legacyLastUserKey]).trim()
          : cur.lastUserId;

      const otherActiveLease = Boolean(
        cur.activeLeaseId &&
          cur.leaseExpiresAtMs !== null &&
          options.nowMs < cur.leaseExpiresAtMs,
      );

      if (otherActiveLease) {
        return {
          holdsLease: false,
          expectedGeneration: cur.generation,
          lastUserId: fallbackLastUid,
          userDocCursors: { ...cur.userDocCursors },
        };
      }

      const nextGeneration = cur.generation + 1;
      const claimedState: MultiUserSchedulerCursorState = {
        generation: nextGeneration,
        lastUserId: fallbackLastUid,
        userDocCursors: { ...cur.userDocCursors },
        activeLeaseId: options.leaseId,
        leaseExpiresAtMs:
          options.nowMs + CLOUDINARY_SCHEDULER_CURSOR_LEASE_TTL_MS,
        updatedAtMs: options.nowMs,
      };
      const claimedPatch = {
        [options.stateKey]: claimedState,
        [options.legacyLastUserKey]: fallbackLastUid,
        updatedAtMs: options.nowMs,
      };
      if (!snap.exists) tx.set(options.receiptsRoot, claimedPatch);
      else tx.update(options.receiptsRoot, claimedPatch);

      return {
        holdsLease: true,
        expectedGeneration: nextGeneration,
        lastUserId: fallbackLastUid,
        userDocCursors: { ...cur.userDocCursors },
      };
    });
  } catch {
    return {
      holdsLease: false,
      expectedGeneration: 0,
      lastUserId: null,
      userDocCursors: {},
    };
  }
}

async function commitMultiUserCoordinatorProgress(options: {
  db: Firestore;
  receiptsRoot: DocumentReference;
  stateKey: "reconcileCursorState" | "reactivateCursorState";
  legacyLastUserKey: "reconcileLastUserId" | "reactivateLastUserId";
  leaseId: string;
  expectedGeneration: number;
  progress: MultiUserRoundRobinProgress;
  activeUserIds: Set<string>;
  nowMs: number;
}): Promise<void> {
  try {
    await options.db.runTransaction(async (tx) => {
      const snap = await tx.get(options.receiptsRoot);
      const data = snap.data() as Record<string, unknown> | undefined;
      const cur = normalizeCoordinatorCursorState(data?.[options.stateKey]);
      if (
        cur.activeLeaseId !== options.leaseId ||
        cur.generation !== options.expectedGeneration
      ) {
        return;
      }

      const nextLastUserId =
        options.progress.lastVisitedUserId ?? cur.lastUserId ?? null;
      const nextCursors = pruneAndCapUserDocCursors(
        options.progress.userDocCursors,
        options.activeUserIds,
      );

      const committedState: MultiUserSchedulerCursorState = {
        generation: cur.generation + 1,
        lastUserId: nextLastUserId,
        userDocCursors: nextCursors,
        activeLeaseId: null,
        leaseExpiresAtMs: null,
        updatedAtMs: options.nowMs,
      };
      const committedPatch = {
        [options.stateKey]: committedState,
        [options.legacyLastUserKey]: nextLastUserId,
        updatedAtMs: options.nowMs,
      };
      if (!snap.exists) tx.set(options.receiptsRoot, committedPatch);
      else tx.update(options.receiptsRoot, committedPatch);
    });
  } catch {
    // Cursor recovery prosseguirá no próximo ciclo agendado sem perda de dados
  }
}

export function createFirestoreUploadReceiptStore(): UploadReceiptStore {
  const receiptDocRef = (uid: string, publicId: string) =>
    getAdminFirestore()
      .collection("_uploadReceipts")
      .doc("cloudinaryBadge")
      .collection("users")
      .doc(sanitizeUidSegment(uid))
      .collection("items")
      .doc(extractReceiptIdFromPublicId(publicId));

  return {
    reserveUpload: async (record) => {
      const db = getAdminFirestore();
      const ref = receiptDocRef(record.uid, record.publicId);
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (snap.exists) {
          throw new ApiError(
            "aborted",
            "Identificador de upload já reservado.",
          );
        }
        tx.set(ref, { ...record, state: "upload_started" });
      });
    },

    completeUpload: async ({ uid, publicId, secureUrl, nowMs }) => {
      const db = getAdminFirestore();
      const ref = receiptDocRef(uid, publicId);
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) {
          throw new ApiError(
            "failed-precondition",
            "Reserva de upload ausente ao concluir envio.",
          );
        }
        const cur = snap.data() as UploadReceiptRecord;
        if (cur.uid !== uid || cur.publicId !== publicId) {
          throw new ApiError(
            "permission-denied",
            "Reserva não pertence ao usuário autenticado.",
          );
        }
        if (cur.state !== "upload_started" && cur.state !== "reserved") {
          throw new ApiError(
            "failed-precondition",
            "Estado inválido da reserva de upload.",
          );
        }
        tx.update(ref, {
          state: "pending_persistence",
          secureUrl,
          updatedAtMs: nowMs,
        });
      });
    },

    markUploadFailed: async ({ uid, publicId, nowMs }) => {
      const db = getAdminFirestore();
      const ref = receiptDocRef(uid, publicId);
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) return;
        const cur = snap.data() as UploadReceiptRecord;
        if (
          cur.uid === uid &&
          cur.publicId === publicId &&
          (cur.state === "upload_started" || cur.state === "reserved")
        ) {
          tx.update(ref, {
            state: "upload_failed",
            updatedAtMs: nowMs,
          });
        }
      });
    },

    markCompensationPending: async ({
      uid,
      publicId,
      secureUrl,
      purpose,
      careerId,
      nowMs,
    }) => {
      const db = getAdminFirestore();
      const ref = receiptDocRef(uid, publicId);
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) {
          const expiresAtMs = nowMs + CLOUDINARY_RECEIPT_TTL_MS;
          tx.set(ref, {
            uid,
            publicId,
            secureUrl,
            purpose,
            careerId,
            state: "compensation_pending",
            createdAtMs: nowMs,
            updatedAtMs: nowMs,
            expiresAt: Timestamp.fromMillis(expiresAtMs),
            expiresAtMs,
          });
          return;
        }
        const cur = snap.data() as UploadReceiptRecord;
        if (cur.uid === uid && cur.publicId === publicId) {
          tx.update(ref, {
            secureUrl: secureUrl || cur.secureUrl,
            state: "compensation_pending",
            updatedAtMs: nowMs,
          });
        }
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
      const db = getAdminFirestore();
      const ref = receiptDocRef(uid, publicId);
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) return;
        const cur = snap.data() as UploadReceiptRecord;
        if (cur.uid === uid && cur.publicId === publicId) {
          const prevAttempts =
            typeof cur.recoveryAttempts === "number" ? cur.recoveryAttempts : 0;
          const nextAttempts = incrementRecoveryAttempt
            ? prevAttempts + 1
            : prevAttempts;
          const isExhausted =
            resultState === "cleanup_failed" &&
            nextAttempts >= CLOUDINARY_MAX_RECOVERY_ATTEMPTS;
          const persistedState: UploadReceiptState = isExhausted
            ? "cleanup_exhausted"
            : resultState;
          tx.update(ref, {
            state: persistedState,
            recoveryAttempts: nextAttempts,
            lastRecoveryErrorCode: lastRecoveryErrorCode ?? null,
            nextRecoveryAtMs: isExhausted ? null : (nextRecoveryAtMs ?? null),
            cleanupExhaustedAtMs: isExhausted ? nowMs : null,
            lastCompensationOutcome: lastCompensationOutcome ?? null,
            updatedAtMs: nowMs,
          });
        }
      });
    },

    listRecoverableReceipts: async ({
      uid,
      nowMs,
      limit = CLOUDINARY_RECOVERY_BATCH_LIMIT,
    }) => {
      const db = getAdminFirestore();
      const receiptsRoot = db.collection("_uploadReceipts").doc("cloudinaryBadge");
      const usersRoot = receiptsRoot.collection("users");
      const targetUserRefs = uid
        ? [usersRoot.doc(sanitizeUidSegment(uid))]
        : await usersRoot.listDocuments();

      const recoverableStates: UploadReceiptState[] = [
        "upload_started",
        "reserved",
        "upload_failed",
        "compensation_pending",
        "cleanup_failed",
        "cleaning_in_progress",
        "pending_persistence",
        "persisting",
      ];

      const isMultiUserScheduled = !uid && targetUserRefs.length > 1;
      const useCoordinator = !uid && targetUserRefs.length > 0;
      const coordLeaseId = useCoordinator ? randomUUID() : "";
      const coordClaim = useCoordinator
        ? await acquireMultiUserCoordinatorLease({
            db,
            receiptsRoot,
            stateKey: "reconcileCursorState",
            legacyLastUserKey: "reconcileLastUserId",
            leaseId: coordLeaseId,
            nowMs,
          })
        : {
            holdsLease: false,
            expectedGeneration: 0,
            lastUserId: null,
            userDocCursors: {},
          };

      const collected: UploadReceiptRecord[] = [];
      const seenKeys = new Set<string>();
      const maxScanBudget = Math.max(limit * 10, CLOUDINARY_RECOVERY_MAX_SCAN_DOCS);
      const singleUserPageSize = Math.min(Math.max(limit * 2, 50), 100);
      const progressOut: MultiUserRoundRobinProgress = {
        lastVisitedUserId: coordClaim.lastUserId,
        userDocCursors: { ...coordClaim.userDocCursors },
        scannedDocs: 0,
      };

      try {
        await collectMultiUserFairRoundRobin<
          DocumentReference,
          QueryDocumentSnapshot,
          UploadReceiptRecord
        >({
          userRefs: targetUserRefs,
          lastUserId: coordClaim.lastUserId,
          initialUserDocCursors: useCoordinator
            ? coordClaim.userDocCursors
            : undefined,
          limit,
          maxScanBudget,
          singleUserPageSize,
          isMultiUser: isMultiUserScheduled,
          fetchUserPage: async (userRef, cursor, pageLimit) => {
            let q = userRef
              .collection("items")
              .where("state", "in", recoverableStates)
              .orderBy(FieldPath.documentId())
              .limit(pageLimit);
            if (typeof cursor === "string") q = q.startAfter(cursor);
            else if (cursor) q = q.startAfter(cursor.id);
            const snap = await q.get();
            return snap.docs;
          },
          extractItemsFromDocs: (_userRef, docs) => {
            const items: Array<{ docId: string; item: UploadReceiptRecord }> = [];
            for (const docSnap of docs) {
              const data = docSnap.data() as UploadReceiptRecord;
              if (uid && data.uid !== uid) continue;
              const dedupKey = `${data.uid}:${data.publicId}`;
              if (seenKeys.has(dedupKey)) continue;
              if (isReceiptEligibleForRecovery(data, nowMs)) {
                seenKeys.add(dedupKey);
                items.push({ docId: docSnap.id, item: data });
              }
            }
            return items;
          },
          onEmitItem: (_userRef, item) => {
            collected.push(item);
          },
          shouldStop: () => collected.length >= limit,
          progressOut,
        });
      } finally {
        if (useCoordinator && coordClaim.holdsLease) {
          await commitMultiUserCoordinatorProgress({
            db,
            receiptsRoot,
            stateKey: "reconcileCursorState",
            legacyLastUserKey: "reconcileLastUserId",
            leaseId: coordLeaseId,
            expectedGeneration: coordClaim.expectedGeneration,
            progress: progressOut,
            activeUserIds: new Set(targetUserRefs.map((r) => r.id)),
            nowMs,
          });
        }
      }

      return collected;
    },

    reactivateExhaustedReceipts: async ({
      uid,
      nowMs,
      limit = CLOUDINARY_RECOVERY_BATCH_LIMIT,
      cooldownMs = CLOUDINARY_REACTIVATION_COOLDOWN_MS,
      maxReactivations = CLOUDINARY_MAX_RECOVERY_REACTIVATIONS,
    }) => {
      const db = getAdminFirestore();
      const receiptsRoot = db.collection("_uploadReceipts").doc("cloudinaryBadge");
      const usersRoot = receiptsRoot.collection("users");
      const targetUserRefs = uid
        ? [usersRoot.doc(sanitizeUidSegment(uid))]
        : [];

      const result: ReactivateExhaustedBadgeReceiptsResult = {
        scanned: 0,
        reactivated: 0,
        skippedCooldown: 0,
        skippedMaxReactivations: 0,
      };

      if (targetUserRefs.length === 0) {
        return result;
      }

      const seenCandidateKeys = new Set<string>();
      await collectMultiUserFairRoundRobin<
        DocumentReference,
        QueryDocumentSnapshot,
        QueryDocumentSnapshot
      >({
        userRefs: targetUserRefs,
        lastUserId: null,
        limit,
        maxScanBudget: Math.max(limit * 8, 200),
        singleUserPageSize: 50,
        isMultiUser: false,
        fetchUserPage: async (userRef, cursor, pageLimit) => {
          let q = userRef
            .collection("items")
            .where("state", "in", ["cleanup_exhausted", "cleanup_failed"])
            .orderBy(FieldPath.documentId())
            .limit(pageLimit);
          if (typeof cursor === "string") q = q.startAfter(cursor);
          else if (cursor) q = q.startAfter(cursor.id);
          const snap = await q.get();
          return snap.docs;
        },
        extractItemsFromDocs: (_userRef, docs) => {
          const candidates: Array<{
            docId: string;
            item: QueryDocumentSnapshot;
          }> = [];
          for (const docSnap of docs) {
            const candidate = docSnap.data() as UploadReceiptRecord;
            if (uid && candidate.uid !== uid) continue;
            const attempts =
              typeof candidate.recoveryAttempts === "number"
                ? candidate.recoveryAttempts
                : 0;
            const isDeadLetter =
              candidate.state === "cleanup_exhausted" ||
              (candidate.state === "cleanup_failed" &&
                attempts >= CLOUDINARY_MAX_RECOVERY_ATTEMPTS);
            if (!isDeadLetter) continue;
            const dedupKey = `${candidate.uid}:${candidate.publicId}`;
            if (seenCandidateKeys.has(dedupKey)) continue;
            seenCandidateKeys.add(dedupKey);
            candidates.push({ docId: docSnap.id, item: docSnap });
          }
          return candidates;
        },
        onEmitItem: async (_userRef, docSnap) => {
          result.scanned += 1;
          try {
            const outcome = await db.runTransaction(async (tx) => {
              const curSnap = await tx.get(docSnap.ref);
              if (!curSnap.exists) return "skip" as const;
              const cur = curSnap.data() as UploadReceiptRecord;
              if (uid && cur.uid !== uid) return "skip" as const;
              const curAttempts =
                typeof cur.recoveryAttempts === "number"
                  ? cur.recoveryAttempts
                  : 0;
              const curDeadLetter =
                cur.state === "cleanup_exhausted" ||
                (cur.state === "cleanup_failed" &&
                  curAttempts >= CLOUDINARY_MAX_RECOVERY_ATTEMPTS);
              if (!curDeadLetter) return "skip" as const;

              const prevReactivations =
                typeof cur.reactivationCount === "number"
                  ? cur.reactivationCount
                  : 0;
              if (prevReactivations >= maxReactivations) {
                return "max_reactivations" as const;
              }
              const exhaustedSince =
                typeof cur.cleanupExhaustedAtMs === "number"
                  ? cur.cleanupExhaustedAtMs
                  : typeof cur.updatedAtMs === "number"
                    ? cur.updatedAtMs
                    : 0;
              if (nowMs - exhaustedSince < cooldownMs) {
                return "cooldown" as const;
              }

              tx.update(docSnap.ref, {
                state: "compensation_pending",
                recoveryAttempts: 0,
                nextRecoveryAtMs: nowMs,
                lastRecoveryErrorCode: "reactivated",
                cleanupExhaustedAtMs: null,
                reactivationCount: prevReactivations + 1,
                lastReactivatedAtMs: nowMs,
                updatedAtMs: nowMs,
              });
              return "reactivated" as const;
            });

            if (outcome === "reactivated") result.reactivated += 1;
            else if (outcome === "cooldown") result.skippedCooldown += 1;
            else if (outcome === "max_reactivations")
              result.skippedMaxReactivations += 1;
          } catch {
            // Skip individual item transaction contention cleanly
          }
        },
        shouldStop: () => result.reactivated >= limit,
      });

      return result;
    },

    createPending: async (record) => {
      await receiptDocRef(record.uid, record.publicId).set(record);
    },

    beginPersistence: async ({ uid, publicId, nowMs, persistenceToken }) => {
      if (!persistenceToken || !persistenceToken.trim()) {
        throw new ApiError(
          "invalid-argument",
          "Token de persistência obrigatório.",
        );
      }
      const db = getAdminFirestore();
      const ref = receiptDocRef(uid, publicId);
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) {
          throw new ApiError(
            "failed-precondition",
            "Registro de upload não encontrado para vinculação.",
          );
        }
        const cur = snap.data() as UploadReceiptRecord;
        if (cur.uid !== uid || cur.publicId !== publicId) {
          throw new ApiError(
            "permission-denied",
            "Registro de upload não pertence ao usuário autenticado.",
          );
        }
        if (cur.state === "persisting") {
          const leaseExpiry = resolvePersistingLeaseExpiry(cur);
          if (nowMs < leaseExpiry) {
            throw new ApiError(
              "aborted",
              "Já existe uma vinculação ativa para esta imagem.",
            );
          }
        } else if (cur.state !== "pending_persistence") {
          throw new ApiError(
            "failed-precondition",
            "Estado do upload não permite vinculação.",
          );
        }
        tx.update(ref, {
          state: "persisting",
          persistenceToken: persistenceToken.trim(),
          persistingStartedAtMs: nowMs,
          persistingLeaseExpiresAtMs:
            nowMs + CLOUDINARY_PERSISTING_LOCK_TTL_MS,
          persistingRenewCount: 0,
          updatedAtMs: nowMs,
        });
      });
    },

    renewPersistence: async ({ uid, publicId, nowMs, persistenceToken }) => {
      if (!persistenceToken || !persistenceToken.trim()) {
        throw new ApiError(
          "invalid-argument",
          "Token de persistência obrigatório para renovação.",
        );
      }
      const trimmedToken = persistenceToken.trim();
      const db = getAdminFirestore();
      const ref = receiptDocRef(uid, publicId);
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) {
          throw new ApiError(
            "failed-precondition",
            "Recibo de upload não encontrado para renovação.",
          );
        }
        const cur = snap.data() as UploadReceiptRecord;
        if (cur.uid !== uid || cur.publicId !== publicId) {
          throw new ApiError(
            "permission-denied",
            "Recibo de upload não pertence ao usuário autenticado.",
          );
        }
        if (
          cur.state !== "persisting" ||
          !cur.persistenceToken ||
          cur.persistenceToken !== trimmedToken
        ) {
          throw new ApiError(
            "failed-precondition",
            "Lease inválido ou token divergente ao renovar persistência.",
          );
        }
        const leaseExpiry = resolvePersistingLeaseExpiry(cur);
        if (nowMs >= leaseExpiry) {
          throw new ApiError(
            "failed-precondition",
            "Lease de persistência já expirou e não pode ser renovado.",
          );
        }
        const renewCount =
          typeof cur.persistingRenewCount === "number"
            ? cur.persistingRenewCount
            : 0;
        if (renewCount >= CLOUDINARY_PERSISTING_MAX_RENEWALS) {
          throw new ApiError(
            "failed-precondition",
            "Limite máximo de renovações do lease de persistência atingido.",
          );
        }
        const nextExpiresAtMs = nowMs + CLOUDINARY_PERSISTING_LOCK_TTL_MS;
        tx.update(ref, {
          persistingStartedAtMs: nowMs,
          persistingLeaseExpiresAtMs: nextExpiresAtMs,
          persistingRenewCount: renewCount + 1,
          updatedAtMs: nowMs,
        });
        return { expiresAtMs: nextExpiresAtMs };
      });
    },

    commitPersistence: async ({ uid, publicId, nowMs, persistenceToken }) => {
      if (typeof persistenceToken !== "string" || !persistenceToken.trim()) {
        throw new ApiError(
          "invalid-argument",
          "Token de persistência obrigatório para confirmar vinculação.",
        );
      }
      const trimmedToken = persistenceToken.trim();
      const db = getAdminFirestore();
      const ref = receiptDocRef(uid, publicId);
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) {
          throw new ApiError(
            "failed-precondition",
            "Registro de upload não encontrado para confirmação.",
          );
        }
        const cur = snap.data() as UploadReceiptRecord;
        if (cur.uid !== uid || cur.publicId !== publicId) {
          throw new ApiError(
            "permission-denied",
            "Registro de upload não pertence ao usuário autenticado.",
          );
        }
        if (cur.state === "confirmed") {
          if (cur.persistenceToken === trimmedToken) return;
          throw new ApiError(
            "failed-precondition",
            "Token de persistência divergente para recibo já confirmado.",
          );
        }
        if (
          cur.state !== "persisting" ||
          !cur.persistenceToken ||
          cur.persistenceToken !== trimmedToken
        ) {
          throw new ApiError(
            "failed-precondition",
            "Recibo sem lease de persistência válido ou token divergente.",
          );
        }
        const leaseExpiry = resolvePersistingLeaseExpiry(cur);
        if (nowMs >= leaseExpiry) {
          throw new ApiError(
            "failed-precondition",
            "Lease de persistência expirou antes da confirmação.",
          );
        }
        tx.update(ref, {
          state: "confirmed",
          updatedAtMs: nowMs,
        });
      });
    },

    acquireCleanup: async ({
      uid,
      publicId,
      nowMs,
      cleanLeaseId,
      persistenceToken,
      imageUrl,
    }) => {
      const db = getAdminFirestore();
      const ref = receiptDocRef(uid, publicId);
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) {
          throw new ApiError(
            "failed-precondition",
            "Imagem sem recibo de upload pendente elegível para compensação.",
          );
        }
        const cur = snap.data() as UploadReceiptRecord;
        if (cur.uid !== uid || cur.publicId !== publicId) {
          throw new ApiError(
            "permission-denied",
            "Recibo não pertence ao usuário autenticado.",
          );
        }
        if (imageUrl && cur.secureUrl && cur.secureUrl !== imageUrl) {
          throw new ApiError(
            "invalid-argument",
            "URL informada diverge do ativo emitido no recibo.",
          );
        }
        if (cur.state === "cleaned") {
          return { outcome: "already_cleaned" as const };
        }
        if (cur.state === "confirmed") {
          throw new ApiError(
            "failed-precondition",
            "A imagem já teve persistência confirmada e não pode ser removida.",
          );
        }
        if (
          cur.state === "cleaning_in_progress" &&
          typeof cur.cleaningStartedAtMs === "number" &&
          nowMs - cur.cleaningStartedAtMs < CLOUDINARY_RATE_LIMIT_LOCK_TTL_MS
        ) {
          throw new ApiError(
            "aborted",
            "Limpeza concorrente já está em andamento para esta imagem.",
          );
        }
        if (
          (cur.state === "upload_started" || cur.state === "reserved") &&
          nowMs - cur.updatedAtMs < CLOUDINARY_RATE_LIMIT_LOCK_TTL_MS
        ) {
          throw new ApiError(
            "aborted",
            "Upload correspondente ainda está em andamento.",
          );
        }
        if (
          cur.state === "persisting" &&
          nowMs < resolvePersistingLeaseExpiry(cur) &&
          (!persistenceToken || cur.persistenceToken !== persistenceToken)
        ) {
          throw new ApiError(
            "failed-precondition",
            "A imagem está sendo vinculada concorrentemente e não pode ser excluída.",
          );
        }
        const attempts =
          typeof cur.recoveryAttempts === "number" ? cur.recoveryAttempts : 0;
        if (
          (cur.state === "cleanup_exhausted" ||
            attempts >= CLOUDINARY_MAX_RECOVERY_ATTEMPTS) &&
          (!persistenceToken || cur.persistenceToken !== persistenceToken)
        ) {
          throw new ApiError(
            "failed-precondition",
            "Limite máximo de tentativas de recuperação atingido para este recibo.",
          );
        }

        const next: UploadReceiptRecord = {
          ...cur,
          state: "cleaning_in_progress",
          cleaningLeaseId: cleanLeaseId,
          cleaningStartedAtMs: nowMs,
          updatedAtMs: nowMs,
        };
        tx.set(ref, next);
        return { outcome: "acquired" as const, receipt: next };
      });
    },

    confirmCleanupStillLocked: async ({ uid, publicId, cleanLeaseId }) => {
      const db = getAdminFirestore();
      const ref = receiptDocRef(uid, publicId);
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) return false;
        const cur = snap.data() as UploadReceiptRecord;
        return (
          cur.uid === uid &&
          cur.state === "cleaning_in_progress" &&
          cur.cleaningLeaseId === cleanLeaseId
        );
      });
    },

    markReferenced: async ({ uid, publicId, cleanLeaseId, nowMs }) => {
      const db = getAdminFirestore();
      const ref = receiptDocRef(uid, publicId);
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) return;
        const cur = snap.data() as UploadReceiptRecord;
        if (cur.uid === uid && cur.cleaningLeaseId === cleanLeaseId) {
          tx.update(ref, {
            state: "confirmed",
            cleaningLeaseId: null,
            cleaningStartedAtMs: null,
            updatedAtMs: nowMs,
          });
        }
      });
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
      const db = getAdminFirestore();
      const ref = receiptDocRef(uid, publicId);
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) return;
        const cur = snap.data() as UploadReceiptRecord;
        if (cur.uid === uid && cur.cleaningLeaseId === cleanLeaseId) {
          const prevAttempts =
            typeof cur.recoveryAttempts === "number" ? cur.recoveryAttempts : 0;
          const nextAttempts =
            resultState === "cleanup_failed" ? prevAttempts + 1 : prevAttempts;
          const isExhausted =
            resultState === "cleanup_failed" &&
            nextAttempts >= CLOUDINARY_MAX_RECOVERY_ATTEMPTS;
          const persistedState: UploadReceiptState = isExhausted
            ? "cleanup_exhausted"
            : resultState;
          const nextRetryMs =
            resultState === "cleanup_failed" && !isExhausted
              ? nowMs + computeRecoveryBackoffMs(nextAttempts)
              : null;
          tx.update(ref, {
            state: persistedState,
            cleaningLeaseId: null,
            cleaningStartedAtMs: null,
            recoveryAttempts: nextAttempts,
            nextRecoveryAtMs: nextRetryMs,
            cleanupExhaustedAtMs: isExhausted ? nowMs : null,
            lastRecoveryErrorCode:
              resultState === "cleanup_failed"
                ? (lastRecoveryErrorCode ?? "cleanup_error")
                : null,
            lastCompensationOutcome:
              lastCompensationOutcome ??
              (resultState === "cleaned" ? "deleted" : "failed"),
            updatedAtMs: nowMs,
          });
        }
      });
    },
  };
}
