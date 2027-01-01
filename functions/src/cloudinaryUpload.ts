import * as functions from "firebase-functions/v1";
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { FieldPath, Timestamp, getFirestore } from "firebase-admin/firestore";

interface SharpMetadataResult {
  format?: string;
  width?: number;
  height?: number;
  pages?: number;
}

interface SharpPipeline {
  metadata: () => Promise<SharpMetadataResult>;
  rotate: () => SharpPipeline;
  png: (options?: {
    compressionLevel?: number;
    palette?: boolean;
    effort?: number;
  }) => SharpPipeline;
  jpeg: (options?: { quality?: number }) => SharpPipeline;
  webp: (options?: { quality?: number }) => SharpPipeline;
  toBuffer: () => Promise<Buffer>;
}

type SharpCallable = ((
  input?: Buffer,
  options?: {
    failOn?: string;
    limitInputPixels?: number | boolean;
    animated?: boolean;
  },
) => SharpPipeline) & {
  cache: (options: boolean | Record<string, unknown>) => void;
};

const sharpRequireBase =
  typeof __filename === "string"
    ? __filename
    : resolve(process.cwd(), "functions/package.json");
const sharp = createRequire(sharpRequireBase)("sharp") as SharpCallable;
// Desativa cache global de libvips em runtime serverless para evitar retenção de buffers entre chamadas.
sharp.cache(false);

/**
 * Limites explícitos em três camadas:
 * - Decodificado e normalizado final: 5 MiB (5.242.880 bytes) — aplica-se tanto ao recebido quanto ao reencode enviado à Cloudinary.
 * - Base64 estrito (sem whitespace): ceil(5.242.880 / 3) * 4 = 6.990.508 caracteres (~6,67 MiB).
 * - Transporte HTTP callable GCF Gen1: 10 MB (~3,3 MiB de margem para o envelope JSON).
 */
export const CLOUDINARY_MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MiB
export const CLOUDINARY_MAX_BASE64_CHARS =
  Math.ceil(CLOUDINARY_MAX_IMAGE_SIZE_BYTES / 3) * 4; // 6.990.508 caracteres
export const CLOUDINARY_MAX_IMAGE_WIDTH = 4096;
export const CLOUDINARY_MAX_IMAGE_HEIGHT = 4096;
export const CLOUDINARY_MAX_IMAGE_PIXELS =
  CLOUDINARY_MAX_IMAGE_WIDTH * CLOUDINARY_MAX_IMAGE_HEIGHT; // 16.777.216 pixels

export const CLOUDINARY_ALLOWED_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
] as const;
export const CLOUDINARY_ALLOWED_FORMATS = [
  "png",
  "jpg",
  "jpeg",
  "webp",
] as const;
export const CLOUDINARY_ALLOWED_PURPOSES = [
  "clubBadge",
  "careerBadge",
  "teamBadge",
  "editTeamsBadge",
] as const;
export const CLOUDINARY_CAREER_BOUND_PURPOSES = new Set<CloudinaryUploadPurpose>([
  "careerBadge",
  "teamBadge",
  "editTeamsBadge",
]);

export const CLOUDINARY_RATE_LIMIT_WINDOW_MS = 60_000;
export const CLOUDINARY_RATE_LIMIT_MAX_PER_WINDOW = 10;
export const CLOUDINARY_RATE_LIMIT_MAX_CONCURRENT = 2;
export const CLOUDINARY_RATE_LIMIT_LOCK_TTL_MS = 45_000;
export const CLOUDINARY_RATE_LIMIT_RECORD_TTL_MS = 24 * 60 * 60 * 1000;
export const CLOUDINARY_CLEANUP_RATE_LIMIT_MAX_PER_WINDOW = 15;
export const CLOUDINARY_CLEANUP_RATE_LIMIT_MAX_CONCURRENT = 2;
export const CLOUDINARY_RECEIPT_TTL_MS = 24 * 60 * 60 * 1000;
export const CLOUDINARY_PERSISTING_LOCK_TTL_MS = 45_000;
export const CLOUDINARY_PERSISTING_MAX_RENEWALS = 4;
export const CLOUDINARY_UPLOAD_TIMEOUT_MS = 20_000;
export const CLOUDINARY_MAX_RECOVERY_ATTEMPTS = 5;
export const CLOUDINARY_RECOVERY_BASE_BACKOFF_MS = 30_000;
export const CLOUDINARY_RECOVERY_MAX_BACKOFF_MS = 15 * 60_000;
export const CLOUDINARY_ABANDONED_PENDING_TTL_MS = 10 * 60_000;
export const CLOUDINARY_RECOVERY_BATCH_LIMIT = 25;
export const CLOUDINARY_RECOVERY_MAX_SCAN_DOCS = 250;
export const CLOUDINARY_MAX_RECOVERY_REACTIVATIONS = 2;
export const CLOUDINARY_REACTIVATION_COOLDOWN_MS = 30 * 60_000;
export const CLOUDINARY_SCHEDULER_CURSOR_LEASE_TTL_MS = 60_000;
export const CLOUDINARY_MAX_PERSISTED_USER_CURSORS = 500;

export type DetectedImageFormat = "png" | "jpeg" | "webp";
export type CloudinaryUploadPurpose =
  (typeof CLOUDINARY_ALLOWED_PURPOSES)[number];

export interface UploadBadgeImageResult {
  secureUrl: string;
  publicId: string;
  format: string;
  bytes: number;
}

export interface ConfirmBadgePersistenceResult {
  ok: boolean;
  publicId: string;
  persistenceToken?: string;
  expiresAtMs?: number;
}

export interface CleanupFailedBadgeUploadResult {
  deleted: boolean;
  status: "deleted" | "not_found" | "already_cleaned";
  publicId: string;
}

export interface DistributedRateLimitRecord {
  windowStartMs: number;
  count: number;
  inFlight: number;
  inFlightUpdatedAtMs: number;
  activeLeases?: Record<string, number>;
  /**
   * Campo Timestamp compatível com política nativa de TTL do Firestore, caso habilitada no console GCP.
   * A expiração lógica de leases e janelas NÃO depende de exclusão em background.
   */
  expiresAt?: Timestamp;
  expiresAtMs: number;
}

export interface DistributedRateLimiter {
  acquire(uid: string, nowMs: number, leaseId?: string): Promise<string>;
  release(uid: string, leaseId: string, nowMs: number): Promise<void>;
}

export type UploadReceiptState =
  | "reserved"
  | "upload_started"
  | "upload_failed"
  | "pending_persistence"
  | "persisting"
  | "confirmed"
  | "cleaning_in_progress"
  | "compensation_pending"
  | "cleanup_failed"
  | "cleanup_exhausted"
  | "cleaned";

export interface ReconcilePendingBadgeUploadsResult {
  scanned: number;
  cleaned: number;
  notFound: number;
  referencedPromoted: number;
  failed: number;
  deferred: number;
}

export interface ReactivateExhaustedBadgeReceiptsResult {
  scanned: number;
  reactivated: number;
  skippedCooldown: number;
  skippedMaxReactivations: number;
}

export interface UploadReceiptRecord {
  uid: string;
  publicId: string;
  secureUrl: string;
  purpose: CloudinaryUploadPurpose;
  careerId: string | null;
  state: UploadReceiptState;
  persistenceToken?: string | null;
  persistingStartedAtMs?: number | null;
  persistingLeaseExpiresAtMs?: number | null;
  persistingRenewCount?: number;
  cleaningLeaseId?: string | null;
  cleaningStartedAtMs?: number | null;
  recoveryAttempts?: number;
  lastRecoveryErrorCode?: string | null;
  nextRecoveryAtMs?: number | null;
  cleanupExhaustedAtMs?: number | null;
  reactivationCount?: number;
  lastReactivatedAtMs?: number | null;
  lastCompensationOutcome?:
    | "deleted"
    | "not_found"
    | "pending"
    | "failed"
    | "unknown"
    | null;
  createdAtMs: number;
  updatedAtMs: number;
  expiresAt?: Timestamp;
  expiresAtMs: number;
}

export interface UploadReceiptStore {
  reserveUpload?: (record: UploadReceiptRecord) => Promise<void>;
  completeUpload?: (options: {
    uid: string;
    publicId: string;
    secureUrl: string;
    nowMs: number;
  }) => Promise<void>;
  markUploadFailed?: (options: {
    uid: string;
    publicId: string;
    nowMs: number;
  }) => Promise<void>;
  markCompensationPending?: (options: {
    uid: string;
    publicId: string;
    secureUrl: string;
    purpose: CloudinaryUploadPurpose;
    careerId: string | null;
    nowMs: number;
  }) => Promise<void>;
  markCompensated?: (options: {
    uid: string;
    publicId: string;
    nowMs: number;
    resultState: "cleaned" | "cleanup_failed";
    lastRecoveryErrorCode?: string | null;
    nextRecoveryAtMs?: number | null;
    lastCompensationOutcome?:
      | "deleted"
      | "not_found"
      | "pending"
      | "failed"
      | "unknown"
      | null;
    incrementRecoveryAttempt?: boolean;
  }) => Promise<void>;
  listRecoverableReceipts?: (options: {
    uid?: string;
    nowMs: number;
    limit?: number;
  }) => Promise<UploadReceiptRecord[]>;
  reactivateExhaustedReceipts?: (options: {
    uid?: string;
    nowMs: number;
    limit?: number;
    cooldownMs?: number;
    maxReactivations?: number;
  }) => Promise<ReactivateExhaustedBadgeReceiptsResult>;
  createPending: (record: UploadReceiptRecord) => Promise<void>;
  beginPersistence: (options: {
    uid: string;
    publicId: string;
    nowMs: number;
    persistenceToken: string;
  }) => Promise<void>;
  renewPersistence?: (options: {
    uid: string;
    publicId: string;
    nowMs: number;
    persistenceToken: string;
  }) => Promise<{ expiresAtMs: number }>;
  commitPersistence: (options: {
    uid: string;
    publicId: string;
    nowMs: number;
    persistenceToken: string;
  }) => Promise<void>;
  acquireCleanup: (options: {
    uid: string;
    publicId: string;
    nowMs: number;
    cleanLeaseId: string;
    persistenceToken?: string;
    imageUrl?: string;
  }) => Promise<
    | { outcome: "already_cleaned" }
    | { outcome: "acquired"; receipt: UploadReceiptRecord }
  >;
  confirmCleanupStillLocked: (options: {
    uid: string;
    publicId: string;
    cleanLeaseId: string;
  }) => Promise<boolean>;
  markReferenced: (options: {
    uid: string;
    publicId: string;
    cleanLeaseId: string;
    nowMs: number;
  }) => Promise<void>;
  finishCleanup: (options: {
    uid: string;
    publicId: string;
    cleanLeaseId: string;
    nowMs: number;
    resultState: "cleaned" | "cleanup_failed";
    lastRecoveryErrorCode?: string | null;
    lastCompensationOutcome?:
      | "deleted"
      | "not_found"
      | "pending"
      | "failed"
      | "unknown"
      | null;
  }) => Promise<void>;
}

export type CloudinaryUpstreamFetcher = (
  url: string,
  init: {
    method: "POST";
    body: FormData;
    signal: AbortSignal;
  },
) => Promise<{
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}>;

const ALLOWED_REQUEST_KEYS = new Set([
  "imageBase64",
  "purpose",
  "careerId",
  "claimedMimeType",
  "claimedExtension",
]);

const ALLOWED_CONFIRM_KEYS = new Set([
  "publicId",
  "phase",
  "persistenceToken",
]);

const ALLOWED_CLEANUP_KEYS = new Set([
  "publicId",
  "imageUrl",
  "persistenceToken",
]);

const EXTENSION_BY_DETECTED: Record<DetectedImageFormat, readonly string[]> = {
  png: ["png"],
  jpeg: ["jpg", "jpeg"],
  webp: ["webp"],
};

const MIME_BY_DETECTED: Record<DetectedImageFormat, string> = {
  png: "image/png",
  jpeg: "image/jpeg",
  webp: "image/webp",
};

const EXCLUDED_SIGN_PARAMS = new Set([
  "file",
  "cloud_name",
  "resource_type",
  "api_key",
  "signature",
]);

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function sanitizeUidSegment(uid: string): string {
  const safe = uid.replace(/[^a-zA-Z0-9_-]/g, "_");
  return safe.slice(0, 128) || "user";
}

function extractReceiptIdFromPublicId(publicId: string): string {
  const idx = publicId.lastIndexOf("/");
  return idx >= 0 ? publicId.slice(idx + 1) : publicId;
}

export function getFolderForPurpose(
  uid: string,
  purpose: CloudinaryUploadPurpose,
): string {
  const safeUid = sanitizeUidSegment(uid);
  if (purpose === "careerBadge") {
    return `cmt/users/${safeUid}/careers`;
  }
  if (purpose === "teamBadge") {
    return `cmt/users/${safeUid}/teams`;
  }
  if (purpose === "editTeamsBadge") {
    return `cmt/users/${safeUid}/edit-teams`;
  }
  return `cmt/users/${safeUid}/badges`;
}

/**
 * Gera a assinatura oficial SHA-1 da Cloudinary a partir dos parâmetros ordenados.
 */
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

function hasHeaderExecutableOrScript(buffer: Buffer): boolean {
  if (buffer.length >= 2 && buffer[0] === 0x4d && buffer[1] === 0x5a) {
    return true; // PE executable (MZ)
  }
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x7f &&
    buffer[1] === 0x45 &&
    buffer[2] === 0x4c &&
    buffer[3] === 0x46
  ) {
    return true; // ELF executable
  }
  if (buffer.length >= 2 && buffer[0] === 0x23 && buffer[1] === 0x21) {
    return true; // Shebang (#!)
  }
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04
  ) {
    return true; // ZIP/JAR
  }

  // Analisa apenas o cabeçalho inicial (0..512 bytes) para bloquear textos SVG/HTML/XML/PHP puros
  // sem produzir falsos positivos em dados binários comprimidos (IDAT / ECS / VP8).
  const head = buffer
    .subarray(0, Math.min(buffer.length, 512))
    .toString("utf8")
    .replace(/^\uFEFF/, "")
    .trimStart()
    .toLowerCase();

  return (
    head.startsWith("<svg") ||
    head.startsWith("<?xml") ||
    head.startsWith("<!doctype") ||
    head.startsWith("<html") ||
    head.startsWith("<script") ||
    head.startsWith("<?php")
  );
}

function hasDangerousScriptInMetadataSegment(segment: Buffer): boolean {
  // Analisa somente blocos de metadados/comentários não comprimidos (nunca pixel bitstreams).
  const lower = segment.toString("latin1").toLowerCase();
  return (
    lower.includes("<script") ||
    lower.includes("<svg") ||
    lower.includes("<?php") ||
    lower.includes("javascript:")
  );
}

function validateStrictPngContainer(buffer: Buffer): boolean {
  if (buffer.length < 33 || !buffer.subarray(0, 8).equals(PNG_MAGIC)) {
    return false;
  }

  let pos = 8;
  let chunkIndex = 0;
  let seenIdat = false;
  let seenIend = false;

  while (pos + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(pos);
    const type = buffer.subarray(pos + 4, pos + 8).toString("ascii");
    const dataStart = pos + 8;
    const nextPos = dataStart + length + 4;

    if (nextPos > buffer.length) {
      return false;
    }

    if (chunkIndex === 0 && (type !== "IHDR" || length !== 13)) {
      return false;
    }
    if (type === "acTL") {
      // APNG (PNG animado) rejeitado para manter política de imagens estáticas
      return false;
    }
    if (
      type === "tEXt" ||
      type === "iTXt" ||
      type === "zTXt" ||
      type === "eXIf"
    ) {
      if (hasDangerousScriptInMetadataSegment(buffer.subarray(dataStart, dataStart + length))) {
        return false;
      }
    }
    if (type === "IDAT") {
      seenIdat = true;
    }
    if (type === "IEND") {
      if (length !== 0 || !seenIdat) {
        return false;
      }
      seenIend = true;
      pos = nextPos;
      break;
    }

    pos = nextPos;
    chunkIndex += 1;
  }

  // Exige encerramento exato no chunk IEND sem nenhum byte adicional anexado
  return seenIend && pos === buffer.length;
}

