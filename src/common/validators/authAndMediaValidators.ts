import { hasControlChars } from "./textValidators";
import { ValidationResult, failValidation, okValidation } from "./types";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export const DEFAULT_ALLOWED_IMAGE_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
] as const;

export const DEFAULT_MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

export interface EmailValidationOptions {
  required?: boolean;
}

/**
 * Valida endereço de e-mail para autenticação.
 */
export const validateEmail = (
  value: string | undefined | null,
  options: EmailValidationOptions = {},
): ValidationResult => {
  const { required = true } = options;
  const raw = value ?? "";
  if (hasControlChars(raw)) {
    return failValidation("O e-mail contém caracteres inválidos.");
  }

  const trimmed = raw.trim();
  if (!trimmed) {
    return required
      ? failValidation("Por favor, informe o e-mail.")
      : okValidation();
  }

  if (!EMAIL_RE.test(trimmed)) {
    return failValidation("O e-mail fornecido não é válido.");
  }

  return okValidation();
};

export interface PasswordValidationOptions {
  required?: boolean;
  minLength?: number;
}

/**
 * Valida senha de autenticação (presença e comprimento mínimo configurável).
 */
export const validatePassword = (
  value: string | undefined | null,
  options: PasswordValidationOptions = {},
): ValidationResult => {
  const { required = true, minLength = 1 } = options;
  const raw = value ?? "";

  if (hasControlChars(raw)) {
    return failValidation("A senha contém caracteres inválidos.");
  }

  if (!raw) {
    return required
      ? failValidation("Por favor, informe a senha.")
      : okValidation();
  }

  if (raw.length < minLength) {
    return failValidation(
      `A senha precisa ter pelo menos ${minLength} caracteres.`,
    );
  }

  return okValidation();
};

/**
 * Valida cor hexadecimal no formato #RRGGBB.
 */
export const validateHexColor = (
  value: string | undefined | null,
  label: string = "Cor",
  required: boolean = true,
): ValidationResult => {
  const trimmed = (value ?? "").trim();
  if (!trimmed) {
    return required
      ? failValidation(`${label} é obrigatória.`)
      : okValidation();
  }

  if (!HEX_COLOR_RE.test(trimmed)) {
    return failValidation(`${label} deve estar no formato hexadecimal #RRGGBB.`);
  }

  return okValidation();
};

export interface ImageFileValidationOptions {
  required?: boolean;
  maxSizeBytes?: number;
  allowedMimeTypes?: readonly string[];
}

const EXTENSION_TO_MIME: Record<string, readonly string[]> = {
  png: ["image/png"],
  jpg: ["image/jpeg"],
  jpeg: ["image/jpeg"],
  webp: ["image/webp"],
};

function getFileExtension(filename: string | undefined): string | null {
  if (!filename) return null;
  const trimmed = filename.trim();
  const dotIdx = trimmed.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === trimmed.length - 1) return null;
  return trimmed.slice(dotIdx + 1).toLowerCase();
}

function hasMagicBytes(bytes: Uint8Array, mimeType: string): boolean {
  if (mimeType === "image/png") {
    return (
      bytes.length >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    );
  }
  if (mimeType === "image/jpeg") {
    return (
      bytes.length >= 3 &&
      bytes[0] === 0xff &&
      bytes[1] === 0xd8 &&
      bytes[2] === 0xff
    );
  }
  if (mimeType === "image/webp") {
    return (
      bytes.length >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    );
  }
  return false;
}

/**
 * Valida arquivo de imagem (MIME type permitido, coerência de extensão e tamanho máximo).
 */
