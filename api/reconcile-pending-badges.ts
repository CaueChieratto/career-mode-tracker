import { hasFullFirebaseAdminCredentials } from "./_lib/firebaseAdmin.js";
import { createProtectedPostRoute } from "./_lib/httpWrapper.js";
import { readBoundedJsonBody, type AuthVerificationDeps } from "./_lib/security.js";
import type {
  CloudinaryUpstreamFetcher,
  DistributedRateLimiter,
  UploadReceiptStore,
} from "./_lib/cloudinary/constants.js";
import { handleReconcilePendingBadgeUploadsRequest } from "./_lib/cloudinary/handlers.js";

export const maxDuration = 60;

export function createReconcilePendingBadgesRoute(deps: {
  authDeps?: AuthVerificationDeps;
  getCloudinaryConfig?: () => {
    cloudName: string;
    apiKey: string;
    apiSecret: string;
  };
  limit?: number;
  rateLimiter?: DistributedRateLimiter;
  receiptStore?: UploadReceiptStore;
  isBadgeStillReferenced?: (uid: string, publicId: string) => Promise<boolean>;
  fetcher?: CloudinaryUpstreamFetcher;
  now?: () => number;
  generateId?: () => string;
} = {}) {
  return createProtectedPostRoute(async ({ request, caller }) => {
    const data = await readBoundedJsonBody(request);
    if (!deps.receiptStore && !hasFullFirebaseAdminCredentials()) {
      return {
        scanned: 0,
        cleaned: 0,
        notFound: 0,
        referencedPromoted: 0,
        failed: 0,
        deferred: 0,
      };
    }
    const cfg = deps.getCloudinaryConfig?.() ?? {
      cloudName:
        process.env.CLOUDINARY_CLOUD_NAME ??
        process.env.VITE_CLOUDINARY_CLOUD_NAME ??
        "",
      apiKey: process.env.CLOUDINARY_API_KEY ?? "",
      apiSecret: process.env.CLOUDINARY_API_SECRET ?? "",
    };
    return handleReconcilePendingBadgeUploadsRequest({
      mode: "user",
      auth: { uid: caller.uid },
      data,
      cloudName: cfg.cloudName,
      apiKey: cfg.apiKey,
      apiSecret: cfg.apiSecret,
      limit: deps.limit,
      rateLimiter: deps.rateLimiter,
      receiptStore: deps.receiptStore,
      isBadgeStillReferenced: deps.isBadgeStillReferenced,
      fetcher: deps.fetcher,
      now: deps.now,
      generateId: deps.generateId,
    });
  }, deps.authDeps);
}

const route = createReconcilePendingBadgesRoute();
export const OPTIONS = route.OPTIONS;
export const POST = route.POST;
