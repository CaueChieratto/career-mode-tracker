import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import {
  applicationDefault,
  getApps,
  initializeApp,
  type App,
  type Credential,
} from "firebase-admin/app";
import type { Auth } from "firebase-admin/auth";
import type { AppCheck } from "firebase-admin/app-check";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import { ExternalAccountClient } from "google-auth-library";
import { getVercelOidcToken } from "@vercel/oidc";
import { ApiError } from "./errors.js";

const requireFromHere = createRequire(import.meta.url);

const VERCEL_APP_NAME = "cmt-vercel-admin";

export interface OidcWifConfig {
  projectId: string;
  projectNumber: string;
  workloadIdentityPoolId: string;
  workloadIdentityProviderId: string;
  serviceAccountEmail: string;
}

function isLoopbackHostPort(value: string | undefined): boolean {
  if (!value || typeof value !== "string") return false;
  return /^(127\.0\.0\.1|localhost|\[::1\]):(\d+)$/i.test(value.trim());
}

export function isEmulatorEnvironment(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const firestoreHost = env.FIRESTORE_EMULATOR_HOST?.trim();
  const authHost = env.FIREBASE_AUTH_EMULATOR_HOST?.trim();
  if (!firestoreHost && !authHost) {
    return false;
  }
  if (
    env.VERCEL === "1" ||
    env.VERCEL_ENV === "production" ||
    env.VERCEL_ENV === "preview"
  ) {
    throw new ApiError(
      "failed-precondition",
      "Variáveis de Firebase Emulator são proibidas no runtime Vercel.",
    );
  }
  const projectId = (
    env.GCLOUD_PROJECT ||
    env.GOOGLE_CLOUD_PROJECT ||
    env.FIREBASE_PROJECT_ID ||
    ""
  ).trim();
  if (!projectId.startsWith("demo-")) {
    throw new ApiError(
      "failed-precondition",
      "Emuladores detectados sem GCLOUD_PROJECT prefixado com demo-.",
    );
  }
  if (firestoreHost && !isLoopbackHostPort(firestoreHost)) {
    throw new ApiError(
      "failed-precondition",
      "FIRESTORE_EMULATOR_HOST inválido fora de loopback.",
    );
  }
  if (authHost && !isLoopbackHostPort(authHost)) {
    throw new ApiError(
      "failed-precondition",
      "FIREBASE_AUTH_EMULATOR_HOST inválido fora de loopback.",
    );
  }
  return true;
}

export function readOidcWifConfig(
  env: Record<string, string | undefined> = process.env,
): OidcWifConfig {
  const projectId = (
    env.FIREBASE_PROJECT_ID ||
    env.GCP_PROJECT_ID ||
    env.GOOGLE_CLOUD_PROJECT ||
    ""
  ).trim();
  const projectNumber = (env.GCP_PROJECT_NUMBER || "").trim();
  const workloadIdentityPoolId = (
    env.GCP_WORKLOAD_IDENTITY_POOL_ID || ""
  ).trim();
  const workloadIdentityProviderId = (
    env.GCP_WORKLOAD_IDENTITY_PROVIDER_ID || ""
  ).trim();
  const serviceAccountEmail = (env.GCP_SERVICE_ACCOUNT_EMAIL || "").trim();

  const missing: string[] = [];
  if (!projectId || projectId.startsWith("demo-")) missing.push("FIREBASE_PROJECT_ID");
  if (!projectNumber) missing.push("GCP_PROJECT_NUMBER");
  if (!workloadIdentityPoolId) missing.push("GCP_WORKLOAD_IDENTITY_POOL_ID");
  if (!workloadIdentityProviderId) missing.push("GCP_WORKLOAD_IDENTITY_PROVIDER_ID");
  if (!serviceAccountEmail) missing.push("GCP_SERVICE_ACCOUNT_EMAIL");

  if (missing.length > 0) {
    throw new ApiError(
      "failed-precondition",
      `Configuração OIDC/Workload Identity incompleta no servidor (${missing.join(", ")}).`,
    );
  }

  return {
    projectId,
    projectNumber,
    workloadIdentityPoolId,
    workloadIdentityProviderId,
    serviceAccountEmail,
  };
}

/**
 * Cria Credential compatível com `firebase-admin` usando troca OIDC efêmera
 * via GCP Workload Identity Federation (zero chave privada JSON estática).
 */
export function createVercelOidcFirebaseCredential(
  config: OidcWifConfig,
  tokenSupplier: () => Promise<string> = () => getVercelOidcToken(),
): Credential {
  const audience = `//iam.googleapis.com/projects/${encodeURIComponent(config.projectNumber)}/locations/global/workloadIdentityPools/${encodeURIComponent(config.workloadIdentityPoolId)}/providers/${encodeURIComponent(config.workloadIdentityProviderId)}`;
  const impersonationUrl = `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${encodeURIComponent(config.serviceAccountEmail)}:generateAccessToken`;

  const externalClient = ExternalAccountClient.fromJSON({
    type: "external_account",
    audience,
    subject_token_type: "urn:ietf:params:oauth:token-type:jwt",
    token_url: "https://sts.googleapis.com/v1/token",
    service_account_impersonation_url: impersonationUrl,
    subject_token_supplier: {
      getSubjectToken: async () => {
        const oidcJwt = await tokenSupplier();
        if (!oidcJwt || !oidcJwt.trim()) {
          throw new ApiError(
            "failed-precondition",
            "Token OIDC da Vercel indisponível no ambiente de execução.",
          );
        }
        return oidcJwt;
      },
    },
  });

  if (!externalClient) {
    throw new ApiError(
      "failed-precondition",
      "Falha ao inicializar cliente OIDC ExternalAccountClient.",
    );
  }

  return {
    getAccessToken: async () => {
      const tokenRes = await externalClient.getAccessToken();
      const accessToken = tokenRes?.token;
      if (!accessToken) {
        throw new ApiError(
          "unavailable",
          "Não foi possível obter access token temporário via Workload Identity Federation.",
        );
      }
      const resData = (tokenRes?.res?.data ?? {}) as {
        expires_in?: unknown;
        expireTime?: unknown;
      };
      let expiresIn = 3600;
      if (typeof resData.expires_in === "number" && Number.isFinite(resData.expires_in)) {
        expiresIn = Math.max(60, Math.floor(resData.expires_in));
      } else if (typeof resData.expireTime === "string") {
        const parsedMs = Date.parse(resData.expireTime);
        if (Number.isFinite(parsedMs)) {
          expiresIn = Math.max(60, Math.floor((parsedMs - Date.now()) / 1000));
        }
      }
      return {
        access_token: accessToken,
        expires_in: expiresIn,
      };
    },
  };
}