export const validateImageFile = (
  file: File | null | undefined,
  options: ImageFileValidationOptions = {},
): ValidationResult => {
  const {
    required = false,
    maxSizeBytes = DEFAULT_MAX_IMAGE_SIZE_BYTES,
    allowedMimeTypes = DEFAULT_ALLOWED_IMAGE_MIME_TYPES,
  } = options;

  if (!file) {
    return required
      ? failValidation("Selecione uma imagem válida.")
      : okValidation();
  }

  if (!allowedMimeTypes.includes(file.type)) {
    return failValidation("Formato inválido. Use PNG, JPG ou WEBP.");
  }

  const ext = getFileExtension(file.name);
  if (ext !== null) {
    const allowedForExt = EXTENSION_TO_MIME[ext];
    if (!allowedForExt || !allowedForExt.includes(file.type)) {
      return failValidation(
        "A extensão do arquivo não corresponde ao formato da imagem.",
      );
    }
  }

  if (!Number.isFinite(file.size) || file.size <= 0) {
    return failValidation("O arquivo de imagem está vazio.");
  }

  if (file.size > maxSizeBytes) {
    const maxMb = (maxSizeBytes / (1024 * 1024)).toFixed(0);
    return failValidation(`A imagem deve ter no máximo ${maxMb} MB.`);
  }

  return okValidation();
};

async function readBlobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === "function") {
    const buffer = await blob.arrayBuffer();
    return new Uint8Array(buffer);
  }
  if (typeof FileReader !== "undefined") {
    const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (reader.result instanceof ArrayBuffer) {
          resolve(reader.result);
        } else {
          reject(new Error("Buffer inválido"));
        }
      };
      reader.onerror = () => reject(reader.error || new Error("Erro de leitura"));
      reader.readAsArrayBuffer(blob);
    });
    return new Uint8Array(buffer);
  }
  const buffer = await new Response(blob).arrayBuffer();
  return new Uint8Array(buffer);
}

/**
 * Valida o conteúdo binário (magic bytes) de um arquivo de imagem antes do upload.
 */
export const validateImageFileContent = async (
  file: File | null | undefined,
  options: ImageFileValidationOptions = {},
): Promise<ValidationResult> => {
  const syncResult = validateImageFile(file, { ...options, required: true });
  if (!syncResult.valid || !file) {
    return syncResult;
  }

  try {
    const slice = typeof file.slice === "function" ? file.slice(0, 12) : file;
    const bytes = await readBlobBytes(slice);

    if (!hasMagicBytes(bytes, file.type)) {
      return failValidation(
        "O conteúdo do arquivo não corresponde a uma imagem PNG, JPG ou WEBP válida.",
      );
    }

    return okValidation();
  } catch {
    return failValidation("Não foi possível ler o arquivo de imagem.");
  }
};

export type BadgeUploadPurpose =
  | "clubBadge"
  | "careerBadge"
  | "teamBadge"
  | "editTeamsBadge";

export interface BadgePersistenceUrlOptions {
  uid?: string | null;
  isNewUpload?: boolean;
  expectedCloudName?: string;
  allowedPurposes?: readonly BadgeUploadPurpose[];
}

const OWNED_CLOUDINARY_BADGE_PATH_RE =
  /^\/([^/]+)\/image\/upload\/(?:v\d+\/)?cmt\/users\/([a-zA-Z0-9_-]+)\/(badges|careers|teams|edit-teams)\/badge_[a-zA-Z0-9_-]+\.(png|jpg|jpeg|webp)$/i;

const PURPOSE_BY_FOLDER: Record<string, BadgeUploadPurpose> = {
  badges: "clubBadge",
  careers: "careerBadge",
  teams: "teamBadge",
  "edit-teams": "editTeamsBadge",
};

const TRUSTED_HISTORICAL_BADGE_HOSTS = new Set([
  "res.cloudinary.com",
  "crests.football-data.org",
  "www.thesportsdb.com",
  "r2.thesportsdb.com",
]);

function sanitizeUidSegmentForUrl(uid: string): string {
  const safe = uid.replace(/[^a-zA-Z0-9_-]/g, "_");
  return safe.slice(0, 128) || "user";
}

function resolveConfiguredCloudName(explicitCloudName?: string): string {
  if (explicitCloudName !== undefined) {
    return explicitCloudName.trim();
  }
  try {
    const envName = (
      import.meta as { env?: Record<string, string | undefined> }
    )?.env?.VITE_CLOUDINARY_CLOUD_NAME;
    return typeof envName === "string" ? envName.trim() : "";
  } catch {
    return "";
  }
}