function validateStrictJpegContainer(buffer: Buffer): boolean {
  if (buffer.length < 16 || buffer[0] !== 0xff || buffer[1] !== 0xd8) {
    return false;
  }

  let pos = 2;
  let seenSof = false;
  let seenSos = false;
  let seenEoi = false;

  while (pos < buffer.length) {
    // Entre segmentos, exige prefixo de marcador 0xFF (aceita apenas fill bytes 0xFF consecutivos)
    if (buffer[pos] !== 0xff) {
      return false;
    }
    while (pos < buffer.length && buffer[pos] === 0xff) {
      pos += 1;
    }
    if (pos >= buffer.length) {
      return false;
    }

    const marker = buffer[pos];
    pos += 1;

    if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      // Marcadores RST/TEM não devem ocorrer soltos fora de entropy scan antes de SOS
      return false;
    }

    if (marker === 0xd9) {
      // EOI só é válido após SOS e sem absolutamente nenhum byte posterior
      seenEoi = true;
      break;
    }

    // Todos os demais marcadores possuem comprimento explícito big-endian de 2 bytes (>= 2)
    if (pos + 2 > buffer.length) {
      return false;
    }
    const segLen = buffer.readUInt16BE(pos);
    if (segLen < 2 || pos + segLen > buffer.length) {
      return false;
    }

    const segData = buffer.subarray(pos + 2, pos + segLen);
    if (
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf)
    ) {
      seenSof = true;
    }
    if ((marker >= 0xe1 && marker <= 0xef) || marker === 0xfe) {
      if (hasDangerousScriptInMetadataSegment(segData)) {
        return false;
      }
    }

    pos += segLen;

    if (marker === 0xda) {
      // Start of Scan: percorre entropy-coded segment até o próximo marcador real != 0x00 e != RSTn
      if (!seenSof) {
        return false;
      }
      seenSos = true;
      let foundNextMarker = false;
      while (pos < buffer.length) {
        if (buffer[pos] !== 0xff) {
          pos += 1;
          continue;
        }
        const markerStart = pos;
        let scanPos = pos + 1;
        while (scanPos < buffer.length && buffer[scanPos] === 0xff) {
          scanPos += 1;
        }
        if (scanPos >= buffer.length) {
          return false;
        }
        const nextByte = buffer[scanPos];
        if (nextByte === 0x00 || (nextByte >= 0xd0 && nextByte <= 0xd7)) {
          // Byte-stuffing JPEG (FF 00) ou restart marker (RST0..RST7) legítimo dentro da varredura
          pos = scanPos + 1;
          continue;
        }
        // Encontrou o próximo marcador estrutural; devolve ponteiro ao 0xFF inicial para o loop externo
        pos = markerStart;
        foundNextMarker = true;
        break;
      }
      if (!foundNextMarker) {
        return false;
      }
    }
  }

  // Garante SOI + SOF + SOS + EOI exatamente no último byte do buffer (lixo antes ou depois do EOI falha)
  return seenSof && seenSos && seenEoi && pos === buffer.length;
}

function validateStrictWebpContainer(buffer: Buffer): boolean {
  if (
    buffer.length < 20 ||
    buffer.subarray(0, 4).toString("ascii") !== "RIFF" ||
    buffer.subarray(8, 12).toString("ascii") !== "WEBP"
  ) {
    return false;
  }

  const riffSize = buffer.readUInt32LE(4);
  if (riffSize < 12 || 8 + riffSize !== buffer.length) {
    return false;
  }

  let pos = 12;
  let seenImageBitstream = false;

  while (pos < buffer.length) {
    if (pos + 8 > buffer.length) {
      return false;
    }
    const fourCc = buffer.subarray(pos, pos + 4).toString("ascii");
    const chunkSize = buffer.readUInt32LE(pos + 4);
    const paddedSize = chunkSize + (chunkSize % 2);
    const dataStart = pos + 8;
    const nextPos = dataStart + paddedSize;

    if (nextPos > buffer.length) {
      return false;
    }

    if (fourCc === "ANIM" || fourCc === "ANMF") {
      // WEBP animado / multiframe explicitamente bloqueado
      return false;
    }
    if (fourCc === "VP8X") {
      if (chunkSize < 10) {
        return false;
      }
      const flags = buffer[dataStart];
      if ((flags & 0x02) !== 0) {
        // Bit de animação ativo no cabeçalho VP8X
        return false;
      }
    }
    if (fourCc === "EXIF" || fourCc === "XMP ") {
      if (hasDangerousScriptInMetadataSegment(buffer.subarray(dataStart, dataStart + chunkSize))) {
        return false;
      }
    }
    if (fourCc === "VP8 " || fourCc === "VP8L") {
      seenImageBitstream = true;
    }

    pos = nextPos;
  }

  return seenImageBitstream && pos === buffer.length;
}

/**
 * Valida estrutura estrita de container + decodificação real via sharp (com animated: true
 * para inspecionar páginas reais), bloqueando truncamentos, bombas, animações e políglotas,
 * e reencoda removendo metadados respeitando estritamente o limite final de 5 MiB.
 */
export async function validateAndNormalizeImageBuffer(buffer: Buffer): Promise<{
  buffer: Buffer;
  detectedFormat: DetectedImageFormat;
  width: number;
  height: number;
}> {
  if (
    !Buffer.isBuffer(buffer) ||
    buffer.length <= 0 ||
    buffer.length > CLOUDINARY_MAX_IMAGE_SIZE_BYTES
  ) {
    throw new functions.https.HttpsError(
      "invalid-argument",
      "O arquivo de imagem deve ter entre 1 byte e 5 MB.",
    );
  }

  if (hasHeaderExecutableOrScript(buffer)) {
    throw new functions.https.HttpsError(
      "invalid-argument",
      "Conteúdo de imagem inválido ou não permitido. Envie apenas PNG, JPG ou WEBP válidos.",
    );
  }

  try {
    // animated: true é obrigatório para expor metadata.pages em WEBP/PNG animados ou multiframe.
    const metadata = await sharp(buffer, {
      failOn: "error",
      limitInputPixels: CLOUDINARY_MAX_IMAGE_PIXELS,
      animated: true,
    }).metadata();

    const rawFormat = metadata.format;
    if (rawFormat !== "png" && rawFormat !== "jpeg" && rawFormat !== "webp") {
      throw new Error("Unsupported image format");
    }
    const detectedFormat: DetectedImageFormat = rawFormat;

    if (
      typeof metadata.width !== "number" ||
      typeof metadata.height !== "number" ||
      metadata.width <= 0 ||
      metadata.height <= 0 ||
      metadata.width > CLOUDINARY_MAX_IMAGE_WIDTH ||
      metadata.height > CLOUDINARY_MAX_IMAGE_HEIGHT ||
      metadata.width * metadata.height > CLOUDINARY_MAX_IMAGE_PIXELS ||
      (typeof metadata.pages === "number" && metadata.pages > 1)
    ) {
      throw new Error("Image dimensions or pages exceed allowed limits");
    }

    const containerValid =
      detectedFormat === "png"
        ? validateStrictPngContainer(buffer)
        : detectedFormat === "jpeg"
          ? validateStrictJpegContainer(buffer)
          : validateStrictWebpContainer(buffer);

    if (!containerValid) {
      throw new Error("Strict container validation rejected payload");
    }

    // Reencode limpo com remoção total de metadados (EXIF/XMP/tEXt/ICC).
    // Política PNG (D40-N5): preserva fidelidade 24/32-bit RGBA e transparência sem quantização silenciosa.
    // Caso PNG lossless (compressionLevel: 9) exceda 5 MiB, rejeita explicitamente em vez de degradar com palette.
    const encodePass = async (
      mode: "primary" | "compact" | "minimal",
    ): Promise<Buffer> => {
      const pipeline = sharp(buffer, {
        failOn: "error",
        limitInputPixels: CLOUDINARY_MAX_IMAGE_PIXELS,
        animated: false,
      }).rotate();

      if (detectedFormat === "png") {
        return pipeline.png({ compressionLevel: 9 }).toBuffer();
      }
      if (detectedFormat === "jpeg") {
        const q = mode === "primary" ? 92 : mode === "compact" ? 85 : 78;
        return pipeline.jpeg({ quality: q }).toBuffer();
      }
      const q = mode === "primary" ? 92 : mode === "compact" ? 84 : 76;
      return pipeline.webp({ quality: q }).toBuffer();
    };

    let normalizedBuffer = await encodePass("primary");
    if (
      normalizedBuffer.length > CLOUDINARY_MAX_IMAGE_SIZE_BYTES &&
      detectedFormat !== "png"
    ) {
      normalizedBuffer = await encodePass("compact");
    }
    if (
      normalizedBuffer.length > CLOUDINARY_MAX_IMAGE_SIZE_BYTES &&
      detectedFormat !== "png"
    ) {
      normalizedBuffer = await encodePass("minimal");
    }

    if (
      normalizedBuffer.length <= 0 ||
      normalizedBuffer.length > CLOUDINARY_MAX_IMAGE_SIZE_BYTES
    ) {
      throw new functions.https.HttpsError(
        "invalid-argument",
        detectedFormat === "png"
          ? "A imagem PNG normalizada excede o limite máximo de 5 MB sem quantização. Envie uma imagem menor ou em WEBP/JPG."
          : "A imagem normalizada excede o limite máximo permitido de 5 MB.",
      );
    }

    return {
      buffer: normalizedBuffer,
      detectedFormat,
      width: metadata.width,
      height: metadata.height,
    };
  } catch (error) {
    if (error instanceof functions.https.HttpsError) {
      throw error;
    }
    throw new functions.https.HttpsError(
      "invalid-argument",
      "Conteúdo de imagem inválido, corrompido ou fora dos limites permitidos.",
    );
  }
}

/**
 * Decodifica Base64 verificando o tamanho bruto recebido ANTES de qualquer cópia de string ou Buffer.
 */
export function decodeAndValidateImageBase64(rawBase64: unknown): Buffer {
  if (typeof rawBase64 !== "string") {
    throw new functions.https.HttpsError(
      "invalid-argument",
      "Conteúdo da imagem ausente ou inválido.",
    );
  }

  if (rawBase64.length === 0) {
    throw new functions.https.HttpsError(
      "invalid-argument",
      "O arquivo de imagem está vazio.",
    );
  }

  if (rawBase64.length > CLOUDINARY_MAX_BASE64_CHARS) {
    throw new functions.https.HttpsError(
      "invalid-argument",
      "O arquivo de imagem excede o limite máximo de 5 MB.",
    );
  }

  if (/\s/.test(rawBase64)) {
    throw new functions.https.HttpsError(
      "invalid-argument",
      "Codificação da imagem contém espaços em branco inválidos.",
    );
  }

  if (
    rawBase64.length % 4 !== 0 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(rawBase64)
  ) {
    throw new functions.https.HttpsError(
      "invalid-argument",
      "Conteúdo da imagem não é um base64 válido.",
    );
  }

  const paddingChars = rawBase64.endsWith("==")
    ? 2
    : rawBase64.endsWith("=")
      ? 1
      : 0;
  const exactDecodedBytes = (rawBase64.length / 4) * 3 - paddingChars;
  if (
    exactDecodedBytes <= 0 ||
    exactDecodedBytes > CLOUDINARY_MAX_IMAGE_SIZE_BYTES
  ) {
    throw new functions.https.HttpsError(
      "invalid-argument",
      exactDecodedBytes <= 0
        ? "O arquivo de imagem está vazio."
        : "O arquivo de imagem excede o limite máximo de 5 MB.",
    );
  }

  const buffer = Buffer.from(rawBase64, "base64");
  if (buffer.length <= 0 || buffer.length > CLOUDINARY_MAX_IMAGE_SIZE_BYTES) {
    throw new functions.https.HttpsError(
      "invalid-argument",
      "O arquivo de imagem deve ter entre 1 byte e 5 MB.",
    );
  }

  return buffer;
}

function pruneActiveLeases(
  current: Partial<DistributedRateLimitRecord> | undefined,
  nowMs: number,
): Record<string, number> {
  const nextLeases: Record<string, number> = {};
  const existing = current?.activeLeases;
  if (existing && typeof existing === "object") {
    for (const [id, acquiredAt] of Object.entries(existing)) {
      if (
        typeof acquiredAt === "number" &&
        Number.isFinite(acquiredAt) &&
        nowMs - acquiredAt < CLOUDINARY_RATE_LIMIT_LOCK_TTL_MS
      ) {
        nextLeases[id] = acquiredAt;
      }
    }
    return nextLeases;
  }

  const prevLockAt =
    typeof current?.inFlightUpdatedAtMs === "number"
      ? current.inFlightUpdatedAtMs
      : 0;
  const prevInFlight =
    typeof current?.inFlight === "number" ? Math.max(0, current.inFlight) : 0;
  if (
    prevInFlight > 0 &&
    nowMs - prevLockAt < CLOUDINARY_RATE_LIMIT_LOCK_TTL_MS
  ) {
    for (let i = 0; i < prevInFlight; i += 1) {
      nextLeases[`legacy_${i}`] = prevLockAt;
    }
  }
  return nextLeases;
}

export function transitionDistributedRateLimitAcquire(
  current: Partial<DistributedRateLimitRecord> | undefined,
  nowMs: number,
  leaseId: string,
  limits: { maxConcurrent: number; maxPerWindow: number } = {
    maxConcurrent: CLOUDINARY_RATE_LIMIT_MAX_CONCURRENT,
    maxPerWindow: CLOUDINARY_RATE_LIMIT_MAX_PER_WINDOW,
  },
): DistributedRateLimitRecord {
  const prevWindowStart =
    typeof current?.windowStartMs === "number" ? current.windowStartMs : nowMs;
  const windowExpired =
    nowMs - prevWindowStart >= CLOUDINARY_RATE_LIMIT_WINDOW_MS;

  const windowStartMs = windowExpired ? nowMs : prevWindowStart;
  const count = windowExpired
    ? 0
    : typeof current?.count === "number"
      ? current.count
      : 0;

  const activeLeases = pruneActiveLeases(current, nowMs);
  const currentInFlight = Object.keys(activeLeases).length;

  if (currentInFlight >= limits.maxConcurrent) {
    throw new functions.https.HttpsError(
      "resource-exhausted",
      "Já existem solicitações em andamento para sua conta. Aguarde alguns instantes.",
    );
  }

  if (count >= limits.maxPerWindow) {
    throw new functions.https.HttpsError(
      "resource-exhausted",
      "Limite de solicitações por minuto atingido. Tente novamente em instantes.",
    );
  }

  activeLeases[leaseId] = nowMs;
  const expiresAtMs = nowMs + CLOUDINARY_RATE_LIMIT_RECORD_TTL_MS;

  return {
    windowStartMs,
    count: count + 1,
    inFlight: Object.keys(activeLeases).length,
    inFlightUpdatedAtMs: nowMs,
    activeLeases,
    expiresAt: Timestamp.fromMillis(expiresAtMs),
    expiresAtMs,
  };
}

