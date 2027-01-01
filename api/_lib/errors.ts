export type ApiErrorCode =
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

const STATUS_BY_CODE: Record<ApiErrorCode, number> = {
  unauthenticated: 401,
  "permission-denied": 403,
  "invalid-argument": 400,
  "failed-precondition": 412,
  aborted: 409,
  "resource-exhausted": 429,
  unavailable: 503,
  internal: 500,
  "payload-too-large": 413,
  "method-not-allowed": 405,
};

export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly httpStatus: number;
  readonly details?: unknown;

  constructor(code: ApiErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.httpStatus = STATUS_BY_CODE[code] ?? 500;
    this.details = details;
  }
}

export function isApiErrorLike(
  error: unknown,
): error is { code: ApiErrorCode; message: string; details?: unknown; httpStatus?: number } {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof (error as { code?: unknown }).code === "string" &&
    (error as { code: string }).code in STATUS_BY_CODE
  );
}

export function jsonResponse(
  payload: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {},
): Response {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...extraHeaders,
  });
  return new Response(JSON.stringify(payload), {
    status,
    headers,
  });
}

export function errorJsonResponse(
  error: unknown,
  extraHeaders: Record<string, string> = {},
): Response {
  if (isApiErrorLike(error)) {
    const code = error.code;
    const status = error.httpStatus ?? STATUS_BY_CODE[code] ?? 500;
    const body: {
      error: { code: ApiErrorCode; message: string; details?: unknown };
    } = {
      error: {
        code,
        message:
          typeof error.message === "string" && error.message.trim()
            ? error.message
            : "Erro ao processar a solicitação.",
      },
    };
    if (error.details !== undefined) {
      body.error.details = error.details;
    }
    return jsonResponse(body, status, extraHeaders);
  }

  return jsonResponse(
    {
      error: {
        code: "internal",
        message: "Erro interno ao processar a solicitação.",
      },
    },
    500,
    extraHeaders,
  );
}
