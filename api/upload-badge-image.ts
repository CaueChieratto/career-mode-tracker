import { ApiError } from "./_lib/errors.js";
import {
  hasFullFirebaseAdminCredentials,
} from "./_lib/firebaseAdmin.js";
import { createProtectedPostRoute } from "./_lib/httpWrapper.js";
import {
  extractBearerToken,
  MAX_UPLOAD_BODY_BYTES,
  readBoundedRequestBytes,
  type AuthVerificationDeps,
} from "./_lib/security.js";
import {
  type CloudinaryUpstreamFetcher,
  type DistributedRateLimiter,
  type UploadReceiptStore,
} from "./_lib/cloudinary/constants.js";
import {
  handleUploadBadgeImageRequest,
  type UploadBadgeRequestInput,
} from "./_lib/cloudinary/handlers.js";
import { createLocalDevNoAdminFallbackDeps } from "./_lib/cloudinary/localDevFallback.js";

export const maxDuration = 30;

const ALLOWED_MULTIPART_FIELDS = new Set([
  "file",
  "purpose",
  "careerId",
  "claimedMimeType",
  "claimedExtension",
]);

async function parseUploadPayload(
  request: Request,
): Promise<UploadBadgeRequestInput> {
  const contentType = request.headers.get("content-type") || "";
  const lowerCt = contentType.toLowerCase();

  const rawBytes = await readBoundedRequestBytes(request, MAX_UPLOAD_BODY_BYTES);
  if (rawBytes.length === 0) {
    throw new ApiError("invalid-argument", "Corpo da requisição vazio.");
  }

  if (lowerCt.includes("multipart/form-data")) {
    const tempReq = new Request("http://localhost/api/upload-badge-image", {
      method: "POST",
      headers: { "content-type": contentType },
      body: new Uint8Array(rawBytes),
    });
    let form: FormData;
    try {
      form = await tempReq.formData();
    } catch {
      throw new ApiError("invalid-argument", "Multipart form-data inválido.");
    }

    const input: UploadBadgeRequestInput = {};
    for (const [key, value] of form.entries()) {
      if (!ALLOWED_MULTIPART_FIELDS.has(key)) {
        throw new ApiError(
          "invalid-argument",
          `Parâmetro não permitido no envio de imagem: ${key}.`,
        );
      }
      if (key === "file") {
        if (typeof value === "string") {
          throw new ApiError("invalid-argument", "Arquivo inválido.");
        }
        input.imageBuffer = Buffer.from(await value.arrayBuffer());
      } else {
        if (typeof value !== "string") {
          throw new ApiError("invalid-argument", `Campo ${key} inválido.`);
        }
        (input as Record<string, unknown>)[key] = value;
      }
    }
    return input;
  }

  if (!lowerCt || lowerCt.includes("application/json")) {
    try {
      return JSON.parse(rawBytes.toString("utf8")) as UploadBadgeRequestInput;
    } catch {
      throw new ApiError("invalid-argument", "Corpo JSON inválido.");
    }
  }

  throw new ApiError(
    "invalid-argument",
    "Content-Type deve ser multipart/form-data ou application/json.",
  );
}

export function createUploadBadgeImageRoute(deps: {
  authDeps?: AuthVerificationDeps;
  getCloudinaryConfig?: () => {
    cloudName: string;
    apiKey: string;
    apiSecret: string;
  };
  rateLimiter?: DistributedRateLimiter;
  receiptStore?: UploadReceiptStore;
  verifyCareerOwnership?: (uid: string, careerId: string) => Promise<boolean>;
  fetcher?: CloudinaryUpstreamFetcher;
  now?: () => number;
  generateId?: () => string;
} = {}) {
  return createProtectedPostRoute(async ({ request, caller }) => {
    const data = await parseUploadPayload(request);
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

    return handleUploadBadgeImageRequest({
      auth: { uid: caller.uid },
      data,
      cloudName: cfg.cloudName,
      apiKey: cfg.apiKey,
      apiSecret: cfg.apiSecret,
      rateLimiter: deps.rateLimiter ?? localFallback?.rateLimiter,
      receiptStore: deps.receiptStore ?? localFallback?.receiptStore,
      verifyCareerOwnership:
        deps.verifyCareerOwnership ?? localFallback?.verifyCareerOwnership,
      fetcher: deps.fetcher,
      now: deps.now,
      generateId: deps.generateId,
    });
  }, deps.authDeps);
}

const route = createUploadBadgeImageRoute();
export const OPTIONS = route.OPTIONS;
export const POST = route.POST;
