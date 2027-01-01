import { randomUUID } from "node:crypto";
import { Timestamp } from "firebase-admin/firestore";
import { ApiError, isApiErrorLike } from "../errors.js";
import {
  CLOUDINARY_ALLOWED_FORMATS,
  CLOUDINARY_ALLOWED_PURPOSES,
  CLOUDINARY_CAREER_BOUND_PURPOSES,
  CLOUDINARY_CLEANUP_RATE_LIMIT_MAX_CONCURRENT,
  CLOUDINARY_CLEANUP_RATE_LIMIT_MAX_PER_WINDOW,
  CLOUDINARY_MAX_RECOVERY_REACTIVATIONS,
  CLOUDINARY_PERSISTING_LOCK_TTL_MS,
  CLOUDINARY_REACTIVATION_COOLDOWN_MS,
  CLOUDINARY_RECEIPT_TTL_MS,
  CLOUDINARY_RECOVERY_BATCH_LIMIT,
  CLOUDINARY_UPLOAD_TIMEOUT_MS,
  CLOUDINARY_VERCEL_MAX_TRANSPORT_BYTES,
  EXTENSION_BY_DETECTED,
  MIME_BY_DETECTED,
  type CleanupFailedBadgeUploadResult,
  type CloudinaryUploadPurpose,
  type CloudinaryUpstreamFetcher,
  type ConfirmBadgePersistenceResult,
  type DistributedRateLimiter,
  type ReactivateExhaustedBadgeReceiptsResult,
  type ReconcilePendingBadgeUploadsResult,
  type UploadBadgeImageResult,
  type UploadReceiptRecord,
  type UploadReceiptStore,
} from "./constants.js";
import {
  decodeAndValidateImageBase64,
  getFolderForPurpose,
  validateAndNormalizeImageBuffer,
  validateStrictCloudinaryImageUrlForBackend,
  validateStrictOwnedPublicIdForUid,
} from "./imageValidation.js";
import { createFirestoreDistributedRateLimiter } from "./rateLimiter.js";
import {
  computeRecoveryBackoffMs,
  createFirestoreUploadReceiptStore,
} from "./receiptStore.js";
import {
  defaultIsBadgeReferencedInCareers,
  defaultVerifyCareerOwnership,
  executeSignedCloudinaryDestroy,
  resolveCloudinaryEndpoint,
  signCloudinaryParams,
  validateCloudinaryUpstreamResponse,
} from "./cloudinaryUpstream.js";

const ALLOWED_JSON_UPLOAD_KEYS = new Set([
  "imageBase64",
  "purpose",
  "careerId",
  "claimedMimeType",
  "claimedExtension",
]);

const ALLOWED_CONFIRM_KEYS = new Set([
  "publicId",
  "phase",
  "persistenceToken",
]);

const ALLOWED_CLEANUP_KEYS = new Set([
  "publicId",
  "imageUrl",
  "persistenceToken",
]);

export interface UploadBadgeRequestInput {
  purpose?: unknown;
  careerId?: unknown;
  claimedMimeType?: unknown;
  claimedExtension?: unknown;
  imageBase64?: unknown;
  imageBuffer?: Buffer;
}

function buildCompensationApiError(
  originalError: ApiError,
  compensationStatus: "compensated" | "compensation_failed" | "unknown",
): ApiError {
  const sanitizedDetails: Record<string, unknown> = {};
  if (
    originalError.details &&
    typeof originalError.details === "object" &&
    !Array.isArray(originalError.details)
  ) {
    const blockedKeys = new Set([
      "publicId",
      "persistenceToken",
      "uid",
      "secret",
      "token",
      "apiSecret",
      "apiKey",
    ]);
    for (const [k, v] of Object.entries(
      originalError.details as Record<string, unknown>,
    )) {
      if (!blockedKeys.has(k)) sanitizedDetails[k] = v;
    }
  }
  sanitizedDetails.compensationStatus = compensationStatus;
  return new ApiError(
    originalError.code,
    originalError.message,
    sanitizedDetails,
  );
}

