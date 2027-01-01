import { createHash } from "node:crypto";
import { ApiError } from "../errors.js";
import { getAdminFirestore } from "../firebaseAdmin.js";
import {
  CLOUDINARY_MAX_IMAGE_SIZE_BYTES,
  CLOUDINARY_UPLOAD_TIMEOUT_MS,
  EXTENSION_BY_DETECTED,
  type CloudinaryUpstreamFetcher,
  type DetectedImageFormat,
  type UploadBadgeImageResult,
} from "./constants.js";
import {
  escapeRegExp,
  extractReceiptIdFromPublicId,
  validateStrictOwnedPublicIdForUid,
} from "./imageValidation.js";

const EXCLUDED_SIGN_PARAMS = new Set([
  "file",
  "cloud_name",
  "resource_type",
  "api_key",
  "signature",
]);

export function signCloudinaryParams(
  params: Record<string, string | number | boolean | undefined>,
  apiSecret: string,
): string {
  const trimmedSecret = apiSecret.trim();
  if (!trimmedSecret) {
    throw new Error("Cloudinary API secret is required");
  }

  const serialized = Object.keys(params)
    .filter((key) => {
      if (EXCLUDED_SIGN_PARAMS.has(key)) return false;
      const val = params[key];
      return val !== undefined && val !== null && String(val) !== "";
    })
    .sort()
    .map((key) => `${key}=${String(params[key])}`)
    .join("&");

  return createHash("sha1")
    .update(`${serialized}${trimmedSecret}`, "utf8")
    .digest("hex");
}

export function resolveCloudinaryEndpoint(
  cloudName: string,
  action: "upload" | "destroy",
): string {
  if (
    process.env.FUNCTIONS_EMULATOR === "true" ||
    process.env.TEST_EMULATOR_ENABLED === "1"
  ) {
    const envVar =
      action === "upload"
        ? process.env.CLOUDINARY_UPSTREAM_URL
        : process.env.CLOUDINARY_DESTROY_UPSTREAM_URL;
    if (envVar) {
      const candidate = envVar.trim();
      if (
        candidate.startsWith("http://127.0.0.1:") ||
        candidate.startsWith("http://localhost:")
      ) {
        return candidate;
      }
    }
  }
  return `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/${action}`;
}

