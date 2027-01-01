import crypto from "node:crypto";
import { ApiError } from "./errors.js";

const FIREBASE_PUBLIC_CERTS_URL =
  "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";

let cachedCerts: Record<string, string> | null = null;
let certsExpiresAtMs = 0;
let inFlightCertsFetch: Promise<Record<string, string>> | null = null;

function parseMaxAgeMs(cacheControl: string | null): number {
  if (!cacheControl) return 3600_000;
  const match = /max-age=(\d+)/i.exec(cacheControl);
  if (!match) return 3600_000;
  const seconds = Number(match[1]);
  if (!Number.isFinite(seconds) || seconds <= 0) return 3600_000;
  return Math.min(seconds * 1000, 24 * 3600_000);
}

async function fetchFirebasePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (cachedCerts && now < certsExpiresAtMs) {
    return cachedCerts;
  }
  if (inFlightCertsFetch) {
    return inFlightCertsFetch;
  }

  inFlightCertsFetch = (async () => {
    const res = await fetch(FIREBASE_PUBLIC_CERTS_URL, { method: "GET" });
    if (!res.ok) {
      throw new ApiError(
        "unavailable",
        "Serviço de verificação de autenticação temporariamente indisponível.",
      );
    }
    const payload = (await res.json()) as Record<string, string>;
    if (!payload || typeof payload !== "object") {
      throw new ApiError(
        "unavailable",
        "Certificados públicos de autenticação inválidos.",
      );
    }
    cachedCerts = payload;
    certsExpiresAtMs = Date.now() + parseMaxAgeMs(res.headers.get("cache-control"));
    return payload;
  })().finally(() => {
    inFlightCertsFetch = null;
  });

  return inFlightCertsFetch;
}

function decodeBase64UrlJson<T>(segment: string): T {
  const normalized = segment.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + "=".repeat(padLen);
  return JSON.parse(Buffer.from(padded, "base64").toString("utf8")) as T;
}

export async function verifyFirebaseIdTokenPublic(
  idToken: string,
  projectId: string,
): Promise<{ uid: string }> {
  const trimmedProjectId = projectId.trim();
  if (!trimmedProjectId) {
    throw new ApiError(
      "failed-precondition",
      "FIREBASE_PROJECT_ID ausente para verificação de autenticação.",
    );
  }

  const parts = idToken.split(".");
  if (parts.length !== 3) {
    throw new ApiError("unauthenticated", "Token de autenticação malformado.");
  }

  const [headerB64, payloadB64, sigB64] = parts;
  let header: { alg?: unknown; kid?: unknown };
  let payload: {
    aud?: unknown;
    iss?: unknown;
    sub?: unknown;
    exp?: unknown;
    iat?: unknown;
    auth_time?: unknown;
  };
  try {
    header = decodeBase64UrlJson(headerB64);
    payload = decodeBase64UrlJson(payloadB64);
  } catch {
    throw new ApiError("unauthenticated", "Token de autenticação inválido.");
  }

  if (header.alg !== "RS256" || typeof header.kid !== "string" || !header.kid) {
    throw new ApiError("unauthenticated", "Algoritmo ou chave do token inválido.");
  }

  const certs = await fetchFirebasePublicCerts();
  const pem = certs[header.kid];
  if (!pem || typeof pem !== "string") {
    throw new ApiError("unauthenticated", "Chave pública do token não reconhecida.");
  }

  const verifier = crypto.createVerify("RSA-SHA256");
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const sigBuf = Buffer.from(
    sigB64.replace(/-/g, "+").replace(/_/g, "/"),
    "base64",
  );
  if (!verifier.verify(pem, sigBuf)) {
    throw new ApiError("unauthenticated", "Assinatura do token inválida.");
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (
    typeof payload.exp !== "number" ||
    !Number.isFinite(payload.exp) ||
    payload.exp <= nowSec
  ) {
    throw new ApiError("unauthenticated", "Sessão expirada. Faça login novamente.");
  }
  if (
    typeof payload.iat !== "number" ||
    !Number.isFinite(payload.iat) ||
    payload.iat > nowSec + 300
  ) {
    throw new ApiError("unauthenticated", "Token emitido no futuro.");
  }
  if (
    typeof payload.auth_time === "number" &&
    payload.auth_time > nowSec + 300
  ) {
    throw new ApiError("unauthenticated", "Horário de autenticação inválido.");
  }

  const expectedIss = `https://securetoken.google.com/${trimmedProjectId}`;
  if (payload.aud !== trimmedProjectId || payload.iss !== expectedIss) {
    throw new ApiError("unauthenticated", "Token não pertence a este projeto.");
  }

  const uid = typeof payload.sub === "string" ? payload.sub.trim() : "";
  if (!uid || uid.length > 128) {
    throw new ApiError("unauthenticated", "Identificador de usuário ausente no token.");
  }

  return { uid };
}