/**
 * Valida URLs de escudo persistidas no Firestore:
 * - Sempre rejeita esquemas perigosos (javascript:, data:, vbscript:, http:, controle, //).
 * - Para novos uploads, exige origem Cloudinary HTTPS, cloudName esperado (quando configurado),
 *   pasta/finalidade compatível e ID gerado pelo backend para o UID autenticado.
 * - Para isNewUpload = false, exige HTTPS em domínio confiável ou caminho relativo seguro sem traversal.
 */
export const validateBadgePersistenceUrl = (
  value: unknown,
  options: BadgePersistenceUrlOptions = {},
): ValidationResult => {
  const {
    uid,
    isNewUpload = false,
    expectedCloudName,
    allowedPurposes,
  } = options;
  if (typeof value !== "string") {
    return failValidation("URL de escudo inválida.");
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return isNewUpload
      ? failValidation("URL do novo escudo é obrigatória.")
      : okValidation();
  }

  if (hasControlChars(trimmed) || trimmed.startsWith("//")) {
    return failValidation("URL do escudo contém formato ou caracteres inválidos.");
  }

  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(trimmed);
  if (!schemeMatch) {
    const firstSegment = trimmed.split(/[/?#]/)[0] || "";
    if (firstSegment.includes(":") || /(?:^|\/)\.\.(?:\/|$)/.test(trimmed)) {
      return failValidation("URL do escudo contém esquema ou caminho inválido.");
    }
    return isNewUpload
      ? failValidation("Novo envio deve utilizar URL segura validada pelo backend.")
      : okValidation();
  }

  const scheme = schemeMatch[1].toLowerCase();
  if (scheme !== "https") {
    return failValidation(
      "Protocolo de URL de escudo não permitido. Apenas HTTPS confiável é aceito.",
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return failValidation("URL de escudo malformada.");
  }

  if (parsed.username || parsed.password) {
    return failValidation("URL de escudo não pode conter credenciais.");
  }

  const host = parsed.hostname.toLowerCase();
  const ownedMatch =
    host === "res.cloudinary.com"
      ? OWNED_CLOUDINARY_BADGE_PATH_RE.exec(parsed.pathname)
      : null;

  if (isNewUpload) {
    const normalizedUid = uid?.trim();
    if (!normalizedUid) {
      return failValidation("Usuário autenticado obrigatório para validar novo envio.");
    }
    if (host !== "res.cloudinary.com" || !ownedMatch) {
      return failValidation(
        "URL do escudo não corresponde a um envio validado pelo backend.",
      );
    }
    const configuredCloud = resolveConfiguredCloudName(expectedCloudName);
    if (configuredCloud && decodeURIComponent(ownedMatch[1]) !== configuredCloud) {
      return failValidation(
        "URL do escudo não pertence à conta Cloudinary configurada para este ambiente.",
      );
    }
    if (ownedMatch[2] !== sanitizeUidSegmentForUrl(normalizedUid)) {
      return failValidation(
        "URL do escudo pertence a outro usuário e não pode ser persistida.",
      );
    }
    if (allowedPurposes && allowedPurposes.length > 0) {
      const matchedPurpose = PURPOSE_BY_FOLDER[ownedMatch[3].toLowerCase()];
      if (!matchedPurpose || !allowedPurposes.includes(matchedPurpose)) {
        return failValidation(
          "URL do escudo não corresponde à finalidade autorizada para este fluxo.",
        );
      }
    }
  } else {
    if (!TRUSTED_HISTORICAL_BADGE_HOSTS.has(host)) {
      return failValidation(
        "Domínio da URL de escudo não é reconhecido como fonte confiável.",
      );
    }
    if (ownedMatch && uid?.trim()) {
      if (ownedMatch[2] !== sanitizeUidSegmentForUrl(uid.trim())) {
        return failValidation(
          "URL de escudo de outro usuário não pode ser vinculada diretamente.",
        );
      }
    }
  }

  return okValidation();
};

export const assertValidBadgePersistenceUrl = (
  value: unknown,
  options: BadgePersistenceUrlOptions = {},
): string => {
  const res = validateBadgePersistenceUrl(value, options);
  if (!res.valid) {
    throw new Error(res.error || "URL de escudo inválida.");
  }
  return typeof value === "string" ? value.trim() : "";
};