export function transitionDistributedRateLimitRelease(
  current: Partial<DistributedRateLimitRecord> | undefined,
  leaseId: string,
  nowMs: number,
): DistributedRateLimitRecord | undefined {
  if (!current) return undefined;
  const activeLeases = pruneActiveLeases(current, nowMs);
  delete activeLeases[leaseId];
  const expiresAtMs =
    typeof current.expiresAtMs === "number"
      ? current.expiresAtMs
      : nowMs + CLOUDINARY_RATE_LIMIT_RECORD_TTL_MS;

  return {
    windowStartMs:
      typeof current.windowStartMs === "number" ? current.windowStartMs : nowMs,
    count: typeof current.count === "number" ? current.count : 0,
    inFlight: Object.keys(activeLeases).length,
    inFlightUpdatedAtMs: nowMs,
    activeLeases,
    expiresAt:
      current.expiresAt instanceof Timestamp
        ? current.expiresAt
        : Timestamp.fromMillis(expiresAtMs),
    expiresAtMs,
  };
}

export function transitionDistributedRateLimitRecord(
  current: Partial<DistributedRateLimitRecord> | undefined,
  nowMs: number,
  leaseId = randomUUID(),
): DistributedRateLimitRecord {
  return transitionDistributedRateLimitAcquire(current, nowMs, leaseId);
}

export function createFirestoreDistributedRateLimiter(
  bucketDocName: "cloudinaryUpload" | "cloudinaryCleanup" = "cloudinaryUpload",
  limits: { maxConcurrent: number; maxPerWindow: number } = {
    maxConcurrent: CLOUDINARY_RATE_LIMIT_MAX_CONCURRENT,
    maxPerWindow: CLOUDINARY_RATE_LIMIT_MAX_PER_WINDOW,
  },
): DistributedRateLimiter {
  return {
    acquire: async (uid: string, nowMs: number, explicitLeaseId?: string) => {
      const leaseId = explicitLeaseId || randomUUID();
      const db = getFirestore();
      const docRef = db
        .collection("_rateLimits")
        .doc(bucketDocName)
        .collection("users")
        .doc(sanitizeUidSegment(uid));

      await db.runTransaction(async (tx) => {
        const snap = await tx.get(docRef);
        const data = snap.exists
          ? (snap.data() as Partial<DistributedRateLimitRecord>)
          : undefined;
        const next = transitionDistributedRateLimitAcquire(
          data,
          nowMs,
          leaseId,
          limits,
        );
        tx.set(docRef, next);
      });
      return leaseId;
    },
    release: async (uid: string, leaseId: string, nowMs: number) => {
      const db = getFirestore();
      const docRef = db
        .collection("_rateLimits")
        .doc(bucketDocName)
        .collection("users")
        .doc(sanitizeUidSegment(uid));

      await db.runTransaction(async (tx) => {
        const snap = await tx.get(docRef);
        if (!snap.exists) return;
        const data = snap.data() as Partial<DistributedRateLimitRecord>;
        const next = transitionDistributedRateLimitRelease(
          data,
          leaseId,
          nowMs,
        );
        if (next) {
          tx.set(docRef, next);
        }
      });
    },
  };
}

export function computeRecoveryBackoffMs(attemptsAfterIncrement: number): number {
  const exponent = Math.max(0, attemptsAfterIncrement - 1);
  return Math.min(
    CLOUDINARY_RECOVERY_MAX_BACKOFF_MS,
    CLOUDINARY_RECOVERY_BASE_BACKOFF_MS * Math.pow(2, exponent),
  );
}

export function isReceiptEligibleForRecovery(
  cur: Partial<UploadReceiptRecord> | undefined,
  nowMs: number,
): boolean {
  if (
    !cur ||
    typeof cur.uid !== "string" ||
    !cur.uid.trim() ||
    typeof cur.publicId !== "string" ||
    !cur.publicId.trim()
  ) {
    return false;
  }
  const state = cur.state;
  if (
    state === "confirmed" ||
    state === "cleaned" ||
    state === "cleanup_exhausted"
  ) {
    return false;
  }
  if (typeof cur.expiresAtMs === "number" && nowMs > cur.expiresAtMs) {
    return false;
  }
  const attempts =
    typeof cur.recoveryAttempts === "number" ? cur.recoveryAttempts : 0;
  if (attempts >= CLOUDINARY_MAX_RECOVERY_ATTEMPTS) {
    return false;
  }
  if (
    typeof cur.nextRecoveryAtMs === "number" &&
    nowMs < cur.nextRecoveryAtMs
  ) {
    return false;
  }

  const updatedAtMs = typeof cur.updatedAtMs === "number" ? cur.updatedAtMs : 0;
  if (state === "upload_started" || state === "reserved") {
    return nowMs - updatedAtMs >= CLOUDINARY_RATE_LIMIT_LOCK_TTL_MS;
  }
  if (state === "cleaning_in_progress") {
    const cleanStarted =
      typeof cur.cleaningStartedAtMs === "number"
        ? cur.cleaningStartedAtMs
        : updatedAtMs;
    return nowMs - cleanStarted >= CLOUDINARY_RATE_LIMIT_LOCK_TTL_MS;
  }
  if (state === "persisting") {
    return nowMs >= resolvePersistingLeaseExpiry(cur);
  }
  if (state === "pending_persistence") {
    return nowMs - updatedAtMs >= CLOUDINARY_ABANDONED_PENDING_TTL_MS;
  }
  return (
    state === "upload_failed" ||
    state === "compensation_pending" ||
    state === "cleanup_failed"
  );
}

function resolvePersistingLeaseExpiry(cur: Partial<UploadReceiptRecord>): number {
  if (
    typeof cur.persistingLeaseExpiresAtMs === "number" &&
    Number.isFinite(cur.persistingLeaseExpiresAtMs)
  ) {
    return cur.persistingLeaseExpiresAtMs;
  }
  const startedAt =
    typeof cur.persistingStartedAtMs === "number"
      ? cur.persistingStartedAtMs
      : 0;
  return startedAt + CLOUDINARY_PERSISTING_LOCK_TTL_MS;
}

export interface MultiUserSchedulerCursorState {
  generation: number;
  lastUserId: string | null;
  userDocCursors: Record<string, string>;
  activeLeaseId: string | null;
  leaseExpiresAtMs: number | null;
  updatedAtMs: number;
}

export interface MultiUserRoundRobinProgress {
  lastVisitedUserId: string | null;
  userDocCursors: Record<string, string>;
  scannedDocs: number;
}

export function rotateUserRefsFromCursor<T extends { id: string }>(
  userRefs: T[],
  lastUserId: string | null | undefined,
): T[] {
  const sorted = [...userRefs].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
  if (!lastUserId || sorted.length <= 1) {
    return sorted;
  }
  const nextIdx = sorted.findIndex((ref) => ref.id > lastUserId);
  if (nextIdx <= 0) {
    return sorted;
  }
  return [...sorted.slice(nextIdx), ...sorted.slice(0, nextIdx)];
}

export async function collectMultiUserFairRoundRobin<
  TUser extends { id: string; path: string },
  TDoc extends { id: string },
  TItem,
>(options: {
  userRefs: TUser[];
  lastUserId: string | null;
  initialUserDocCursors?: Record<string, string>;
  limit: number;
  maxScanBudget: number;
  singleUserPageSize: number;
  isMultiUser: boolean;
  fetchUserPage: (
    userRef: TUser,
    cursor: TDoc | string | null,
    pageLimit: number,
  ) => Promise<TDoc[]>;
  extractItemsFromDocs: (userRef: TUser, docs: TDoc[]) => Array<{ docId: string; item: TItem }>;
  onEmitItem: (userRef: TUser, item: TItem) => Promise<void> | void;
  shouldStop: () => boolean;
  onUserQueryError?: (userRef: TUser, error: unknown) => void;
  progressOut?: MultiUserRoundRobinProgress;
}): Promise<{
  lastVisitedUserId: string | null;
  scannedDocs: number;
  nextUserDocCursors: Record<string, string>;
}> {
  const orderedUsers = options.isMultiUser
    ? rotateUserRefsFromCursor(options.userRefs, options.lastUserId)
    : [...options.userRefs];

  const nextUserDocCursors: Record<string, string> = {};
  if (options.initialUserDocCursors) {
    for (const [k, v] of Object.entries(options.initialUserDocCursors)) {
      if (typeof v === "string" && v.trim()) {
        nextUserDocCursors[k] = v;
      }
    }
  }

  if (orderedUsers.length === 0 || options.limit <= 0) {
    if (options.progressOut) {
      options.progressOut.lastVisitedUserId = null;
      options.progressOut.scannedDocs = 0;
      options.progressOut.userDocCursors = nextUserDocCursors;
    }
    return { lastVisitedUserId: null, scannedDocs: 0, nextUserDocCursors };
  }

  const stepPageSize = !options.isMultiUser
    ? options.singleUserPageSize
    : Math.max(
        5,
        Math.min(
          25,
          Math.floor(
            options.maxScanBudget / Math.max(orderedUsers.length * 2, 2),
          ),
        ),
      );

  const perUserRoundCap = !options.isMultiUser
    ? options.limit
    : Math.max(1, Math.ceil(options.limit / Math.min(orderedUsers.length, 5)));

  const userCursors = new Map<string, TDoc | string | null>();
  for (const u of orderedUsers) {
    const saved = nextUserDocCursors[u.id];
    if (saved) {
      userCursors.set(u.path, saved);
    }
  }

  const exhaustedUsers = new Set<string>();
  const bufferedItems = new Map<
    string,
    Array<{ docId: string; prevCursor: string | null; item: TItem }>
  >();

  let totalScannedDocs = 0;
  let lastVisitedUserId: string | null = null;

  const syncProgressOut = () => {
    if (options.progressOut) {
      options.progressOut.lastVisitedUserId = lastVisitedUserId;
      options.progressOut.scannedDocs = totalScannedDocs;
      options.progressOut.userDocCursors = { ...nextUserDocCursors };
    }
  };

  while (!options.shouldStop()) {
    let progressedThisRound = false;

    for (const userRef of orderedUsers) {
      if (options.shouldStop()) break;
      const pathKey = userRef.path;
      const buf = bufferedItems.get(pathKey) ?? [];

      if (
        buf.length === 0 &&
        !exhaustedUsers.has(pathKey) &&
        totalScannedDocs < options.maxScanBudget
      ) {
        const remainingBudget = options.maxScanBudget - totalScannedDocs;
        const fetchLimit = Math.min(stepPageSize, remainingBudget);
        if (fetchLimit > 0) {
          try {
            const rawCursor = userCursors.get(pathKey) ?? null;
            const prevCursorId =
              typeof rawCursor === "string"
                ? rawCursor
                : rawCursor
                  ? rawCursor.id
                  : null;
            const docs = await options.fetchUserPage(
              userRef,
              rawCursor,
              fetchLimit,
            );
            lastVisitedUserId = userRef.id;
            if (docs.length === 0) {
              exhaustedUsers.add(pathKey);
              delete nextUserDocCursors[userRef.id];
            } else {
              progressedThisRound = true;
              totalScannedDocs += docs.length;
              const pageLastDoc = docs[docs.length - 1];
              userCursors.set(pathKey, pageLastDoc);

              const extracted = options.extractItemsFromDocs(userRef, docs);
              const extractedById = new Map<string, TItem>();
              for (const entry of extracted) {
                extractedById.set(entry.docId, entry.item);
              }

              let rollingPrevId: string | null = prevCursorId;
              for (const d of docs) {
                const matched = extractedById.get(d.id);
                if (matched !== undefined) {
                  buf.push({ docId: d.id, prevCursor: rollingPrevId, item: matched });
                }
                rollingPrevId = d.id;
              }
              if (buf.length > 0) {
                bufferedItems.set(pathKey, buf);
              }

              if (docs.length < fetchLimit) {
                exhaustedUsers.add(pathKey);
              }

              if (buf.length > 0) {
                if (buf[0].prevCursor) {
                  nextUserDocCursors[userRef.id] = buf[0].prevCursor;
                } else {
                  delete nextUserDocCursors[userRef.id];
                }
              } else if (exhaustedUsers.has(pathKey)) {
                delete nextUserDocCursors[userRef.id];
              } else {
                nextUserDocCursors[userRef.id] = pageLastDoc.id;
              }
            }
            syncProgressOut();
          } catch (error) {
            lastVisitedUserId = userRef.id;
            exhaustedUsers.add(pathKey);
            syncProgressOut();
            options.onUserQueryError?.(userRef, error);
          }
        }
      }

      let emittedFromUser = 0;
      while (
        buf.length > 0 &&
        emittedFromUser < perUserRoundCap &&
        !options.shouldStop()
      ) {
        const entry = buf.shift()!;
        await options.onEmitItem(userRef, entry.item);
        emittedFromUser += 1;
        progressedThisRound = true;
        lastVisitedUserId = userRef.id;

        if (buf.length > 0) {
          if (buf[0].prevCursor) {
            nextUserDocCursors[userRef.id] = buf[0].prevCursor;
          } else {
            delete nextUserDocCursors[userRef.id];
          }
        } else if (exhaustedUsers.has(pathKey)) {
          delete nextUserDocCursors[userRef.id];
        } else {
          const curDoc = userCursors.get(pathKey);
          const curId =
            typeof curDoc === "string" ? curDoc : curDoc ? curDoc.id : null;
          if (curId) {
            nextUserDocCursors[userRef.id] = curId;
          }
        }
        syncProgressOut();
      }

      if (buf.length === 0) {
        bufferedItems.delete(pathKey);
      }
    }

    if (!progressedThisRound) break;
  }

  syncProgressOut();
  return { lastVisitedUserId, scannedDocs: totalScannedDocs, nextUserDocCursors };
}

function normalizeCoordinatorCursorState(
  raw: unknown,
): MultiUserSchedulerCursorState {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      generation: 0,
      lastUserId: null,
      userDocCursors: {},
      activeLeaseId: null,
      leaseExpiresAtMs: null,
      updatedAtMs: 0,
    };
  }
  const obj = raw as Record<string, unknown>;
  const userDocCursors: Record<string, string> = {};
  if (
    obj.userDocCursors &&
    typeof obj.userDocCursors === "object" &&
    !Array.isArray(obj.userDocCursors)
  ) {
    for (const [k, v] of Object.entries(
      obj.userDocCursors as Record<string, unknown>,
    )) {
      if (typeof k === "string" && k.trim() && typeof v === "string" && v.trim()) {
        userDocCursors[k] = v.trim();
      }
    }
  }
  return {
    generation:
      typeof obj.generation === "number" && Number.isFinite(obj.generation)
        ? obj.generation
        : 0,
    lastUserId:
      typeof obj.lastUserId === "string" && obj.lastUserId.trim()
        ? obj.lastUserId.trim()
        : null,
    userDocCursors,
    activeLeaseId:
      typeof obj.activeLeaseId === "string" && obj.activeLeaseId.trim()
        ? obj.activeLeaseId.trim()
        : null,
    leaseExpiresAtMs:
      typeof obj.leaseExpiresAtMs === "number" &&
      Number.isFinite(obj.leaseExpiresAtMs)
        ? obj.leaseExpiresAtMs
        : null,
    updatedAtMs:
      typeof obj.updatedAtMs === "number" && Number.isFinite(obj.updatedAtMs)
        ? obj.updatedAtMs
        : 0,
  };
}

