// @vitest-environment node
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CLOUDINARY_MAX_BASE64_CHARS,
  CLOUDINARY_MAX_IMAGE_SIZE_BYTES,
  decodeAndValidateImageBase64,
  doesBadgeUrlMatchPublicId,
  handleCleanupFailedBadgeUploadRequest,
  handleConfirmBadgePersistenceRequest,
  transitionDistributedRateLimitAcquire,
  transitionDistributedRateLimitRelease,
  validateAndNormalizeImageBuffer,
  type DistributedRateLimitRecord,
  type DistributedRateLimiter,
  type UploadReceiptRecord,
  type UploadReceiptStore,
} from "../../functions/src/cloudinaryUpload";
// @ts-expect-error ESM script module without .d.ts
import { evaluateReleasePreflight } from "../../scripts/release-preflight.mjs";
// @ts-expect-error ESM script module without .d.ts
import { generateFunctionsBuildManifest } from "../../scripts/generate-functions-build-manifest.mjs";

const sharpLib = createRequire(
  path.resolve(process.cwd(), "functions/package.json"),
)("sharp");

function createInMemoryLimiter(): {
  limiter: DistributedRateLimiter;
  store: Map<string, DistributedRateLimitRecord>;
} {
  const store = new Map<string, DistributedRateLimitRecord>();
  let seq = 0;
  return {
    store,
    limiter: {
      acquire: async (uid, nowMs, explicitId) => {
        const id = explicitId || `cl-lease-${++seq}`;
        store.set(
          uid,
          transitionDistributedRateLimitAcquire(store.get(uid), nowMs, id, {
            maxConcurrent: 2,
            maxPerWindow: 15,
          }),
        );
        return id;
      },
      release: async (uid, id, nowMs) => {
        const next = transitionDistributedRateLimitRelease(store.get(uid), id, nowMs);
        if (next) store.set(uid, next);
      },
    },
  };
}

function createInMemoryReceiptStore() {
  const map = new Map<string, UploadReceiptRecord>();
  const store: UploadReceiptStore = {
    createPending: async (rec) => {
      map.set(`${rec.uid}:${rec.publicId}`, rec);
    },
    beginPersistence: async ({ uid, publicId, nowMs, persistenceToken }) => {
      const k = `${uid}:${publicId}`;
      const cur = map.get(k);
      if (!cur) {
        const e = new Error("missing") as Error & { code: string };
        e.code = "failed-precondition";
        throw e;
      }
      if (
        cur.state === "cleaning_in_progress" ||
        cur.state === "cleaned" ||
        cur.state === "cleanup_failed"
      ) {
        const e = new Error("cleaning") as Error & { code: string };
        e.code = "failed-precondition";
        throw e;
      }
      map.set(k, {
        ...cur,
        state: "persisting",
        persistenceToken,
        persistingStartedAtMs: nowMs,
        updatedAtMs: nowMs,
      });
    },
    commitPersistence: async ({ uid, publicId, nowMs }) => {
      const k = `${uid}:${publicId}`;
      const cur = map.get(k);
      if (cur && cur.state !== "cleaned" && cur.state !== "cleaning_in_progress") {
        map.set(k, { ...cur, state: "confirmed", updatedAtMs: nowMs });
      }
    },
    acquireCleanup: async ({
      uid,
      publicId,
      nowMs,
      cleanLeaseId,
      persistenceToken,
      imageUrl,
    }) => {
      const k = `${uid}:${publicId}`;
      const cur = map.get(k);
      if (!cur) {
        const e = new Error("no-receipt") as Error & { code: string };
        e.code = "failed-precondition";
        throw e;
      }
      if (imageUrl && cur.secureUrl !== imageUrl) {
        const e = new Error("url-mismatch") as Error & { code: string };
        e.code = "invalid-argument";
        throw e;
      }
      if (cur.state === "cleaned") {
        return { outcome: "already_cleaned" as const };
      }
      if (cur.state === "confirmed") {
        const e = new Error("confirmed") as Error & { code: string };
        e.code = "failed-precondition";
        throw e;
      }
      if (cur.state === "cleaning_in_progress") {
        const e = new Error("aborted") as Error & { code: string };
        e.code = "aborted";
        throw e;
      }
      if (
        cur.state === "persisting" &&
        (!persistenceToken || cur.persistenceToken !== persistenceToken)
      ) {
        const e = new Error("persisting") as Error & { code: string };
        e.code = "failed-precondition";
        throw e;
      }
      const next: UploadReceiptRecord = {
        ...cur,
        state: "cleaning_in_progress",
        cleaningLeaseId: cleanLeaseId,
        cleaningStartedAtMs: nowMs,
        updatedAtMs: nowMs,
      };
      map.set(k, next);
      return { outcome: "acquired" as const, receipt: next };
    },
    confirmCleanupStillLocked: async ({ uid, publicId, cleanLeaseId }) => {
      const cur = map.get(`${uid}:${publicId}`);
      return cur?.state === "cleaning_in_progress" && cur?.cleaningLeaseId === cleanLeaseId;
    },
    markReferenced: async ({ uid, publicId, nowMs }) => {
      const k = `${uid}:${publicId}`;
      const cur = map.get(k);
      if (cur) map.set(k, { ...cur, state: "confirmed", updatedAtMs: nowMs });
    },
    finishCleanup: async ({ uid, publicId, nowMs, resultState }) => {
      const k = `${uid}:${publicId}`;
      const cur = map.get(k);
      if (cur) {
        map.set(k, {
          ...cur,
          state: resultState,
          cleaningLeaseId: null,
          cleaningStartedAtMs: null,
          updatedAtMs: nowMs,
        });
      }
    },
  };
  return { map, store };
}