export async function handleUploadBadgeImageRequest(options: {
  auth?: { uid?: string } | null;
  data: UploadBadgeRequestInput | unknown;
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  rateLimiter?: DistributedRateLimiter;
  receiptStore?: UploadReceiptStore;
  verifyCareerOwnership?: (uid: string, careerId: string) => Promise<boolean>;
  fetcher?: CloudinaryUpstreamFetcher;
  now?: () => number;
  generateId?: () => string;
}): Promise<UploadBadgeImageResult> {
  const uid = options.auth?.uid?.trim();
  if (!uid) {
    throw new ApiError(
      "unauthenticated",
      "Autenticação obrigatória para enviar imagem.",
    );
  }

  if (
    !options.data ||
    typeof options.data !== "object" ||
    Array.isArray(options.data)
  ) {
    throw new ApiError(
      "invalid-argument",
      "Parâmetros inválidos para envio de imagem.",
    );
  }

  const payload = options.data as Record<string, unknown>;
  const hasBinaryBuffer = Buffer.isBuffer(payload.imageBuffer);
  for (const key of Object.keys(payload)) {
    if (key === "imageBuffer" && hasBinaryBuffer) continue;
    if (!ALLOWED_JSON_UPLOAD_KEYS.has(key)) {
      throw new ApiError(
        "invalid-argument",
        `Parâmetro não permitido no envio de imagem: ${key}.`,
      );
    }
  }

  const purpose = payload.purpose;
  if (
    typeof purpose !== "string" ||
    !CLOUDINARY_ALLOWED_PURPOSES.includes(purpose as CloudinaryUploadPurpose)
  ) {
    throw new ApiError(
      "invalid-argument",
      "Finalidade de upload não autorizada.",
    );
  }
  const typedPurpose = purpose as CloudinaryUploadPurpose;

  const careerIdRaw = payload.careerId;
  let normalizedCareerId: string | undefined;
  if (CLOUDINARY_CAREER_BOUND_PURPOSES.has(typedPurpose)) {
    if (
      typeof careerIdRaw !== "string" ||
      !careerIdRaw.trim() ||
      careerIdRaw.includes("/") ||
      careerIdRaw.includes("..")
    ) {
      throw new ApiError(
        "invalid-argument",
        "Identificador de carreira obrigatório e válido para este envio.",
      );
    }
    normalizedCareerId = careerIdRaw.trim();
  } else if (careerIdRaw !== undefined && careerIdRaw !== null) {
    throw new ApiError(
      "invalid-argument",
      "Parâmetro careerId incompatível com a finalidade clubBadge.",
    );
  }

  if (!hasBinaryBuffer && typeof payload.imageBase64 !== "string") {
    throw new ApiError(
      "invalid-argument",
      "Conteúdo da imagem ausente ou inválido.",
    );
  }

  const cloudName = options.cloudName.trim();
  const apiKey = options.apiKey.trim();
  const apiSecret = options.apiSecret.trim();
  if (!cloudName || !apiKey || !apiSecret) {
    throw new ApiError(
      "unavailable",
      "Serviço externo Cloudinary sem credenciais configuradas no servidor (CLOUDINARY_API_KEY / CLOUDINARY_API_SECRET).",
    );
  }

  const now = options.now ?? Date.now;
  const nowMs = now();
  const rateLimiter =
    options.rateLimiter ?? createFirestoreDistributedRateLimiter();

  let leaseId = "";
  try {
    leaseId = await rateLimiter.acquire(uid, nowMs);
  } catch (error) {
    if (isApiErrorLike(error)) throw error;
    throw new ApiError(
      "unavailable",
      "Controle de envio temporariamente indisponível. Tente novamente.",
    );
  }

  try {
    if (normalizedCareerId) {
      const verifyOwnership =
        options.verifyCareerOwnership ?? defaultVerifyCareerOwnership;
      const ownsCareer = await verifyOwnership(uid, normalizedCareerId);
      if (!ownsCareer) {
        throw new ApiError(
          "permission-denied",
          "Acesso negado à carreira informada para envio de imagem.",
        );
      }
    }

    let rawBuffer: Buffer | null = hasBinaryBuffer
      ? (payload.imageBuffer as Buffer)
      : decodeAndValidateImageBase64(
          payload.imageBase64,
          CLOUDINARY_VERCEL_MAX_TRANSPORT_BYTES,
        );

    let normalizedImage: {
      buffer: Buffer;
      detectedFormat: "png" | "jpeg" | "webp";
      width: number;
      height: number;
    };
    try {
      normalizedImage = await validateAndNormalizeImageBuffer(
        rawBuffer,
        CLOUDINARY_VERCEL_MAX_TRANSPORT_BYTES,
      );
    } finally {
      rawBuffer = null;
    }

    const { buffer: cleanBuffer, detectedFormat } = normalizedImage;

    if (
      payload.claimedMimeType !== undefined &&
      payload.claimedMimeType !== null
    ) {
      if (
        typeof payload.claimedMimeType !== "string" ||
        payload.claimedMimeType.trim() !== MIME_BY_DETECTED[detectedFormat]
      ) {
        throw new ApiError(
          "invalid-argument",
          "Tipo MIME incompatível com o conteúdo real da imagem.",
        );
      }
    }

    if (
      payload.claimedExtension !== undefined &&
      payload.claimedExtension !== null
    ) {
      if (typeof payload.claimedExtension !== "string") {
        throw new ApiError("invalid-argument", "Extensão declarada inválida.");
      }
      const ext = payload.claimedExtension
        .trim()
        .toLowerCase()
        .replace(/^\./, "");
      if (ext && !EXTENSION_BY_DETECTED[detectedFormat].includes(ext)) {
        throw new ApiError(
          "invalid-argument",
          "Extensão incompatível com o conteúdo real da imagem.",
        );
      }
    }

    const folder = getFolderForPurpose(uid, typedPurpose);
    const idSuffix = (options.generateId ?? randomUUID)().replace(
      /[^a-zA-Z0-9_-]/g,
      "",
    );
    const shortPublicId = `badge_${idSuffix || randomUUID().replace(/-/g, "")}`;
    const expectedFullPublicId = validateStrictOwnedPublicIdForUid(
      uid,
      `${folder}/${shortPublicId}`,
    );
    const receiptStore =
      options.receiptStore ?? createFirestoreUploadReceiptStore();

    const reservationRecord: UploadReceiptRecord = {
      uid,
      publicId: expectedFullPublicId,
      secureUrl: "",
      purpose: typedPurpose,
      careerId: normalizedCareerId ?? null,
      state: "upload_started",
      persistenceToken: null,
      persistingStartedAtMs: null,
      persistingLeaseExpiresAtMs: null,
      persistingRenewCount: 0,
      cleaningLeaseId: null,
      cleaningStartedAtMs: null,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
      expiresAt: Timestamp.fromMillis(nowMs + CLOUDINARY_RECEIPT_TTL_MS),
      expiresAtMs: nowMs + CLOUDINARY_RECEIPT_TTL_MS,
    };

    if (receiptStore.reserveUpload) {
      try {
        await receiptStore.reserveUpload(reservationRecord);
      } catch (reserveError) {
        if (isApiErrorLike(reserveError)) throw reserveError;
        throw new ApiError(
          "unavailable",
          "Controle durável de recibo indisponível antes do envio.",
        );
      }
    }

    const timestamp = String(Math.floor(nowMs / 1000));
    const signableParams = {
      allowed_formats: CLOUDINARY_ALLOWED_FORMATS.join(","),
      folder,
      overwrite: "false",
      public_id: shortPublicId,
      timestamp,
      unique_filename: "false",
    };
    const signature = signCloudinaryParams(signableParams, apiSecret);

    const formData = new FormData();
    const mimeType = MIME_BY_DETECTED[detectedFormat];
    const ext = EXTENSION_BY_DETECTED[detectedFormat][0];
    formData.append(
      "file",
      new Blob([cleanBuffer as unknown as ArrayBuffer], { type: mimeType }),
      `${shortPublicId}.${ext}`,
    );
    formData.append("api_key", apiKey);
    formData.append("signature", signature);
    formData.append("allowed_formats", signableParams.allowed_formats);
    formData.append("folder", signableParams.folder);
    formData.append("overwrite", signableParams.overwrite);
    formData.append("public_id", signableParams.public_id);
    formData.append("timestamp", signableParams.timestamp);
    formData.append("unique_filename", signableParams.unique_filename);

    const endpoint = resolveCloudinaryEndpoint(cloudName, "upload");
    const fetcher: CloudinaryUpstreamFetcher =
      options.fetcher ??
      ((url, init) =>
        fetch(url, init) as Promise<{
          ok: boolean;
          status: number;
          json: () => Promise<unknown>;
        }>);

    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      CLOUDINARY_UPLOAD_TIMEOUT_MS,
    );

    let validated: UploadBadgeImageResult | null = null;
    try {
      const response = await fetcher(endpoint, {
        method: "POST",
        body: formData,
        signal: controller.signal,
      });

      if (!response.ok) {
        await receiptStore
          .markUploadFailed?.({
            uid,
            publicId: expectedFullPublicId,
            nowMs: now(),
          })
          .catch(() => {});
        throw new ApiError(
          "unavailable",
          "Erro ao enviar imagem para o provedor de armazenamento.",
        );
      }

      let responseJson: unknown;
      try {
        responseJson = await response.json();
      } catch {
        await receiptStore
          .markUploadFailed?.({
            uid,
            publicId: expectedFullPublicId,
            nowMs: now(),
          })
          .catch(() => {});
        throw new ApiError(
          "unavailable",
          "Resposta inválida do provedor de armazenamento.",
        );
      }

      try {
        validated = validateCloudinaryUpstreamResponse(responseJson, {
          cloudName,
          expectedFullPublicId,
          detectedFormat,
        });
      } catch (validationErr) {
        await receiptStore
          .markUploadFailed?.({
            uid,
            publicId: expectedFullPublicId,
            nowMs: now(),
          })
          .catch(() => {});
        throw validationErr;
      }

      try {
        if (receiptStore.completeUpload) {
          await receiptStore.completeUpload({
            uid,
            publicId: validated.publicId,
            secureUrl: validated.secureUrl,
            nowMs: now(),
          });
        } else {
          await receiptStore.createPending({
            ...reservationRecord,
            publicId: validated.publicId,
            secureUrl: validated.secureUrl,
            state: "pending_persistence",
          });
        }
      } catch (receiptCommitError) {
        await receiptStore
          .markCompensationPending?.({
            uid,
            publicId: validated.publicId,
            secureUrl: validated.secureUrl,
            purpose: typedPurpose,
            careerId: normalizedCareerId ?? null,
            nowMs: now(),
          })
          .catch(() => {});

        const compensationResult = await executeSignedCloudinaryDestroy({
          uid,
          publicId: validated.publicId,
          cloudName,
          apiKey,
          apiSecret,
          nowMs: now(),
          fetcher,
        }).catch(() => ({ outcome: "http_error" as const }));

        if (
          compensationResult.outcome === "deleted" ||
          compensationResult.outcome === "not_found"
        ) {
          await receiptStore
            .markCompensated?.({
              uid,
              publicId: validated.publicId,
              nowMs: now(),
              resultState: "cleaned",
              lastRecoveryErrorCode: null,
              nextRecoveryAtMs: null,
              lastCompensationOutcome: compensationResult.outcome,
            })
            .catch(() => {});

          if (receiptCommitError instanceof ApiError) {
            throw buildCompensationApiError(receiptCommitError, "compensated");
          }
          throw new ApiError(
            "unavailable",
            "Não foi possível registrar o recibo do upload; o envio temporário foi compensado com segurança.",
            { compensationStatus: "compensated" },
          );
        }

        const errNow = now();
        const isTimeoutOrAmbiguous =
          compensationResult.outcome === "timeout" ||
          compensationResult.outcome === "ambiguous";
        await receiptStore
          .markCompensated?.({
            uid,
            publicId: validated.publicId,
            nowMs: errNow,
            resultState: "cleanup_failed",
            lastRecoveryErrorCode: compensationResult.outcome,
            nextRecoveryAtMs: errNow + computeRecoveryBackoffMs(1),
            lastCompensationOutcome: isTimeoutOrAmbiguous ? "unknown" : "failed",
            incrementRecoveryAttempt: true,
          })
          .catch(() => {});

        const compensationStatus = isTimeoutOrAmbiguous
          ? "unknown"
          : "compensation_failed";
        if (receiptCommitError instanceof ApiError) {
          throw buildCompensationApiError(receiptCommitError, compensationStatus);
        }
        throw new ApiError(
          "unavailable",
          "Não foi possível concluir o registro nem confirmar a compensação automática; a remoção pendente foi marcada para recuperação.",
          { compensationStatus },
        );
      }

      return validated;
    } catch (error) {
      if (!validated) {
        await receiptStore
          .markUploadFailed?.({
            uid,
            publicId: expectedFullPublicId,
            nowMs: now(),
          })
          .catch(() => {});
      }
      if (isApiErrorLike(error)) throw error;
      throw new ApiError(
        "unavailable",
        "Falha de comunicação com o serviço de imagens.",
      );
    } finally {
      clearTimeout(timer);
    }
  } finally {
    if (leaseId) {
      try {
        await rateLimiter.release(uid, leaseId, now());
      } catch {
        // Expira via CLOUDINARY_RATE_LIMIT_LOCK_TTL_MS
      }
    }
  }
}

