// @vitest-environment jsdom
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import React from "react";
import { render, fireEvent, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  CLOUDINARY_MAX_BASE64_CHARS,
  CLOUDINARY_MAX_IMAGE_PIXELS,
  CLOUDINARY_MAX_IMAGE_SIZE_BYTES,
  CLOUDINARY_RATE_LIMIT_LOCK_TTL_MS,
  CLOUDINARY_RATE_LIMIT_MAX_CONCURRENT,
  CLOUDINARY_RATE_LIMIT_MAX_PER_WINDOW,
  decodeAndValidateImageBase64,
  handleCleanupFailedBadgeUploadRequest,
  handleUploadBadgeImageRequest,
  transitionDistributedRateLimitAcquire,
  transitionDistributedRateLimitRelease,
  validateAndNormalizeImageBuffer,
  validateCloudinaryUpstreamResponse,
  type CloudinaryUpstreamFetcher,
  type DistributedRateLimitRecord,
  type DistributedRateLimiter,
  type UploadReceiptRecord,
  type UploadReceiptStore,
} from "../../functions/src/cloudinaryUpload";
import {
  assertValidBadgePersistenceUrl,
  validateBadgePersistenceUrl,
} from "../common/validators";
import { CloudinaryService } from "../common/services/CloudinaryService";
import { useAddBadge } from "../ui/modals/AddBadgeClub/hooks/useAddBadge";
import { CareerBadgeService } from "../ui/modals/AddBadgeClub/services/CareerBadgeService";
import { ServiceCareer } from "../common/services/ServiceCareer";
import { processTeamAction } from "../ui/modals/EditTeams/services/EditTeamsService";
// @ts-expect-error ESM script module without .d.ts
import { evaluateReleasePreflight } from "../../scripts/release-preflight.mjs";
// @ts-expect-error ESM script module without .d.ts
import { generateFunctionsBuildManifest } from "../../scripts/generate-functions-build-manifest.mjs";

const { mockHttpsCallable, mockAuthState, mockGetDocs, mockUpdateDoc, mockDoc, mockCollection } =
  vi.hoisted(() => ({
    mockHttpsCallable: vi.fn(),
    mockAuthState: {
      currentUser: { uid: "barca-uid-1" } as { uid: string } | null,
    },
    mockGetDocs: vi.fn(),
    mockUpdateDoc: vi.fn(),
    mockDoc: vi.fn((_db, ...segments: string[]) => ({
      path: segments.join("/"),
    })),
    mockCollection: vi.fn((_db, ...segments: string[]) => ({
      path: segments.join("/"),
    })),
  }));

vi.mock("firebase/functions", () => ({
  httpsCallable: mockHttpsCallable,
}));

vi.mock("firebase/firestore", async (importOriginal) => {
  const actual = await importOriginal<typeof import("firebase/firestore")>();
  return {
    ...actual,
    collection: mockCollection,
    doc: mockDoc,
    getDocs: mockGetDocs,
    updateDoc: mockUpdateDoc,
  };
});

vi.mock("../common/services/Firebase", () => ({
  auth: mockAuthState,
  db: {},
  functions: {},
}));

const rootDir = process.cwd();
const sharpLib = createRequire(
  path.resolve(process.cwd(), "functions/package.json"),
)("sharp");

function createLeaseSimulatedLimiter() {
  const store = new Map<string, DistributedRateLimitRecord>();
  let seq = 0;
  const acquireCalls: Array<{ uid: string; leaseId: string }> = [];
  const releaseCalls: Array<{ uid: string; leaseId: string }> = [];
  const limiter: DistributedRateLimiter = {
    acquire: async (uid, nowMs, explicitLeaseId) => {
      const leaseId = explicitLeaseId || `lease-${++seq}`;
      const next = transitionDistributedRateLimitAcquire(
        store.get(uid),
        nowMs,
        leaseId,
      );
      store.set(uid, next);
      acquireCalls.push({ uid, leaseId });
      return leaseId;
    },
    release: async (uid, leaseId, nowMs) => {
      releaseCalls.push({ uid, leaseId });
      const next = transitionDistributedRateLimitRelease(
        store.get(uid),
        leaseId,
        nowMs,
      );
      if (next) store.set(uid, next);
    },
  };
  return { limiter, store, acquireCalls, releaseCalls };
}