function pruneAndCapUserDocCursors(
  cursors: Record<string, string>,
  activeUserIds: Set<string>,
): Record<string, string> {
  const result: Record<string, string> = {};
  const entries = Object.entries(cursors).filter(
    ([uidKey, docId]) =>
      activeUserIds.has(uidKey) && typeof docId === "string" && docId.trim(),
  );
  const limited =
    entries.length > CLOUDINARY_MAX_PERSISTED_USER_CURSORS
      ? entries.slice(0, CLOUDINARY_MAX_PERSISTED_USER_CURSORS)
      : entries;
  for (const [uidKey, docId] of limited) {
    result[uidKey] = docId;
  }
  return result;
}

async function acquireMultiUserCoordinatorLease(options: {
  db: FirebaseFirestore.Firestore;
  receiptsRoot: FirebaseFirestore.DocumentReference;
  stateKey: "reconcileCursorState" | "reactivateCursorState";
  legacyLastUserKey: "reconcileLastUserId" | "reactivateLastUserId";
  leaseId: string;
  nowMs: number;
}): Promise<{
  holdsLease: boolean;
  expectedGeneration: number;
  lastUserId: string | null;
  userDocCursors: Record<string, string>;
}> {
  try {
    return await options.db.runTransaction(async (tx) => {
      const snap = await tx.get(options.receiptsRoot);
      const data = snap.data() as Record<string, unknown> | undefined;
      const cur = normalizeCoordinatorCursorState(data?.[options.stateKey]);
      const fallbackLastUid =
        !cur.lastUserId &&
        typeof data?.[options.legacyLastUserKey] === "string" &&
        String(data?.[options.legacyLastUserKey]).trim()
          ? String(data?.[options.legacyLastUserKey]).trim()
          : cur.lastUserId;

      const otherActiveLease = Boolean(
        cur.activeLeaseId &&
          cur.leaseExpiresAtMs !== null &&
          options.nowMs < cur.leaseExpiresAtMs,
      );

      if (otherActiveLease) {
        return {
          holdsLease: false,
          expectedGeneration: cur.generation,
          lastUserId: fallbackLastUid,
          userDocCursors: { ...cur.userDocCursors },
        };
      }

      const nextGeneration = cur.generation + 1;
      const claimedState: MultiUserSchedulerCursorState = {
        generation: nextGeneration,
        lastUserId: fallbackLastUid,
        userDocCursors: { ...cur.userDocCursors },
        activeLeaseId: options.leaseId,
        leaseExpiresAtMs:
          options.nowMs + CLOUDINARY_SCHEDULER_CURSOR_LEASE_TTL_MS,
        updatedAtMs: options.nowMs,
      };
      const claimedPatch = {
        [options.stateKey]: claimedState,
        [options.legacyLastUserKey]: fallbackLastUid,
        updatedAtMs: options.nowMs,
      };
      if (!snap.exists) {
        tx.set(options.receiptsRoot, claimedPatch);
      } else {
        tx.update(options.receiptsRoot, claimedPatch);
      }

      return {
        holdsLease: true,
        expectedGeneration: nextGeneration,
        lastUserId: fallbackLastUid,
        userDocCursors: { ...cur.userDocCursors },
      };
    });
  } catch (err) {
    functions.logger.warn(
      "Proceeding with fallback cursor state after coordinator lease acquisition error",
      {
        operation: options.stateKey,
        errorName: err instanceof Error ? err.name : "UnknownError",
      },
    );
    return {
      holdsLease: false,
      expectedGeneration: 0,
      lastUserId: null,
      userDocCursors: {},
    };
  }
}

async function commitMultiUserCoordinatorProgress(options: {
  db: FirebaseFirestore.Firestore;
  receiptsRoot: FirebaseFirestore.DocumentReference;
  stateKey: "reconcileCursorState" | "reactivateCursorState";
  legacyLastUserKey: "reconcileLastUserId" | "reactivateLastUserId";
  leaseId: string;
  expectedGeneration: number;
  progress: MultiUserRoundRobinProgress;
  activeUserIds: Set<string>;
  nowMs: number;
}): Promise<void> {
  try {
    await options.db.runTransaction(async (tx) => {
      const snap = await tx.get(options.receiptsRoot);
      const data = snap.data() as Record<string, unknown> | undefined;
      const cur = normalizeCoordinatorCursorState(data?.[options.stateKey]);
      if (
        cur.activeLeaseId !== options.leaseId ||
        cur.generation !== options.expectedGeneration
      ) {
        // Lease expirou/foi assumida ou outra geração já avançou: jamais regredir estado.
        return;
      }

      const nextLastUserId =
        options.progress.lastVisitedUserId ?? cur.lastUserId ?? null;
      const nextCursors = pruneAndCapUserDocCursors(
        options.progress.userDocCursors,
        options.activeUserIds,
      );

      const committedState: MultiUserSchedulerCursorState = {
        generation: cur.generation + 1,
        lastUserId: nextLastUserId,
        userDocCursors: nextCursors,
        activeLeaseId: null,
        leaseExpiresAtMs: null,
        updatedAtMs: options.nowMs,
      };
      const committedPatch = {
        [options.stateKey]: committedState,
        [options.legacyLastUserKey]: nextLastUserId,
        updatedAtMs: options.nowMs,
      };
      if (!snap.exists) {
        tx.set(options.receiptsRoot, committedPatch);
      } else {
        tx.update(options.receiptsRoot, committedPatch);
      }
    });
  } catch (err) {
    functions.logger.warn(
      "Failed to commit multi-user coordinator progress cleanly",
      {
        operation: options.stateKey,
        errorName: err instanceof Error ? err.name : "UnknownError",
      },
    );
  }
}