export async function handleConfirmBadgePersistenceRequest(options: {
  auth?: { uid?: string } | null;
  data: unknown;
  receiptStore?: UploadReceiptStore;
  now?: () => number;
  generateId?: () => string;
}): Promise<ConfirmBadgePersistenceResult> {
  const uid = options.auth?.uid?.trim();
  if (!uid) {
    throw new ApiError(
      "unauthenticated",
      "Autenticação obrigatória para confirmar persistência.",
    );
  }

  if (
    !options.data ||
    typeof options.data !== "object" ||
    Array.isArray(options.data)
  ) {
    throw new ApiError(
      "invalid-argument",
      "Parâmetros inválidos para confirmação de persistência.",
    );
  }

  const payload = options.data as Record<string, unknown>;
  for (const key of Object.keys(payload)) {
    if (!ALLOWED_CONFIRM_KEYS.has(key)) {
      throw new ApiError(
        "invalid-argument",
        `Parâmetro não permitido na confirmação: ${key}.`,
      );
    }
  }

  const publicId = validateStrictOwnedPublicIdForUid(uid, payload.publicId);
  const phase = payload.phase;
  if (phase !== "begin" && phase !== "renew" && phase !== "commit") {
    throw new ApiError("invalid-argument", "Fase de confirmação inválida.");
  }

  const receiptStore =
    options.receiptStore ?? createFirestoreUploadReceiptStore();
  const nowMs = (options.now ?? Date.now)();

  if (phase === "begin") {
    const persistenceToken = (options.generateId ?? randomUUID)();
    await receiptStore.beginPersistence({
      uid,
      publicId,
      nowMs,
      persistenceToken,
    });
    return {
      ok: true,
      publicId,
      persistenceToken,
      expiresAtMs: nowMs + CLOUDINARY_PERSISTING_LOCK_TTL_MS,
    };
  }

  const rawToken = payload.persistenceToken;
  if (typeof rawToken !== "string" || !rawToken.trim()) {
    throw new ApiError(
      "invalid-argument",
      "Token de persistência obrigatório e não vazio.",
    );
  }
  const persistenceToken = rawToken.trim();

  if (phase === "renew") {
    if (!receiptStore.renewPersistence) {
      throw new ApiError(
        "failed-precondition",
        "Renovação de lease indisponível.",
      );
    }
    const res = await receiptStore.renewPersistence({
      uid,
      publicId,
      nowMs,
      persistenceToken,
    });
    return {
      ok: true,
      publicId,
      persistenceToken,
      expiresAtMs: res.expiresAtMs,
    };
  }

  await receiptStore.commitPersistence({
    uid,
    publicId,
    nowMs,
    persistenceToken,
  });
  return { ok: true, publicId };
}

