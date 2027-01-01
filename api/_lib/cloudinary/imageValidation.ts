import sharp from "sharp";
import { ApiError } from "../errors.js";
import {
  CLOUDINARY_MAX_IMAGE_HEIGHT,
  CLOUDINARY_MAX_IMAGE_PIXELS,
  CLOUDINARY_MAX_IMAGE_WIDTH,
  CLOUDINARY_VERCEL_MAX_TRANSPORT_BYTES,
  type CloudinaryUploadPurpose,
  type DetectedImageFormat,
} from "./constants.js";

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function sanitizeUidSegment(uid: string): string {
  const safe = uid.replace(/[^a-zA-Z0-9_-]/g, "_");
  return safe.slice(0, 128) || "user";
}

export function extractReceiptIdFromPublicId(publicId: string): string {
  const idx = publicId.lastIndexOf("/");
  return idx >= 0 ? publicId.slice(idx + 1) : publicId;
}

export function getFolderForPurpose(
  uid: string,
  purpose: CloudinaryUploadPurpose,
): string {
  const safeUid = sanitizeUidSegment(uid);
  if (purpose === "careerBadge") return `cmt/users/${safeUid}/careers`;
  if (purpose === "teamBadge") return `cmt/users/${safeUid}/teams`;
  if (purpose === "editTeamsBadge") return `cmt/users/${safeUid}/edit-teams`;
  return `cmt/users/${safeUid}/badges`;
}

export function validateStrictOwnedPublicIdForUid(
  uid: string,
  rawPublicId: unknown,
): string {
  if (typeof rawPublicId !== "string") {
    throw new ApiError("permission-denied", "Identificador de imagem inválido.");
  }
  const publicId = rawPublicId.trim();
  if (
    !publicId ||
    publicId.includes("..") ||
    publicId.includes("%") ||
    publicId.includes("\\")
  ) {
    throw new ApiError(
      "permission-denied",
      "Identificador de imagem contém sequência ou codificação não permitida.",
    );
  }
  const safeUid = sanitizeUidSegment(uid);
  const ownedNewBadgePattern = new RegExp(
    `^cmt/users/${escapeRegExp(safeUid)}/(?:badges|careers|teams|edit-teams)/badge_[a-zA-Z0-9_-]{4,128}$`,
  );
  if (!ownedNewBadgePattern.test(publicId)) {
    throw new ApiError(
      "permission-denied",
      "Identificador de imagem não pertence ao usuário ou não é elegível para compensação.",
    );
  }
  return publicId;
}

