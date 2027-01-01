import { ApiError } from "./errors.js";

const LOOPBACK_ORIGIN_RE =
  /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i;

function normalizeOrigin(raw: string): string | null {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed || trimmed === "*") return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return null;
    }
    if (url.pathname !== "/" || url.search || url.hash) {
      return null;
    }
    return url.origin;
  } catch {
    return null;
  }
}

export function resolveAllowedOrigins(
  env: Record<string, string | undefined> = process.env,
): Set<string> {
  const allowed = new Set<string>();

  const configured = (env.ALLOWED_ORIGINS || "").split(",");
  for (const item of configured) {
    const normalized = normalizeOrigin(item);
    if (normalized) {
      allowed.add(normalized);
    }
  }

  for (const hostVar of [
    env.VERCEL_PROJECT_PRODUCTION_URL,
    env.VERCEL_URL,
    env.VERCEL_BRANCH_URL,
  ]) {
    if (typeof hostVar === "string" && hostVar.trim()) {
      const candidate = hostVar.trim().startsWith("http")
        ? hostVar.trim()
        : `https://${hostVar.trim()}`;
      const normalized = normalizeOrigin(candidate);
      if (normalized) {
        allowed.add(normalized);
      }
    }
  }

  return allowed;
}

export function isNonProdLoopbackAllowed(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const vercelEnv = env.VERCEL_ENV?.trim();
  if (vercelEnv === "production") {
    return false;
  }
  return (
    env.NODE_ENV === "test" ||
    env.NODE_ENV === "development" ||
    env.TEST_EMULATOR_ENABLED === "1" ||
    Boolean(env.FIRESTORE_EMULATOR_HOST) ||
    vercelEnv === "development"
  );
}

export function evaluateCors(
  request: Request,
  env: Record<string, string | undefined> = process.env,
): { corsHeaders: Record<string, string>; origin: string | null } {
  const originHeader = request.headers.get("origin");
  if (!originHeader) {
    return {
      corsHeaders: {
        Vary: "Origin",
      },
      origin: null,
    };
  }

  const normalizedOrigin = normalizeOrigin(originHeader);
  if (!normalizedOrigin) {
    throw new ApiError("permission-denied", "Origem CORS inválida.");
  }

  const allowedOrigins = resolveAllowedOrigins(env);
  const isLoopback =
    isNonProdLoopbackAllowed(env) && LOOPBACK_ORIGIN_RE.test(normalizedOrigin);

  if (!allowedOrigins.has(normalizedOrigin) && !isLoopback) {
    throw new ApiError("permission-denied", "Origem não autorizada pelo CORS.");
  }

  return {
    origin: normalizedOrigin,
    corsHeaders: {
      "Access-Control-Allow-Origin": normalizedOrigin,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers":
        "Content-Type, Authorization, X-Firebase-AppCheck",
      "Access-Control-Max-Age": "3600",
      Vary: "Origin",
    },
  };
}

export function handleCorsPreflight(
  request: Request,
  env: Record<string, string | undefined> = process.env,
): Response {
  const { corsHeaders } = evaluateCors(request, env);
  return new Response(null, {
    status: 204,
    headers: {
      ...corsHeaders,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