async function executeReceiptCleanupForPublicId(options: {
  uid: string;
  publicId: string;
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  cleanLeaseId: string;
  persistenceToken?: string;
  imageUrl?: string;
  receiptStore: UploadReceiptStore;
  isBadgeStillReferenced?: (uid: string, publicId: string) => Promise<boolean>;
  fetcher?: CloudinaryUpstreamFetcher;
  now: () => number;
}): Promise<CleanupFailedBadgeUploadResult> {
  const {
    uid,
    publicId,
    cloudName,
    apiKey,
    apiSecret,
    cleanLeaseId,
    persistenceToken,
    imageUrl,
    receiptStore,
    now,
  } = options;
  const nowMs = now();

  const lockRes = await receiptStore.acquireCleanup({
    uid,
    publicId,
    nowMs,
    cleanLeaseId,
    persistenceToken,
    imageUrl,
  });

  if (lockRes.outcome === "already_cleaned") {
    return {
      deleted: false,
      status: "already_cleaned",
      publicId,
    };
  }

  const checkReferenced =
    options.isBadgeStillReferenced ?? defaultIsBadgeReferencedInCareers;
  let isReferenced = true;
  try {
    isReferenced = await checkReferenced(uid, publicId);
  } catch (err) {
    await receiptStore
      .finishCleanup({
        uid,
        publicId,
        cleanLeaseId,
        nowMs: now(),
        resultState: "cleanup_failed",
        lastRecoveryErrorCode: "firestore_unavailable",
        lastCompensationOutcome: "failed",
      })
      .catch(() => {});
    throw err;
  }

  if (isReferenced) {
    await receiptStore.markReferenced({
      uid,
      publicId,
      cleanLeaseId,
      nowMs: now(),
    });
    throw new ApiError(
      "failed-precondition",
      "A imagem está referenciada no Firestore e não pode ser excluída.",
    );
  }

  const stillLocked = await receiptStore.confirmCleanupStillLocked({
    uid,
    publicId,
    cleanLeaseId,
  });
  if (!stillLocked) {
    throw new ApiError(
      "aborted",
      "Lock de limpeza foi invalidado antes da chamada externa.",
    );
  }

  const fetcher: CloudinaryUpstreamFetcher =
    options.fetcher ??
    ((url, init) =>
      fetch(url, init) as Promise<{
        ok: boolean;
        status: number;
        json: () => Promise<unknown>;
      }>);

  const destroyRes = await executeSignedCloudinaryDestroy({
    uid,
    publicId,
    cloudName,
    apiKey,
    apiSecret,
    nowMs: now(),
    fetcher,
  });

  if (destroyRes.outcome === "deleted") {
    await receiptStore.finishCleanup({
      uid,
      publicId,
      cleanLeaseId,
      nowMs: now(),
      resultState: "cleaned",
      lastRecoveryErrorCode: null,
      lastCompensationOutcome: "deleted",
    });
    return { deleted: true, status: "deleted", publicId };
  }

  if (destroyRes.outcome === "not_found") {
    await receiptStore.finishCleanup({
      uid,
      publicId,
      cleanLeaseId,
      nowMs: now(),
      resultState: "cleaned",
      lastRecoveryErrorCode: null,
      lastCompensationOutcome: "not_found",
    });
    return { deleted: false, status: "not_found", publicId };
  }

  await receiptStore
    .finishCleanup({
      uid,
      publicId,
      cleanLeaseId,
      nowMs: now(),
      resultState: "cleanup_failed",
      lastRecoveryErrorCode: destroyRes.outcome,
      lastCompensationOutcome:
        destroyRes.outcome === "timeout" || destroyRes.outcome === "ambiguous"
          ? "unknown"
          : "failed",
    })
    .catch(() => {});

  throw new ApiError(
    "unavailable",
    destroyRes.outcome === "timeout" || destroyRes.outcome === "ambiguous"
      ? "Resultado desconhecido ao compensar upload na Cloudinary; recuperação permanecerá pendente."
      : "Falha ao compensar upload órfão na Cloudinary; recuperação permanecerá pendente.",
    {
      compensationStatus:
        destroyRes.outcome === "timeout" || destroyRes.outcome === "ambiguous"
          ? "unknown"
          : "compensation_failed",
    },
  );
}

