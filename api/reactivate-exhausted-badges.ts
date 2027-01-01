import { hasFullFirebaseAdminCredentials } from "./_lib/firebaseAdmin.js";
import { createProtectedPostRoute } from "./_lib/httpWrapper.js";
import { readBoundedJsonBody, type AuthVerificationDeps } from "./_lib/security.js";
import type {
  DistributedRateLimiter,
  UploadReceiptStore,
} from "./_lib/cloudinary/constants.js";
import { handleReactivateExhaustedBadgeReceiptsRequest } from "./_lib/cloudinary/handlers.js";

export const maxDuration = 60;

/**
 * Rota estritamente no escopo do usuário autenticado (nunca expõe endpoint "operator").
 */
export function createReactivateExhaustedBadgesRoute(deps: {
  authDeps?: AuthVerificationDeps;
  limit?: number;
  cooldownMs?: number;
  maxReactivations?: number;
  rateLimiter?: DistributedRateLimiter;
  receiptStore?: UploadReceiptStore;
  now?: () => number;
} = {}) {
  return createProtectedPostRoute(async ({ request, caller }) => {
    const data = await readBoundedJsonBody(request);
    if (!deps.receiptStore && !hasFullFirebaseAdminCredentials()) {
      return {
        scanned: 0,
        reactivated: 0,
        skippedCooldown: 0,
        skippedMaxReactivations: 0,
      };
    }
    return handleReactivateExhaustedBadgeReceiptsRequest({
      auth: { uid: caller.uid },
      data,
      limit: deps.limit,
      cooldownMs: deps.cooldownMs,
      maxReactivations: deps.maxReactivations,
      rateLimiter: deps.rateLimiter,
      receiptStore: deps.receiptStore,
      now: deps.now,
    });
  }, deps.authDeps);
}

const route = createReactivateExhaustedBadgesRoute();
export const OPTIONS = route.OPTIONS;
export const POST = route.POST;
