import crypto from "node:crypto";
import { ApiError, isApiErrorLike } from "./errors.js";
import {
  getAdminAppCheck,
  getAdminAuth,
  hasFullFirebaseAdminCredentials,
  resolveFirebaseProjectId,
} from "./firebaseAdmin.js";
import { verifyFirebaseIdTokenPublic } from "./verifyFirebaseToken.js";

const INFRA_AUTH_ERROR_CODES = new Set([
  "app/invalid-credential",
  "app/no-app",
  "auth/insufficient-permission",
  "auth/internal-error",
  "ECONNREFUSED",
  "ENOTFOUND",
  "ETIMEDOUT",
  "ECONNRESET",
]);

function rethrowInfrastructureOrApiError(
  error: unknown,
  unavailableMessage: string,
): void {
  if (error instanceof ApiError) {
    throw error;
  }
  if (isApiErrorLike(error)) {
    throw new ApiError(error.code, error.message, error.details);
  }
  const code =
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof (error as { code?: unknown }).code === "string"
      ? (error as { code: string }).code
      : "";
  if (INFRA_AUTH_ERROR_CODES.has(code)) {
    throw new ApiError("unavailable", unavailableMessage);
  }
}

export const DEFAULT_MAX_JSON_BODY_BYTES = 64 * 1024; // 64 KiB
export const MAX_UPLOAD_BODY_BYTES = 4 * 1024 * 1024; // 4 MiB (seguro abaixo do teto de 4.5 MB do Vercel Hobby)

export interface AuthenticatedCaller {
  uid: string;
  appCheckVerified: boolean;
}

export interface AuthVerificationDeps {
  verifyIdToken?: (token: string) => Promise<{ uid?: string }>;
  verifyAppCheckToken?: (token: string) => Promise<unknown>;
  env?: Record<string, string | undefined>;
}

export function isAppCheckEnforcementEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return (env.ENABLE_APP_CHECK_ENFORCEMENT ?? "").trim() === "true";
}

export function assertValidAppCheckConfiguration(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return isAppCheckEnforcementEnabled(env);
}

export function extractBearerToken(headerValue: string | null): string | null {
  if (!headerValue) return null;
  const match = /^Bearer\s+([^\s]+)$/i.exec(headerValue.trim());
  return match ? match[1].trim() : null;
}

export async function authenticateApiRequest(
  request: Request,
  deps: AuthVerificationDeps = {},
): Promise<AuthenticatedCaller> {
  const env = deps.env ?? process.env;
  const enforceAppCheck = assertValidAppCheckConfiguration(env);

  let appCheckVerified = false;
  if (enforceAppCheck) {
    const appCheckHeader = request.headers.get("x-firebase-appcheck")?.trim();
    if (!appCheckHeader) {
      throw new ApiError(
        "unauthenticated",
        "Token do Firebase App Check obrigatório.",
      );
    }
    const verifyAppCheck =
      deps.verifyAppCheckToken ??
      ((token: string) => getAdminAppCheck().verifyToken(token));
    try {
      await verifyAppCheck(appCheckHeader);
      appCheckVerified = true;
    } catch (error) {
      rethrowInfrastructureOrApiError(
        error,
        "Serviço de verificação do Firebase App Check temporariamente indisponível.",
      );
      throw new ApiError(
        "unauthenticated",
        "Token do Firebase App Check inválido ou expirado.",
      );
    }
  }

  const bearerToken = extractBearerToken(request.headers.get("authorization"));
  if (!bearerToken) {
    throw new ApiError(
      "unauthenticated",
      "Autenticação obrigatória para esta operação.",
    );
  }

  const useAdminRevocationCheck = hasFullFirebaseAdminCredentials(env);
  const verifyIdToken =
    deps.verifyIdToken ??
    (useAdminRevocationCheck
      ? (token: string) => getAdminAuth().verifyIdToken(token, true)
      : (token: string) =>
          verifyFirebaseIdTokenPublic(token, resolveFirebaseProjectId(env)));
  try {
    const decoded = await verifyIdToken(bearerToken);
    const uid = typeof decoded?.uid === "string" ? decoded.uid.trim() : "";
    if (!uid) {
      throw new Error("Missing uid in decoded token");
    }
    return {
      uid,
      appCheckVerified,
    };
  } catch (error) {
    rethrowInfrastructureOrApiError(
      error,
      "Serviço de verificação de autenticação temporariamente indisponível.",
    );
    throw new ApiError(
      "unauthenticated",
      "Sessão inválida ou expirada. Faça login novamente.",
    );
  }
}

export function verifyCronSecretHeader(
  request: Request,
  expectedSecret: string | undefined = process.env.CRON_SECRET,
): void {
  const trimmedSecret = expectedSecret?.trim() || "";
  if (!trimmedSecret) {
    throw new ApiError(
      "failed-precondition",
      "CRON_SECRET não configurado no ambiente do servidor.",
    );
  }
  const provided = extractBearerToken(request.headers.get("authorization"));
  if (!provided) {
    throw new ApiError("unauthenticated", "Autorização Cron obrigatória.");
  }

  const expectedBuf = Buffer.from(trimmedSecret, "utf8");
  const providedBuf = Buffer.from(provided, "utf8");
  if (
    expectedBuf.length !== providedBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, providedBuf)
  ) {
    throw new ApiError("unauthenticated", "Credencial Cron inválida.");
  }
}

export function assertAllowedMethod(
  request: Request,
  allowedMethods: readonly string[] = ["POST"],
): void {
  const method = request.method.toUpperCase();
  if (!allowedMethods.includes(method)) {
    throw new ApiError(
      "method-not-allowed",
      `Método HTTP não permitido (${method}).`,
    );
  }
}

export async function readBoundedRequestBytes(
  request: Request,
  maxBytes: number,
): Promise<Buffer> {
  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new ApiError(
        "payload-too-large",
        `Payload excede o limite máximo permitido (${maxBytes} bytes).`,
      );
    }
  }

  if (!request.body) {
    return Buffer.alloc(0);
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      try {
        reader.releaseLock();
      } catch {
        // Ignore stream lock state
      }
      throw new ApiError(
        "payload-too-large",
        `Payload excede o limite máximo permitido (${maxBytes} bytes).`,
      );
    }
    chunks.push(value);
  }

  return Buffer.concat(chunks.map((c) => Buffer.from(c)), total);
}

export async function readBoundedJsonBody(
  request: Request,
  maxBytes = DEFAULT_MAX_JSON_BODY_BYTES,
): Promise<unknown> {
  const contentType = (request.headers.get("content-type") || "").toLowerCase();
  if (contentType && !contentType.includes("application/json")) {
    throw new ApiError(
      "invalid-argument",
      "Content-Type deve ser application/json.",
    );
  }

  const bytes = await readBoundedRequestBytes(request, maxBytes);
  if (bytes.length === 0) {
    return {};
  }

  try {
    return JSON.parse(bytes.toString("utf8"));
  } catch {
    throw new ApiError("invalid-argument", "Corpo JSON inválido.");
  }
}
