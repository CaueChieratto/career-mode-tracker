import { DEFAULT_MAX_IMAGE_SIZE_BYTES } from "./authAndMediaValidators";

export const IMAGE_TRANSPORT_MAX_BYTES = 4 * 1024 * 1024; // 4 MiB (< 4.5 MB Vercel Hobby limit)
export const IMAGE_TRANSPORT_TARGET_BYTES = Math.floor(3.5 * 1024 * 1024); // 3.5 MiB target

export interface NormalizedImageTransportResult {
  blob: Blob;
  mimeType: string;
  extension: string;
  wasNormalized: boolean;
}

function extensionFromMime(mimeType: string, fallbackName?: string): string {
  const lower = mimeType.toLowerCase();
  if (lower === "image/png") return "png";
  if (lower === "image/jpeg") return "jpg";
  if (lower === "image/webp") return "webp";
  if (fallbackName) {
    const dotIdx = fallbackName.lastIndexOf(".");
    if (dotIdx > 0 && dotIdx < fallbackName.length - 1) {
      return fallbackName.slice(dotIdx + 1).toLowerCase();
    }
  }
  return "png";
}

async function encodeCanvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality?: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob(
        (blob) => {
          resolve(blob && blob.size > 0 ? blob : null);
        },
        mimeType,
        quality,
      );
    } catch {
      resolve(null);
    }
  });
}

async function loadImageSource(file: File): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => {
          if (typeof bitmap.close === "function") {
            bitmap.close();
          }
        },
      };
    } catch {
      // Fallback para HTMLImageElement abaixo
    }
  }

  if (
    typeof Image === "undefined" ||
    typeof URL === "undefined" ||
    typeof URL.createObjectURL !== "function"
  ) {
    throw new Error(
      "Ambiente sem suporte para normalização de imagem acima de 3,5 MB.",
    );
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () =>
        reject(new Error("Não foi possível decodificar a imagem selecionada."));
      el.src = objectUrl;
    });
    return {
      source: img,
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

export interface TransportNormalizerDeps {
  reencodeToFit?: (
    file: File,
    targetBytes: number,
  ) => Promise<{ blob: Blob; mimeType: string } | null>;
}

/**
 * Mantém o arquivo original intacto até 3,5 MiB (zero perda de qualidade).
 * Apenas para imagens válidas entre 3,5 MiB e 5 MiB, aplica normalização progressiva
 * no navegador para que o multipart enviado fique abaixo do limite de 4,5 MB do Vercel Hobby.
 */
export async function normalizeBadgeImageForTransport(
  file: File,
  deps: TransportNormalizerDeps = {},
): Promise<NormalizedImageTransportResult> {
  if (file.size <= 0 || file.size > DEFAULT_MAX_IMAGE_SIZE_BYTES) {
    throw new Error("A imagem selecionada deve ter entre 1 byte e 5 MB.");
  }

  if (file.size <= IMAGE_TRANSPORT_TARGET_BYTES) {
    const mimeType = file.type || "image/png";
    return {
      blob: file,
      mimeType,
      extension: extensionFromMime(mimeType, file.name),
      wasNormalized: false,
    };
  }

  if (deps.reencodeToFit) {
    const custom = await deps.reencodeToFit(file, IMAGE_TRANSPORT_TARGET_BYTES);
    if (custom && custom.blob.size > 0 && custom.blob.size <= IMAGE_TRANSPORT_MAX_BYTES) {
      return {
        blob: custom.blob,
        mimeType: custom.mimeType,
        extension: extensionFromMime(custom.mimeType, file.name),
        wasNormalized: true,
      };
    }
    throw new Error(
      "Não foi possível reduzir a imagem abaixo de 4 MB sem comprometer a qualidade mínima.",
    );
  }

  if (typeof document === "undefined") {
    throw new Error(
      "Normalização de imagens entre 3,5 MB e 5 MB requer ambiente de navegador.",
    );
  }

  const loaded = await loadImageSource(file);
  try {
    const origWidth = loaded.width;
    const origHeight = loaded.height;
    if (!origWidth || !origHeight) {
      throw new Error("Dimensões de imagem inválidas para normalização.");
    }

    const maxEdgeOriginal = Math.max(origWidth, origHeight);
    const dimensionCaps = Array.from(
      new Set([
        maxEdgeOriginal,
        Math.min(maxEdgeOriginal, 2048),
        Math.min(maxEdgeOriginal, 1536),
        Math.min(maxEdgeOriginal, 1024),
      ]),
    ).sort((a, b) => b - a);

    const isJpeg = file.type.toLowerCase() === "image/jpeg";
    const candidates: Array<{ mime: string; qualities: number[] }> = isJpeg
      ? [
          { mime: "image/jpeg", qualities: [0.94, 0.88, 0.82] },
          { mime: "image/webp", qualities: [0.92, 0.86, 0.8] },
        ]
      : [
          { mime: "image/webp", qualities: [0.95, 0.9, 0.84, 0.78] },
        ];

    for (const maxEdge of dimensionCaps) {
      const scale =
        maxEdgeOriginal > maxEdge ? maxEdge / maxEdgeOriginal : 1;
      const targetW = Math.max(1, Math.round(origWidth * scale));
      const targetH = Math.max(1, Math.round(origHeight * scale));

      const canvas = document.createElement("canvas");
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        throw new Error("Contexto Canvas 2D indisponível para normalização.");
      }
      ctx.drawImage(loaded.source, 0, 0, targetW, targetH);

      for (const candidate of candidates) {
        for (const q of candidate.qualities) {
          const blob = await encodeCanvasToBlob(canvas, candidate.mime, q);
          if (blob && blob.size <= IMAGE_TRANSPORT_TARGET_BYTES) {
            return {
              blob,
              mimeType: candidate.mime,
              extension: extensionFromMime(candidate.mime),
              wasNormalized: true,
            };
          }
        }
      }
    }

    throw new Error(
      "Não foi possível reduzir a imagem abaixo de 4 MB preservando qualidade adequada. Selecione um arquivo menor ou em WEBP/JPG.",
    );
  } finally {
    loaded.cleanup();
  }
}
