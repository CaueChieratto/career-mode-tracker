import {
  hasFullFirebaseAdminCredentials,
} from "./_lib/firebaseAdmin.js";
import { createProtectedPostRoute } from "./_lib/httpWrapper.js";
import {
  extractBearerToken,
  readBoundedJsonBody,
  type AuthVerificationDeps,
} from "./_lib/security.js";
import type { UploadReceiptStore } from "./_lib/cloudinary/constants.js";
import { handleConfirmBadgePersistenceRequest } from "./_lib/cloudinary/handlers.js";
import { createLocalDevNoAdminFallbackDeps } from "./_lib/cloudinary/localDevFallback.js";

export function createConfirmBadgePersistenceRoute(deps: {
  authDeps?: AuthVerificationDeps;
  receiptStore?: UploadReceiptStore;
  now?: () => number;
  generateId?: () => string;
} = {}) {
  return createProtectedPostRoute(async ({ request, caller }) => {
    const data = await readBoundedJsonBody(request);
    const useLocalNoAdminFallback = !hasFullFirebaseAdminCredentials();
    const localFallback = useLocalNoAdminFallback
      ? createLocalDevNoAdminFallbackDeps(
          extractBearerToken(request.headers.get("authorization")),
        )
      : undefined;

    return handleConfirmBadgePersistenceRequest({
      auth: { uid: caller.uid },
      data,
      receiptStore: deps.receiptStore ?? localFallback?.receiptStore,
      now: deps.now,
      generateId: deps.generateId,
    });
  }, deps.authDeps);
}

const route = createConfirmBadgePersistenceRoute();
export const OPTIONS = route.OPTIONS;
export const POST = route.POST;
