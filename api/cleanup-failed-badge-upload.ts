import {
  hasFullFirebaseAdminCredentials,
} from "./_lib/firebaseAdmin.js";
import { createProtectedPostRoute } from "./_lib/httpWrapper.js";
import {
  extractBearerToken,
  readBoundedJsonBody,
  type AuthVerificationDeps,
} from "./_lib/security.js";
import type {
  CloudinaryUpstreamFetcher,
  DistributedRateLimiter,
  UploadReceiptStore,
} from "./_lib/cloudinary/constants.js";
import { handleCleanupFailedBadgeUploadRequest } from "./_lib/cloudinary/handlers.js";
import { createLocalDevNoAdminFallbackDeps } from "./_lib/cloudinary/localDevFallback.js";

export function createCleanupFailedBadgeUploadRoute(deps: {
  authDeps?: AuthVerificationDeps;
  getCloudinaryConfig?: () => {
    cloudName: string;
    apiKey: string;
    apiSecret: string;
  };
  rateLimiter?: DistributedRateLimiter;
  receiptStore?: UploadReceiptStore;
  isBadgeStillReferenced?: (uid: string, publicId: string) => Promise<boolean>;
  fetcher?: CloudinaryUpstreamFetcher;
  now?: () => number;
  generateId?: () => string;
} = {}) {
  return createProtectedPostRoute(async ({ request, caller }) => {
    const data = await readBoundedJsonBody(request);
    const cfg = deps.getCloudinaryConfig?.() ?? {
      cloudName:
        process.env.CLOUDINARY_CLOUD_NAME ??
        process.env.VITE_CLOUDINARY_CLOUD_NAME ??
        "",
      apiKey: process.env.CLOUDINARY_API_KEY ?? "",
      apiSecret: process.env.CLOUDINARY_API_SECRET ?? "",
    };
    const useLocalNoAdminFallback = !hasFullFirebaseAdminCredentials();
    const localFallback = useLocalNoAdminFallback
      ? createLocalDevNoAdminFallbackDeps(
          extractBearerToken(request.headers.get("authorization")),
        )
      : undefined;

    return handleCleanupFailedBadgeUploadRequest({
      auth: { uid: caller.uid },
      data,
      cloudName: cfg.cloudName,
      apiKey: cfg.apiKey,
      apiSecret: cfg.apiSecret,
      rateLimiter: deps.rateLimiter ?? localFallback?.rateLimiter,
      receiptStore: deps.receiptStore ?? localFallback?.receiptStore,
      isBadgeStillReferenced:
        deps.isBadgeStillReferenced ?? localFallback?.isBadgeStillReferenced,
      fetcher: deps.fetcher,
      now: deps.now,
      generateId: deps.generateId,
    });
  }, deps.authDeps);
}

const route = createCleanupFailedBadgeUploadRoute();
export const OPTIONS = route.OPTIONS;
export const POST = route.POST;