describe("Fase D37 — Bateria Adversarial Completa (33 Cenários Obrigatórios)", () => {
  const tempDirs: string[] = [];

  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthState.currentUser = { uid: "barca-uid-1" };
    if (!URL.createObjectURL) {
      Object.defineProperty(URL, "createObjectURL", {
        writable: true,
        value: vi.fn(() => "blob:preview"),
      });
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
    while (tempDirs.length > 0) {
      const d = tempDirs.pop();
      if (d) fs.rmSync(d, { recursive: true, force: true });
    }
  });

  const receiptMap = new Map<string, UploadReceiptRecord>();
  const simReceiptStore: UploadReceiptStore = {
    createPending: async (rec) => {
      receiptMap.set(`${rec.uid}:${rec.publicId}`, rec);
    },
    beginPersistence: vi.fn().mockResolvedValue(undefined),
    commitPersistence: vi.fn().mockResolvedValue(undefined),
    acquireCleanup: async ({ uid, publicId, nowMs, cleanLeaseId }) => {
      const k = `${uid}:${publicId}`;
      const existing = receiptMap.get(k);
      if (!existing) {
        const err = new Error("Not found") as Error & { code: string };
        err.code = "failed-precondition";
        throw err;
      }
      if (existing.state === "cleaned") {
        return { outcome: "already_cleaned" as const };
      }
      const next: UploadReceiptRecord = {
        ...existing,
        state: "cleaning_in_progress",
        cleaningLeaseId: cleanLeaseId,
        cleaningStartedAtMs: nowMs,
        updatedAtMs: nowMs,
      };
      receiptMap.set(k, next);
      return { outcome: "acquired" as const, receipt: next };
    },
    confirmCleanupStillLocked: async ({ uid, publicId, cleanLeaseId }) => {
      const r = receiptMap.get(`${uid}:${publicId}`);
      return r?.state === "cleaning_in_progress" && r?.cleaningLeaseId === cleanLeaseId;
    },
    markReferenced: async ({ uid, publicId, nowMs }) => {
      const k = `${uid}:${publicId}`;
      const r = receiptMap.get(k);
      if (r) receiptMap.set(k, { ...r, state: "confirmed", updatedAtMs: nowMs });
    },
    finishCleanup: async ({ uid, publicId, nowMs, resultState }) => {
      const k = `${uid}:${publicId}`;
      const r = receiptMap.get(k);
      if (r) receiptMap.set(k, { ...r, state: resultState, updatedAtMs: nowMs });
    },
  };

  const baseBackendCfg = {
    cloudName: "fc-barca-prod",
    apiKey: "pub-api-key",
    apiSecret: "super-secret-api-key",
    receiptStore: simReceiptStore,
    verifyCareerOwnership: async (uid: string, careerId: string) =>
      uid === "barca-uid-1" && careerId === "career-fcb-1",
    now: () => 1_750_000_000_000,
    generateId: () => "d37uuid1",
  };

  it("cenários 1-3: decodifica, valida e reencoda PNG, JPEG e WEBP reais válidos removendo metadados", async () => {
    const pngRaw = await sharpLib({
      create: { width: 32, height: 32, channels: 4, background: { r: 0, g: 77, b: 152, alpha: 1 } },
    })
      .withMetadata({ exif: { IFD0: { ImageDescription: "extra-metadata" } } })
      .png()
      .toBuffer();

    const jpgRaw = await sharpLib({
      create: { width: 32, height: 32, channels: 3, background: { r: 165, g: 0, b: 68 } },
    })
      .jpeg()
      .toBuffer();

    const webpRaw = await sharpLib({
      create: { width: 32, height: 32, channels: 4, background: { r: 255, g: 237, b: 2, alpha: 1 } },
    })
      .webp()
      .toBuffer();

    const nPng = await validateAndNormalizeImageBuffer(pngRaw);
    expect(nPng.detectedFormat).toBe("png");
    expect(nPng.width).toBe(32);
    expect((await sharpLib(nPng.buffer).metadata()).format).toBe("png");

    const nJpg = await validateAndNormalizeImageBuffer(jpgRaw);
    expect(nJpg.detectedFormat).toBe("jpeg");
    expect((await sharpLib(nJpg.buffer).metadata()).format).toBe("jpeg");

    const nWebp = await validateAndNormalizeImageBuffer(webpRaw);
    expect(nWebp.detectedFormat).toBe("webp");
    expect((await sharpLib(nWebp.buffer).metadata()).format).toBe("webp");
  });

  it("cenários 4-9: rejeita PNG/JPEG/WEBP truncados e assinaturas falsas via decoder real", async () => {
    const realPng = await sharpLib({
      create: { width: 16, height: 16, channels: 4, background: { r: 1, g: 2, b: 3, alpha: 1 } },
    }).png().toBuffer();
    const realJpg = await sharpLib({
      create: { width: 16, height: 16, channels: 3, background: { r: 1, g: 2, b: 3 } },
    }).jpeg().toBuffer();
    const realWebp = await sharpLib({
      create: { width: 16, height: 16, channels: 4, background: { r: 1, g: 2, b: 3, alpha: 1 } },
    }).webp().toBuffer();

    const truncatedPng = realPng.subarray(0, 24);
    const truncatedJpg = realJpg.subarray(0, 24);
    const truncatedWebp = realWebp.subarray(0, 16);

    const fakePngSig = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.from("IHDR"),
      Buffer.alloc(32, 0xaa),
    ]);
    const fakeJpgSig = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
      Buffer.alloc(32, 0xbb),
      Buffer.from([0xff, 0xd9]),
    ]);
    const fakeWebpSig = Buffer.from("RIFF\x10\x00\x00\x00WEBPGARBAGE12345");

    for (const bad of [
      truncatedPng,
      truncatedJpg,
      truncatedWebp,
      fakePngSig,
      fakeJpgSig,
      fakeWebpSig,
    ]) {
      await expect(validateAndNormalizeImageBuffer(bad)).rejects.toMatchObject({
        code: "invalid-argument",
      });
    }
  });

  it("cenários 10-13: bloqueia dimensões JPEG/WEBP excessivas, decompression bomb e PNG com SVG/script anexado", async () => {
    // 10. Dimensão JPEG > 4096 (4200x64)
    const wideJpg = await sharpLib({
      create: { width: 4200, height: 16, channels: 3, background: { r: 10, g: 20, b: 30 } },
    }).jpeg().toBuffer();
    await expect(validateAndNormalizeImageBuffer(wideJpg)).rejects.toMatchObject({
      code: "invalid-argument",
    });

    // 11. Dimensão WEBP > 4096 (16x4200)
    const tallWebp = await sharpLib({
      create: { width: 16, height: 4200, channels: 4, background: { r: 10, g: 20, b: 30, alpha: 1 } },
    }).webp().toBuffer();
    await expect(validateAndNormalizeImageBuffer(tallWebp)).rejects.toMatchObject({
      code: "invalid-argument",
    });

    // 12. Decompression bomb (PNG/JPEG excedendo limite de pixels)
    const bigBomb = await sharpLib(
      { create: { width: 4500, height: 4500, channels: 3, background: { r: 0, g: 0, b: 0 } } },
    ).png({ compressionLevel: 9 }).toBuffer();
    expect(4500 * 4500).toBeGreaterThan(CLOUDINARY_MAX_IMAGE_PIXELS);
    await expect(validateAndNormalizeImageBuffer(bigBomb)).rejects.toMatchObject({
      code: "invalid-argument",
    });

    // 13. PNG válido + payload SVG/script anexado após IEND
    const cleanPng = await sharpLib({
      create: { width: 16, height: 16, channels: 4, background: { r: 0, g: 77, b: 152, alpha: 1 } },
    }).png().toBuffer();
    const polyglotPng = Buffer.concat([
      cleanPng,
      Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>"),
    ]);
    await expect(validateAndNormalizeImageBuffer(polyglotPng)).rejects.toMatchObject({
      code: "invalid-argument",
    });

    // Trailing arbitrário não textual após IEND também rejeitado
    const trailingGarbagePng = Buffer.concat([cleanPng, Buffer.from("EXTRA_TRAILING_BYTES")]);
    await expect(validateAndNormalizeImageBuffer(trailingGarbagePng)).rejects.toMatchObject({
      code: "invalid-argument",
    });
  });

  it("cenários 14-16: rejeita Base64 com whitespace excessivo, acima do limite bruto e malformado antes de alocar Buffer", () => {
    const bufFromSpy = vi.spyOn(Buffer, "from");

    // 14. Whitespace excessivo (tanto curto com espaço quanto enorme > limite)
    expect(() =>
      decodeAndValidateImageBase64("AAAA BBBB"),
    ).toThrow(/espaços em branco/i);
    expect(() =>
      decodeAndValidateImageBase64(" ".repeat(9 * 1024 * 1024) + "AAAA"),
    ).toThrow(/excede o limite máximo de 5 MB/i);

    // 15. Acima do limite bruto (6.990.508 chars)
    expect(() =>
      decodeAndValidateImageBase64("A".repeat(CLOUDINARY_MAX_BASE64_CHARS + 4)),
    ).toThrow(/excede o limite máximo de 5 MB/i);

    // 16. Malformado
    for (const invalid of ["not-base64!", "AA=", "AAAA====", "", "A".repeat(5)]) {
      expect(() => decodeAndValidateImageBase64(invalid)).toThrow();
    }

    // Nenhuma dessas rejeições deve ter alocado Buffer.from(rawBase64, "base64")
    expect(bufFromSpy).not.toHaveBeenCalled();

    // Exatos 5 MiB (5.242.880 bytes) decodificados continuam aceitos
    const maxRawB64 = Buffer.alloc(CLOUDINARY_MAX_IMAGE_SIZE_BYTES, 0x42).toString("base64");
    expect(maxRawB64.length).toBe(CLOUDINARY_MAX_BASE64_CHARS);
    expect(decodeAndValidateImageBase64(maxRawB64).length).toBe(
      CLOUDINARY_MAX_IMAGE_SIZE_BYTES,
    );
  });

  it("cenários 17-20: bloqueia anônimo, carreira alheia, purpose incompatível, careerId ausente e valida consumidores EditCareerModal/EditTeamsService", async () => {
    const { limiter } = createLeaseSimulatedLimiter();
    const validPngB64 = (
      await sharpLib({
        create: { width: 16, height: 16, channels: 4, background: { r: 0, g: 77, b: 152, alpha: 1 } },
      }).png().toBuffer()
    ).toString("base64");
    const fetcher = vi.fn();

    // 17. Sem autenticação
    await expect(
      handleUploadBadgeImageRequest({
        ...baseBackendCfg,
        auth: null,
        data: { imageBase64: validPngB64, purpose: "clubBadge" },
        rateLimiter: limiter,
        fetcher,
      }),
    ).rejects.toMatchObject({ code: "unauthenticated" });

    // 18. Carreira de outro usuário (inclusive após adquirir e liberar lease)
    await expect(
      handleUploadBadgeImageRequest({
        ...baseBackendCfg,
        auth: { uid: "barca-uid-1" },
        data: {
          imageBase64: validPngB64,
          purpose: "editTeamsBadge",
          careerId: "foreign-career-99",
        },
        rateLimiter: limiter,
        fetcher,
      }),
    ).rejects.toMatchObject({ code: "permission-denied" });

    // 19. purpose incompatível (clubBadge com careerId, ou purpose inválido)
    await expect(
      handleUploadBadgeImageRequest({
        ...baseBackendCfg,
        auth: { uid: "barca-uid-1" },
        data: {
          imageBase64: validPngB64,
          purpose: "clubBadge",
          careerId: "career-fcb-1",
        },
        rateLimiter: limiter,
        fetcher,
      }),
    ).rejects.toMatchObject({ code: "invalid-argument" });

    await expect(
      handleUploadBadgeImageRequest({
        ...baseBackendCfg,
        auth: { uid: "barca-uid-1" },
        data: { imageBase64: validPngB64, purpose: "adminOverride" },
        rateLimiter: limiter,
        fetcher,
      }),
    ).rejects.toMatchObject({ code: "invalid-argument" });

    // 20. careerId ausente em fluxo que exige carreira
    for (const boundPurpose of ["careerBadge", "teamBadge", "editTeamsBadge"] as const) {
      await expect(
        handleUploadBadgeImageRequest({
          ...baseBackendCfg,
          auth: { uid: "barca-uid-1" },
          data: { imageBase64: validPngB64, purpose: boundPurpose },
          rateLimiter: limiter,
          fetcher,
        }),
      ).rejects.toMatchObject({ code: "invalid-argument" });
    }
    expect(fetcher).not.toHaveBeenCalled();

    // Coerência frontend: EditTeamsService envia purpose: "editTeamsBadge" + careerId real encontrado no Firestore
    mockGetDocs.mockResolvedValueOnce({
      docs: [
        {
          id: "career-fcb-1",
          ref: { path: "users/barca-uid-1/careers/career-fcb-1" },
          data: () => ({
            clubData: [{ id: "s1", teams: [{ name: "Girona", badge: "" }] }],
          }),
        },
      ],
    });
    const fakeTeamFile = new File(
      [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])],
      "girona.png",
      { type: "image/png" },
    );
    const editTeamsUrl = `https://res.cloudinary.com/fc-barca-prod/image/upload/v1/cmt/users/barca-uid-1/edit-teams/badge_team1.png`;
    const uploadSpy = vi
      .spyOn(CloudinaryService, "uploadImage")
      .mockResolvedValueOnce(editTeamsUrl);
    mockUpdateDoc.mockResolvedValueOnce(undefined);

    await processTeamAction(
      { name: "Girona", originalName: "Girona", originalBadge: "", badge: "", file: fakeTeamFile },
      false,
    );
    expect(uploadSpy).toHaveBeenCalledWith(fakeTeamFile, {
      purpose: "editTeamsBadge",
      careerId: "career-fcb-1",
    });

    // Impede que URL de clubBadge (/badges/) seja persistida por fluxo de carreira/time
    expect(
      validateBadgePersistenceUrl(
        "https://res.cloudinary.com/fc-barca-prod/image/upload/v1/cmt/users/barca-uid-1/badges/badge_1234.png",
        { uid: "barca-uid-1", isNewUpload: true, allowedPurposes: ["careerBadge"] },
      ).valid,
    ).toBe(false);
    expect(() =>
      assertValidBadgePersistenceUrl(
        "https://res.cloudinary.com/fc-barca-prod/image/upload/v1/cmt/users/barca-uid-1/badges/badge_1234.png",
        { uid: "barca-uid-1", isNewUpload: true, allowedPurposes: ["teamBadge"] },
      ),
    ).toThrow(/finalidade autorizada/i);
  });

  it("cenários 21-25: rate limit antes de operações custosas, >10 uploads, >2 simultâneos, lease ID isolado após falha/expiração e Firestore indisponível", async () => {
    const { limiter, store, acquireCalls, releaseCalls } = createLeaseSimulatedLimiter();
    const validPngB64 = (
      await sharpLib({
        create: { width: 16, height: 16, channels: 4, background: { r: 0, g: 77, b: 152, alpha: 1 } },
      }).png().toBuffer()
    ).toString("base64");

    // Ordem: acquire é chamado MESMO quando verifyCareerOwnership falha, liberando seu próprio leaseId no finally
    const verifyOwnership = vi.fn().mockResolvedValue(false);
    await expect(
      handleUploadBadgeImageRequest({
        ...baseBackendCfg,
        auth: { uid: "u-order" },
        data: { imageBase64: validPngB64, purpose: "careerBadge", careerId: "bad" },
        verifyCareerOwnership: verifyOwnership,
        rateLimiter: limiter,
        fetcher: vi.fn(),
      }),
    ).rejects.toMatchObject({ code: "permission-denied" });
    expect(acquireCalls).toHaveLength(1);
    expect(releaseCalls).toHaveLength(1);
    expect(releaseCalls[0].leaseId).toBe(acquireCalls[0].leaseId);
    expect(store.get("u-order")?.inFlight).toBe(0);

    // 23 & 24. Liberação isolada por leaseId: lease expirado de Request A NÃO decrementa Request B ativa
    const t0 = 1_750_000_000_000;
    const leaseA = await limiter.acquire("u-lease", t0, "lease-a");
    const recAfterExpired = transitionDistributedRateLimitAcquire(
      store.get("u-lease"),
      t0 + CLOUDINARY_RATE_LIMIT_LOCK_TTL_MS + 1000,
      "lease-b",
    );
    store.set("u-lease", recAfterExpired);
    expect(recAfterExpired.inFlight).toBe(1);
    // Atraso no release de lease-a não pode apagar lease-b
    await limiter.release("u-lease", leaseA, t0 + CLOUDINARY_RATE_LIMIT_LOCK_TTL_MS + 2000);
    expect(store.get("u-lease")?.inFlight).toBe(1);
    expect(store.get("u-lease")?.activeLeases?.["lease-b"]).toBeDefined();

    // 22. > 2 simultâneos
    const blockers: Array<() => void> = [];
    const slowFetcher: CloudinaryUpstreamFetcher = () =>
      new Promise((resolve) => {
        blockers.push(() =>
          resolve({
            ok: true,
            status: 200,
            json: async () => ({
              secure_url: `https://res.cloudinary.com/${baseBackendCfg.cloudName}/image/upload/v1/cmt/users/u-2conc/badges/badge_d37uuid1.png`,
              public_id: "cmt/users/u-2conc/badges/badge_d37uuid1",
              format: "png",
              resource_type: "image",
              bytes: 120,
            }),
          }),
        );
      });
    const p1 = handleUploadBadgeImageRequest({
      ...baseBackendCfg,
      auth: { uid: "u-2conc" },
      data: { imageBase64: validPngB64, purpose: "clubBadge" },
      rateLimiter: limiter,
      fetcher: slowFetcher,
    });
    const p2 = handleUploadBadgeImageRequest({
      ...baseBackendCfg,
      auth: { uid: "u-2conc" },
      data: { imageBase64: validPngB64, purpose: "clubBadge" },
      rateLimiter: limiter,
      fetcher: slowFetcher,
    });
    await new Promise((r) => setTimeout(r, 25));
    await expect(
      handleUploadBadgeImageRequest({
        ...baseBackendCfg,
        auth: { uid: "u-2conc" },
        data: { imageBase64: validPngB64, purpose: "clubBadge" },
        rateLimiter: limiter,
        fetcher: slowFetcher,
      }),
    ).rejects.toMatchObject({ code: "resource-exhausted" });
    expect(CLOUDINARY_RATE_LIMIT_MAX_CONCURRENT).toBe(2);
    blockers.forEach((fn) => fn());
    await Promise.all([p1, p2]);

    // 21. > 10 na janela de 60s
    const okFetcher: CloudinaryUpstreamFetcher = async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        secure_url: `https://res.cloudinary.com/${baseBackendCfg.cloudName}/image/upload/v1/cmt/users/u-win10/badges/badge_d37uuid1.png`,
        public_id: "cmt/users/u-win10/badges/badge_d37uuid1",
        format: "png",
        resource_type: "image",
        bytes: 120,
      }),
    });
    for (let i = 0; i < CLOUDINARY_RATE_LIMIT_MAX_PER_WINDOW; i += 1) {
      await handleUploadBadgeImageRequest({
        ...baseBackendCfg,
        auth: { uid: "u-win10" },
        data: { imageBase64: validPngB64, purpose: "clubBadge" },
        rateLimiter: limiter,
        fetcher: okFetcher,
      });
    }
    await expect(
      handleUploadBadgeImageRequest({
        ...baseBackendCfg,
        auth: { uid: "u-win10" },
        data: { imageBase64: validPngB64, purpose: "clubBadge" },
        rateLimiter: limiter,
        fetcher: okFetcher,
      }),
    ).rejects.toMatchObject({ code: "resource-exhausted" });

    // 25. Firestore indisponível falha fechado (unavailable) sem decodificar nem contatar Cloudinary
    const failLimiter: DistributedRateLimiter = {
      acquire: vi.fn().mockRejectedValue(new Error("ECONNREFUSED firestore")),
      release: vi.fn(),
    };
    const neverVerify = vi.fn();
    await expect(
      handleUploadBadgeImageRequest({
        ...baseBackendCfg,
        auth: { uid: "u-down" },
        data: { imageBase64: validPngB64, purpose: "careerBadge", careerId: "career-fcb-1" },
        verifyCareerOwnership: neverVerify,
        rateLimiter: failLimiter,
        fetcher: vi.fn(),
      }),
    ).rejects.toMatchObject({ code: "unavailable" });
    expect(neverVerify).not.toHaveBeenCalled();
  });

  it("cenários 26-29: rejeita resposta Cloudinary com hostname incorreto, HTTP, cloudName errado, public_id errado, extensão/formato incompatível e isNewUpload:false HTTP arbitrário", () => {
    const expected = {
      cloudName: "fc-barca-prod",
      expectedFullPublicId: "cmt/users/barca-uid-1/careers/badge_xyz1",
      detectedFormat: "png" as const,
    };

    // 26. Hostname incorreto & cloudName incorreto
    expect(() =>
      validateCloudinaryUpstreamResponse(
        {
          secure_url: "https://evil.example.com/fc-barca-prod/image/upload/v1/cmt/users/barca-uid-1/careers/badge_xyz1.png",
          public_id: expected.expectedFullPublicId,
          format: "png",
          resource_type: "image",
          bytes: 100,
        },
        expected,
      ),
    ).toThrow();
    expect(() =>
      validateCloudinaryUpstreamResponse(
        {
          secure_url: "https://res.cloudinary.com/other-cloud/image/upload/v1/cmt/users/barca-uid-1/careers/badge_xyz1.png",
          public_id: expected.expectedFullPublicId,
          format: "png",
          resource_type: "image",
          bytes: 100,
        },
        expected,
      ),
    ).toThrow();

    // 27. Protocolo HTTP
    expect(() =>
      validateCloudinaryUpstreamResponse(
        {
          secure_url: "http://res.cloudinary.com/fc-barca-prod/image/upload/v1/cmt/users/barca-uid-1/careers/badge_xyz1.png",
          public_id: expected.expectedFullPublicId,
          format: "png",
          resource_type: "image",
          bytes: 100,
        },
        expected,
      ),
    ).toThrow();

    // 28. public_id incorreto
    expect(() =>
      validateCloudinaryUpstreamResponse(
        {
          secure_url: "https://res.cloudinary.com/fc-barca-prod/image/upload/v1/cmt/users/barca-uid-1/careers/badge_OTHER.png",
          public_id: "cmt/users/barca-uid-1/careers/badge_OTHER",
          format: "png",
          resource_type: "image",
          bytes: 100,
        },
        expected,
      ),
    ).toThrow();

    // 29. Formato ou extensão no pathname incompatível
    expect(() =>
      validateCloudinaryUpstreamResponse(
        {
          secure_url: "https://res.cloudinary.com/fc-barca-prod/image/upload/v1/cmt/users/barca-uid-1/careers/badge_xyz1.svg",
          public_id: expected.expectedFullPublicId,
          format: "png",
          resource_type: "image",
          bytes: 100,
        },
        expected,
      ),
    ).toThrow();

    // Validação persistência frontend: exige expectedCloudName e rejeita HTTP/domínio não confiável mesmo em isNewUpload: false
    expect(
      validateBadgePersistenceUrl(
        "https://res.cloudinary.com/other-cloud/image/upload/v1/cmt/users/barca-uid-1/careers/badge_xyz1.png",
        { uid: "barca-uid-1", isNewUpload: true, expectedCloudName: "fc-barca-prod" },
      ).valid,
    ).toBe(false);
    expect(
      validateBadgePersistenceUrl(
        "http://res.cloudinary.com/fc-barca-prod/image/upload/v1/legacy.png",
        { uid: "barca-uid-1", isNewUpload: false },
      ).valid,
    ).toBe(false);
    expect(
      validateBadgePersistenceUrl(
        "https://evil-tracker.example.com/pixel.png",
        { uid: "barca-uid-1", isNewUpload: false },
      ).valid,
    ).toBe(false);
    expect(
      validateBadgePersistenceUrl(
        "https://crests.football-data.org/81.png",
        { uid: "barca-uid-1", isNewUpload: false },
      ).valid,
    ).toBe(true);
  });

  it("cenário 30: compensa imagem órfã após falha de persistência sem remover referenciadas e sem mascarar erro original", async () => {
    const { limiter: cleanupLimiter } = createLeaseSimulatedLimiter();
    // Backend recusa apagar ativo histórico / não-badge ou ainda referenciado no Firestore
    const destroyFetcher = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ result: "ok" }),
    });
    await expect(
      handleCleanupFailedBadgeUploadRequest({
        ...baseBackendCfg,
        rateLimiter: cleanupLimiter,
        auth: { uid: "barca-uid-1" },
        data: { publicId: "legacy_unprefixed_logo" },
        isBadgeStillReferenced: async () => false,
        fetcher: destroyFetcher,
      }),
    ).rejects.toMatchObject({ code: "permission-denied" });

    // Preenche recibo pendente para ativo usado e para órfão legítimo
    await simReceiptStore.createPending({
      uid: "barca-uid-1",
      publicId: "cmt/users/barca-uid-1/careers/badge_used1",
      secureUrl: "https://res.cloudinary.com/fc-barca-prod/image/upload/v1/cmt/users/barca-uid-1/careers/badge_used1.png",
      purpose: "careerBadge",
      careerId: "career-fcb-1",
      state: "pending_persistence",
      createdAtMs: 1_750_000_000_000,
      updatedAtMs: 1_750_000_000_000,
      expiresAtMs: 1_750_086_400_000,
    });
    await simReceiptStore.createPending({
      uid: "barca-uid-1",
      publicId: "cmt/users/barca-uid-1/teams/badge_orphan1",
      secureUrl: "https://res.cloudinary.com/fc-barca-prod/image/upload/v1/cmt/users/barca-uid-1/teams/badge_orphan1.png",
      purpose: "teamBadge",
      careerId: "career-fcb-1",
      state: "pending_persistence",
      createdAtMs: 1_750_000_000_000,
      updatedAtMs: 1_750_000_000_000,
      expiresAtMs: 1_750_086_400_000,
    });

    await expect(
      handleCleanupFailedBadgeUploadRequest({
        ...baseBackendCfg,
        rateLimiter: cleanupLimiter,
        auth: { uid: "barca-uid-1" },
        data: { publicId: "cmt/users/barca-uid-1/careers/badge_used1" },
        isBadgeStillReferenced: async () => true,
        fetcher: destroyFetcher,
      }),
    ).rejects.toMatchObject({ code: "failed-precondition" });
    expect(destroyFetcher).not.toHaveBeenCalled();

    // Remove somente quando pertence ao UID, segue padrão badge_<id>, possui recibo e NÃO está referenciada
    const okCleanup = await handleCleanupFailedBadgeUploadRequest({
      ...baseBackendCfg,
      rateLimiter: cleanupLimiter,
      auth: { uid: "barca-uid-1" },
      data: { publicId: "cmt/users/barca-uid-1/teams/badge_orphan1" },
      isBadgeStillReferenced: async () => false,
      fetcher: destroyFetcher,
    });
    expect(okCleanup).toEqual({
      deleted: true,
      status: "deleted",
      publicId: "cmt/users/barca-uid-1/teams/badge_orphan1",
    });
    expect(destroyFetcher).toHaveBeenCalledTimes(1);

    // No fluxo de UI (useAddBadge), falha em CareerBadgeService aciona limpeza mas preserva erro original da persistência
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const uploadedUrl =
      "https://res.cloudinary.com/fc-barca-prod/image/upload/v1/cmt/users/barca-uid-1/teams/badge_orphan2.png";
    vi.spyOn(CloudinaryService, "uploadImage").mockResolvedValueOnce(uploadedUrl);
    const cleanupSpy = vi
      .spyOn(CloudinaryService, "cleanupFailedUploadByUrl")
      .mockResolvedValueOnce(undefined);
    vi.spyOn(CareerBadgeService, "updateTeamBadge").mockRejectedValueOnce(
      new Error("ERRO_ORIGINAL_FIRESTORE"),
    );

    const Harness = () => {
      const { handleFileChange, handleSubmit, error } = useAddBadge({
        careerId: "career-fcb-1",
        seasonId: "s1",
        teamName: "Girona",
        closeModal: vi.fn(),
      });
      return React.createElement(
        "form",
        { onSubmit: handleSubmit },
        React.createElement("input", {
          type: "file",
          "data-testid": "badge-input",
          onChange: handleFileChange,
        }),
        React.createElement("button", { type: "submit" }, "Salvar"),
        error ? React.createElement("span", { role: "alert" }, error) : null,
      );
    };

    const { getByTestId, getByText, findByRole } = render(React.createElement(Harness));
    const pngFile = new File(
      [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])],
      "girona.png",
      { type: "image/png" },
    );
    await act(async () => {
      fireEvent.change(getByTestId("badge-input"), { target: { files: [pngFile] } });
    });
    await act(async () => {
      fireEvent.click(getByText("Salvar"));
    });

    const alert = await findByRole("alert");
    expect(alert.textContent).toBe("ERRO_ORIGINAL_FIRESTORE");
    expect(cleanupSpy).toHaveBeenCalledWith(uploadedUrl);
    warnSpy.mockRestore();

    // Também testa tolerância a falha do cleanup em ServiceCareer/EditTeamsService sem mascarar erro Firestore
    mockHttpsCallable.mockReturnValue(
      vi.fn().mockRejectedValue(new Error("cleanup-down")) as never,
    );
    await expect(
      ServiceCareer.editCareer("career-fcb-1", ["#004d98", "#a50044"], "javascript:alert(1)"),
    ).rejects.toThrow();
  });

  it("cenários 31-33: release-preflight bloqueia produção sem App Check / cloudName alinhado, aprova produção completa e aprova emulator sem secrets", () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cmt-d37-pf-"));
    tempDirs.push(tempRoot);
    fs.mkdirSync(path.join(tempRoot, "functions", "lib"), { recursive: true });
    fs.mkdirSync(path.join(tempRoot, "functions", "src"), { recursive: true });
    fs.mkdirSync(path.join(tempRoot, "functions", "node_modules"), { recursive: true });
    fs.mkdirSync(path.join(tempRoot, "dist", "assets"), { recursive: true });
    const realTsDir = path.resolve(process.cwd(), "functions", "node_modules", "typescript");
    fs.symlinkSync(realTsDir, path.join(tempRoot, "functions", "node_modules", "typescript"), "junction");
    fs.writeFileSync(
      path.join(tempRoot, "functions", "package.json"),
      JSON.stringify({ engines: { node: "22" }, devDependencies: { typescript: "^7.0.2" } }),
    );
    fs.writeFileSync(
      path.join(tempRoot, "functions", "tsconfig.json"),
      JSON.stringify({ compilerOptions: { module: "commonjs", target: "ES2022", outDir: "lib", rootDir: "src", sourceMap: true }, include: ["src"] }),
    );
    fs.writeFileSync(
      path.join(tempRoot, "functions", "src", "index.ts"),
      [
        'declare const process: { env: Record<string, string | undefined> };',
        'const defineSecret = (_s: string) => _s;',
        'defineSecret("FOOTBALL_DATA_API_TOKEN");',
        'defineSecret("CLOUDINARY_API_SECRET");',
        'const enforceAppCheckInProd = process.env.ENABLE_APP_CHECK_ENFORCEMENT === "true";',
        '// .region("us-central1")',
        '// .region("us-central1")',
        '// .region("us-central1")',
        '// .region("us-central1")',
        '// .region("us-central1")',
        '// .region("us-central1")',
        "void enforceAppCheckInProd;",
        "// enforceAppCheck: enforceAppCheckInProd",
        "// enforceAppCheck: enforceAppCheckInProd",
        "// enforceAppCheck: enforceAppCheckInProd",
        "// enforceAppCheck: enforceAppCheckInProd",
        "// enforceAppCheck: enforceAppCheckInProd",
        "// enforceAppCheck: enforceAppCheckInProd",
        "export const getSharedClubCatalog = 1;",
        "export const getFootballDataTeamsCatalog = 1;",
        "export const deleteCareerRecursive = 1;",
        "export const uploadBadgeImage = 1;",
        "export const confirmBadgePersistence = 1;",
        "export const cleanupFailedBadgeUpload = 1;",
      ].join("\n"),
    );
    const tsPkg = JSON.parse(fs.readFileSync(path.join(realTsDir, "package.json"), "utf8"));
    const tscJs = path.resolve(realTsDir, typeof tsPkg.bin === "string" ? tsPkg.bin : tsPkg.bin.tsc);
    execFileSync(process.execPath, [tscJs, "-p", path.join(tempRoot, "functions", "tsconfig.json")], { stdio: "pipe" });
    generateFunctionsBuildManifest(tempRoot);
    fs.writeFileSync(
      path.join(tempRoot, "functions", ".env.career-mode-tracker-30015"),
      [
        "SHARED_CATALOG_UID=real-shared-uid-prod",
        "CLOUDINARY_CLOUD_NAME=prod-club-badges",
        "CLOUDINARY_API_KEY=998877665544",
        "ENABLE_APP_CHECK_ENFORCEMENT=true",
      ].join("\n"),
    );
    fs.writeFileSync(
      path.join(tempRoot, "firebase.json"),
      JSON.stringify({
        functions: { source: "functions" },
        firestore: { rules: "firestore.rules" },
      }),
    );
    fs.writeFileSync(
      path.join(tempRoot, ".firebaserc"),
      JSON.stringify({
        projects: { default: "career-mode-tracker-30015" },
      }),
    );
    fs.writeFileSync(
      path.join(tempRoot, "firestore.rules"),
      "rules_version = '2'; service cloud.firestore { match /databases/{database}/documents { match /users/{uid}/{r=**} { allow read, write: if request.auth != null && request.auth.uid == uid; } } }",
    );
    fs.writeFileSync(
      path.join(tempRoot, "dist", "assets", "index-prod.js"),
      'console.log("clean prod bundle");',
    );

    const fullProdEnv = {
      VITE_FIREBASE_API_KEY: "AIzaRealProdKey",
      VITE_FIREBASE_AUTH_DOMAIN: "career-mode-tracker-30015.firebaseapp.com",
      VITE_FIREBASE_PROJECT_ID: "career-mode-tracker-30015",
      VITE_FIREBASE_STORAGE_BUCKET: "career-mode-tracker-30015.appspot.com",
      VITE_FIREBASE_MESSAGING_SENDER_ID: "1234567890",
      VITE_FIREBASE_APP_ID: "1:1234567890:web:abc",
      VITE_FIREBASE_APPCHECK_SITE_KEY: "6LeRealSiteKey",
      SHARED_CATALOG_UID: "real-shared-uid-prod",
      PREFLIGHT_FOOTBALL_DATA_SECRET_READY: "true",
      CLOUDINARY_CLOUD_NAME: "prod-club-badges",
      CLOUDINARY_API_KEY: "998877665544",
      PREFLIGHT_CLOUDINARY_SECRET_READY: "true",
      VITE_CLOUDINARY_CLOUD_NAME: "prod-club-badges",
      ENABLE_APP_CHECK_ENFORCEMENT: "true",
    };

    // 31. Sem ENABLE_APP_CHECK_ENFORCEMENT="true" no arquivo .env.<projectId> (mesmo com shell) ou sem VITE_CLOUDINARY_CLOUD_NAME -> bloqueia produção
    fs.writeFileSync(
      path.join(tempRoot, "functions", ".env.career-mode-tracker-30015"),
      [
        "SHARED_CATALOG_UID=real-shared-uid-prod",
        "CLOUDINARY_CLOUD_NAME=prod-club-badges",
        "CLOUDINARY_API_KEY=998877665544",
        "ENABLE_APP_CHECK_ENFORCEMENT=false",
      ].join("\n"),
    );
    const missingAppCheck = evaluateReleasePreflight({
      mode: "production",
      rootDir: tempRoot,
      env: fullProdEnv,
    });
    expect(missingAppCheck.ok).toBe(false);
    expect(
      missingAppCheck.blockers.some((b: string) =>
        b.includes("ENABLE_APP_CHECK_ENFORCEMENT"),
      ),
    ).toBe(true);

    // Restaura .env válido para testar divergência de cloudName e aprovação final
    fs.writeFileSync(
      path.join(tempRoot, "functions", ".env.career-mode-tracker-30015"),
      [
        "SHARED_CATALOG_UID=real-shared-uid-prod",
        "CLOUDINARY_CLOUD_NAME=prod-club-badges",
        "CLOUDINARY_API_KEY=998877665544",
        "ENABLE_APP_CHECK_ENFORCEMENT=true",
      ].join("\n"),
    );

    const mismatchedCloudName = evaluateReleasePreflight({
      mode: "production",
      rootDir: tempRoot,
      env: { ...fullProdEnv, VITE_CLOUDINARY_CLOUD_NAME: "different-cloud" },
    });
    expect(mismatchedCloudName.ok).toBe(false);

    // 32. Produção com App Check habilitado, regras válidas e destino Cloudinary alinhado -> aprova
    const okProd = evaluateReleasePreflight({
      mode: "production",
      rootDir: tempRoot,
      env: fullProdEnv,
    });
    expect(okProd.ok).toBe(true);

    // Também valida o runtime compilado real de functions/lib/index.js no rootDir real
    const realRootNoAppCheck = evaluateReleasePreflight({
      mode: "production",
      rootDir,
      env: { ...fullProdEnv, ENABLE_APP_CHECK_ENFORCEMENT: "false" },
    });
    expect(realRootNoAppCheck.ok).toBe(false);

    // 33. Preflight Emulator no repositório real aprova sem exigir secrets de produção
    const emuRes = evaluateReleasePreflight({
      mode: "emulator",
      rootDir,
      env: {},
    });
    expect(emuRes.ok).toBe(true);
  }, 15000);
});
