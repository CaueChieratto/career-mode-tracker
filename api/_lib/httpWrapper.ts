import { evaluateCors, handleCorsPreflight } from "./cors.js";
import { errorJsonResponse, jsonResponse } from "./errors.js";
import {
  assertAllowedMethod,
  authenticateApiRequest,
  verifyCronSecretHeader,
  type AuthVerificationDeps,
  type AuthenticatedCaller,
} from "./security.js";

export interface ProtectedPostContext {
  request: Request;
  caller: AuthenticatedCaller;
  corsHeaders: Record<string, string>;
}

export function createProtectedPostRoute(
  handler: (ctx: ProtectedPostContext) => Promise<unknown>,
  deps: AuthVerificationDeps = {},
) {
  return {
    OPTIONS(request: Request): Response {
      try {
        return handleCorsPreflight(request, deps.env);
      } catch (err) {
        return errorJsonResponse(err);
      }
    },
    async POST(request: Request): Promise<Response> {
      let corsHeaders: Record<string, string> = { Vary: "Origin" };
      try {
        const cors = evaluateCors(request, deps.env);
        corsHeaders = cors.corsHeaders;
        assertAllowedMethod(request, ["POST"]);
        const caller = await authenticateApiRequest(request, deps);
        const result = await handler({ request, caller, corsHeaders });
        return jsonResponse(result, 200, corsHeaders);
      } catch (err) {
        const headers: Record<string, string> = { ...corsHeaders };
        if (
          typeof err === "object" &&
          err !== null &&
          "code" in err &&
          (err as { code?: unknown }).code === "method-not-allowed"
        ) {
          headers.Allow = "POST, OPTIONS";
        }
        return errorJsonResponse(err, headers);
      }
    },
  };
}

export function createCronRoute(
  handler: (request: Request) => Promise<unknown>,
  getExpectedSecret: () => string | undefined = () => process.env.CRON_SECRET,
) {
  const execute = async (request: Request): Promise<Response> => {
    try {
      assertAllowedMethod(request, ["GET", "POST"]);
      verifyCronSecretHeader(request, getExpectedSecret());
      const result = await handler(request);
      return jsonResponse(result, 200);
    } catch (err) {
      return errorJsonResponse(err);
    }
  };

  return {
    GET: execute,
    POST: execute,
  };
}
