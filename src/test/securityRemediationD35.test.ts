// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render } from "@testing-library/react";
import {
  CLOUDINARY_MAX_IMAGE_SIZE_BYTES,
  CLOUDINARY_RATE_LIMIT_MAX_CONCURRENT,
  CLOUDINARY_RATE_LIMIT_MAX_PER_WINDOW,
  decodeAndValidateImageBase64,
  handleUploadBadgeImageRequest,
  transitionDistributedRateLimitAcquire,
  transitionDistributedRateLimitRelease,
  type CloudinaryUpstreamFetcher,
  type DistributedRateLimitRecord,
  type DistributedRateLimiter,
  type UploadReceiptStore,
} from "../../functions/src/cloudinaryUpload";
import { createRequire } from "node:module";
import path from "node:path";
import {
  assertValidBadgePersistenceUrl,
  validateBadgePersistenceUrl,
} from "../common/validators";
import ErrorBoundary from "../components/ErrorBoundary";
import {
  registerGlobalErrorHandlers,
  setGlobalErrorReporter,
} from "../common/services/GlobalErrorHandler";

const sharpLib = createRequire(
  path.resolve(process.cwd(), "functions/package.json"),
)("sharp");

async function makePngBuffer(size = 32): Promise<Buffer> {
  return sharpLib({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: { r: 0, g: 77, b: 152, alpha: 1 },
    },
  })
    .png()
    .toBuffer();
}

async function makeJpegBuffer(size = 32): Promise<Buffer> {
  return sharpLib({
    create: {
      width: size,
      height: size,
      channels: 3,
      background: { r: 165, g: 0, b: 68 },
    },
  })
    .jpeg()
    .toBuffer();
}

async function makeWebpBuffer(size = 32): Promise<Buffer> {
  return sharpLib({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: { r: 255, g: 237, b: 2, alpha: 1 },
    },
  })
    .webp()
    .toBuffer();
}

function createSharedSimulatedFirestoreLimiter(): {
  limiter: DistributedRateLimiter;
  store: Map<string, DistributedRateLimitRecord>;
} {
  const store = new Map<string, DistributedRateLimitRecord>();
  let seq = 0;
  const limiter: DistributedRateLimiter = {
    acquire: async (uid, nowMs, explicitLeaseId) => {
      const leaseId = explicitLeaseId || `lease-${++seq}`;
      const next = transitionDistributedRateLimitAcquire(
        store.get(uid),
        nowMs,
        leaseId,
      );
      store.set(uid, next);
      return leaseId;
    },
    release: async (uid, leaseId, nowMs) => {
      const next = transitionDistributedRateLimitRelease(
        store.get(uid),
        leaseId,
        nowMs,
      );
      if (next) {
        store.set(uid, next);
      }
    },
  };
  return { limiter, store };
}

function makeOkCloudinaryFetcher(
  cloudName: string,
  expectedFolder: string,
  format: string,
  expectedBytes: number,
  expectedIdSuffix = "idfixed",
): CloudinaryUpstreamFetcher {
  return vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({
      secure_url: `https://res.cloudinary.com/${cloudName}/image/upload/v1/${expectedFolder}/badge_${expectedIdSuffix}.${format}`,
      public_id: `${expectedFolder}/badge_${expectedIdSuffix}`,
      format,
      resource_type: "image",
      bytes: expectedBytes,
    }),
  });
}

