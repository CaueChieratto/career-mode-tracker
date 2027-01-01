import { auth } from "../Firebase";
import {
  invokeVercelApi,
  normalizeBackendErrorCode,
} from "../VercelApiClient";
import {
  assertValidBadgePersistenceUrl,
  BadgeUploadPurpose,
  validateImageFile,
  validateImageFileContent,
} from "../../validators";
import { normalizeBadgeImageForTransport } from "../../validators/imageTransportNormalizer";
import { PersistenceLeaseLostError } from "../../utils/firestoreRetry";

export { PersistenceLeaseLostError };

export type CloudinaryUploadPurpose = BadgeUploadPurpose;

export interface CloudinaryUploadOptions {
  purpose?: CloudinaryUploadPurpose;
  careerId?: string;
}

interface UploadBadgeImageResponse {
  secureUrl: string;
  publicId: string;
  format: string;
  bytes: number;
}

interface ConfirmBadgePersistenceResponse {
  ok: boolean;
  publicId: string;
  persistenceToken?: string;
  expiresAtMs?: number;
}

const ALLOWED_PURPOSES = new Set<CloudinaryUploadPurpose>([
  "clubBadge",
  "careerBadge",
  "teamBadge",
  "editTeamsBadge",
]);

const CAREER_BOUND_PURPOSES = new Set<CloudinaryUploadPurpose>([
  "careerBadge",
  "teamBadge",
  "editTeamsBadge",
]);

interface TrackedUploadSession {
  publicId: string;
  persistenceToken?: string;
  heartbeatTimer?: ReturnType<typeof setInterval>;
  renewalCount?: number;
  leaseLost?: boolean;
  closed?: boolean;
  sessionSeq?: number;
  committing?: boolean;
}

const PERSISTING_HEARTBEAT_INTERVAL_MS = 20_000;
const PERSISTING_MAX_CLIENT_RENEWALS = 4;

const uploadedUrlToSession = new Map<string, TrackedUploadSession>();
const MAX_TRACKED_UPLOAD_URLS = 100;

function stopSessionHeartbeat(session: TrackedUploadSession | undefined): void {
  if (session?.heartbeatTimer !== undefined) {
    clearInterval(session.heartbeatTimer);
    session.heartbeatTimer = undefined;
  }
}

function trackUploadedPublicId(secureUrl: string, publicId?: string): void {
  if (!publicId) return;
  if (uploadedUrlToSession.size >= MAX_TRACKED_UPLOAD_URLS) {
    const oldestKey = uploadedUrlToSession.keys().next().value;
    if (oldestKey) {
      stopSessionHeartbeat(uploadedUrlToSession.get(oldestKey));
      uploadedUrlToSession.delete(oldestKey);
    }
  }
  uploadedUrlToSession.set(secureUrl, { publicId });
}

function extractOwnedPublicIdFromUrl(
  secureUrl: string,
  uid: string,
): string | null {
  const safeUid = uid.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 128) || "user";
  try {
    const parsed = new URL(secureUrl);
    if (
      parsed.protocol !== "https:" ||
      parsed.hostname.toLowerCase() !== "res.cloudinary.com"
    ) {
      return null;
    }
    const match =
      /^\/[^/]+\/image\/upload\/(?:v\d+\/)?(cmt\/users\/([a-zA-Z0-9_-]+)\/(?:badges|careers|teams|edit-teams)\/badge_[a-zA-Z0-9_-]+)\.(?:png|jpg|jpeg|webp)$/i.exec(
        parsed.pathname,
      );
    if (!match || match[2] !== safeUid) {
      return null;
    }
    return match[1];
  } catch {
    return null;
  }
}

function extractFileExtension(filename: string | undefined): string | undefined {
  if (!filename) return undefined;
  const trimmed = filename.trim();
  const dotIdx = trimmed.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === trimmed.length - 1) return undefined;
  return trimmed.slice(dotIdx + 1).toLowerCase();
}