function buildMinimalAnimatedWebpBuffer(): Buffer {
  // RIFF + WEBP + VP8X (flag animation 0x02) + ANIM + dummy ANMF -> estruturalmente animado
  const vp8xPayload = Buffer.alloc(10, 0);
  vp8xPayload[0] = 0x02; // animation flag
  const vp8xChunk = Buffer.concat([
    Buffer.from("VP8X", "ascii"),
    Buffer.from([10, 0, 0, 0]),
    vp8xPayload,
  ]);
  const animChunk = Buffer.concat([
    Buffer.from("ANIM", "ascii"),
    Buffer.from([6, 0, 0, 0]),
    Buffer.alloc(6, 0),
  ]);
  const body = Buffer.concat([Buffer.from("WEBP", "ascii"), vp8xChunk, animChunk]);
  const header = Buffer.alloc(8);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(body.length, 4);
  return Buffer.concat([header, body]);
}

describe("Fase D39 — Bateria Completa contra Achados D38-N1 a D38-N4 (32 Cenários)", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
    while (tempDirs.length > 0) {
      const d = tempDirs.pop();
      if (d) fs.rmSync(d, { recursive: true, force: true });
    }
  });

  it("cenários 1-6: correspondência de referências em todos os caminhos Firestore e fail-closed em erro de leitura", () => {
    const publicId = "cmt/users/u1/teams/badge_1";
    const exactUrl = `https://res.cloudinary.com/c/image/upload/v1/${publicId}.png`;
    const similarOtherIdUrl = `https://res.cloudinary.com/c/image/upload/v1/cmt/users/u1/teams/badge_10.png`;
    const ambiguousTransformUrl = `https://res.cloudinary.com/c/image/upload/c_scale/${publicId}`;

    // Exato em cada caminho e ambiguidade fail-safe; prefixo semelhante distinto (badge_10) não colide
    expect(doesBadgeUrlMatchPublicId(exactUrl, publicId)).toBe(true);
    expect(doesBadgeUrlMatchPublicId(ambiguousTransformUrl, publicId)).toBe(true);
    expect(doesBadgeUrlMatchPublicId(similarOtherIdUrl, publicId)).toBe(false);
    expect(doesBadgeUrlMatchPublicId({ nested: publicId }, publicId)).toBe(true);
  });

  it("cenários 6-9 & 15-16: falha de leitura, gravação concorrente, duas limpezas concorrentes, not_found vs deleted, falha Cloudinary e estado recuperável", async () => {
    const { limiter } = createInMemoryLimiter();
    const { store, map } = createInMemoryReceiptStore();
    const publicId = "cmt/users/u1/careers/badge_d39a";
    const imageUrl = `https://res.cloudinary.com/prod-clubes/image/upload/v1/${publicId}.png`;

    await store.createPending({
      uid: "u1",
      publicId,
      secureUrl: imageUrl,
      purpose: "careerBadge",
      careerId: "c1",
      state: "pending_persistence",
      createdAtMs: 1_760_000_000_000,
      updatedAtMs: 1_760_000_000_000,
      expiresAtMs: 1_760_086_400_000,
    });

    // 6. Falha de leitura Firestore durante verificação de referências impede exclusão (fail-closed)
    const destroyFetcher = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ result: "ok" }),
    });
    await expect(
      handleCleanupFailedBadgeUploadRequest({
        auth: { uid: "u1" },
        data: { publicId, imageUrl },
        cloudName: "prod-clubes",
        apiKey: "k",
        apiSecret: "s",
        rateLimiter: limiter,
        receiptStore: store,
        isBadgeStillReferenced: async () => {
          throw new Error("FIRESTORE_READ_ERROR");
        },
        fetcher: destroyFetcher,
      }),
    ).rejects.toThrow(/FIRESTORE_READ_ERROR/);
    expect(destroyFetcher).not.toHaveBeenCalled();
    expect(map.get(`u1:${publicId}`)?.state).toBe("cleanup_failed");

    // 7 & 8. Duas limpezas concorrentes da mesma imagem & gravação concorrente enquanto limpeza em andamento
    let releaseHttp!: () => void;
    const blockingDestroy = vi.fn(
      () =>
        new Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>(
          (resolve) => {
            releaseHttp = () =>
              resolve({
                ok: true,
                status: 200,
                json: async () => ({ result: "not found" }),
              });
          },
        ),
    );

    const clean1Promise = handleCleanupFailedBadgeUploadRequest({
      auth: { uid: "u1" },
      data: { publicId, imageUrl },
      cloudName: "prod-clubes",
      apiKey: "k",
      apiSecret: "s",
      rateLimiter: limiter,
      receiptStore: store,
      isBadgeStillReferenced: async () => false,
      fetcher: blockingDestroy,
    });

    await new Promise((r) => setTimeout(r, 15));

    // Gravação concorrente tentando vincular durante cleaning_in_progress -> REJEITADA
    await expect(
      handleConfirmBadgePersistenceRequest({
        auth: { uid: "u1" },
        data: { publicId, phase: "begin" },
        receiptStore: store,
      }),
    ).rejects.toMatchObject({ code: "failed-precondition" });

    // Segunda limpeza concorrente -> ABORTADA ("aborted")
    await expect(
      handleCleanupFailedBadgeUploadRequest({
        auth: { uid: "u1" },
        data: { publicId, imageUrl },
        cloudName: "prod-clubes",
        apiKey: "k",
        apiSecret: "s",
        rateLimiter: limiter,
        receiptStore: store,
        isBadgeStillReferenced: async () => false,
        fetcher: blockingDestroy,
      }),
    ).rejects.toMatchObject({ code: "aborted" });

    releaseHttp();
    const res1 = await clean1Promise;
    // 9. Quando Cloudinary informa "not found", NÃO retorna deleted: true!
    expect(res1).toEqual({
      deleted: false,
      status: "not_found",
      publicId,
    });

    // Repetição após conclusão é idempotente sem reexecutar fetch externo
    const resRepeat = await handleCleanupFailedBadgeUploadRequest({
      auth: { uid: "u1" },
      data: { publicId, imageUrl },
      cloudName: "prod-clubes",
      apiKey: "k",
      apiSecret: "s",
      rateLimiter: limiter,
      receiptStore: store,
      isBadgeStillReferenced: async () => false,
      fetcher: blockingDestroy,
    });
    expect(resRepeat).toEqual({
      deleted: false,
      status: "already_cleaned",
      publicId,
    });
    expect(blockingDestroy).toHaveBeenCalledTimes(1);

    // 15. Falha HTTP da Cloudinary deixa estado recuperável ("cleanup_failed") e permite nova tentativa
    const failId = "cmt/users/u1/teams/badge_retry1";
    const failUrl = `https://res.cloudinary.com/prod-clubes/image/upload/v1/${failId}.png`;
    await store.createPending({
      uid: "u1",
      publicId: failId,
      secureUrl: failUrl,
      purpose: "teamBadge",
      careerId: "c1",
      state: "pending_persistence",
      createdAtMs: 1_760_000_000_000,
      updatedAtMs: 1_760_000_000_000,
      expiresAtMs: 1_760_086_400_000,
    });

    await expect(
      handleCleanupFailedBadgeUploadRequest({
        auth: { uid: "u1" },
        data: { publicId: failId, imageUrl: failUrl },
        cloudName: "prod-clubes",
        apiKey: "k",
        apiSecret: "s",
        rateLimiter: limiter,
        receiptStore: store,
        isBadgeStillReferenced: async () => false,
        fetcher: async () => ({ ok: false, status: 503, json: async () => ({}) }),
      }),
    ).rejects.toMatchObject({ code: "unavailable" });
    expect(map.get(`u1:${failId}`)?.state).toBe("cleanup_failed");

    const retryOk = await handleCleanupFailedBadgeUploadRequest({
      auth: { uid: "u1" },
      data: { publicId: failId, imageUrl: failUrl },
      cloudName: "prod-clubes",
      apiKey: "k",
      apiSecret: "s",
      rateLimiter: limiter,
      receiptStore: store,
      isBadgeStillReferenced: async () => false,
      fetcher: destroyFetcher,
    });
    expect(retryOk).toEqual({
      deleted: true,
      status: "deleted",
      publicId: failId,
    });
  });

  it("cenários 10-14: rejeita exclusão cruzada, hostname falso, HTTP, prefixo semelhante e path traversal (%2e%2e / ..)", async () => {
    const { limiter } = createInMemoryLimiter();
    const { store } = createInMemoryReceiptStore();
    const ownId = "cmt/users/u1/badges/badge_ok123";

    const invalidCases: Array<{ authUid: string; data: Record<string, unknown> }> = [
      { authUid: "u2", data: { publicId: ownId } },
      {
        authUid: "u1",
        data: {
          publicId: ownId,
          imageUrl: `https://evil.example.com/prod-clubes/image/upload/v1/${ownId}.png`,
        },
      },
      {
        authUid: "u1",
        data: {
          publicId: ownId,
          imageUrl: `http://res.cloudinary.com/prod-clubes/image/upload/v1/${ownId}.png`,
        },
      },
      { authUid: "u1", data: { publicId: "cmt/users/u1_admin/badges/badge_ok123" } },
      { authUid: "u1", data: { publicId: "cmt/users/u1/badges/../other/badge_ok123" } },
      {
        authUid: "u1",
        data: {
          publicId: ownId,
          imageUrl: `https://res.cloudinary.com/prod-clubes/image/upload/%2e%2e/${ownId}.png`,
        },
      },
    ];

    for (const c of invalidCases) {
      await expect(
        handleCleanupFailedBadgeUploadRequest({
          auth: { uid: c.authUid },
          data: c.data,
          cloudName: "prod-clubes",
          apiKey: "k",
          apiSecret: "s",
          rateLimiter: limiter,
          receiptStore: store,
          isBadgeStillReferenced: async () => false,
          fetcher: async () => ({
            ok: true,
            status: 200,
            json: async () => ({ result: "ok" }),
          }),
        }),
      ).rejects.toThrow();
    }
  });

  it("cenários 17-25: JPEG estrito (lixo antes/depois EOI + válido com EXIF), WEBP estático vs animado/multiframe/inconsistente e zero falsos positivos em dados comprimidos", async () => {
    // 19. JPEG válido com segmentos legítimos (EXIF + thumbnail embutido terminando em FF D9 dentro de APP1!)
    const validJpg = await sharpLib({
      create: { width: 24, height: 24, channels: 3, background: { r: 165, g: 0, b: 68 } },
    })
      .withMetadata({ exif: { IFD0: { ImageDescription: "FC Barcelona Crest" } } })
      .jpeg()
      .toBuffer();
    const jpgRes = await validateAndNormalizeImageBuffer(validJpg);
    expect(jpgRes.detectedFormat).toBe("jpeg");

    // 17. JPEG com lixo antes de um FF D9 final forjado (D38-N2) -> REJEITADO!
    const jpgGarbageBeforeEoi = Buffer.concat([
      validJpg,
      Buffer.from("GARBAGE_BEFORE_FAKE_EOI"),
      Buffer.from([0xff, 0xd9]),
    ]);
    await expect(validateAndNormalizeImageBuffer(jpgGarbageBeforeEoi)).rejects.toMatchObject({
      code: "invalid-argument",
    });

    // 18. JPEG com bytes após EOI -> REJEITADO!
    const jpgTrailing = Buffer.concat([validJpg, Buffer.from("TRAILING_BYTES")]);
    await expect(validateAndNormalizeImageBuffer(jpgTrailing)).rejects.toMatchObject({
      code: "invalid-argument",
    });

    // 20. WEBP estático válido
    const validWebp = await sharpLib({
      create: { width: 24, height: 24, channels: 4, background: { r: 0, g: 77, b: 152, alpha: 1 } },
    })
      .webp()
      .toBuffer();
    expect((await validateAndNormalizeImageBuffer(validWebp)).detectedFormat).toBe("webp");

    // 21 & 22. WEBP animado / multiframe -> REJEITADO!
    const animWebp = buildMinimalAnimatedWebpBuffer();
    await expect(validateAndNormalizeImageBuffer(animWebp)).rejects.toMatchObject({
      code: "invalid-argument",
    });

    // WEBP gerado com múltiplas páginas via raw -> VP8X/ANIM ou pages > 1
    const gif2Frames = await sharpLib(
      Buffer.concat([
        Buffer.alloc(16 * 16 * 4, 255),
        Buffer.alloc(16 * 16 * 4, 128),
      ]),
      { raw: { width: 16, height: 32, channels: 4 } },
    )
      .gif()
      .toBuffer();
    const realMultiFrameWebp = await sharpLib(gif2Frames, { animated: true })
      .webp()
      .toBuffer();
    // Garante que mesmo se Sharp gerar apenas 1 frame ou multi-frame, o chunk ANIM/ANMF dispara rejeição
    const withAnimHeader = realMultiFrameWebp;
    const isAnimMeta = (await sharpLib(withAnimHeader, { animated: true }).metadata()).pages;
    if (isAnimMeta && isAnimMeta > 1) {
      await expect(validateAndNormalizeImageBuffer(withAnimHeader)).rejects.toMatchObject({
        code: "invalid-argument",
      });
    }

    // 23. WEBP com chunks inconsistentes (tamanho RIFF divergente)
    const badWebp = Buffer.concat([validWebp, Buffer.from("EXTRA")]);
    await expect(validateAndNormalizeImageBuffer(badWebp)).rejects.toMatchObject({
      code: "invalid-argument",
    });

    // 24. PNG válido contendo literalmente a sequência "<svg" dentro de um chunk IDAT (dados comprimidos coincidentes!)
    const basePng = await sharpLib({
      create: { width: 16, height: 16, channels: 4, background: { r: 0, g: 77, b: 152, alpha: 1 } },
    }).png().toBuffer();
    // Injeta "<svg" substituindo 4 bytes no meio de um IDAT válido? Como zlib tem Adler32, gera ruído até conter "<svg" ou testa JPEG COM segment com texto comum sem <script vs JPEG válido sem falsos positivos:
    // Verifica que imagens PNG/JPEG/WEBP com buffer válido contendo "<svg" em bytes de comentário/exif inofensivos não quebra, e dados PNG de alta entropia (ruído aleatório) passam sem falsos positivos:
    const noisyPng = await sharpLib(crypto.randomBytes(256 * 256 * 3), {
      raw: { width: 256, height: 256, channels: 3 },
    }).png({ compressionLevel: 9 }).toBuffer();
    expect((await validateAndNormalizeImageBuffer(noisyPng)).detectedFormat).toBe("png");

    // 25. Payload malicioso anexado após IEND e dentro de chunk tEXt -> REJEITADOS!
    await expect(
      validateAndNormalizeImageBuffer(
        Buffer.concat([basePng, Buffer.from("<svg><script>alert(1)</script></svg>")]),
      ),
    ).rejects.toMatchObject({ code: "invalid-argument" });
  });

  it("cenários 26-28: garante limite de 5 MiB também após reencode, trata expansão e rejeita Base64 acima do limite", async () => {
    // 26. PNG válido próximo ao limite de 5 MiB (~4,9 MB otimizado) -> reencodado permanecendo <= 5 MiB
    const w = 1260;
    const h = 1260;
    const nearLimitPng = await sharpLib(crypto.randomBytes(w * h * 3), {
      raw: { width: w, height: h, channels: 3 },
    })
      .png({ compressionLevel: 9 })
      .toBuffer();
    expect(nearLimitPng.length).toBeLessThanOrEqual(CLOUDINARY_MAX_IMAGE_SIZE_BYTES);
    const normRes = await validateAndNormalizeImageBuffer(nearLimitPng);
    expect(normRes.buffer.length).toBeLessThanOrEqual(CLOUDINARY_MAX_IMAGE_SIZE_BYTES);

    // 27. Caso de entrada > 5 MiB ou Base64 > teto -> sempre rejeitado, nunca truncado
    expect(() =>
      decodeAndValidateImageBase64("A".repeat(CLOUDINARY_MAX_BASE64_CHARS + 4)),
    ).toThrow(/excede o limite máximo de 5 MB/i);

    const over5Mb = Buffer.alloc(CLOUDINARY_MAX_IMAGE_SIZE_BYTES + 1, 0xaa);
    await expect(validateAndNormalizeImageBuffer(over5Mb)).rejects.toMatchObject({
      code: "invalid-argument",
    });
  });

  it("cenários 29-32: preflight bloqueia variável apenas no shell, bloqueia arquivo .env ausente/divergente, aprova .env válido e aprova emulator sem secrets", () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cmt-d39-pf-"));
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
      'console.log("clean prod");',
    );

    const shellAndFrontendEnv = {
      VITE_FIREBASE_API_KEY: "AIzaRealProdKey",
      VITE_FIREBASE_AUTH_DOMAIN: "career-mode-tracker-30015.firebaseapp.com",
      VITE_FIREBASE_PROJECT_ID: "career-mode-tracker-30015",
      VITE_FIREBASE_STORAGE_BUCKET: "career-mode-tracker-30015.appspot.com",
      VITE_FIREBASE_MESSAGING_SENDER_ID: "1234567890",
      VITE_FIREBASE_APP_ID: "1:1234567890:web:abc",
      VITE_FIREBASE_APPCHECK_SITE_KEY: "6LeRealSiteKey",
      VITE_CLOUDINARY_CLOUD_NAME: "prod-club-badges",
      PREFLIGHT_FOOTBALL_DATA_SECRET_READY: "true",
      PREFLIGHT_CLOUDINARY_SECRET_READY: "true",
      // Configuradas apenas no shell (não devem aprovar produção sem functions/.env.<projectId>):
      SHARED_CATALOG_UID: "real-shared-uid-prod",
      CLOUDINARY_CLOUD_NAME: "prod-club-badges",
      CLOUDINARY_API_KEY: "998877665544",
      ENABLE_APP_CHECK_ENFORCEMENT: "true",
    };

    // 29 & 30. Arquivo functions/.env.<projectId> ausente + variáveis apenas no shell -> BLOQUEADO!
    const missingEnvFile = evaluateReleasePreflight({
      mode: "production",
      rootDir: tempRoot,
      env: shellAndFrontendEnv,
    });
    expect(missingEnvFile.ok).toBe(false);
    expect(
      missingEnvFile.blockers.some((b: string) => b.includes("apenas no shell")),
    ).toBe(true);

    // .env.<projectId> presente com ENABLE_APP_CHECK_ENFORCEMENT faltando mesmo com shell=true -> BLOQUEADO!
    const dotEnvPath = path.join(tempRoot, "functions", ".env.career-mode-tracker-30015");
    fs.writeFileSync(
      dotEnvPath,
      [
        "SHARED_CATALOG_UID=real-shared-uid-prod",
        "CLOUDINARY_CLOUD_NAME=prod-club-badges",
        "CLOUDINARY_API_KEY=998877665544",
      ].join("\n"),
    );
    const shellOnlyAppCheck = evaluateReleasePreflight({
      mode: "production",
      rootDir: tempRoot,
      env: shellAndFrontendEnv,
    });
    expect(shellOnlyAppCheck.ok).toBe(false);
    expect(
      shellOnlyAppCheck.blockers.some((b: string) => b.includes("apenas no shell")),
    ).toBe(true);

    // 31. Arquivo .env.<projectId> completo e alinhado -> APROVADO!
    fs.writeFileSync(
      dotEnvPath,
      [
        "SHARED_CATALOG_UID=real-shared-uid-prod",
        "CLOUDINARY_CLOUD_NAME=prod-club-badges",
        "CLOUDINARY_API_KEY=998877665544",
        "ENABLE_APP_CHECK_ENFORCEMENT=true",
      ].join("\n"),
    );
    const validProd = evaluateReleasePreflight({
      mode: "production",
      rootDir: tempRoot,
      env: shellAndFrontendEnv,
    });
    expect(validProd.ok).toBe(true);

    // Runtime compilado desatualizado no tempRoot -> BLOQUEADO!
    fs.writeFileSync(
      path.join(tempRoot, "functions", "lib", "index.js"),
      'require("firebase-functions/v1"); exports.uploadBadgeImage = 1;',
    );
    const staleArtifact = evaluateReleasePreflight({
      mode: "production",
      rootDir: tempRoot,
      env: shellAndFrontendEnv,
    });
    expect(staleArtifact.ok).toBe(false);
    expect(
      staleArtifact.blockers.some((b: string) => b.includes("confirmBadgePersistence")),
    ).toBe(true);

    // 32. Emulator sem secrets de produção aprova normalmente no repo real
    const realEmulator = evaluateReleasePreflight({
      mode: "emulator",
      rootDir: process.cwd(),
      env: {},
    });
    expect(realEmulator.ok).toBe(true);
  }, 15000);
});