describe("Fase D35 — Matriz Adversarial (22 Cenários + Observabilidade)", () => {
  afterEach(() => {
    setGlobalErrorReporter(null);
    vi.restoreAllMocks();
  });

  const noopReceiptStore: UploadReceiptStore = {
    createPending: vi.fn().mockResolvedValue(undefined),
    beginPersistence: vi.fn().mockResolvedValue(undefined),
    commitPersistence: vi.fn().mockResolvedValue(undefined),
    acquireCleanup: vi.fn().mockResolvedValue({ outcome: "already_cleaned" as const }),
    confirmCleanupStillLocked: vi.fn().mockResolvedValue(true),
    markReferenced: vi.fn().mockResolvedValue(undefined),
    finishCleanup: vi.fn().mockResolvedValue(undefined),
  };

  const baseConfig = {
    cloudName: "prod-clubes",
    apiKey: "pub-api-key-999",
    apiSecret: "top-secret-hmac-key-do-not-leak",
    receiptStore: noopReceiptStore,
    verifyCareerOwnership: async (_uid: string, careerId: string) =>
      careerId === "barca-career-1",
    now: () => 1_700_000_000_000,
    generateId: () => "idfixed",
  };

  it("cenários 1-4: aceita PNG, JPEG, WEBP válidos e limite exato de 5 MB (5.242.880 bytes) no decoder", async () => {
    const shared = createSharedSimulatedFirestoreLimiter();
    const pngBuf = await makePngBuffer(32);
    const jpgBuf = await makeJpegBuffer(32);
    const webpBuf = await makeWebpBuffer(32);

    const pngRes = await handleUploadBadgeImageRequest({
      ...baseConfig,
      auth: { uid: "u-barca" },
      data: {
        imageBase64: pngBuf.toString("base64"),
        purpose: "clubBadge",
        claimedMimeType: "image/png",
        claimedExtension: "png",
      },
      rateLimiter: shared.limiter,
      fetcher: makeOkCloudinaryFetcher(
        baseConfig.cloudName,
        "cmt/users/u-barca/badges",
        "png",
        pngBuf.length,
      ),
    });
    expect(pngRes.format).toBe("png");

    const jpgRes = await handleUploadBadgeImageRequest({
      ...baseConfig,
      auth: { uid: "u-barca" },
      data: {
        imageBase64: jpgBuf.toString("base64"),
        purpose: "careerBadge",
        careerId: "barca-career-1",
        claimedMimeType: "image/jpeg",
        claimedExtension: "jpg",
      },
      rateLimiter: shared.limiter,
      fetcher: makeOkCloudinaryFetcher(
        baseConfig.cloudName,
        "cmt/users/u-barca/careers",
        "jpg",
        jpgBuf.length,
      ),
    });
    expect(jpgRes.format).toBe("jpg");

    const webpRes = await handleUploadBadgeImageRequest({
      ...baseConfig,
      auth: { uid: "u-barca" },
      data: {
        imageBase64: webpBuf.toString("base64"),
        purpose: "teamBadge",
        careerId: "barca-career-1",
        claimedMimeType: "image/webp",
        claimedExtension: "webp",
      },
      rateLimiter: shared.limiter,
      fetcher: makeOkCloudinaryFetcher(
        baseConfig.cloudName,
        "cmt/users/u-barca/teams",
        "webp",
        webpBuf.length,
      ),
    });
    expect(webpRes.format).toBe("webp");

    // Exatos 5 MB decodificados aceitos em decodeAndValidateImageBase64
    const exact5MbDecoded = decodeAndValidateImageBase64(
      Buffer.alloc(CLOUDINARY_MAX_IMAGE_SIZE_BYTES, 0x41).toString("base64"),
    );
    expect(exact5MbDecoded.length).toBe(CLOUDINARY_MAX_IMAGE_SIZE_BYTES);
  });

  it("cenários 5-6: rejeita payload real > 5 MB no backend antes de contatar Cloudinary (inclusive tentativas declarando metadados enganosos)", async () => {
    const shared = createSharedSimulatedFirestoreLimiter();
    const fetcher = vi.fn();

    const over5Mb = Buffer.alloc(CLOUDINARY_MAX_IMAGE_SIZE_BYTES + 1, 0x41);
    await expect(
      handleUploadBadgeImageRequest({
        ...baseConfig,
        auth: { uid: "u-barca" },
        data: {
          imageBase64: over5Mb.toString("base64"),
          purpose: "clubBadge",
        },
        rateLimiter: shared.limiter,
        fetcher,
      }),
    ).rejects.toMatchObject({ code: "invalid-argument" });

    // Tentativa de enviar parâmetro extra fileSizeBytes: 1024 junto a bytes > 5 MB
    await expect(
      handleUploadBadgeImageRequest({
        ...baseConfig,
        auth: { uid: "u-barca" },
        data: {
          imageBase64: over5Mb.toString("base64"),
          purpose: "clubBadge",
          fileSizeBytes: 1024,
        },
        rateLimiter: shared.limiter,
        fetcher,
      }),
    ).rejects.toMatchObject({ code: "invalid-argument" });

    expect(fetcher).not.toHaveBeenCalled();
  });

  it("cenários 7-11: bloqueia MIME falso, extensão falsa, magic bytes inválidos, SVG disfarçado e executáveis (MZ/ELF/#!/ZIP)", async () => {
    const shared = createSharedSimulatedFirestoreLimiter();
    const fetcher = vi.fn();
    const validJpg = await makeJpegBuffer(32);
    const validPng = await makePngBuffer(32);

    // 7. MIME falso: JPEG bytes declarando image/png
    await expect(
      handleUploadBadgeImageRequest({
        ...baseConfig,
        auth: { uid: "u-barca" },
        data: {
          imageBase64: validJpg.toString("base64"),
          purpose: "clubBadge",
          claimedMimeType: "image/png",
        },
        rateLimiter: shared.limiter,
        fetcher,
      }),
    ).rejects.toMatchObject({ code: "invalid-argument" });

    // 8. Extensão falsa: PNG bytes declarando .html
    await expect(
      handleUploadBadgeImageRequest({
        ...baseConfig,
        auth: { uid: "u-barca" },
        data: {
          imageBase64: validPng.toString("base64"),
          purpose: "clubBadge",
          claimedExtension: "html",
        },
        rateLimiter: shared.limiter,
        fetcher,
      }),
    ).rejects.toMatchObject({ code: "invalid-argument" });

    // 9. Magic bytes incompatíveis
    await expect(
      handleUploadBadgeImageRequest({
        ...baseConfig,
        auth: { uid: "u-barca" },
        data: {
          imageBase64: Buffer.from("not-an-image-at-all-123456").toString("base64"),
          purpose: "clubBadge",
          claimedMimeType: "image/png",
        },
        rateLimiter: shared.limiter,
        fetcher,
      }),
    ).rejects.toMatchObject({ code: "invalid-argument" });

    // 10. SVG disfarçado
    await expect(
      handleUploadBadgeImageRequest({
        ...baseConfig,
        auth: { uid: "u-barca" },
        data: {
          imageBase64: Buffer.from(
            '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
          ).toString("base64"),
          purpose: "clubBadge",
          claimedMimeType: "image/png",
          claimedExtension: "png",
        },
        rateLimiter: shared.limiter,
        fetcher,
      }),
    ).rejects.toMatchObject({ code: "invalid-argument" });

    // 11. Executáveis (PE MZ, ELF, ZIP)
    for (const payload of [
      Buffer.from("MZ\x90\x00\x03\x00\x00\x00executable-pe-payload-padding"),
      Buffer.from("\x7fELF\x02\x01\x01\x00executable-elf-payload-padding"),
      Buffer.from("PK\x03\x04zip-jar-archive-payload-padding"),
    ]) {
      await expect(
        handleUploadBadgeImageRequest({
          ...baseConfig,
          auth: { uid: "u-barca" },
          data: {
            imageBase64: payload.toString("base64"),
            purpose: "clubBadge",
          },
          rateLimiter: shared.limiter,
          fetcher,
        }),
      ).rejects.toMatchObject({ code: "invalid-argument" });
    }

    expect(fetcher).not.toHaveBeenCalled();
  });

  it("cenários 12-16: bloqueia anônimo, pasta/carreira alheia, public_id/overwrite arbitrários e URL manipulada", async () => {
    const shared = createSharedSimulatedFirestoreLimiter();
    const validB64 = (await makePngBuffer(32)).toString("base64");

    // 12. Chamada anônima
    await expect(
      handleUploadBadgeImageRequest({
        ...baseConfig,
        auth: null,
        data: { imageBase64: validB64, purpose: "clubBadge" },
        rateLimiter: shared.limiter,
      }),
    ).rejects.toMatchObject({ code: "unauthenticated" });

    // 13. Pasta/UID alheio ou carreira não pertencente ao usuário
    await expect(
      handleUploadBadgeImageRequest({
        ...baseConfig,
        auth: { uid: "u-barca" },
        data: {
          imageBase64: validB64,
          purpose: "clubBadge",
          folder: "cmt/users/other-uid/badges",
        },
        rateLimiter: shared.limiter,
      }),
    ).rejects.toMatchObject({ code: "invalid-argument" });

    await expect(
      handleUploadBadgeImageRequest({
        ...baseConfig,
        auth: { uid: "u-barca" },
        data: {
          imageBase64: validB64,
          purpose: "careerBadge",
          careerId: "foreign-career-999",
        },
        rateLimiter: shared.limiter,
      }),
    ).rejects.toMatchObject({ code: "permission-denied" });

    // 14 e 15. Tentativa de definir public_id arbitrário ou overwrite=true
    for (const forbidden of [
      { public_id: "existing-badge" },
      { overwrite: "true" },
      { allowed_formats: "svg" },
    ]) {
      await expect(
        handleUploadBadgeImageRequest({
          ...baseConfig,
          auth: { uid: "u-barca" },
          data: { imageBase64: validB64, purpose: "clubBadge", ...forbidden },
          rateLimiter: shared.limiter,
        }),
      ).rejects.toMatchObject({ code: "invalid-argument" });
    }

    // 16. Resposta inconsistente / manipulada vinda da Cloudinary
    const evilUrlFetcher = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        secure_url: "https://evil.example.com/malicious.png",
        public_id: "cmt/users/u-barca/badges/badge_idfixed",
        format: "png",
        resource_type: "image",
        bytes: 64,
      }),
    });
    await expect(
      handleUploadBadgeImageRequest({
        ...baseConfig,
        auth: { uid: "u-barca" },
        data: { imageBase64: validB64, purpose: "clubBadge" },
        rateLimiter: shared.limiter,
        fetcher: evilUrlFetcher,
      }),
    ).rejects.toMatchObject({ code: "unavailable" });
  });

  it("cenários 17-20: rate limit concorrente/distribuído, falha fail-closed do limiter e erro da Cloudinary sem vazar segredos", async () => {
    const shared = createSharedSimulatedFirestoreLimiter();
    const validB64 = (await makePngBuffer(32)).toString("base64");

    // 17. Concorrência acima de CLOUDINARY_RATE_LIMIT_MAX_CONCURRENT (2)
    const releaseAllUpstream: Array<() => void> = [];
    let notifyTwoInFlight!: () => void;
    const twoInFlight = new Promise<void>((resolve) => {
      notifyTwoInFlight = resolve;
    });
    const blockingFetcher: CloudinaryUpstreamFetcher = () =>
      new Promise((resolve) => {
        releaseAllUpstream.push(() =>
          resolve({
            ok: true,
            status: 200,
            json: async () => ({
              secure_url:
                "https://res.cloudinary.com/prod-clubes/image/upload/v1/cmt/users/u-conc/badges/badge_idfixed.png",
              public_id: "cmt/users/u-conc/badges/badge_idfixed",
              format: "png",
              resource_type: "image",
              bytes: 64,
            }),
          }),
        );
        if (releaseAllUpstream.length === 2) {
          notifyTwoInFlight();
        }
      });

    const p1 = handleUploadBadgeImageRequest({
      ...baseConfig,
      auth: { uid: "u-conc" },
      data: { imageBase64: validB64, purpose: "clubBadge" },
      rateLimiter: shared.limiter,
      fetcher: blockingFetcher,
    });
    const p2 = handleUploadBadgeImageRequest({
      ...baseConfig,
      auth: { uid: "u-conc" },
      data: { imageBase64: validB64, purpose: "clubBadge" },
      rateLimiter: shared.limiter,
      fetcher: blockingFetcher,
    });

    await twoInFlight;
    await expect(
      handleUploadBadgeImageRequest({
        ...baseConfig,
        auth: { uid: "u-conc" },
        data: { imageBase64: validB64, purpose: "clubBadge" },
        rateLimiter: shared.limiter,
        fetcher: blockingFetcher,
      }),
    ).rejects.toMatchObject({ code: "resource-exhausted" });
    expect(CLOUDINARY_RATE_LIMIT_MAX_CONCURRENT).toBe(2);
    releaseAllUpstream.forEach((fn) => fn());
    await Promise.all([p1, p2]);

    // 18. Rate limit distribuído por janela entre chamadas independentes compartilhando o store
    const fastFetcher = makeOkCloudinaryFetcher(
      baseConfig.cloudName,
      "cmt/users/u-dist/badges",
      "png",
      64,
    );
    for (let i = 0; i < CLOUDINARY_RATE_LIMIT_MAX_PER_WINDOW; i += 1) {
      await handleUploadBadgeImageRequest({
        ...baseConfig,
        auth: { uid: "u-dist" },
        data: { imageBase64: validB64, purpose: "clubBadge" },
        rateLimiter: shared.limiter,
        fetcher: fastFetcher,
      });
    }
    await expect(
      handleUploadBadgeImageRequest({
        ...baseConfig,
        auth: { uid: "u-dist" },
        data: { imageBase64: validB64, purpose: "clubBadge" },
        rateLimiter: shared.limiter,
        fetcher: fastFetcher,
      }),
    ).rejects.toMatchObject({ code: "resource-exhausted" });

    // 19. Falha do rate limiter bloqueia fail-closed (unavailable)
    const brokenLimiter: DistributedRateLimiter = {
      acquire: vi.fn().mockRejectedValue(new Error("firestore-down")),
      release: vi.fn().mockResolvedValue(undefined),
    };
    const neverCalledFetcher = vi.fn();
    await expect(
      handleUploadBadgeImageRequest({
        ...baseConfig,
        auth: { uid: "u-fail" },
        data: { imageBase64: validB64, purpose: "clubBadge" },
        rateLimiter: brokenLimiter,
        fetcher: neverCalledFetcher,
      }),
    ).rejects.toMatchObject({ code: "unavailable" });
    expect(neverCalledFetcher).not.toHaveBeenCalled();

    // 20. Falha da Cloudinary sem vazar segredos
    const failingFetcher: CloudinaryUpstreamFetcher = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({ error: { message: "Invalid signature" } }),
    });
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await handleUploadBadgeImageRequest({
        ...baseConfig,
        auth: { uid: "u-err" },
        data: { imageBase64: validB64, purpose: "clubBadge" },
        rateLimiter: shared.limiter,
        fetcher: failingFetcher,
      });
      expect.unreachable("Should fail");
    } catch (err) {
      const serialized = JSON.stringify(err);
      expect(serialized).not.toContain(baseConfig.apiSecret);
      expect(serialized).not.toContain(baseConfig.apiKey);
      expect(warnSpy).not.toHaveBeenCalled();
    }
  }, 15000);

  it("cenários 21-22: valida URLs de persistência (bloqueia não autorizadas e preserva URLs históricas)", () => {
    // 21. Persistência de novo upload não autorizado bloqueada
    expect(
      validateBadgePersistenceUrl("https://evil.example.com/spoof.png", {
        uid: "u-barca",
        isNewUpload: true,
      }).valid,
    ).toBe(false);

    expect(
      validateBadgePersistenceUrl(
        "https://res.cloudinary.com/prod-cloud/image/upload/v1/cmt/users/other-uid/badges/badge_1.png",
        { uid: "u-barca", isNewUpload: true },
      ).valid,
    ).toBe(false);

    expect(
      validateBadgePersistenceUrl("javascript:alert(1)", {
        uid: "u-barca",
        isNewUpload: false,
      }).valid,
    ).toBe(false);

    // 22. Novo upload válido + compatibilidade com URLs históricas legítimas
    expect(
      assertValidBadgePersistenceUrl(
        "https://res.cloudinary.com/prod-cloud/image/upload/v123/cmt/users/u-barca/badges/badge_abc123.png",
        { uid: "u-barca", isNewUpload: true },
      ),
    ).toContain("/cmt/users/u-barca/badges/badge_abc123.png");

    expect(
      validateBadgePersistenceUrl("https://crests.football-data.org/81.png", {
        uid: "u-barca",
        isNewUpload: false,
      }).valid,
    ).toBe(true);

    expect(
      validateBadgePersistenceUrl(
        "https://res.cloudinary.com/legacy-cloud/image/upload/v1/barca.png",
        { uid: "u-barca", isNewUpload: false },
      ).valid,
    ).toBe(true);
  });

  it("Observabilidade (D34 F-10): ErrorBoundary encaminha erros deduplicados ao observabilityReporter sem vazar mensagem sensível e sem quebrar se reporter falhar", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const received: unknown[] = [];
    setGlobalErrorReporter((ev) => {
      received.push(ev);
      throw new Error("telemetry-sink-failure");
    });

    const SecretBoom = () => {
      const err = new TypeError("TOKEN_SECRETO_XYZ_123");
      throw err;
    };

    const cleanupHandlers = registerGlobalErrorHandlers();
    render(
      React.createElement(ErrorBoundary, {
        areaName: "squad-panel",
        children: React.createElement(SecretBoom),
      }),
    );

    expect(received.length).toBe(1);
    expect(received[0]).toMatchObject({
      errorName: "TypeError",
    });
    expect(
      ["window.error", "react.error_boundary"],
    ).toContain((received[0] as { source: string }).source);
    expect(JSON.stringify(received)).not.toContain("TOKEN_SECRETO_XYZ_123");
    cleanupHandlers();
  });
});