export function validateStrictCloudinaryImageUrlForBackend(
  rawUrl: unknown,
  expected: { cloudName: string; publicId: string },
): string {
  if (typeof rawUrl !== "string") {
    throw new ApiError("invalid-argument", "URL da imagem inválida para compensação.");
  }
  const trimmed = rawUrl.trim();
  if (
    !trimmed ||
    trimmed.includes("..") ||
    /%2e/i.test(trimmed) ||
    /%2f/i.test(trimmed) ||
    trimmed.includes("\\")
  ) {
    throw new ApiError(
      "invalid-argument",
      "URL da imagem contém path traversal ou codificação ambígua.",
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ApiError("invalid-argument", "URL da imagem malformada.");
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
    throw new ApiError(
      "permission-denied",
      "URL da imagem não corresponde ao host, cloudName ou ativo autorizado.",
    );
  }
  return trimmed;
}

function hasHeaderExecutableOrScript(buffer: Buffer): boolean {
  if (buffer.length >= 2 && buffer[0] === 0x4d && buffer[1] === 0x5a) return true;
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x7f &&
    buffer[1] === 0x45 &&
    buffer[2] === 0x4c &&
    buffer[3] === 0x46
  ) {
    return true;
  }
  if (buffer.length >= 2 && buffer[0] === 0x23 && buffer[1] === 0x21) return true;
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04
  ) {
    return true;
  }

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

    if (nextPos > buffer.length) return false;
    if (chunkIndex === 0 && (type !== "IHDR" || length !== 13)) return false;
    if (type === "acTL") return false;
    if (type === "tEXt" || type === "iTXt" || type === "zTXt" || type === "eXIf") {
      if (hasDangerousScriptInMetadataSegment(buffer.subarray(dataStart, dataStart + length))) {
        return false;
      }
    }
    if (type === "IDAT") seenIdat = true;
    if (type === "IEND") {
      if (length !== 0 || !seenIdat) return false;
      seenIend = true;
      pos = nextPos;
      break;
    }

    pos = nextPos;
    chunkIndex += 1;
  }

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
    if (buffer[pos] !== 0xff) return false;
    while (pos < buffer.length && buffer[pos] === 0xff) pos += 1;
    if (pos >= buffer.length) return false;

    const marker = buffer[pos];
    pos += 1;

    if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      return false;
    }

    if (marker === 0xd9) {
      seenEoi = true;
      break;
    }

    if (pos + 2 > buffer.length) return false;
    const segLen = buffer.readUInt16BE(pos);
    if (segLen < 2 || pos + segLen > buffer.length) return false;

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
      if (hasDangerousScriptInMetadataSegment(segData)) return false;
    }

    pos += segLen;

    if (marker === 0xda) {
      if (!seenSof) return false;
      seenSos = true;
      let foundNextMarker = false;
      while (pos < buffer.length) {
        if (buffer[pos] !== 0xff) {
          pos += 1;
          continue;
        }
        const markerStart = pos;
        let scanPos = pos + 1;
        while (scanPos < buffer.length && buffer[scanPos] === 0xff) scanPos += 1;
        if (scanPos >= buffer.length) return false;
        const nextByte = buffer[scanPos];
        if (nextByte === 0x00 || (nextByte >= 0xd0 && nextByte <= 0xd7)) {
          pos = scanPos + 1;
          continue;
        }
        pos = markerStart;
        foundNextMarker = true;
        break;
      }
      if (!foundNextMarker) return false;
    }
  }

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
  if (riffSize < 12 || 8 + riffSize !== buffer.length) return false;

  let pos = 12;
  let seenImageBitstream = false;

  while (pos < buffer.length) {
    if (pos + 8 > buffer.length) return false;
    const fourCc = buffer.subarray(pos, pos + 4).toString("ascii");
    const chunkSize = buffer.readUInt32LE(pos + 4);
    const paddedSize = chunkSize + (chunkSize % 2);
    const dataStart = pos + 8;
    const nextPos = dataStart + paddedSize;

    if (nextPos > buffer.length) return false;
    if (fourCc === "ANIM" || fourCc === "ANMF") return false;
    if (fourCc === "VP8X") {
      if (chunkSize < 10) return false;
      if ((buffer[dataStart] & 0x02) !== 0) return false;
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

export async function validateAndNormalizeImageBuffer(
  buffer: Buffer,
  maxBytes = CLOUDINARY_VERCEL_MAX_TRANSPORT_BYTES,
): Promise<{
  buffer: Buffer;
  detectedFormat: DetectedImageFormat;
  width: number;
  height: number;
}> {
  if (!Buffer.isBuffer(buffer) || buffer.length <= 0 || buffer.length > maxBytes) {
    throw new ApiError(
      "invalid-argument",
      "O arquivo de imagem enviado excede o limite de transporte seguro ou está vazio.",
    );
  }

  if (hasHeaderExecutableOrScript(buffer)) {
    throw new ApiError(
      "invalid-argument",
      "Conteúdo de imagem inválido ou não permitido. Envie apenas PNG, JPG ou WEBP válidos.",
    );
  }

  try {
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
    if (normalizedBuffer.length > maxBytes && detectedFormat !== "png") {
      normalizedBuffer = await encodePass("compact");
    }
    if (normalizedBuffer.length > maxBytes && detectedFormat !== "png") {
      normalizedBuffer = await encodePass("minimal");
    }

    if (normalizedBuffer.length <= 0 || normalizedBuffer.length > maxBytes) {
      throw new ApiError(
        "invalid-argument",
        detectedFormat === "png"
          ? "A imagem PNG normalizada excede o limite de transporte seguro sem quantização. Envie uma imagem menor ou em WEBP/JPG."
          : "A imagem normalizada excede o limite máximo permitido.",
      );
    }

    return {
      buffer: normalizedBuffer,
      detectedFormat,
      width: metadata.width,
      height: metadata.height,
    };
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }
    throw new ApiError(
      "invalid-argument",
      "Conteúdo de imagem inválido, corrompido ou fora dos limites permitidos.",
    );
  }
}

export function decodeAndValidateImageBase64(
  rawBase64: unknown,
  maxBytes = CLOUDINARY_VERCEL_MAX_TRANSPORT_BYTES,
): Buffer {
  if (typeof rawBase64 !== "string" || rawBase64.length === 0) {
    throw new ApiError(
      "invalid-argument",
      "Conteúdo da imagem ausente ou inválido.",
    );
  }
  const maxBase64Chars = Math.ceil(maxBytes / 3) * 4;
  if (rawBase64.length > maxBase64Chars) {
    throw new ApiError(
      "payload-too-large",
      "O arquivo de imagem excede o limite de transporte seguro.",
    );
  }
  if (/\s/.test(rawBase64)) {
    throw new ApiError(
      "invalid-argument",
      "Codificação da imagem contém espaços em branco inválidos.",
    );
  }
  if (rawBase64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(rawBase64)) {
    throw new ApiError(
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
  if (exactDecodedBytes <= 0 || exactDecodedBytes > maxBytes) {
    throw new ApiError(
      exactDecodedBytes <= 0 ? "invalid-argument" : "payload-too-large",
      exactDecodedBytes <= 0
        ? "O arquivo de imagem está vazio."
        : "O arquivo de imagem excede o limite de transporte seguro.",
    );
  }

  const buffer = Buffer.from(rawBase64, "base64");
  if (buffer.length <= 0 || buffer.length > maxBytes) {
    throw new ApiError(
      "invalid-argument",
      "O arquivo de imagem está fora dos limites permitidos.",
    );
  }
  return buffer;
}