export const CloudinaryService = {
  uploadImage: async (
    imageFile: File,
    options: CloudinaryUploadOptions = {},
  ): Promise<string> => {
    const syncValidation = validateImageFile(imageFile, { required: true });
    if (!syncValidation.valid) {
      throw new Error(syncValidation.error || "Imagem inválida.");
    }

    const contentValidation = await validateImageFileContent(imageFile);
    if (!contentValidation.valid) {
      throw new Error(
        contentValidation.error || "Conteúdo do arquivo de imagem inválido.",
      );
    }

    const currentUser = auth.currentUser;
    if (!currentUser?.uid) {
      throw new Error("Você precisa estar autenticado para enviar imagens.");
    }

    const purpose = options?.purpose;
    if (!purpose || !ALLOWED_PURPOSES.has(purpose)) {
      throw new Error("Finalidade de upload obrigatória.");
    }

    const trimmedCareerId = options.careerId?.trim();
    if (CAREER_BOUND_PURPOSES.has(purpose) && !trimmedCareerId) {
      throw new Error(
        "Identificador da carreira é obrigatório para esta finalidade de upload.",
      );
    }
    if (purpose === "clubBadge" && trimmedCareerId) {
      throw new Error(
        "A finalidade clubBadge não aceita identificador de carreira.",
      );
    }

    const normalized = await normalizeBadgeImageForTransport(imageFile);

    try {
      const formData = new FormData();
      formData.append(
        "file",
        normalized.blob,
        `badge.${normalized.extension}`,
      );
      formData.append("purpose", purpose);
      if (trimmedCareerId) {
        formData.append("careerId", trimmedCareerId);
      }
      formData.append("claimedMimeType", normalized.mimeType);
      const claimedExt =
        normalized.extension || extractFileExtension(imageFile.name);
      if (claimedExt) {
        formData.append("claimedExtension", claimedExt);
      }

      const data = await invokeVercelApi<UploadBadgeImageResponse>(
        "/api/upload-badge-image",
        formData,
      );
      const secureUrl = data?.secureUrl;

      const validatedUrl = assertValidBadgePersistenceUrl(secureUrl, {
        uid: currentUser.uid,
        isNewUpload: true,
        allowedPurposes: [purpose],
      });
      trackUploadedPublicId(validatedUrl, data?.publicId);
      return validatedUrl;
    } catch (error) {
      const code = normalizeBackendErrorCode(error);

      if (code === "unauthenticated") {
        throw new Error("Você precisa estar autenticado para enviar imagens.");
      }
      if (code === "permission-denied") {
        throw new Error("Você não tem permissão para enviar esta imagem.");
      }
      if (code === "resource-exhausted") {
        throw new Error(
          "Muitas tentativas de envio. Aguarde alguns instantes e tente novamente.",
        );
      }
      if (code === "invalid-argument" || code === "payload-too-large") {
        throw new Error(
          error instanceof Error && error.message
            ? error.message
            : "Arquivo de imagem rejeitado pelo servidor.",
        );
      }
      if (code === "failed-precondition") {
        throw new Error("Configuração segura de envio de imagens indisponível.");
      }
      if (code === "unavailable") {
        console.warn("[CloudinaryService] Falha no serviço de upload", {
          operation: "uploadBadgeImage",
        });
        throw new Error("Erro ao enviar imagem para o servidor.");
      }
      if (error instanceof Error) {
        throw error;
      }
      throw new Error("Erro ao enviar imagem para o servidor.");
    }
  },

  /**
   * Trava transacional pré-gravação no Firestore: garante que uma imagem em processo
   * de limpeza ou já excluída não seja vinculada a uma carreira/equipe.
   */
  beginBadgePersistenceByUrl: async (
    badgeUrl: string | undefined,
  ): Promise<void> => {
    if (!badgeUrl) return;
    const tracked = uploadedUrlToSession.get(badgeUrl);
    if (!tracked) return;

    stopSessionHeartbeat(tracked);
    const opSeq = (tracked.sessionSeq ?? 0) + 1;
    tracked.sessionSeq = opSeq;
    tracked.closed = false;
    tracked.leaseLost = false;
    tracked.committing = false;
    tracked.renewalCount = 0;
    tracked.persistenceToken = undefined;

    const response = await invokeVercelApi<ConfirmBadgePersistenceResponse>(
      "/api/confirm-badge-persistence",
      {
        publicId: tracked.publicId,
        phase: "begin",
      },
    );

    if (
      tracked.closed ||
      tracked.sessionSeq !== opSeq ||
      uploadedUrlToSession.get(badgeUrl) !== tracked
    ) {
      throw new PersistenceLeaseLostError(
        "Operação de vinculação encerrada antes da confirmação do lease.",
      );
    }

    const token = response?.persistenceToken?.trim();
    if (!token) {
      throw new Error(
        "Token de vinculação ausente na confirmação inicial do upload.",
      );
    }
    tracked.persistenceToken = token;

    const timer = setInterval(() => {
      if (
        tracked.closed ||
        tracked.leaseLost ||
        tracked.sessionSeq !== opSeq ||
        tracked.persistenceToken !== token ||
        (tracked.renewalCount ?? 0) >= PERSISTING_MAX_CLIENT_RENEWALS
      ) {
        stopSessionHeartbeat(tracked);
        return;
      }
      tracked.renewalCount = (tracked.renewalCount ?? 0) + 1;
      void invokeVercelApi<ConfirmBadgePersistenceResponse>(
        "/api/confirm-badge-persistence",
        {
          publicId: tracked.publicId,
          phase: "renew",
          persistenceToken: token,
        },
      )
        .then(() => {
          if (
            tracked.closed ||
            tracked.sessionSeq !== opSeq ||
            tracked.persistenceToken !== token
          ) {
            stopSessionHeartbeat(tracked);
          }
        })
        .catch(() => {
          if (
            tracked.closed ||
            tracked.sessionSeq !== opSeq ||
            tracked.persistenceToken !== token
          ) {
            return;
          }
          tracked.leaseLost = true;
          stopSessionHeartbeat(tracked);
        });
    }, PERSISTING_HEARTBEAT_INTERVAL_MS);

    if (
      typeof timer === "object" &&
      timer !== null &&
      "unref" in timer &&
      typeof (timer as { unref?: () => void }).unref === "function"
    ) {
      (timer as { unref: () => void }).unref();
    }
    tracked.heartbeatTimer = timer;
  },

  stopBadgePersistenceHeartbeat: (badgeUrl: string | undefined): void => {
    if (!badgeUrl) return;
    const tracked = uploadedUrlToSession.get(badgeUrl);
    if (!tracked) return;
    tracked.closed = true;
    tracked.sessionSeq = (tracked.sessionSeq ?? 0) + 1;
    stopSessionHeartbeat(tracked);
  },

  isBadgePersistenceLeaseLost: (badgeUrl: string | undefined): boolean => {
    if (!badgeUrl) return false;
    return Boolean(uploadedUrlToSession.get(badgeUrl)?.leaseLost);
  },

  assertBadgePersistenceLeaseActive: (badgeUrl: string | undefined): void => {
    if (!badgeUrl) return;
    if (uploadedUrlToSession.get(badgeUrl)?.leaseLost) {
      throw new PersistenceLeaseLostError();
    }
  },

  renewBadgePersistenceByUrl: async (
    badgeUrl: string | undefined,
  ): Promise<void> => {
    if (!badgeUrl) return;
    const tracked = uploadedUrlToSession.get(badgeUrl);
    if (!tracked?.persistenceToken || tracked.closed) return;
    if (tracked.leaseLost) {
      throw new PersistenceLeaseLostError();
    }
    try {
      await invokeVercelApi<ConfirmBadgePersistenceResponse>(
        "/api/confirm-badge-persistence",
        {
          publicId: tracked.publicId,
          phase: "renew",
          persistenceToken: tracked.persistenceToken,
        },
      );
    } catch (error) {
      tracked.leaseLost = true;
      tracked.closed = true;
      stopSessionHeartbeat(tracked);
      if (error instanceof PersistenceLeaseLostError) {
        throw error;
      }
      throw new PersistenceLeaseLostError(
        error instanceof Error && error.message
          ? error.message
          : "Falha ao renovar lease de persistência.",
      );
    }
  },

  commitBadgePersistenceByUrl: async (
    badgeUrl: string | undefined,
  ): Promise<void> => {
    if (!badgeUrl) return;
    const tracked = uploadedUrlToSession.get(badgeUrl);
    if (!tracked) return;

    if (tracked.committing) {
      throw new PersistenceLeaseLostError(
        "Confirmação de persistência já está em andamento.",
      );
    }

    tracked.committing = true;
    tracked.closed = true;
    tracked.sessionSeq = (tracked.sessionSeq ?? 0) + 1;
    stopSessionHeartbeat(tracked);

    if (tracked.leaseLost) {
      uploadedUrlToSession.delete(badgeUrl);
      tracked.committing = false;
      throw new PersistenceLeaseLostError();
    }

    let shouldDeleteSession = false;
    try {
      if (!tracked.persistenceToken) {
        shouldDeleteSession = true;
        throw new PersistenceLeaseLostError(
          "Token de persistência ausente ao confirmar vinculação.",
        );
      }
      await invokeVercelApi<ConfirmBadgePersistenceResponse>(
        "/api/confirm-badge-persistence",
        {
          publicId: tracked.publicId,
          phase: "commit",
          persistenceToken: tracked.persistenceToken,
        },
      );
      shouldDeleteSession = true;
    } catch (error) {
      if (error instanceof PersistenceLeaseLostError) {
        shouldDeleteSession = true;
        throw error;
      }
      const code = normalizeBackendErrorCode(error);
      if (
        code === "failed-precondition" ||
        code === "aborted" ||
        code === "invalid-argument" ||
        code === "permission-denied"
      ) {
        shouldDeleteSession = true;
        throw new PersistenceLeaseLostError(
          error instanceof Error && error.message
            ? error.message
            : "Confirmação do lease de persistência rejeitada pelo servidor.",
        );
      }
      // Em falha transitória (ex.: unavailable/timeout), preserva tracked.persistenceToken no Map
      // para permitir retry de commit ou compensação subsequente via cleanupFailedUploadByUrl.
      throw error;
    } finally {
      tracked.committing = false;
      if (shouldDeleteSession) {
        uploadedUrlToSession.delete(badgeUrl);
      }
    }
  },

  /**
   * Dispara reconciliação controlada apenas para recibos pendentes do usuário autenticado.
   */
  reconcilePendingUploads: async (): Promise<unknown> => {
    const currentUser = auth.currentUser;
    if (!currentUser?.uid) return null;
    return invokeVercelApi<unknown>("/api/reconcile-pending-badges", {});
  },

  /**
   * Compensação segura quando o upload foi concluído, mas a gravação subsequente no Firestore falhou.
   * Falhas na compensação nunca mascaram o erro original da operação de persistência.
   */
  cleanupFailedUploadByUrl: async (
    badgeUrl: string | undefined,
  ): Promise<void> => {
    if (!badgeUrl) return;
    const currentUser = auth.currentUser;
    if (!currentUser?.uid) return;

    const tracked = uploadedUrlToSession.get(badgeUrl);
    if (tracked) {
      tracked.closed = true;
      tracked.sessionSeq = (tracked.sessionSeq ?? 0) + 1;
    }
    stopSessionHeartbeat(tracked);
    const publicId =
      tracked?.publicId ??
      extractOwnedPublicIdFromUrl(badgeUrl, currentUser.uid);
    if (!publicId) return;

    try {
      await invokeVercelApi<unknown>("/api/cleanup-failed-badge-upload", {
        publicId,
        imageUrl: badgeUrl,
        ...(tracked?.persistenceToken
          ? { persistenceToken: tracked.persistenceToken }
          : {}),
      });
    } catch {
      console.warn(
        "[CloudinaryService] Compensação de upload órfão falhou silenciosamente",
        { operation: "cleanupFailedBadgeUpload" },
      );
    } finally {
      uploadedUrlToSession.delete(badgeUrl);
    }
  },
};