export function createFirestoreUploadReceiptStore(): UploadReceiptStore {
  const receiptDocRef = (uid: string, publicId: string) =>
    getFirestore()
      .collection("_uploadReceipts")
      .doc("cloudinaryBadge")
      .collection("users")
      .doc(sanitizeUidSegment(uid))
      .collection("items")
      .doc(extractReceiptIdFromPublicId(publicId));

  return {
    reserveUpload: async (record) => {
      const db = getFirestore();
      const ref = receiptDocRef(record.uid, record.publicId);
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (snap.exists) {
          throw new functions.https.HttpsError(
            "already-exists",
            "Identificador de upload já reservado.",
          );
        }
        tx.set(ref, { ...record, state: "upload_started" });
      });
    },

    completeUpload: async ({ uid, publicId, secureUrl, nowMs }) => {
      const db = getFirestore();
      const ref = receiptDocRef(uid, publicId);
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) {
          throw new functions.https.HttpsError(
            "failed-precondition",
            "Reserva de upload ausente ao concluir envio.",
          );
        }
        const cur = snap.data() as UploadReceiptRecord;
        if (cur.uid !== uid || cur.publicId !== publicId) {
          throw new functions.https.HttpsError(
            "permission-denied",
            "Reserva não pertence ao usuário autenticado.",
          );
        }
        if (cur.state !== "upload_started" && cur.state !== "reserved") {
          throw new functions.https.HttpsError(
            "failed-precondition",
            "Estado inválido da reserva de upload.",
          );
        }
        tx.update(ref, {
          state: "pending_persistence",
          secureUrl,
          updatedAtMs: nowMs,
        });
      });
    },

    markUploadFailed: async ({ uid, publicId, nowMs }) => {
      const db = getFirestore();
      const ref = receiptDocRef(uid, publicId);
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) return;
        const cur = snap.data() as UploadReceiptRecord;
        if (
          cur.uid === uid &&
          cur.publicId === publicId &&
          (cur.state === "upload_started" || cur.state === "reserved")
        ) {
          tx.update(ref, {
            state: "upload_failed",
            updatedAtMs: nowMs,
          });
        }
      });
    },

    markCompensationPending: async ({
      uid,
      publicId,
      secureUrl,
      purpose,
      careerId,
      nowMs,
    }) => {
      const db = getFirestore();
      const ref = receiptDocRef(uid, publicId);
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) {
          const expiresAtMs = nowMs + CLOUDINARY_RECEIPT_TTL_MS;
          tx.set(ref, {
            uid,
            publicId,
            secureUrl,
            purpose,
            careerId,
            state: "compensation_pending",
            createdAtMs: nowMs,
            updatedAtMs: nowMs,
            expiresAt: Timestamp.fromMillis(expiresAtMs),
            expiresAtMs,
          });
          return;
        }
        const cur = snap.data() as UploadReceiptRecord;
        if (cur.uid === uid && cur.publicId === publicId) {
          tx.update(ref, {
            secureUrl: secureUrl || cur.secureUrl,
            state: "compensation_pending",
            updatedAtMs: nowMs,
          });
        }
      });
    },

    markCompensated: async ({
      uid,
      publicId,
      nowMs,
      resultState,
      lastRecoveryErrorCode,
      nextRecoveryAtMs,
      lastCompensationOutcome,
      incrementRecoveryAttempt,
    }) => {
      const db = getFirestore();
      const ref = receiptDocRef(uid, publicId);
      let exhaustedForLog: { purpose: string; attempts: number } | null = null;
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) return;
        const cur = snap.data() as UploadReceiptRecord;
        if (cur.uid === uid && cur.publicId === publicId) {
          const prevAttempts =
            typeof cur.recoveryAttempts === "number" ? cur.recoveryAttempts : 0;
          const nextAttempts = incrementRecoveryAttempt
            ? prevAttempts + 1
            : prevAttempts;
          const isExhausted =
            resultState === "cleanup_failed" &&
            nextAttempts >= CLOUDINARY_MAX_RECOVERY_ATTEMPTS;
          const persistedState: UploadReceiptState = isExhausted
            ? "cleanup_exhausted"
            : resultState;
          if (isExhausted) {
            exhaustedForLog = {
              purpose: String(cur.purpose || "unknown"),
              attempts: nextAttempts,
            };
          }
          tx.update(ref, {
            state: persistedState,
            recoveryAttempts: nextAttempts,
            lastRecoveryErrorCode: lastRecoveryErrorCode ?? null,
            nextRecoveryAtMs: isExhausted ? null : (nextRecoveryAtMs ?? null),
            cleanupExhaustedAtMs: isExhausted ? nowMs : null,
            lastCompensationOutcome: lastCompensationOutcome ?? null,
            updatedAtMs: nowMs,
          });
        }
      });
      if (exhaustedForLog) {
        functions.logger.error(
          "Badge upload receipt exhausted recovery retries (dead-letter)",
          {
            operation: "reconcileBadgeUpload",
            purpose: (exhaustedForLog as { purpose: string }).purpose,
            recoveryAttempts: (exhaustedForLog as { attempts: number }).attempts,
            lastRecoveryErrorCode: lastRecoveryErrorCode ?? null,
          },
        );
      }
    },

    listRecoverableReceipts: async ({
      uid,
      nowMs,
      limit = CLOUDINARY_RECOVERY_BATCH_LIMIT,
    }) => {
      const db = getFirestore();
      const receiptsRoot = db.collection("_uploadReceipts").doc("cloudinaryBadge");
      const usersRoot = receiptsRoot.collection("users");
      const targetUserRefs = uid
        ? [usersRoot.doc(sanitizeUidSegment(uid))]
        : await usersRoot.listDocuments();

      const recoverableStates: UploadReceiptState[] = [
        "upload_started",
        "reserved",
        "upload_failed",
        "compensation_pending",
        "cleanup_failed",
        "cleaning_in_progress",
        "pending_persistence",
        "persisting",
      ];

      const isMultiUserScheduled = !uid && targetUserRefs.length > 1;
      const useCoordinator = !uid && targetUserRefs.length > 0;
      const coordLeaseId = useCoordinator ? randomUUID() : "";
      const coordClaim = useCoordinator
        ? await acquireMultiUserCoordinatorLease({
            db,
            receiptsRoot,
            stateKey: "reconcileCursorState",
            legacyLastUserKey: "reconcileLastUserId",
            leaseId: coordLeaseId,
            nowMs,
          })
        : {
            holdsLease: false,
            expectedGeneration: 0,
            lastUserId: null,
            userDocCursors: {},
          };

      const collected: UploadReceiptRecord[] = [];
      const seenKeys = new Set<string>();
      const maxScanBudget = Math.max(limit * 10, CLOUDINARY_RECOVERY_MAX_SCAN_DOCS);
      const singleUserPageSize = Math.min(Math.max(limit * 2, 50), 100);
      const progressOut: MultiUserRoundRobinProgress = {
        lastVisitedUserId: coordClaim.lastUserId,
        userDocCursors: { ...coordClaim.userDocCursors },
        scannedDocs: 0,
      };

      try {
        await collectMultiUserFairRoundRobin<
          FirebaseFirestore.DocumentReference,
          FirebaseFirestore.QueryDocumentSnapshot,
          UploadReceiptRecord
        >({
          userRefs: targetUserRefs,
          lastUserId: coordClaim.lastUserId,
          initialUserDocCursors: useCoordinator
            ? coordClaim.userDocCursors
            : undefined,
          limit,
          maxScanBudget,
          singleUserPageSize,
          isMultiUser: isMultiUserScheduled,
          fetchUserPage: async (userRef, cursor, pageLimit) => {
            let q = userRef
              .collection("items")
              .where("state", "in", recoverableStates)
              .orderBy(FieldPath.documentId())
              .limit(pageLimit);
            if (typeof cursor === "string") {
              q = q.startAfter(cursor);
            } else if (cursor) {
              q = q.startAfter(cursor.id);
            }
            const snap = await q.get();
            return snap.docs;
          },
          extractItemsFromDocs: (_userRef, docs) => {
            const items: Array<{ docId: string; item: UploadReceiptRecord }> = [];
            for (const docSnap of docs) {
              const data = docSnap.data() as UploadReceiptRecord;
              if (uid && data.uid !== uid) continue;
              const dedupKey = `${data.uid}:${data.publicId}`;
              if (seenKeys.has(dedupKey)) continue;
              if (isReceiptEligibleForRecovery(data, nowMs)) {
                seenKeys.add(dedupKey);
                items.push({ docId: docSnap.id, item: data });
              }
            }
            return items;
          },
          onEmitItem: (_userRef, item) => {
            collected.push(item);
          },
          shouldStop: () => collected.length >= limit,
          onUserQueryError: (_userRef, queryErr) => {
            functions.logger.warn(
              "Skipped user receipt scan after Firestore query error",
              {
                operation: "reconcileBadgeUpload",
                errorName:
                  queryErr instanceof Error ? queryErr.name : "UnknownError",
              },
            );
          },
          progressOut,
        });
      } finally {
        if (useCoordinator && coordClaim.holdsLease) {
          await commitMultiUserCoordinatorProgress({
            db,
            receiptsRoot,
            stateKey: "reconcileCursorState",
            legacyLastUserKey: "reconcileLastUserId",
            leaseId: coordLeaseId,
            expectedGeneration: coordClaim.expectedGeneration,
            progress: progressOut,
            activeUserIds: new Set(targetUserRefs.map((r) => r.id)),
            nowMs,
          });
        }
      }

      return collected;
    },

    reactivateExhaustedReceipts: async ({
      uid,
      nowMs,
      limit = CLOUDINARY_RECOVERY_BATCH_LIMIT,
      cooldownMs = CLOUDINARY_REACTIVATION_COOLDOWN_MS,
      maxReactivations = CLOUDINARY_MAX_RECOVERY_REACTIVATIONS,
    }) => {
      const db = getFirestore();
      const receiptsRoot = db.collection("_uploadReceipts").doc("cloudinaryBadge");
      const usersRoot = receiptsRoot.collection("users");
      const targetUserRefs = uid
        ? [usersRoot.doc(sanitizeUidSegment(uid))]
        : await usersRoot.listDocuments();

      const result: ReactivateExhaustedBadgeReceiptsResult = {
        scanned: 0,
        reactivated: 0,
        skippedCooldown: 0,
        skippedMaxReactivations: 0,
      };

      const isMultiUserOperator = !uid && targetUserRefs.length > 1;
      const useCoordinator = !uid && targetUserRefs.length > 0;
      const coordLeaseId = useCoordinator ? randomUUID() : "";
      const coordClaim = useCoordinator
        ? await acquireMultiUserCoordinatorLease({
            db,
            receiptsRoot,
            stateKey: "reactivateCursorState",
            legacyLastUserKey: "reactivateLastUserId",
            leaseId: coordLeaseId,
            nowMs,
          })
        : {
            holdsLease: false,
            expectedGeneration: 0,
            lastUserId: null,
            userDocCursors: {},
          };

      const maxScanBudget = Math.max(limit * 8, 200);
      const seenCandidateKeys = new Set<string>();
      const progressOut: MultiUserRoundRobinProgress = {
        lastVisitedUserId: coordClaim.lastUserId,
        userDocCursors: { ...coordClaim.userDocCursors },
        scannedDocs: 0,
      };

      try {
        await collectMultiUserFairRoundRobin<
          FirebaseFirestore.DocumentReference,
          FirebaseFirestore.QueryDocumentSnapshot,
          FirebaseFirestore.QueryDocumentSnapshot
        >({
          userRefs: targetUserRefs,
          lastUserId: coordClaim.lastUserId,
          initialUserDocCursors: useCoordinator
            ? coordClaim.userDocCursors
            : undefined,
          limit,
          maxScanBudget,
          singleUserPageSize: 50,
          isMultiUser: isMultiUserOperator,
          fetchUserPage: async (userRef, cursor, pageLimit) => {
            let q = userRef
              .collection("items")
              .where("state", "in", ["cleanup_exhausted", "cleanup_failed"])
              .orderBy(FieldPath.documentId())
              .limit(pageLimit);
            if (typeof cursor === "string") {
              q = q.startAfter(cursor);
            } else if (cursor) {
              q = q.startAfter(cursor.id);
            }
            const snap = await q.get();
            return snap.docs;
          },
          extractItemsFromDocs: (_userRef, docs) => {
            const candidates: Array<{
              docId: string;
              item: FirebaseFirestore.QueryDocumentSnapshot;
            }> = [];
            for (const docSnap of docs) {
              const candidate = docSnap.data() as UploadReceiptRecord;
              if (uid && candidate.uid !== uid) continue;
              const attempts =
                typeof candidate.recoveryAttempts === "number"
                  ? candidate.recoveryAttempts
                  : 0;
              const isDeadLetter =
                candidate.state === "cleanup_exhausted" ||
                (candidate.state === "cleanup_failed" &&
                  attempts >= CLOUDINARY_MAX_RECOVERY_ATTEMPTS);
              if (!isDeadLetter) continue;
              const dedupKey = `${candidate.uid}:${candidate.publicId}`;
              if (seenCandidateKeys.has(dedupKey)) continue;
              seenCandidateKeys.add(dedupKey);
              candidates.push({ docId: docSnap.id, item: docSnap });
            }
            return candidates;
          },
          onEmitItem: async (_userRef, docSnap) => {
            result.scanned += 1;
            try {
              const outcome = await db.runTransaction(async (tx) => {
                const curSnap = await tx.get(docSnap.ref);
                if (!curSnap.exists) return "skip" as const;
                const cur = curSnap.data() as UploadReceiptRecord;
                if (uid && cur.uid !== uid) return "skip" as const;
                const curAttempts =
                  typeof cur.recoveryAttempts === "number"
                    ? cur.recoveryAttempts
                    : 0;
                const curDeadLetter =
                  cur.state === "cleanup_exhausted" ||
                  (cur.state === "cleanup_failed" &&
                    curAttempts >= CLOUDINARY_MAX_RECOVERY_ATTEMPTS);
                if (!curDeadLetter) return "skip" as const;

                const prevReactivations =
                  typeof cur.reactivationCount === "number"
                    ? cur.reactivationCount
                    : 0;
                if (prevReactivations >= maxReactivations) {
                  return "max_reactivations" as const;
                }
                const exhaustedSince =
                  typeof cur.cleanupExhaustedAtMs === "number"
                    ? cur.cleanupExhaustedAtMs
                    : typeof cur.updatedAtMs === "number"
                      ? cur.updatedAtMs
                      : 0;
                if (nowMs - exhaustedSince < cooldownMs) {
                  return "cooldown" as const;
                }

                tx.update(docSnap.ref, {
                  state: "compensation_pending",
                  recoveryAttempts: 0,
                  nextRecoveryAtMs: nowMs,
                  lastRecoveryErrorCode: "reactivated",
                  cleanupExhaustedAtMs: null,
                  reactivationCount: prevReactivations + 1,
                  lastReactivatedAtMs: nowMs,
                  updatedAtMs: nowMs,
                });
                return "reactivated" as const;
              });

              if (outcome === "reactivated") {
                result.reactivated += 1;
              } else if (outcome === "cooldown") {
                result.skippedCooldown += 1;
              } else if (outcome === "max_reactivations") {
                result.skippedMaxReactivations += 1;
              }
            } catch (txErr) {
              functions.logger.warn(
                "Skipped exhausted receipt reactivation after transaction error",
                {
                  operation: "reactivateExhaustedBadgeUploads",
                  errorName:
                    txErr instanceof Error ? txErr.name : "UnknownError",
                },
              );
            }
          },
          shouldStop: () => result.reactivated >= limit,
          onUserQueryError: (_userRef, queryErr) => {
            functions.logger.warn(
              "Skipped user exhausted receipt scan after Firestore query error",
              {
                operation: "reactivateExhaustedBadgeUploads",
                errorName:
                  queryErr instanceof Error ? queryErr.name : "UnknownError",
              },
            );
          },
          progressOut,
        });
      } finally {
        if (useCoordinator && coordClaim.holdsLease) {
          await commitMultiUserCoordinatorProgress({
            db,
            receiptsRoot,
            stateKey: "reactivateCursorState",
            legacyLastUserKey: "reactivateLastUserId",
            leaseId: coordLeaseId,
            expectedGeneration: coordClaim.expectedGeneration,
            progress: progressOut,
            activeUserIds: new Set(targetUserRefs.map((r) => r.id)),
            nowMs,
          });
        }
      }

      return result;
    },

    createPending: async (record) => {
      await receiptDocRef(record.uid, record.publicId).set(record);
    },

    beginPersistence: async ({ uid, publicId, nowMs, persistenceToken }) => {
      if (!persistenceToken || !persistenceToken.trim()) {
        throw new functions.https.HttpsError(
          "invalid-argument",
          "Token de persistência obrigatório.",
        );
      }
      const db = getFirestore();
      const ref = receiptDocRef(uid, publicId);
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) {
          throw new functions.https.HttpsError(
            "failed-precondition",
            "Registro de upload não encontrado para vinculação.",
          );
        }
        const cur = snap.data() as UploadReceiptRecord;
        if (cur.uid !== uid || cur.publicId !== publicId) {
          throw new functions.https.HttpsError(
            "permission-denied",
            "Registro de upload não pertence ao usuário autenticado.",
          );
        }
        if (cur.state === "persisting") {
          const leaseExpiry = resolvePersistingLeaseExpiry(cur);
          if (nowMs < leaseExpiry) {
            throw new functions.https.HttpsError(
              "aborted",
              "Já existe uma vinculação ativa para esta imagem.",
            );
          }
        } else if (cur.state !== "pending_persistence") {
          throw new functions.https.HttpsError(
            "failed-precondition",
            "Estado do upload não permite vinculação.",
          );
        }
        tx.update(ref, {
          state: "persisting",
          persistenceToken: persistenceToken.trim(),
          persistingStartedAtMs: nowMs,
          persistingLeaseExpiresAtMs:
            nowMs + CLOUDINARY_PERSISTING_LOCK_TTL_MS,
          persistingRenewCount: 0,
          updatedAtMs: nowMs,
        });
      });
    },

    renewPersistence: async ({ uid, publicId, nowMs, persistenceToken }) => {
      if (!persistenceToken || !persistenceToken.trim()) {
        throw new functions.https.HttpsError(
          "invalid-argument",
          "Token de persistência obrigatório para renovação.",
        );
      }
      const trimmedToken = persistenceToken.trim();
      const db = getFirestore();
      const ref = receiptDocRef(uid, publicId);
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) {
          throw new functions.https.HttpsError(
            "failed-precondition",
            "Recibo de upload não encontrado para renovação.",
          );
        }
        const cur = snap.data() as UploadReceiptRecord;
        if (cur.uid !== uid || cur.publicId !== publicId) {
          throw new functions.https.HttpsError(
            "permission-denied",
            "Recibo de upload não pertence ao usuário autenticado.",
          );
        }
        if (
          cur.state !== "persisting" ||
          !cur.persistenceToken ||
          cur.persistenceToken !== trimmedToken
        ) {
          throw new functions.https.HttpsError(
            "failed-precondition",
            "Lease inválido ou token divergente ao renovar persistência.",
          );
        }
        const leaseExpiry = resolvePersistingLeaseExpiry(cur);
        if (nowMs >= leaseExpiry) {
          throw new functions.https.HttpsError(
            "failed-precondition",
            "Lease de persistência já expirou e não pode ser renovado.",
          );
        }
        const renewCount =
          typeof cur.persistingRenewCount === "number"
            ? cur.persistingRenewCount
            : 0;
        if (renewCount >= CLOUDINARY_PERSISTING_MAX_RENEWALS) {
          throw new functions.https.HttpsError(
            "failed-precondition",
            "Limite máximo de renovações do lease de persistência atingido.",
          );
        }
        const nextExpiresAtMs = nowMs + CLOUDINARY_PERSISTING_LOCK_TTL_MS;
        tx.update(ref, {
          persistingStartedAtMs: nowMs,
          persistingLeaseExpiresAtMs: nextExpiresAtMs,
          persistingRenewCount: renewCount + 1,
          updatedAtMs: nowMs,
        });
        return { expiresAtMs: nextExpiresAtMs };
      });
    },

    commitPersistence: async ({ uid, publicId, nowMs, persistenceToken }) => {
      if (typeof persistenceToken !== "string" || !persistenceToken.trim()) {
        throw new functions.https.HttpsError(
          "invalid-argument",
          "Token de persistência obrigatório para confirmar vinculação.",
        );
      }
      const trimmedToken = persistenceToken.trim();
      const db = getFirestore();
      const ref = receiptDocRef(uid, publicId);
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) {
          throw new functions.https.HttpsError(
            "failed-precondition",
            "Registro de upload não encontrado para confirmação.",
          );
        }
        const cur = snap.data() as UploadReceiptRecord;
        if (cur.uid !== uid || cur.publicId !== publicId) {
          throw new functions.https.HttpsError(
            "permission-denied",
            "Registro de upload não pertence ao usuário autenticado.",
          );
        }
        if (cur.state === "confirmed") {
          if (cur.persistenceToken === trimmedToken) {
            return;
          }
          throw new functions.https.HttpsError(
            "failed-precondition",
            "Token de persistência divergente para recibo já confirmado.",
          );
        }
        if (
          cur.state !== "persisting" ||
          !cur.persistenceToken ||
          cur.persistenceToken !== trimmedToken
        ) {
          throw new functions.https.HttpsError(
            "failed-precondition",
            "Recibo sem lease de persistência válido ou token divergente.",
          );
        }
        const leaseExpiry = resolvePersistingLeaseExpiry(cur);
        if (nowMs >= leaseExpiry) {
          throw new functions.https.HttpsError(
            "failed-precondition",
            "Lease de persistência expirou antes da confirmação.",
          );
        }
        tx.update(ref, {
          state: "confirmed",
          updatedAtMs: nowMs,
        });
      });
    },

    acquireCleanup: async ({
      uid,
      publicId,
      nowMs,
      cleanLeaseId,
      persistenceToken,
      imageUrl,
    }) => {
      const db = getFirestore();
      const ref = receiptDocRef(uid, publicId);
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) {
          // Imagens históricas ou sem recibo emitido pelo servidor jamais podem ser excluídas pela callable.
          throw new functions.https.HttpsError(
            "failed-precondition",
            "Imagem sem recibo de upload pendente elegível para compensação.",
          );
        }
        const cur = snap.data() as UploadReceiptRecord;
        if (cur.uid !== uid || cur.publicId !== publicId) {
          throw new functions.https.HttpsError(
            "permission-denied",
            "Recibo não pertence ao usuário autenticado.",
          );
        }
        if (imageUrl && cur.secureUrl && cur.secureUrl !== imageUrl) {
          throw new functions.https.HttpsError(
            "invalid-argument",
            "URL informada diverge do ativo emitido no recibo.",
          );
        }
        if (cur.state === "cleaned") {
          return { outcome: "already_cleaned" as const };
        }
        if (cur.state === "confirmed") {
          throw new functions.https.HttpsError(
            "failed-precondition",
            "A imagem já teve persistência confirmada e não pode ser removida.",
          );
        }
        if (
          cur.state === "cleaning_in_progress" &&
          typeof cur.cleaningStartedAtMs === "number" &&
          nowMs - cur.cleaningStartedAtMs < CLOUDINARY_RATE_LIMIT_LOCK_TTL_MS
        ) {
          throw new functions.https.HttpsError(
            "aborted",
            "Limpeza concorrente já está em andamento para esta imagem.",
          );
        }
        if (
          (cur.state === "upload_started" || cur.state === "reserved") &&
          nowMs - cur.updatedAtMs < CLOUDINARY_RATE_LIMIT_LOCK_TTL_MS
        ) {
          throw new functions.https.HttpsError(
            "aborted",
            "Upload correspondente ainda está em andamento.",
          );
        }
        if (
          cur.state === "persisting" &&
          nowMs < resolvePersistingLeaseExpiry(cur) &&
          (!persistenceToken || cur.persistenceToken !== persistenceToken)
        ) {
          throw new functions.https.HttpsError(
            "failed-precondition",
            "A imagem está sendo vinculada concorrentemente e não pode ser excluída.",
          );
        }
        const attempts =
          typeof cur.recoveryAttempts === "number" ? cur.recoveryAttempts : 0;
        if (
          (cur.state === "cleanup_exhausted" ||
            attempts >= CLOUDINARY_MAX_RECOVERY_ATTEMPTS) &&
          (!persistenceToken || cur.persistenceToken !== persistenceToken)
        ) {
          throw new functions.https.HttpsError(
            "failed-precondition",
            "Limite máximo de tentativas de recuperação atingido para este recibo.",
          );
        }

        const next: UploadReceiptRecord = {
          ...cur,
          state: "cleaning_in_progress",
          cleaningLeaseId: cleanLeaseId,
          cleaningStartedAtMs: nowMs,
          updatedAtMs: nowMs,
        };
        tx.set(ref, next);
        return { outcome: "acquired" as const, receipt: next };
      });
    },

    confirmCleanupStillLocked: async ({ uid, publicId, cleanLeaseId }) => {
      const db = getFirestore();
      const ref = receiptDocRef(uid, publicId);
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) return false;
        const cur = snap.data() as UploadReceiptRecord;
        return (
          cur.uid === uid &&
          cur.state === "cleaning_in_progress" &&
          cur.cleaningLeaseId === cleanLeaseId
        );
      });
    },

    markReferenced: async ({ uid, publicId, cleanLeaseId, nowMs }) => {
      const db = getFirestore();
      const ref = receiptDocRef(uid, publicId);
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) return;
        const cur = snap.data() as UploadReceiptRecord;
        if (cur.uid === uid && cur.cleaningLeaseId === cleanLeaseId) {
          tx.update(ref, {
            state: "confirmed",
            cleaningLeaseId: null,
            cleaningStartedAtMs: null,
            updatedAtMs: nowMs,
          });
        }
      });
    },

    finishCleanup: async ({
      uid,
      publicId,
      cleanLeaseId,
      nowMs,
      resultState,
      lastRecoveryErrorCode,
      lastCompensationOutcome,
    }) => {
      const db = getFirestore();
      const ref = receiptDocRef(uid, publicId);
      let exhaustedForLog: { purpose: string; attempts: number } | null = null;
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) return;
        const cur = snap.data() as UploadReceiptRecord;
        if (cur.uid === uid && cur.cleaningLeaseId === cleanLeaseId) {
          const prevAttempts =
            typeof cur.recoveryAttempts === "number" ? cur.recoveryAttempts : 0;
          const nextAttempts =
            resultState === "cleanup_failed" ? prevAttempts + 1 : prevAttempts;
          const isExhausted =
            resultState === "cleanup_failed" &&
            nextAttempts >= CLOUDINARY_MAX_RECOVERY_ATTEMPTS;
          const persistedState: UploadReceiptState = isExhausted
            ? "cleanup_exhausted"
            : resultState;
          const nextRetryMs =
            resultState === "cleanup_failed" && !isExhausted
              ? nowMs + computeRecoveryBackoffMs(nextAttempts)
              : null;
          if (isExhausted) {
            exhaustedForLog = {
              purpose: String(cur.purpose || "unknown"),
              attempts: nextAttempts,
            };
          }
          tx.update(ref, {
            state: persistedState,
            cleaningLeaseId: null,
            cleaningStartedAtMs: null,
            recoveryAttempts: nextAttempts,
            nextRecoveryAtMs: nextRetryMs,
            cleanupExhaustedAtMs: isExhausted ? nowMs : null,
            lastRecoveryErrorCode:
              resultState === "cleanup_failed"
                ? (lastRecoveryErrorCode ?? "cleanup_error")
                : null,
            lastCompensationOutcome:
              lastCompensationOutcome ??
              (resultState === "cleaned" ? "deleted" : "failed"),
            updatedAtMs: nowMs,
          });
        }
      });
      if (exhaustedForLog) {
        functions.logger.error(
          "Badge upload receipt exhausted recovery retries (dead-letter)",
          {
            operation: "reconcileBadgeUpload",
            purpose: (exhaustedForLog as { purpose: string }).purpose,
            recoveryAttempts: (exhaustedForLog as { attempts: number }).attempts,
            lastRecoveryErrorCode: lastRecoveryErrorCode ?? null,
          },
        );
      }
    },
  };
}