export function validateCloudinaryUpstreamResponse(
  payload: unknown,
  expected: {
    cloudName: string;
    expectedFullPublicId: string;
    detectedFormat: DetectedImageFormat;
  },
): UploadBadgeImageResult {
  if (!payload || typeof payload !== "object") {
    throw new ApiError("unavailable", "Resposta inválida do serviço de imagens.");
  }

  const data = payload as Record<string, unknown>;
  const secureUrl = data.secure_url;
  const format =
    typeof data.format === "string" ? data.format.toLowerCase() : "";
  const resourceType = data.resource_type;
  const bytes = data.bytes;
  const publicId = data.public_id;

  if (typeof secureUrl !== "string") {
    throw new ApiError(
      "unavailable",
      "URL da imagem ausente na resposta do servidor.",
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(secureUrl);
  } catch {
    throw new ApiError(
      "unavailable",
      "URL retornada pelo serviço de imagens é inválida.",
    );
  }

  const encodedCloudName = encodeURIComponent(expected.cloudName.trim());
  const allowedExtensionFormats = EXTENSION_BY_DETECTED[expected.detectedFormat];
  const extPattern = allowedExtensionFormats.map(escapeRegExp).join("|");
  const expectedPathRegex = new RegExp(
    `^/${escapeRegExp(encodedCloudName)}/image/upload/(?:v\\d+/)?${escapeRegExp(expected.expectedFullPublicId)}\\.(?:${extPattern})$`,
    "i",
  );

  if (
    !encodedCloudName ||
    parsed.protocol !== "https:" ||
    parsed.hostname !== "res.cloudinary.com" ||
    !expectedPathRegex.test(parsed.pathname) ||
    resourceType !== "image" ||
    !allowedExtensionFormats.includes(format) ||
    typeof bytes !== "number" ||
    !Number.isFinite(bytes) ||
    bytes <= 0 ||
    bytes > CLOUDINARY_MAX_IMAGE_SIZE_BYTES ||
    publicId !== expected.expectedFullPublicId
  ) {
    throw new ApiError(
      "unavailable",
      "Resposta inconsistente recebida do serviço de imagens.",
    );
  }

  return {
    secureUrl,
    publicId,
    format,
    bytes,
  };
}

export function doesBadgeUrlMatchPublicId(
  candidate: unknown,
  publicId: string,
): boolean {
  if (typeof candidate !== "string") {
    return candidate !== undefined && candidate !== null && candidate !== "";
  }
  const trimmed = candidate.trim();
  if (!trimmed) return false;

  const exactSegmentPattern = new RegExp(
    `(?:^|/)${escapeRegExp(publicId)}(?:\\.[a-z0-9]{2,6})?(?:$|[/?#])`,
    "i",
  );
  if (exactSegmentPattern.test(trimmed)) return true;

  const shortId = extractReceiptIdFromPublicId(publicId);
  if (
    trimmed.includes(publicId) &&
    !new RegExp(`${escapeRegExp(publicId)}[a-zA-Z0-9_-]`).test(trimmed)
  ) {
    return true;
  }
  if (
    trimmed.includes("res.cloudinary.com") &&
    new RegExp(`/${escapeRegExp(shortId)}(?:\\.[a-z0-9]+)?(?:$|[/?#])`, "i").test(
      trimmed,
    )
  ) {
    return true;
  }
  return false;
}

function careerDocContainsBadgeReference(
  career: {
    teamBadge?: unknown;
    clubData?: Array<{
      teams?: Array<{ badge?: unknown }>;
      table?: Array<{ badge?: unknown }>;
    }>;
  },
  publicId: string,
): boolean {
  if (doesBadgeUrlMatchPublicId(career.teamBadge, publicId)) return true;
  if (Array.isArray(career.clubData)) {
    for (const season of career.clubData) {
      if (Array.isArray(season?.teams)) {
        for (const team of season.teams) {
          if (doesBadgeUrlMatchPublicId(team?.badge, publicId)) return true;
        }
      }
      if (Array.isArray(season?.table)) {
        for (const row of season.table) {
          if (doesBadgeUrlMatchPublicId(row?.badge, publicId)) return true;
        }
      }
    }
  }
  return false;
}

export async function defaultVerifyCareerOwnership(
  uid: string,
  careerId: string,
): Promise<boolean> {
  const snap = await getAdminFirestore()
    .collection("users")
    .doc(uid)
    .collection("careers")
    .doc(careerId)
    .get();
  return snap.exists;
}

export async function defaultIsBadgeReferencedInCareers(
  uid: string,
  publicId: string,
): Promise<boolean> {
  const db = getAdminFirestore();
  const userDocRef = db.collection("users").doc(uid);

  try {
    const careersSnap = await userDocRef.collection("careers").get();
    for (const careerDoc of careersSnap.docs) {
      const careerData = careerDoc.data() as {
        teamBadge?: unknown;
        clubData?: Array<{
          teams?: Array<{ badge?: unknown }>;
          table?: Array<{ badge?: unknown }>;
        }>;
      };
      if (careerDocContainsBadgeReference(careerData, publicId)) return true;

      const seasonRefs = await careerDoc.ref.collection("seasons").listDocuments();
      for (const seasonRef of seasonRefs) {
        const tableSnap = await seasonRef.collection("table").get();
        for (const rowDoc of tableSnap.docs) {
          const rowData = rowDoc.data() as { badge?: unknown };
          if (doesBadgeUrlMatchPublicId(rowData?.badge, publicId)) return true;
        }
      }
    }

    const groupsSnap = await userDocRef.collection("careerGroups").get();
    for (const groupDoc of groupsSnap.docs) {
      const groupData = groupDoc.data() as {
        careers?: Array<{
          teamBadge?: unknown;
          clubData?: Array<{
            teams?: Array<{ badge?: unknown }>;
            table?: Array<{ badge?: unknown }>;
          }>;
        }>;
      };
      if (Array.isArray(groupData.careers)) {
        for (const memberCareer of groupData.careers) {
          if (
            memberCareer &&
            careerDocContainsBadgeReference(memberCareer, publicId)
          ) {
            return true;
          }
        }
      }
    }

    return false;
  } catch {
    throw new ApiError(
      "unavailable",
      "Não foi possível confirmar a ausência de referências ativas no Firestore.",
    );
  }
}

export type CloudinaryDestroyOutcome =
  | "deleted"
  | "not_found"
  | "timeout"
  | "http_error"
  | "ambiguous";

export async function executeSignedCloudinaryDestroy(options: {
  uid: string;
  publicId: string;
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  nowMs: number;
  fetcher: CloudinaryUpstreamFetcher;
}): Promise<{ outcome: CloudinaryDestroyOutcome }> {
  const safePublicId = validateStrictOwnedPublicIdForUid(
    options.uid,
    options.publicId,
  );
  const timestamp = String(Math.floor(options.nowMs / 1000));
  const signature = signCloudinaryParams(
    {
      invalidate: "true",
      public_id: safePublicId,
      timestamp,
    },
    options.apiSecret,
  );

  const formData = new FormData();
  formData.append("public_id", safePublicId);
  formData.append("invalidate", "true");
  formData.append("timestamp", timestamp);
  formData.append("api_key", options.apiKey);
  formData.append("signature", signature);

  const endpoint = resolveCloudinaryEndpoint(options.cloudName, "destroy");
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    CLOUDINARY_UPLOAD_TIMEOUT_MS,
  );

  try {
    const response = await options.fetcher(endpoint, {
      method: "POST",
      body: formData,
      signal: controller.signal,
    });
    if (!response.ok) return { outcome: "http_error" };

    let body: { result?: unknown };
    try {
      body = (await response.json()) as { result?: unknown };
    } catch {
      return { outcome: "ambiguous" };
    }
    const rawResult =
      typeof body?.result === "string" ? body.result.toLowerCase() : "";
    if (rawResult === "ok") return { outcome: "deleted" };
    if (rawResult === "not found") return { outcome: "not_found" };
    return { outcome: "ambiguous" };
  } catch (err) {
    const name = err instanceof Error ? err.name : "";
    const msg = err instanceof Error ? err.message.toLowerCase() : "";
    if (
      controller.signal.aborted ||
      name === "AbortError" ||
      msg.includes("timeout")
    ) {
      return { outcome: "timeout" };
    }
    return { outcome: "http_error" };
  } finally {
    clearTimeout(timer);
  }
}
