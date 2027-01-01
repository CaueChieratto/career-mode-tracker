// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { CloudinaryService } from "../common/services/CloudinaryService";
import { invokeVercelApi } from "../common/services/VercelApiClient";

vi.mock("../common/services/VercelApiClient", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../common/services/VercelApiClient")>();
  return {
    ...actual,
    invokeVercelApi: vi.fn(),
  };
});

const mockAuthState = vi.hoisted(() => ({
  currentUser: {
    uid: "barca-uid",
    getIdToken: async () => "test-id-token",
  } as { uid: string; getIdToken?: () => Promise<string> } | null,
}));

vi.mock("../common/services/Firebase", () => ({
  auth: mockAuthState,
  db: {},
  getFirebaseAppCheckToken: async () => null,
}));

const VALID_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
  0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
]);

describe("Fase D33/D35 — CloudinaryService (Proxy Autenticado no Backend)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthState.currentUser = {
      uid: "barca-uid",
      getIdToken: async () => "test-id-token",
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("envia bytes via multipart FormData para /api/upload-badge-image sem upload_preset nem chamada direta do navegador à Cloudinary", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const returnedUrl =
      "https://res.cloudinary.com/prod-cloud/image/upload/v1/cmt/users/barca-uid/careers/badge_abc.png";

    vi.mocked(invokeVercelApi).mockResolvedValue({
      secureUrl: returnedUrl,
      publicId: "cmt/users/barca-uid/careers/badge_abc",
      format: "png",
      bytes: VALID_PNG_BYTES.byteLength,
    });

    const file = new File([VALID_PNG_BYTES], "escudo.png", { type: "image/png" });
    const url = await CloudinaryService.uploadImage(file, {
      purpose: "careerBadge",
      careerId: "fcb-2026",
    });

    expect(url).toBe(returnedUrl);
    expect(invokeVercelApi).toHaveBeenCalledWith(
      "/api/upload-badge-image",
      expect.any(FormData),
    );
    const sentForm = vi.mocked(invokeVercelApi).mock.calls[0][1] as FormData;
    expect(sentForm.get("purpose")).toBe("careerBadge");
    expect(sentForm.get("careerId")).toBe("fcb-2026");
    expect(sentForm.get("claimedMimeType")).toBe("image/png");
    expect(sentForm.get("claimedExtension")).toBe("png");
    expect(sentForm.get("file")).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejeita SVG e arquivos acima de 5 MB antes de chamar API Vercel", async () => {
    const apiSpy = vi.mocked(invokeVercelApi);

    const svgFile = new File(["<svg><script>alert(1)</script></svg>"], "evil.svg", {
      type: "image/svg+xml",
    });
    await expect(CloudinaryService.uploadImage(svgFile)).rejects.toThrow(
      /Formato inválido/i,
    );

    const hugeFile = new File([new Uint8Array(5 * 1024 * 1024 + 1)], "big.png", {
      type: "image/png",
    });
    await expect(CloudinaryService.uploadImage(hugeFile)).rejects.toThrow(
      /no máximo 5 MB/i,
    );

    expect(apiSpy).not.toHaveBeenCalled();
  });

  it("rejeita ausência de purpose e careerId incompatível sem acionar API Vercel", async () => {
    const apiSpy = vi.mocked(invokeVercelApi);
    const file = new File([VALID_PNG_BYTES], "escudo.png", { type: "image/png" });

    await expect(CloudinaryService.uploadImage(file)).rejects.toThrow(
      /Finalidade de upload obrigatória/i,
    );
    await expect(
      CloudinaryService.uploadImage(file, { purpose: "careerBadge" }),
    ).rejects.toThrow(/Identificador da carreira é obrigatório/i);
    expect(apiSpy).not.toHaveBeenCalled();
  });

  it("rejeita resposta com URL arbitrária ou de outro UID e trata falhas de autenticação/rate limit", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const file = new File([VALID_PNG_BYTES], "escudo.png", { type: "image/png" });

    // Resposta adulterada apontando para pasta de outro UID
    vi.mocked(invokeVercelApi).mockResolvedValueOnce({
      secureUrl:
        "https://res.cloudinary.com/prod-cloud/image/upload/v1/cmt/users/other-uid/badges/badge_abc.png",
    });
    await expect(
      CloudinaryService.uploadImage(file, { purpose: "clubBadge" }),
    ).rejects.toThrow(/outro usuário/i);

    // Usuário não autenticado no cliente
    mockAuthState.currentUser = null;
    await expect(
      CloudinaryService.uploadImage(file, { purpose: "clubBadge" }),
    ).rejects.toThrow(/estar autenticado/i);

    // Rate limit e falha de provedor
    mockAuthState.currentUser = {
      uid: "barca-uid",
      getIdToken: async () => "test-id-token",
    };
    vi.mocked(invokeVercelApi).mockRejectedValueOnce({ code: "resource-exhausted" });
    await expect(
      CloudinaryService.uploadImage(file, { purpose: "clubBadge" }),
    ).rejects.toThrow(/Muitas tentativas/i);

    vi.mocked(invokeVercelApi).mockRejectedValueOnce({ code: "unavailable" });
    await expect(
      CloudinaryService.uploadImage(file, { purpose: "clubBadge" }),
    ).rejects.toThrow(/Erro ao enviar imagem/i);
    expect(warnSpy).toHaveBeenCalled();
  });
});
