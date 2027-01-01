import { createCronRoute } from "../_lib/httpWrapper.js";
import type {
  CloudinaryUpstreamFetcher,
  UploadReceiptStore,
} from "../_lib/cloudinary/constants.js";
import { handleReconcilePendingBadgeUploadsRequest } from "../_lib/cloudinary/handlers.js";

export const maxDuration = 60;

export function createCronReconcileBadgesRoute(deps: {
  getCronSecret?: () => string | undefined;
  getCloudinaryConfig?: () => {
    cloudName: string;
    apiKey: string;
    apiSecret: string;
  };
  limit?: number;
  receiptStore?: UploadReceiptStore;
  isBadgeStillReferenced?: (uid: string, publicId: string) => Promise<boolean>;
  fetcher?: CloudinaryUpstreamFetcher;
  now?: () => number;
  generateId?: () => string;
} = {}) {
  return createCronRoute(async () => {
    const cfg = deps.getCloudinaryConfig?.() ?? {
      cloudName: process.env.CLOUDINARY_CLOUD_NAME ?? "",
      apiKey: process.env.CLOUDINARY_API_KEY ?? "",
      apiSecret: process.env.CLOUDINARY_API_SECRET ?? "",
    };
    return handleReconcilePendingBadgeUploadsRequest({
      mode: "scheduled",
      cloudName: cfg.cloudName,
      apiKey: cfg.apiKey,
      apiSecret: cfg.apiSecret,
      limit: deps.limit,
      receiptStore: deps.receiptStore,
      isBadgeStillReferenced: deps.isBadgeStillReferenced,
      fetcher: deps.fetcher,
      now: deps.now,
      generateId: deps.generateId,
    });
  }, deps.getCronSecret);
}

const route = createCronReconcileBadgesRoute();
export const GET = route.GET;
export const POST = route.POST;