function resolveCloudinaryEndpoint(
  cloudName: string,
  action: "upload" | "destroy",
): string {
  if (process.env.FUNCTIONS_EMULATOR === "true") {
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
    throw new functions.https.HttpsError(
      "unavailable",
      "Resposta inválida do serviço de imagens.",
    );
  }

  const data = payload as Record<string, unknown>;
  const secureUrl = data.secure_url;
  const format =
    typeof data.format === "string" ? data.format.toLowerCase() : "";
  const resourceType = data.resource_type;
  const bytes = data.bytes;
  const publicId = data.public_id;

  if (typeof secureUrl !== "string") {
    throw new functions.https.HttpsError(
      "unavailable",
      "URL da imagem ausente na resposta do servidor.",
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(secureUrl);
  } catch {
    throw new functions.https.HttpsError(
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
    throw new functions.https.HttpsError(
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

/**
 * Compara o campo armazenado no Firestore com um publicId Cloudinary sem falsos negativos
 * e tratando referências ambíguas de forma fail-safe (conservadora para não excluir).
 */
export function doesBadgeUrlMatchPublicId(
  candidate: unknown,
  publicId: string,
): boolean {
  if (typeof candidate !== "string") {
    // Qualquer valor não textual inesperado em campo de badge resulta em bloqueio conservador caso suspeito
    return candidate !== undefined && candidate !== null && candidate !== "";
  }
  const trimmed = candidate.trim();
  if (!trimmed) return false;

  const exactSegmentPattern = new RegExp(
    `(?:^|/)${escapeRegExp(publicId)}(?:\\.[a-z0-9]{2,6})?(?:$|[/?#])`,
    "i",
  );
  if (exactSegmentPattern.test(trimmed)) {
    return true;
  }

  // Referências ambíguas contendo o shortId ou o publicId com separador inesperado -> conservador (não excluir)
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
  if (doesBadgeUrlMatchPublicId(career.teamBadge, publicId)) {
    return true;
  }
  if (Array.isArray(career.clubData)) {
    for (const season of career.clubData) {
      if (Array.isArray(season?.teams)) {
        for (const team of season.teams) {
          if (doesBadgeUrlMatchPublicId(team?.badge, publicId)) {
            return true;
          }
        }
      }
      if (Array.isArray(season?.table)) {
        for (const row of season.table) {
          if (doesBadgeUrlMatchPublicId(row?.badge, publicId)) {
            return true;
          }
        }
      }
    }
  }
  return false;
}

async function defaultVerifyCareerOwnership(
  uid: string,
  careerId: string,
): Promise<boolean> {
  const snap = await getFirestore()
    .collection("users")
    .doc(uid)
    .collection("careers")
    .doc(careerId)
    .get();
  return snap.exists;
}

/**
 * Varredura exaustiva fail-closed em todos os caminhos do Firestore sob users/{uid} que podem guardar escudos:
 * - users/{uid}/careers/{careerId}.teamBadge
 * - users/{uid}/careers/{careerId}.clubData[].teams[].badge
 * - users/{uid}/careers/{careerId}.clubData[].table[].badge
 * - users/{uid}/careers/{careerId}/seasons/{seasonId}/table/{teamId}.badge (inclusive via listDocuments)
 * - users/{uid}/careerGroups/{groupId}.careers[].teamBadge e clubData[].teams/table[].badge
 */
export async function defaultIsBadgeReferencedInCareers(
  uid: string,
  publicId: string,
): Promise<boolean> {
  const db = getFirestore();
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
      if (careerDocContainsBadgeReference(careerData, publicId)) {
        return true;
      }

      const seasonRefs = await careerDoc.ref.collection("seasons").listDocuments();
      for (const seasonRef of seasonRefs) {
        const tableSnap = await seasonRef.collection("table").get();
        for (const rowDoc of tableSnap.docs) {
          const rowData = rowDoc.data() as { badge?: unknown };
          if (doesBadgeUrlMatchPublicId(rowData?.badge, publicId)) {
            return true;
          }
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
          if (memberCareer && careerDocContainsBadgeReference(memberCareer, publicId)) {
            return true;
          }
        }
      }
    }

    return false;
  } catch (error) {
    functions.logger.error("Failed exhaustive badge reference verification", {
      operation: "cleanupFailedBadgeUpload",
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    throw new functions.https.HttpsError(
      "unavailable",
      "Não foi possível confirmar a ausência de referências ativas no Firestore.",
    );
  }
}

function isHttpsErrorLike(error: unknown): error is functions.https.HttpsError {
  if (error instanceof functions.https.HttpsError) {
    return true;
  }
  if (
    error instanceof Error &&
    "code" in error &&
    typeof (error as { code?: unknown }).code === "string" &&
    (error.name === "HttpsError" ||
      error.constructor?.name === "HttpsError" ||
      "httpErrorCode" in error)
  ) {
    return true;
  }
  return false;
}

function buildCompensationHttpsError(
  originalError: functions.https.HttpsError,
  compensationStatus: "compensated" | "compensation_failed" | "unknown",
): functions.https.HttpsError {
  const sanitizedDetails: Record<string, unknown> = {};
  if (
    originalError.details &&
    typeof originalError.details === "object" &&
    !Array.isArray(originalError.details)
  ) {
    const blockedKeys = new Set([
      "publicId",
      "persistenceToken",
      "uid",
      "secret",
      "token",
      "apiSecret",
      "apiKey",
    ]);
    for (const [k, v] of Object.entries(
      originalError.details as Record<string, unknown>,
    )) {
      if (!blockedKeys.has(k)) {
        sanitizedDetails[k] = v;
      }
    }
  }
  sanitizedDetails.compensationStatus = compensationStatus;
  return new functions.https.HttpsError(
    originalError.code,
    originalError.message,
    sanitizedDetails,
  );
}

export async function handleUploadBadgeImageRequest(options: {
  auth?: { uid?: string } | null;
  data: unknown;
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  rateLimiter?: DistributedRateLimiter;
  receiptStore?: UploadReceiptStore;
  verifyCareerOwnership?: (uid: string, careerId: string) => Promise<boolean>;
  fetcher?: CloudinaryUpstreamFetcher;
  now?: () => number;
  generateId?: () => string;
}): Promise<UploadBadgeImageResult> {
  const uid = options.auth?.uid?.trim();
  if (!uid) {
    throw new functions.https.HttpsError(
      "unauthenticated",
      "The function must be called while authenticated.",
    );
  }

  if (
    !options.data ||
    typeof options.data !== "object" ||
    Array.isArray(options.data)
  ) {
    throw new functions.https.HttpsError(
      "invalid-argument",
      "Parâmetros inválidos para envio de imagem.",
    );
  }

  const payload = options.data as Record<string, unknown>;
  for (const key of Object.keys(payload)) {
    if (!ALLOWED_REQUEST_KEYS.has(key)) {
      throw new functions.https.HttpsError(
        "invalid-argument",
        `Parâmetro não permitido no envio de imagem: ${key}.`,
      );
    }
  }

  const purpose = payload.purpose;
  if (
    typeof purpose !== "string" ||
    !CLOUDINARY_ALLOWED_PURPOSES.includes(purpose as CloudinaryUploadPurpose)
  ) {
    throw new functions.https.HttpsError(
      "invalid-argument",
      "Finalidade de upload não autorizada.",
    );
  }
  const typedPurpose = purpose as CloudinaryUploadPurpose;

  const careerIdRaw = payload.careerId;
  let normalizedCareerId: string | undefined;
  if (CLOUDINARY_CAREER_BOUND_PURPOSES.has(typedPurpose)) {
    if (
      typeof careerIdRaw !== "string" ||
      !careerIdRaw.trim() ||
      careerIdRaw.includes("/") ||
      careerIdRaw.includes("..")
    ) {
      throw new functions.https.HttpsError(
        "invalid-argument",
        "Identificador de carreira obrigatório e válido para este envio.",
      );
    }
    normalizedCareerId = careerIdRaw.trim();
  } else if (careerIdRaw !== undefined && careerIdRaw !== null) {
    throw new functions.https.HttpsError(
      "invalid-argument",
      "Parâmetro careerId incompatível com a finalidade clubBadge.",
    );
  }

  if (typeof payload.imageBase64 !== "string" || payload.imageBase64.length === 0) {
    throw new functions.https.HttpsError(
      "invalid-argument",
      "Conteúdo da imagem ausente ou inválido.",
    );
  }
  if (payload.imageBase64.length > CLOUDINARY_MAX_BASE64_CHARS) {
    throw new functions.https.HttpsError(
      "invalid-argument",
      "O arquivo de imagem excede o limite máximo de 5 MB.",
    );
  }

  const cloudName = options.cloudName.trim();
  const apiKey = options.apiKey.trim();
  const apiSecret = options.apiSecret.trim();
  if (!cloudName || !apiKey || !apiSecret) {
    functions.logger.error("Cloudinary backend configuration is missing", {
      operation: "uploadBadgeImage",
    });
    throw new functions.https.HttpsError(
      "failed-precondition",
      "Configuração segura de envio de imagens indisponível.",
    );
  }

  const now = options.now ?? Date.now;
  const nowMs = now();
  const rateLimiter =
    options.rateLimiter ?? createFirestoreDistributedRateLimiter();

  let leaseId = "";
  try {
    leaseId = await rateLimiter.acquire(uid, nowMs);
  } catch (error) {
    if (error instanceof functions.https.HttpsError) {
      throw error;
    }
    functions.logger.error("Distributed rate limiter unavailable", {
      operation: "uploadBadgeImage",
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    throw new functions.https.HttpsError(
      "unavailable",
      "Controle de envio temporariamente indisponível. Tente novamente.",
    );
  }

  try {
    if (normalizedCareerId) {
      const verifyOwnership =
        options.verifyCareerOwnership ?? defaultVerifyCareerOwnership;
      const ownsCareer = await verifyOwnership(uid, normalizedCareerId);
      if (!ownsCareer) {
        throw new functions.https.HttpsError(
          "permission-denied",
          "Acesso negado à carreira informada para envio de imagem.",
        );
      }
    }

    let rawBuffer: Buffer | null = decodeAndValidateImageBase64(
      payload.imageBase64,
    );

    let normalizedImage: {
      buffer: Buffer;
      detectedFormat: DetectedImageFormat;
      width: number;
      height: number;
    };
    try {
      normalizedImage = await validateAndNormalizeImageBuffer(rawBuffer);
    } finally {
      rawBuffer = null;
    }

    const { buffer: cleanBuffer, detectedFormat } = normalizedImage;

    if (
      payload.claimedMimeType !== undefined &&
      payload.claimedMimeType !== null
    ) {
      if (
        typeof payload.claimedMimeType !== "string" ||
        payload.claimedMimeType.trim() !== MIME_BY_DETECTED[detectedFormat]
      ) {
        throw new functions.https.HttpsError(
          "invalid-argument",
          "Tipo MIME incompatível com o conteúdo real da imagem.",
        );
      }
    }

    if (
      payload.claimedExtension !== undefined &&
      payload.claimedExtension !== null
    ) {
      if (typeof payload.claimedExtension !== "string") {
        throw new functions.https.HttpsError(
          "invalid-argument",
          "Extensão declarada inválida.",
        );
      }
      const ext = payload.claimedExtension
        .trim()
        .toLowerCase()
        .replace(/^\./, "");
      if (ext && !EXTENSION_BY_DETECTED[detectedFormat].includes(ext)) {
        throw new functions.https.HttpsError(
          "invalid-argument",
          "Extensão incompatível com o conteúdo real da imagem.",
        );
      }
    }

    const folder = getFolderForPurpose(uid, typedPurpose);
    const idSuffix = (options.generateId ?? randomUUID)().replace(
      /[^a-zA-Z0-9_-]/g,
      "",
    );
    const shortPublicId = `badge_${idSuffix || randomUUID().replace(/-/g, "")}`;
    const expectedFullPublicId = validateStrictOwnedPublicIdForUid(
      uid,
      `${folder}/${shortPublicId}`,
    );
    const receiptStore =
      options.receiptStore ?? createFirestoreUploadReceiptStore();

    const reservationRecord: UploadReceiptRecord = {
      uid,
      publicId: expectedFullPublicId,
      secureUrl: "",
      purpose: typedPurpose,
      careerId: normalizedCareerId ?? null,
      state: "upload_started",
      persistenceToken: null,
      persistingStartedAtMs: null,
      persistingLeaseExpiresAtMs: null,
      persistingRenewCount: 0,
      cleaningLeaseId: null,
      cleaningStartedAtMs: null,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
      expiresAt: Timestamp.fromMillis(nowMs + CLOUDINARY_RECEIPT_TTL_MS),
      expiresAtMs: nowMs + CLOUDINARY_RECEIPT_TTL_MS,
    };

    if (receiptStore.reserveUpload) {
      try {
        await receiptStore.reserveUpload(reservationRecord);
      } catch (reserveError) {
        if (reserveError instanceof functions.https.HttpsError) {
          throw reserveError;
        }
        functions.logger.error("Failed to reserve durable upload receipt", {
          operation: "uploadBadgeImage",
          errorName:
            reserveError instanceof Error ? reserveError.name : "UnknownError",
        });
        throw new functions.https.HttpsError(
          "unavailable",
          "Controle durável de recibo indisponível antes do envio.",
        );
      }
    }

    const timestamp = String(Math.floor(nowMs / 1000));

    const signableParams = {
      allowed_formats: CLOUDINARY_ALLOWED_FORMATS.join(","),
      folder,
      overwrite: "false",
      public_id: shortPublicId,
      timestamp,
      unique_filename: "false",
    };
    const signature = signCloudinaryParams(signableParams, apiSecret);

    const formData = new FormData();
    const mimeType = MIME_BY_DETECTED[detectedFormat];
    const ext = EXTENSION_BY_DETECTED[detectedFormat][0];
    formData.append(
      "file",
      new Blob([cleanBuffer as unknown as ArrayBuffer], { type: mimeType }),
      `${shortPublicId}.${ext}`,
    );
    formData.append("api_key", apiKey);
    formData.append("signature", signature);
    formData.append("allowed_formats", signableParams.allowed_formats);
    formData.append("folder", signableParams.folder);
    formData.append("overwrite", signableParams.overwrite);
    formData.append("public_id", signableParams.public_id);
    formData.append("timestamp", signableParams.timestamp);
    formData.append("unique_filename", signableParams.unique_filename);

    const endpoint = resolveCloudinaryEndpoint(cloudName, "upload");
    const fetcher: CloudinaryUpstreamFetcher =
      options.fetcher ??
      ((url, init) =>
        fetch(url, init) as Promise<{
          ok: boolean;
          status: number;
          json: () => Promise<unknown>;
        }>);

    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      CLOUDINARY_UPLOAD_TIMEOUT_MS,
    );

    let validated: UploadBadgeImageResult | null = null;
    try {
      const response = await fetcher(endpoint, {
        method: "POST",
        body: formData,
        signal: controller.signal,
      });

      if (!response.ok) {
        await receiptStore
          .markUploadFailed?.({
            uid,
            publicId: expectedFullPublicId,
            nowMs: now(),
          })
          .catch(() => {});
        functions.logger.warn("Cloudinary server-to-server upload rejected", {
          operation: "uploadBadgeImage",
          status: response.status,
        });
        throw new functions.https.HttpsError(
          "unavailable",
          "Erro ao enviar imagem para o provedor de armazenamento.",
        );
      }

      let responseJson: unknown;
      try {
        responseJson = await response.json();
      } catch {
        await receiptStore
          .markUploadFailed?.({
            uid,
            publicId: expectedFullPublicId,
            nowMs: now(),
          })
          .catch(() => {});
        throw new functions.https.HttpsError(
          "unavailable",
          "Resposta inválida do provedor de armazenamento.",
        );
      }

      try {
        validated = validateCloudinaryUpstreamResponse(responseJson, {
          cloudName,
          expectedFullPublicId,
          detectedFormat,
        });
      } catch (validationErr) {
        await receiptStore
          .markUploadFailed?.({
            uid,
            publicId: expectedFullPublicId,
            nowMs: now(),
          })
          .catch(() => {});
        throw validationErr;
      }

      try {
        if (receiptStore.completeUpload) {
          await receiptStore.completeUpload({
            uid,
            publicId: validated.publicId,
            secureUrl: validated.secureUrl,
            nowMs: now(),
          });
        } else {
          await receiptStore.createPending({
            ...reservationRecord,
            publicId: validated.publicId,
            secureUrl: validated.secureUrl,
            state: "pending_persistence",
          });
        }
      } catch (receiptCommitError) {
        const compNow = now();
        await receiptStore
          .markCompensationPending?.({
            uid,
            publicId: validated.publicId,
            secureUrl: validated.secureUrl,
            purpose: typedPurpose,
            careerId: normalizedCareerId ?? null,
            nowMs: compNow,
          })
          .catch(() => {});

        const compensationResult = await executeSignedCloudinaryDestroy({
          uid,
          publicId: validated.publicId,
          cloudName,
          apiKey,
          apiSecret,
          nowMs: now(),
          fetcher,
        }).catch(() => ({ outcome: "http_error" as const }));

        if (
          compensationResult.outcome === "deleted" ||
          compensationResult.outcome === "not_found"
        ) {
          await receiptStore
            .markCompensated?.({
              uid,
              publicId: validated.publicId,
              nowMs: now(),
              resultState: "cleaned",
              lastRecoveryErrorCode: null,
              nextRecoveryAtMs: null,
              lastCompensationOutcome: compensationResult.outcome,
            })
            .catch(() => {});

          if (isHttpsErrorLike(receiptCommitError)) {
            throw buildCompensationHttpsError(
              receiptCommitError,
              "compensated",
            );
          }
          throw new functions.https.HttpsError(
            "unavailable",
            "Não foi possível registrar o recibo do upload; o envio temporário foi compensado com segurança.",
            { compensationStatus: "compensated" },
          );
        }

        const errNow = now();
        const isTimeoutOrAmbiguous =
          compensationResult.outcome === "timeout" ||
          compensationResult.outcome === "ambiguous";
        await receiptStore
          .markCompensated?.({
            uid,
            publicId: validated.publicId,
            nowMs: errNow,
            resultState: "cleanup_failed",
            lastRecoveryErrorCode: compensationResult.outcome,
            nextRecoveryAtMs: errNow + computeRecoveryBackoffMs(1),
            lastCompensationOutcome: isTimeoutOrAmbiguous
              ? "unknown"
              : "failed",
            incrementRecoveryAttempt: true,
          })
          .catch(() => {});
        functions.logger.warn(
          "Cloudinary compensation after receipt failure could not be confirmed",
          {
            operation: "uploadBadgeImage",
            outcome: compensationResult.outcome,
          },
        );

        const compensationStatus = isTimeoutOrAmbiguous
          ? "unknown"
          : "compensation_failed";
        if (isHttpsErrorLike(receiptCommitError)) {
          throw buildCompensationHttpsError(
            receiptCommitError,
            compensationStatus,
          );
        }
        throw new functions.https.HttpsError(
          "unavailable",
          "Não foi possível concluir o registro nem confirmar a compensação automática; a remoção pendente foi marcada para recuperação.",
          { compensationStatus },
        );
      }

      functions.logger.info("Completed verified badge upload to Cloudinary", {
        operation: "uploadBadgeImage",
        purpose: typedPurpose,
        format: validated.format,
        bytes: validated.bytes,
      });

      return validated;
    } catch (error) {
      if (!validated) {
        await receiptStore
          .markUploadFailed?.({
            uid,
            publicId: expectedFullPublicId,
            nowMs: now(),
          })
          .catch(() => {});
      }
      if (error instanceof functions.https.HttpsError) {
        throw error;
      }
      functions.logger.error("Unexpected error during Cloudinary upload", {
        operation: "uploadBadgeImage",
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
      throw new functions.https.HttpsError(
        "unavailable",
        "Falha de comunicação com o serviço de imagens.",
      );
    } finally {
      clearTimeout(timer);
    }
  } finally {
    if (leaseId) {
      try {
        await rateLimiter.release(uid, leaseId, now());
      } catch {
        // Lease expira automaticamente após CLOUDINARY_RATE_LIMIT_LOCK_TTL_MS
      }
    }
  }
}

function validateStrictOwnedPublicIdForUid(uid: string, rawPublicId: unknown): string {
  if (typeof rawPublicId !== "string") {
    throw new functions.https.HttpsError(
      "permission-denied",
      "Identificador de imagem inválido.",
    );
  }
  const publicId = rawPublicId.trim();
  if (
    !publicId ||
    publicId.includes("..") ||
    publicId.includes("%") ||
    publicId.includes("\\")
  ) {
    throw new functions.https.HttpsError(
      "permission-denied",
      "Identificador de imagem contém sequência ou codificação não permitida.",
    );
  }
  const safeUid = sanitizeUidSegment(uid);
  const ownedNewBadgePattern = new RegExp(
    `^cmt/users/${escapeRegExp(safeUid)}/(?:badges|careers|teams|edit-teams)/badge_[a-zA-Z0-9_-]{4,128}$`,
  );
  if (!ownedNewBadgePattern.test(publicId)) {
    throw new functions.https.HttpsError(
      "permission-denied",
      "Identificador de imagem não pertence ao usuário ou não é elegível para compensação.",
    );
  }
  return publicId;
}

function validateStrictCloudinaryImageUrlForBackend(
  rawUrl: unknown,
  expected: { cloudName: string; publicId: string },
): string {
  if (typeof rawUrl !== "string") {
    throw new functions.https.HttpsError(
      "invalid-argument",
      "URL da imagem inválida para compensação.",
    );
  }
  const trimmed = rawUrl.trim();
  if (
    !trimmed ||
    trimmed.includes("..") ||
    /%2e/i.test(trimmed) ||
    /%2f/i.test(trimmed) ||
    trimmed.includes("\\")
  ) {
    throw new functions.https.HttpsError(
      "invalid-argument",
      "URL da imagem contém path traversal ou codificação ambígua.",
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new functions.https.HttpsError(
      "invalid-argument",
      "URL da imagem malformada.",
    );
  }

  const encodedCloud = encodeURIComponent(expected.cloudName.trim());
  const strictPathRe = new RegExp(
    `^/${escapeRegExp(encodedCloud)}/image/upload/(?:v\\d+/)?${escapeRegExp(expected.publicId)}\\.(?:png|jpg|jpeg|webp)$`,
    "i",
  );
  if (
    parsed.protocol !== "https:" ||
    parsed.hostname.toLowerCase() !== "res.cloudinary.com" ||
    parsed.username ||
    parsed.password ||
    !strictPathRe.test(parsed.pathname)
  ) {
    throw new functions.https.HttpsError(
      "permission-denied",
      "URL da imagem não corresponde ao host, cloudName ou ativo autorizado.",
    );
  }
  return trimmed;
}

type CloudinaryDestroyOutcome =
  | "deleted"
  | "not_found"
  | "timeout"
  | "http_error"
  | "ambiguous";

async function executeSignedCloudinaryDestroy(options: {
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
    if (!response.ok) {
      return { outcome: "http_error" };
    }
    let body: { result?: unknown };
    try {
      body = (await response.json()) as { result?: unknown };
    } catch {
      return { outcome: "ambiguous" };
    }
    const rawResult =
      typeof body?.result === "string" ? body.result.toLowerCase() : "";
    if (rawResult === "ok") {
      return { outcome: "deleted" };
    }
    if (rawResult === "not found") {
      return { outcome: "not_found" };
    }
    return { outcome: "ambiguous" };
  } catch (err) {
    const name = err instanceof Error ? err.name : "";
    const msg = err instanceof Error ? err.message.toLowerCase() : "";
    if (controller.signal.aborted || name === "AbortError" || msg.includes("timeout")) {
      return { outcome: "timeout" };
    }
    return { outcome: "http_error" };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Coordenação transacional pré-gravação no Firestore ("begin", "renew" e "commit"):
 * Impede vincular uma imagem caso limpeza já tenha sido iniciada/concluída, exige
 * token exclusivo e permite renovação controlada pelo proprietário do token.
 */
export async function handleConfirmBadgePersistenceRequest(options: {
  auth?: { uid?: string } | null;
  data: unknown;
  receiptStore?: UploadReceiptStore;
  now?: () => number;
  generateId?: () => string;
}): Promise<ConfirmBadgePersistenceResult> {
  const uid = options.auth?.uid?.trim();
  if (!uid) {
    throw new functions.https.HttpsError(
      "unauthenticated",
      "The function must be called while authenticated.",
    );
  }

  if (
    !options.data ||
    typeof options.data !== "object" ||
    Array.isArray(options.data)
  ) {
    throw new functions.https.HttpsError(
      "invalid-argument",
      "Parâmetros inválidos para confirmação de persistência.",
    );
  }

  const payload = options.data as Record<string, unknown>;
  for (const key of Object.keys(payload)) {
    if (!ALLOWED_CONFIRM_KEYS.has(key)) {
      throw new functions.https.HttpsError(
        "invalid-argument",
        `Parâmetro não permitido na confirmação: ${key}.`,
      );
    }
  }

  const publicId = validateStrictOwnedPublicIdForUid(uid, payload.publicId);
  const phase = payload.phase;
  if (phase !== "begin" && phase !== "renew" && phase !== "commit") {
    throw new functions.https.HttpsError(
      "invalid-argument",
      "Fase de confirmação inválida.",
    );
  }

  const receiptStore =
    options.receiptStore ?? createFirestoreUploadReceiptStore();
  const nowMs = (options.now ?? Date.now)();

  if (phase === "begin") {
    const persistenceToken = (options.generateId ?? randomUUID)();
    await receiptStore.beginPersistence({
      uid,
      publicId,
      nowMs,
      persistenceToken,
    });
    return {
      ok: true,
      publicId,
      persistenceToken,
      expiresAtMs: nowMs + CLOUDINARY_PERSISTING_LOCK_TTL_MS,
    };
  }

  const rawToken = payload.persistenceToken;
  if (typeof rawToken !== "string" || !rawToken.trim()) {
    throw new functions.https.HttpsError(
      "invalid-argument",
      "Token de persistência obrigatório e não vazio.",
    );
  }
  const persistenceToken = rawToken.trim();

  if (phase === "renew") {
    if (!receiptStore.renewPersistence) {
      throw new functions.https.HttpsError(
        "failed-precondition",
        "Renovação de lease indisponível.",
      );
    }
    const res = await receiptStore.renewPersistence({
      uid,
      publicId,
      nowMs,
      persistenceToken,
    });
    return {
      ok: true,
      publicId,
      persistenceToken,
      expiresAtMs: res.expiresAtMs,
    };
  }

  await receiptStore.commitPersistence({
    uid,
    publicId,
    nowMs,
    persistenceToken,
  });
  return { ok: true, publicId };
}

/**
 * Compensação cirúrgica com coordenação transacional anti-TOCTOU (_uploadReceipts + lease + rate limit):
 * 1. Rate limiter por usuário (fail-closed)
 * 2. Validação estrita do publicId (e imageUrl opcional) sem path traversal/codificações ambíguas
 * 3. Aquisição transacional do lock no recibo _uploadReceipts (recusa históricos, confirmados e escritas concorrentes)
 * 4. Varredura exaustiva fail-closed em careers, teams, clubData[].table, seasons/{s}/table e careerGroups
 * 5. Revalidação do lock no recibo imediatamente antes do POST /image/destroy na Cloudinary
 * 6. Finalização idempotente ("deleted" vs "not_found" com deleted:false, ou "cleanup_failed" recuperável)
 */
export async function handleCleanupFailedBadgeUploadRequest(options: {
  auth?: { uid?: string } | null;
  data: unknown;
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  rateLimiter?: DistributedRateLimiter;
  receiptStore?: UploadReceiptStore;
  isBadgeStillReferenced?: (uid: string, publicId: string) => Promise<boolean>;
  fetcher?: CloudinaryUpstreamFetcher;
  now?: () => number;
  generateId?: () => string;
}): Promise<CleanupFailedBadgeUploadResult> {
  const uid = options.auth?.uid?.trim();
  if (!uid) {
    throw new functions.https.HttpsError(
      "unauthenticated",
      "The function must be called while authenticated.",
    );
  }

  if (
    !options.data ||
    typeof options.data !== "object" ||
    Array.isArray(options.data)
  ) {
    throw new functions.https.HttpsError(
      "invalid-argument",
      "Parâmetros inválidos para limpeza de upload.",
    );
  }

  const payload = options.data as Record<string, unknown>;
  for (const key of Object.keys(payload)) {
    if (!ALLOWED_CLEANUP_KEYS.has(key)) {
      throw new functions.https.HttpsError(
        "invalid-argument",
        `Parâmetro não permitido na limpeza: ${key}.`,
      );
    }
  }

  const cloudName = options.cloudName.trim();
  const apiKey = options.apiKey.trim();
  const apiSecret = options.apiSecret.trim();
  if (!cloudName || !apiKey || !apiSecret) {
    throw new functions.https.HttpsError(
      "failed-precondition",
      "Configuração Cloudinary indisponível para compensação.",
    );
  }

  const publicId = validateStrictOwnedPublicIdForUid(uid, payload.publicId);
  const validatedImageUrl =
    payload.imageUrl !== undefined && payload.imageUrl !== null
      ? validateStrictCloudinaryImageUrlForBackend(payload.imageUrl, {
          cloudName,
          publicId,
        })
      : undefined;

  const persistenceToken =
    typeof payload.persistenceToken === "string"
      ? payload.persistenceToken.trim()
      : undefined;

  const now = options.now ?? Date.now;
  const nowMs = now();

  const cleanupLimiter =
    options.rateLimiter ??
    createFirestoreDistributedRateLimiter("cloudinaryCleanup", {
      maxConcurrent: CLOUDINARY_CLEANUP_RATE_LIMIT_MAX_CONCURRENT,
      maxPerWindow: CLOUDINARY_CLEANUP_RATE_LIMIT_MAX_PER_WINDOW,
    });

  let rateLeaseId = "";
  try {
    rateLeaseId = await cleanupLimiter.acquire(uid, nowMs);
  } catch (error) {
    if (error instanceof functions.https.HttpsError) {
      throw error;
    }
    throw new functions.https.HttpsError(
      "unavailable",
      "Controle de taxa de limpeza temporariamente indisponível.",
    );
  }

  try {
    const receiptStore =
      options.receiptStore ?? createFirestoreUploadReceiptStore();
    const cleanLeaseId = (options.generateId ?? randomUUID)();

    return await executeReceiptCleanupForPublicId({
      uid,
      publicId,
      cloudName,
      apiKey,
      apiSecret,
      cleanLeaseId,
      persistenceToken,
      imageUrl: validatedImageUrl,
      receiptStore,
      isBadgeStillReferenced: options.isBadgeStillReferenced,
      fetcher: options.fetcher,
      now,
    });
  } finally {
    if (rateLeaseId) {
      try {
        await cleanupLimiter.release(uid, rateLeaseId, now());
      } catch {
        // Expira automaticamente via CLOUDINARY_RATE_LIMIT_LOCK_TTL_MS
      }
    }
  }
}

async function executeReceiptCleanupForPublicId(options: {
  uid: string;
  publicId: string;
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  cleanLeaseId: string;
  persistenceToken?: string;
  imageUrl?: string;
  receiptStore: UploadReceiptStore;
  isBadgeStillReferenced?: (uid: string, publicId: string) => Promise<boolean>;
  fetcher?: CloudinaryUpstreamFetcher;
  now: () => number;
}): Promise<CleanupFailedBadgeUploadResult> {
  const {
    uid,
    publicId,
    cloudName,
    apiKey,
    apiSecret,
    cleanLeaseId,
    persistenceToken,
    imageUrl,
    receiptStore,
    now,
  } = options;
  const nowMs = now();

  const lockRes = await receiptStore.acquireCleanup({
    uid,
    publicId,
    nowMs,
    cleanLeaseId,
    persistenceToken,
    imageUrl,
  });

  if (lockRes.outcome === "already_cleaned") {
    return {
      deleted: false,
      status: "already_cleaned",
      publicId,
    };
  }

  const checkReferenced =
    options.isBadgeStillReferenced ?? defaultIsBadgeReferencedInCareers;
  let isReferenced = true;
  try {
    isReferenced = await checkReferenced(uid, publicId);
  } catch (err) {
    await receiptStore
      .finishCleanup({
        uid,
        publicId,
        cleanLeaseId,
        nowMs: now(),
        resultState: "cleanup_failed",
        lastRecoveryErrorCode: "firestore_unavailable",
        lastCompensationOutcome: "failed",
      })
      .catch(() => {});
    throw err;
  }

  if (isReferenced) {
    await receiptStore.markReferenced({
      uid,
      publicId,
      cleanLeaseId,
      nowMs: now(),
    });
    throw new functions.https.HttpsError(
      "failed-precondition",
      "A imagem está referenciada no Firestore e não pode ser excluída.",
    );
  }

  // Reconfirma lock imediatamente antes da chamada externa HTTP.
  const stillLocked = await receiptStore.confirmCleanupStillLocked({
    uid,
    publicId,
    cleanLeaseId,
  });
  if (!stillLocked) {
    throw new functions.https.HttpsError(
      "aborted",
      "Lock de limpeza foi invalidado antes da chamada externa.",
    );
  }

  const fetcher: CloudinaryUpstreamFetcher =
    options.fetcher ??
    ((url, init) =>
      fetch(url, init) as Promise<{
        ok: boolean;
        status: number;
        json: () => Promise<unknown>;
      }>);

  const destroyRes = await executeSignedCloudinaryDestroy({
    uid,
    publicId,
    cloudName,
    apiKey,
    apiSecret,
    nowMs: now(),
    fetcher,
  });

  if (destroyRes.outcome === "deleted") {
    await receiptStore.finishCleanup({
      uid,
      publicId,
      cleanLeaseId,
      nowMs: now(),
      resultState: "cleaned",
      lastRecoveryErrorCode: null,
      lastCompensationOutcome: "deleted",
    });
    return { deleted: true, status: "deleted", publicId };
  }

  if (destroyRes.outcome === "not_found") {
    await receiptStore.finishCleanup({
      uid,
      publicId,
      cleanLeaseId,
      nowMs: now(),
      resultState: "cleaned",
      lastRecoveryErrorCode: null,
      lastCompensationOutcome: "not_found",
    });
    return { deleted: false, status: "not_found", publicId };
  }

  await receiptStore
    .finishCleanup({
      uid,
      publicId,
      cleanLeaseId,
      nowMs: now(),
      resultState: "cleanup_failed",
      lastRecoveryErrorCode: destroyRes.outcome,
      lastCompensationOutcome:
        destroyRes.outcome === "timeout" || destroyRes.outcome === "ambiguous"
          ? "unknown"
          : "failed",
    })
    .catch(() => {});

  throw new functions.https.HttpsError(
    "unavailable",
    destroyRes.outcome === "timeout" || destroyRes.outcome === "ambiguous"
      ? "Resultado desconhecido ao compensar upload na Cloudinary; recuperação permanecerá pendente."
      : "Falha ao compensar upload órfão na Cloudinary; recuperação permanecerá pendente.",
    {
      compensationStatus:
        destroyRes.outcome === "timeout" || destroyRes.outcome === "ambiguous"
          ? "unknown"
          : "compensation_failed",
    },
  );
}

/**
 * Recuperação operacional durável de recibos órfãos / interrompidos:
 * - No modo "user" (callable): processa estritamente os recibos do auth.uid autenticado (sem aceitar publicId do cliente).
 * - No modo "scheduled" (cron backend): reconcilia lote limitado entre todos os usuários.
 * Nunca remove ativos confirmados ou referenciados no Firestore e respeita backoff + limite de tentativas.
 */
export async function handleReconcilePendingBadgeUploadsRequest(options: {
  mode: "user" | "scheduled";
  auth?: { uid?: string } | null;
  data?: unknown;
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  limit?: number;
  rateLimiter?: DistributedRateLimiter;
  receiptStore?: UploadReceiptStore;
  isBadgeStillReferenced?: (uid: string, publicId: string) => Promise<boolean>;
  fetcher?: CloudinaryUpstreamFetcher;
  now?: () => number;
  generateId?: () => string;
}): Promise<ReconcilePendingBadgeUploadsResult> {
  let scopedUid: string | undefined;
  if (options.mode === "user") {
    const uid = options.auth?.uid?.trim();
    if (!uid) {
      throw new functions.https.HttpsError(
        "unauthenticated",
        "The function must be called while authenticated.",
      );
    }
    if (
      options.data !== undefined &&
      options.data !== null &&
      (typeof options.data !== "object" ||
        Array.isArray(options.data) ||
        Object.keys(options.data as Record<string, unknown>).length > 0)
    ) {
      throw new functions.https.HttpsError(
        "invalid-argument",
        "Parâmetros arbitrários não são permitidos na reconciliação de recibos.",
      );
    }
    scopedUid = uid;
  }

  const cloudName = options.cloudName.trim();
  const apiKey = options.apiKey.trim();
  const apiSecret = options.apiSecret.trim();
  if (!cloudName || !apiKey || !apiSecret) {
    throw new functions.https.HttpsError(
      "failed-precondition",
      "Configuração Cloudinary indisponível para reconciliação.",
    );
  }

  const now = options.now ?? Date.now;
  const nowMs = now();
  const receiptStore =
    options.receiptStore ?? createFirestoreUploadReceiptStore();
  if (!receiptStore.listRecoverableReceipts) {
    throw new functions.https.HttpsError(
      "failed-precondition",
      "Listagem de recibos recuperáveis indisponível.",
    );
  }

  let rateLeaseId = "";
  const cleanupLimiter =
    options.mode === "user"
      ? (options.rateLimiter ??
        createFirestoreDistributedRateLimiter("cloudinaryCleanup", {
          maxConcurrent: CLOUDINARY_CLEANUP_RATE_LIMIT_MAX_CONCURRENT,
          maxPerWindow: CLOUDINARY_CLEANUP_RATE_LIMIT_MAX_PER_WINDOW,
        }))
      : undefined;

  if (cleanupLimiter && scopedUid) {
    try {
      rateLeaseId = await cleanupLimiter.acquire(scopedUid, nowMs);
    } catch (error) {
      if (error instanceof functions.https.HttpsError) {
        throw error;
      }
      throw new functions.https.HttpsError(
        "unavailable",
        "Controle de taxa de reconciliação temporariamente indisponível.",
      );
    }
  }

  const summary: ReconcilePendingBadgeUploadsResult = {
    scanned: 0,
    cleaned: 0,
    notFound: 0,
    referencedPromoted: 0,
    failed: 0,
    deferred: 0,
  };

  try {
    const candidates = await receiptStore.listRecoverableReceipts({
      ...(scopedUid ? { uid: scopedUid } : {}),
      nowMs,
      limit: options.limit ?? CLOUDINARY_RECOVERY_BATCH_LIMIT,
    });
    summary.scanned = candidates.length;

    for (const candidate of candidates) {
      if (scopedUid && candidate.uid !== scopedUid) {
        summary.deferred += 1;
        continue;
      }
      let safePublicId: string;
      try {
        safePublicId = validateStrictOwnedPublicIdForUid(
          candidate.uid,
          candidate.publicId,
        );
      } catch {
        summary.deferred += 1;
        continue;
      }

      const cleanLeaseId = (options.generateId ?? randomUUID)();
      try {
        const res = await executeReceiptCleanupForPublicId({
          uid: candidate.uid,
          publicId: safePublicId,
          cloudName,
          apiKey,
          apiSecret,
          cleanLeaseId,
          receiptStore,
          isBadgeStillReferenced: options.isBadgeStillReferenced,
          fetcher: options.fetcher,
          now,
        });
        if (res.status === "deleted") {
          summary.cleaned += 1;
        } else if (res.status === "not_found" || res.status === "already_cleaned") {
          summary.notFound += 1;
        }
      } catch (err) {
        const code =
          typeof err === "object" &&
          err !== null &&
          "code" in err &&
          typeof (err as { code?: unknown }).code === "string"
            ? (err as { code: string }).code
            : "";
        if (code === "failed-precondition") {
          summary.referencedPromoted += 1;
        } else if (code === "aborted") {
          summary.deferred += 1;
        } else {
          summary.failed += 1;
        }
      }
    }

    return summary;
  } finally {
    if (cleanupLimiter && scopedUid && rateLeaseId) {
      try {
        await cleanupLimiter.release(scopedUid, rateLeaseId, now());
      } catch {
        // Expira automaticamente via CLOUDINARY_RATE_LIMIT_LOCK_TTL_MS
      }
    }
  }
}

/**
 * Reativação controlada e limitada de recibos que atingiram dead-letter ("cleanup_exhausted"):
 * - Nunca executada automaticamente em loop pela função agendada.
 * - Exige cooldown mínimo (CLOUDINARY_REACTIVATION_COOLDOWN_MS = 30min) e teto de reativações (CLOUDINARY_MAX_RECOVERY_REACTIVATIONS = 2).
 * - Preserva estado "confirmed"/"cleaned" e rate-limita chamadas por usuário em modo "user".
 */
export async function handleReactivateExhaustedBadgeReceiptsRequest(options: {
  mode: "user" | "operator";
  auth?: { uid?: string } | null;
  data?: unknown;
  limit?: number;
  cooldownMs?: number;
  maxReactivations?: number;
  rateLimiter?: DistributedRateLimiter;
  receiptStore?: UploadReceiptStore;
  now?: () => number;
}): Promise<ReactivateExhaustedBadgeReceiptsResult> {
  let scopedUid: string | undefined;
  if (options.mode === "user") {
    const uid = options.auth?.uid?.trim();
    if (!uid) {
      throw new functions.https.HttpsError(
        "unauthenticated",
        "The function must be called while authenticated.",
      );
    }
    if (
      options.data !== undefined &&
      options.data !== null &&
      (typeof options.data !== "object" ||
        Array.isArray(options.data) ||
        Object.keys(options.data as Record<string, unknown>).length > 0)
    ) {
      throw new functions.https.HttpsError(
        "invalid-argument",
        "Parâmetros arbitrários não são permitidos na reativação de recibos.",
      );
    }
    scopedUid = uid;
  }

  const now = options.now ?? Date.now;
  const nowMs = now();
  const receiptStore =
    options.receiptStore ?? createFirestoreUploadReceiptStore();
  if (!receiptStore.reactivateExhaustedReceipts) {
    throw new functions.https.HttpsError(
      "failed-precondition",
      "Reativação de recibos esgotados indisponível.",
    );
  }

  let rateLeaseId = "";
  const cleanupLimiter =
    options.mode === "user"
      ? (options.rateLimiter ??
        createFirestoreDistributedRateLimiter("cloudinaryCleanup", {
          maxConcurrent: CLOUDINARY_CLEANUP_RATE_LIMIT_MAX_CONCURRENT,
          maxPerWindow: CLOUDINARY_CLEANUP_RATE_LIMIT_MAX_PER_WINDOW,
        }))
      : undefined;

  if (cleanupLimiter && scopedUid) {
    try {
      rateLeaseId = await cleanupLimiter.acquire(scopedUid, nowMs);
    } catch (error) {
      if (error instanceof functions.https.HttpsError) {
        throw error;
      }
      throw new functions.https.HttpsError(
        "unavailable",
        "Controle de taxa de reativação temporariamente indisponível.",
      );
    }
  }

  try {
    return await receiptStore.reactivateExhaustedReceipts({
      ...(scopedUid ? { uid: scopedUid } : {}),
      nowMs,
      limit: options.limit ?? CLOUDINARY_RECOVERY_BATCH_LIMIT,
      cooldownMs: options.cooldownMs ?? CLOUDINARY_REACTIVATION_COOLDOWN_MS,
      maxReactivations:
        options.maxReactivations ?? CLOUDINARY_MAX_RECOVERY_REACTIVATIONS,
    });
  } finally {
    if (cleanupLimiter && scopedUid && rateLeaseId) {
      try {
        await cleanupLimiter.release(scopedUid, rateLeaseId, now());
      } catch {
        // Expira automaticamente via CLOUDINARY_RATE_LIMIT_LOCK_TTL_MS
      }
    }
  }
}
