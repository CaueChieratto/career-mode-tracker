import { auth, getFirebaseAppCheckToken } from "../Firebase";

export type BackendErrorCode =
  | "unauthenticated"
  | "permission-denied"
  | "invalid-argument"
  | "failed-precondition"
  | "aborted"
  | "resource-exhausted"
  | "unavailable"
  | "internal"
  | "payload-too-large"
  | "method-not-allowed";

export class BackendApiError extends Error {
  readonly code: BackendErrorCode | string;
  readonly httpStatus?: number;
  readonly details?: unknown;

  constructor(
    code: BackendErrorCode | string,
    message: string,
    httpStatus?: number,
    details?: unknown,
  ) {
    super(message);
    this.name = "BackendApiError";
    this.code = code;
    this.httpStatus = httpStatus;
    this.details = details;
  }
}

export type VercelApiFetchTransport = (
  input: string,
  init: RequestInit,
) => Promise<Response>;

let customTestTransport: VercelApiFetchTransport | null = null;

export function setVercelApiTestTransport(
  transport: VercelApiFetchTransport | null,
): void {
  customTestTransport = transport;
}

export function normalizeBackendErrorCode(error: unknown): string {
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof (error as { code?: unknown }).code === "string"
  ) {
    return (error as { code: string }).code.replace(/^functions\//, "");
  }
  return "";
}

function mapStatusToFallbackCode(status: number): BackendErrorCode {
  if (status === 401) return "unauthenticated";
  if (status === 403) return "permission-denied";
  if (status === 400 || status === 413) return "invalid-argument";
  if (status === 409) return "aborted";
  if (status === 412) return "failed-precondition";
  if (status === 429) return "resource-exhausted";
  if (status === 503 || status === 502 || status === 504) return "unavailable";
  return "internal";
}

function resolveApiEndpoint(routePath: string): string {
  const normalizedPath = routePath.startsWith("/") ? routePath : `/${routePath}`;
  const configuredBase = (
    (import.meta as { env?: Record<string, string | undefined> }).env
      ?.VITE_API_BASE_URL ?? ""
  )
    .trim()
    .replace(/\/+$/, "");
  if (configuredBase) {
    return `${configuredBase}${normalizedPath}`;
  }
  return normalizedPath;
}

export async function invokeVercelApi<TResponse>(
  routePath: string,
  body?: unknown,
): Promise<TResponse> {
  const authWithReady = auth as {
    authStateReady?: () => Promise<void>;
    currentUser?: ({
      uid?: string;
      getIdToken?: (forceRefresh?: boolean) => Promise<string>;
    } & Record<string, unknown>) | null;
  };

  if (!authWithReady.currentUser && typeof authWithReady.authStateReady === "function") {
    try {
      await authWithReady.authStateReady();
    } catch {
      // Ignora indisponibilidade de persistência antes de validar currentUser
    }
  }

  const currentUser = authWithReady.currentUser ?? null;

  if (!currentUser?.uid || typeof currentUser.getIdToken !== "function") {
    throw new BackendApiError(
      "unauthenticated",
      "Você precisa estar autenticado para realizar esta operação.",
      401,
    );
  }

  const fetchUserIdToken = currentUser.getIdToken.bind(currentUser);
  const endpoint = resolveApiEndpoint(routePath);
  const fetcher: VercelApiFetchTransport =
    customTestTransport ?? ((url, init) => globalThis.fetch(url, init));

  const executeAttempt = async (
    forceRefresh: boolean,
    prefetched?: { idToken: string; appCheckToken: string | null },
  ) => {
    const idToken = prefetched?.idToken ?? (await fetchUserIdToken(forceRefresh));
    const normalizedIdToken = typeof idToken === "string" ? idToken.trim() : "";
    if (!normalizedIdToken) {
      throw new BackendApiError(
        "unauthenticated",
        "Token de autenticação ausente.",
        401,
      );
    }

    const headers = new Headers();
    headers.set("Authorization", `Bearer ${normalizedIdToken}`);

    const appCheckToken =
      prefetched !== undefined
        ? prefetched.appCheckToken
        : typeof getFirebaseAppCheckToken === "function"
          ? await getFirebaseAppCheckToken(forceRefresh)
          : null;
    if (appCheckToken) {
      headers.set("X-Firebase-AppCheck", appCheckToken);
    }

    let requestBody: BodyInit;
    if (typeof FormData !== "undefined" && body instanceof FormData) {
      requestBody = body;
    } else {
      headers.set("Content-Type", "application/json");
      requestBody = JSON.stringify(body ?? {});
    }

    const response = await fetcher(endpoint, {
      method: "POST",
      headers,
      body: requestBody,
    });

    let parsedPayload: unknown = null;
    try {
      parsedPayload = await response.json();
    } catch {
      parsedPayload = null;
    }

    return {
      response,
      parsedPayload,
      normalizedIdToken,
      appCheckToken,
    };
  };

  let attempt = await executeAttempt(false);

  if (attempt.response.status === 401) {
    try {
      const refreshedIdToken = await fetchUserIdToken(true);
      const normalizedRefreshed =
        typeof refreshedIdToken === "string" ? refreshedIdToken.trim() : "";
      const refreshedAppCheck =
        typeof getFirebaseAppCheckToken === "function"
          ? await getFirebaseAppCheckToken(true)
          : null;

      const tokenChanged =
        (Boolean(normalizedRefreshed) &&
          normalizedRefreshed !== attempt.normalizedIdToken) ||
        (Boolean(refreshedAppCheck) &&
          refreshedAppCheck !== attempt.appCheckToken);

      if (tokenChanged && normalizedRefreshed) {
        attempt = await executeAttempt(true, {
          idToken: normalizedRefreshed,
          appCheckToken: refreshedAppCheck,
        });
      }
    } catch {
      // Mantém a resposta 401 original caso a renovação de token falhe
    }
  }

  if (!attempt.response.ok) {
    const parsedPayload = attempt.parsedPayload;
    const errObj =
      parsedPayload &&
      typeof parsedPayload === "object" &&
      "error" in parsedPayload &&
      typeof (parsedPayload as { error?: unknown }).error === "object"
        ? ((parsedPayload as { error: Record<string, unknown> }).error ?? {})
        : {};
    const rawCode =
      typeof errObj.code === "string" && errObj.code.trim()
        ? errObj.code.trim()
        : mapStatusToFallbackCode(attempt.response.status);
    const message =
      typeof errObj.message === "string" && errObj.message.trim()
        ? errObj.message.trim()
        : "Erro ao comunicar com o servidor.";
    throw new BackendApiError(
      rawCode,
      message,
      attempt.response.status,
      errObj.details,
    );
  }

  return attempt.parsedPayload as TResponse;
}