export async function handleCleanupFailedBadgeUploadRequest(options: {
  auth?: { uid?: string } | null;
  data: unknown;
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  rateLimiter?: DistributedRateLimiter;
  receiptStore?: UploadReceiptStore;
  isBadgeStillReferenced?: (uid: string, publicId: string) => Promise<boolean>;
  fetcher?: CloudinaryUpstreamFetcher;
  now?: () => number;
  generateId?: () => string;
}): Promise<CleanupFailedBadgeUploadResult> {
  const uid = options.auth?.uid?.trim();
  if (!uid) {
    throw new ApiError(
      "unauthenticated",
      "Autenticação obrigatória para limpeza de upload.",
    );
  }

  if (
    !options.data ||
    typeof options.data !== "object" ||
    Array.isArray(options.data)
  ) {
    throw new ApiError(
      "invalid-argument",
      "Parâmetros inválidos para limpeza de upload.",
    );
  }

  const payload = options.data as Record<string, unknown>;
  for (const key of Object.keys(payload)) {
    if (!ALLOWED_CLEANUP_KEYS.has(key)) {
      throw new ApiError(
        "invalid-argument",
        `Parâmetro não permitido na limpeza: ${key}.`,
      );
    }
  }

  const cloudName = options.cloudName.trim();
  const apiKey = options.apiKey.trim();
  const apiSecret = options.apiSecret.trim();
  if (!cloudName || !apiKey || !apiSecret) {
    throw new ApiError(
      "failed-precondition",
      "Configuração Cloudinary indisponível para compensação.",
    );
  }

  const publicId = validateStrictOwnedPublicIdForUid(uid, payload.publicId);
  const validatedImageUrl =
    payload.imageUrl !== undefined && payload.imageUrl !== null
      ? validateStrictCloudinaryImageUrlForBackend(payload.imageUrl, {
          cloudName,
          publicId,
        })
      : undefined;

  const persistenceToken =
    typeof payload.persistenceToken === "string"
      ? payload.persistenceToken.trim()
      : undefined;

  const now = options.now ?? Date.now;
  const nowMs = now();

  const cleanupLimiter =
    options.rateLimiter ??
    createFirestoreDistributedRateLimiter("cloudinaryCleanup", {
      maxConcurrent: CLOUDINARY_CLEANUP_RATE_LIMIT_MAX_CONCURRENT,
      maxPerWindow: CLOUDINARY_CLEANUP_RATE_LIMIT_MAX_PER_WINDOW,
    });

  let rateLeaseId = "";
  try {
    rateLeaseId = await cleanupLimiter.acquire(uid, nowMs);
  } catch (error) {
    if (isApiErrorLike(error)) throw error;
    throw new ApiError(
      "unavailable",
      "Controle de taxa de limpeza temporariamente indisponível.",
    );
  }

  try {
    const receiptStore =
      options.receiptStore ?? createFirestoreUploadReceiptStore();
    const cleanLeaseId = (options.generateId ?? randomUUID)();

    return await executeReceiptCleanupForPublicId({
      uid,
      publicId,
      cloudName,
      apiKey,
      apiSecret,
      cleanLeaseId,
      persistenceToken,
      imageUrl: validatedImageUrl,
      receiptStore,
      isBadgeStillReferenced: options.isBadgeStillReferenced,
      fetcher: options.fetcher,
      now,
    });
  } finally {
    if (rateLeaseId) {
      try {
        await cleanupLimiter.release(uid, rateLeaseId, now());
      } catch {
        // Expira via CLOUDINARY_RATE_LIMIT_LOCK_TTL_MS
      }
    }
  }
}