let cachedAdminApp: App | null = null;

export function resetFirebaseAdminForTest(): void {
  cachedAdminApp = null;
}

export function isVercelRuntimeEnvironment(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return (
    env.VERCEL === "1" ||
    env.VERCEL_ENV === "production" ||
    env.VERCEL_ENV === "preview"
  );
}

export function resolveFirebaseProjectId(
  env: Record<string, string | undefined> = process.env,
): string {
  return (
    env.FIREBASE_PROJECT_ID ||
    env.GCP_PROJECT_ID ||
    env.GOOGLE_CLOUD_PROJECT ||
    env.GCLOUD_PROJECT ||
    env.VITE_FIREBASE_PROJECT_ID ||
    ""
  ).trim();
}

export function hasOidcWifConfig(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const projectId = resolveFirebaseProjectId(env);
  return Boolean(
    projectId &&
      !projectId.startsWith("demo-") &&
      env.GCP_PROJECT_NUMBER?.trim() &&
      env.GCP_WORKLOAD_IDENTITY_POOL_ID?.trim() &&
      env.GCP_WORKLOAD_IDENTITY_PROVIDER_ID?.trim() &&
      env.GCP_SERVICE_ACCOUNT_EMAIL?.trim(),
  );
}

export function resolveLocalAdcCredentialPath(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const explicit = env.GOOGLE_APPLICATION_CREDENTIALS?.trim();
  if (explicit) {
    return explicit;
  }

  if (isVercelRuntimeEnvironment(env)) {
    return null;
  }

  const appDataDir = env.APPDATA?.trim();
  const candidates = [
    appDataDir
      ? path.join(appDataDir, "gcloud", "application_default_credentials.json")
      : null,
    path.join(
      os.homedir(),
      ".config",
      "gcloud",
      "application_default_credentials.json",
    ),
  ].filter((candidate): candidate is string => Boolean(candidate));

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    } catch {
      // Ignore inaccessible ADC candidate paths
    }
  }
  return null;
}

export function hasFullFirebaseAdminCredentials(
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (isEmulatorEnvironment(env)) {
    return true;
  }
  if (hasOidcWifConfig(env)) {
    return true;
  }
  return !isVercelRuntimeEnvironment(env) && Boolean(resolveLocalAdcCredentialPath(env));
}

export function getFirebaseAdminApp(): App {
  if (cachedAdminApp) {
    return cachedAdminApp;
  }

  const existing = getApps().find((a) => a.name === VERCEL_APP_NAME);
  if (existing) {
    cachedAdminApp = existing;
    return existing;
  }

  if (isEmulatorEnvironment()) {
    const projectId = (
      process.env.GCLOUD_PROJECT ||
      process.env.GOOGLE_CLOUD_PROJECT ||
      "demo-career-tracker-integration"
    ).trim();
    cachedAdminApp = initializeApp({ projectId }, VERCEL_APP_NAME);
    return cachedAdminApp;
  }

  const isVercelRuntime = isVercelRuntimeEnvironment();
  const localCredentialsPath = resolveLocalAdcCredentialPath();
  const hasOidcWifEnv = hasOidcWifConfig();

  if (hasOidcWifEnv) {
    const wifConfig = readOidcWifConfig();
    const credential = createVercelOidcFirebaseCredential(wifConfig);
    cachedAdminApp = initializeApp(
      {
        credential,
        projectId: wifConfig.projectId,
      },
      VERCEL_APP_NAME,
    );
    return cachedAdminApp;
  }

  const projectId = resolveFirebaseProjectId();
  if (!projectId || projectId.startsWith("demo-")) {
    throw new ApiError(
      "failed-precondition",
      "FIREBASE_PROJECT_ID ausente ou inválido para execução do servidor.",
    );
  }
  if (!isVercelRuntime && localCredentialsPath) {
    cachedAdminApp = initializeApp(
      {
        credential: applicationDefault(),
        projectId,
      },
      VERCEL_APP_NAME,
    );
    return cachedAdminApp;
  }

  // Sem credenciais GCP/ADC/WIF, inicializa apenas com projectId para validar
  // Firebase ID Tokens reais via chaves públicas Google X.509.
  cachedAdminApp = initializeApp({ projectId }, VERCEL_APP_NAME);
  return cachedAdminApp;
}

export function getAdminAuth(): Auth {
  const { getAuth } = requireFromHere("firebase-admin/auth") as typeof import("firebase-admin/auth");
  return getAuth(getFirebaseAdminApp());
}

export function getAdminAppCheck(): AppCheck {
  const { getAppCheck } = requireFromHere("firebase-admin/app-check") as typeof import("firebase-admin/app-check");
  return getAppCheck(getFirebaseAdminApp());
}

export function getAdminFirestore(): Firestore {
  return getFirestore(getFirebaseAdminApp());
}