export async function handleReconcilePendingBadgeUploadsRequest(options: {
  mode: "user" | "scheduled";
  auth?: { uid?: string } | null;
  data?: unknown;
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  limit?: number;
  rateLimiter?: DistributedRateLimiter;
  receiptStore?: UploadReceiptStore;
  isBadgeStillReferenced?: (uid: string, publicId: string) => Promise<boolean>;
  fetcher?: CloudinaryUpstreamFetcher;
  now?: () => number;
  generateId?: () => string;
}): Promise<ReconcilePendingBadgeUploadsResult> {
  let scopedUid: string | undefined;
  if (options.mode === "user") {
    const uid = options.auth?.uid?.trim();
    if (!uid) {
      throw new ApiError(
        "unauthenticated",
        "Autenticação obrigatória para reconciliar recibos.",
      );
    }
    if (
      options.data !== undefined &&
      options.data !== null &&
      (typeof options.data !== "object" ||
        Array.isArray(options.data) ||
        Object.keys(options.data as Record<string, unknown>).length > 0)
    ) {
      throw new ApiError(
        "invalid-argument",
        "Parâmetros arbitrários não são permitidos na reconciliação de recibos.",
      );
    }
    scopedUid = uid;
  }

  const cloudName = options.cloudName.trim();
  const apiKey = options.apiKey.trim();
  const apiSecret = options.apiSecret.trim();
  if (!cloudName || !apiKey || !apiSecret) {
    throw new ApiError(
      "failed-precondition",
      "Configuração Cloudinary indisponível para reconciliação.",
    );
  }

  const now = options.now ?? Date.now;
  const nowMs = now();
  const receiptStore =
    options.receiptStore ?? createFirestoreUploadReceiptStore();
  if (!receiptStore.listRecoverableReceipts) {
    throw new ApiError(
      "failed-precondition",
      "Listagem de recibos recuperáveis indisponível.",
    );
  }

  let rateLeaseId = "";
  const cleanupLimiter =
    options.mode === "user"
      ? (options.rateLimiter ??
        createFirestoreDistributedRateLimiter("cloudinaryCleanup", {
          maxConcurrent: CLOUDINARY_CLEANUP_RATE_LIMIT_MAX_CONCURRENT,
          maxPerWindow: CLOUDINARY_CLEANUP_RATE_LIMIT_MAX_PER_WINDOW,
        }))
      : undefined;

  if (cleanupLimiter && scopedUid) {
    try {
      rateLeaseId = await cleanupLimiter.acquire(scopedUid, nowMs);
    } catch (error) {
      if (isApiErrorLike(error)) throw error;
      throw new ApiError(
        "unavailable",
        "Controle de taxa de reconciliação temporariamente indisponível.",
      );
    }
  }

  const summary: ReconcilePendingBadgeUploadsResult = {
    scanned: 0,
    cleaned: 0,
    notFound: 0,
    referencedPromoted: 0,
    failed: 0,
    deferred: 0,
  };

  try {
    const candidates = await receiptStore.listRecoverableReceipts({
      ...(scopedUid ? { uid: scopedUid } : {}),
      nowMs,
      limit: options.limit ?? CLOUDINARY_RECOVERY_BATCH_LIMIT,
    });
    summary.scanned = candidates.length;

    for (const candidate of candidates) {
      if (scopedUid && candidate.uid !== scopedUid) {
        summary.deferred += 1;
        continue;
      }
      let safePublicId: string;
      try {
        safePublicId = validateStrictOwnedPublicIdForUid(
          candidate.uid,
          candidate.publicId,
        );
      } catch {
        summary.deferred += 1;
        continue;
      }

      const cleanLeaseId = (options.generateId ?? randomUUID)();
      try {
        const res = await executeReceiptCleanupForPublicId({
          uid: candidate.uid,
          publicId: safePublicId,
          cloudName,
          apiKey,
          apiSecret,
          cleanLeaseId,
          receiptStore,
          isBadgeStillReferenced: options.isBadgeStillReferenced,
          fetcher: options.fetcher,
          now,
        });
        if (res.status === "deleted") summary.cleaned += 1;
        else if (res.status === "not_found" || res.status === "already_cleaned")
          summary.notFound += 1;
      } catch (err) {
        const code =
          typeof err === "object" &&
          err !== null &&
          "code" in err &&
          typeof (err as { code?: unknown }).code === "string"
            ? (err as { code: string }).code
            : "";
        if (code === "failed-precondition") summary.referencedPromoted += 1;
        else if (code === "aborted") summary.deferred += 1;
        else summary.failed += 1;
      }
    }

    return summary;
  } finally {
    if (cleanupLimiter && scopedUid && rateLeaseId) {
      try {
        await cleanupLimiter.release(scopedUid, rateLeaseId, now());
      } catch {
        // Expira via CLOUDINARY_RATE_LIMIT_LOCK_TTL_MS
      }
    }
  }
}

/**
 * Reativação estritamente no escopo do usuário autenticado (nunca expõe modo "operator" na HTTP pública).
 */
export async function handleReactivateExhaustedBadgeReceiptsRequest(options: {
  auth?: { uid?: string } | null;
  data?: unknown;
  limit?: number;
  cooldownMs?: number;
  maxReactivations?: number;
  rateLimiter?: DistributedRateLimiter;
  receiptStore?: UploadReceiptStore;
  now?: () => number;
}): Promise<ReactivateExhaustedBadgeReceiptsResult> {
  const uid = options.auth?.uid?.trim();
  if (!uid) {
    throw new ApiError(
      "unauthenticated",
      "Autenticação obrigatória para reativação de recibos.",
    );
  }
  if (
    options.data !== undefined &&
    options.data !== null &&
    (typeof options.data !== "object" ||
      Array.isArray(options.data) ||
      Object.keys(options.data as Record<string, unknown>).length > 0)
  ) {
    throw new ApiError(
      "invalid-argument",
      "Parâmetros arbitrários não são permitidos na reativação de recibos.",
    );
  }

  const now = options.now ?? Date.now;
  const nowMs = now();
  const receiptStore =
    options.receiptStore ?? createFirestoreUploadReceiptStore();
  if (!receiptStore.reactivateExhaustedReceipts) {
    throw new ApiError(
      "failed-precondition",
      "Reativação de recibos esgotados indisponível.",
    );
  }

  let rateLeaseId = "";
  const cleanupLimiter =
    options.rateLimiter ??
    createFirestoreDistributedRateLimiter("cloudinaryCleanup", {
      maxConcurrent: CLOUDINARY_CLEANUP_RATE_LIMIT_MAX_CONCURRENT,
      maxPerWindow: CLOUDINARY_CLEANUP_RATE_LIMIT_MAX_PER_WINDOW,
    });

  try {
    rateLeaseId = await cleanupLimiter.acquire(uid, nowMs);
  } catch (error) {
    if (isApiErrorLike(error)) throw error;
    throw new ApiError(
      "unavailable",
      "Controle de taxa de reativação temporariamente indisponível.",
    );
  }

  try {
    return await receiptStore.reactivateExhaustedReceipts({
      uid,
      nowMs,
      limit: options.limit ?? CLOUDINARY_RECOVERY_BATCH_LIMIT,
      cooldownMs: options.cooldownMs ?? CLOUDINARY_REACTIVATION_COOLDOWN_MS,
      maxReactivations:
        options.maxReactivations ?? CLOUDINARY_MAX_RECOVERY_REACTIVATIONS,
    });
  } finally {
    if (rateLeaseId) {
      try {
        await cleanupLimiter.release(uid, rateLeaseId, now());
      } catch {
        // Expira via CLOUDINARY_RATE_LIMIT_LOCK_TTL_MS
      }
    }
  }
}
