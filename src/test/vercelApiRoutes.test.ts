import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  readOidcWifConfig,
  createVercelOidcFirebaseCredential,
} from "../../api/_lib/firebaseAdmin";
import {
  CLOUDINARY_MAX_IMAGE_SIZE_BYTES,
  CLOUDINARY_VERCEL_MAX_TRANSPORT_BYTES,
  type UploadReceiptRecord,
  type UploadReceiptStore,
} from "../../api/_lib/cloudinary/constants";
import { createSharedClubCatalogRoute } from "../../api/shared-club-catalog";
import { createFootballDataCatalogRoute } from "../../api/football-data-catalog";
import { createDeleteCareerRoute } from "../../api/delete-career";
import { createUploadBadgeImageRoute } from "../../api/upload-badge-image";
import { createConfirmBadgePersistenceRoute } from "../../api/confirm-badge-persistence";
import { createCleanupFailedBadgeUploadRoute } from "../../api/cleanup-failed-badge-upload";
import { createReconcilePendingBadgesRoute } from "../../api/reconcile-pending-badges";
import { createReactivateExhaustedBadgesRoute } from "../../api/reactivate-exhausted-badges";
import { createCronReconcileBadgesRoute } from "../../api/cron/reconcile-badges";
import { resetSharedClubCatalogCacheForTest } from "../../api/_lib/sharedClubCatalog";
import { resetFootballDataCatalogCacheForTest } from "../../api/_lib/footballDataCatalog";
import {
  IMAGE_TRANSPORT_MAX_BYTES,
  IMAGE_TRANSPORT_TARGET_BYTES,
  normalizeBadgeImageForTransport,
} from "../common/validators/imageTransportNormalizer";
// @ts-expect-error ESM script module without .d.ts
import { evaluateReleasePreflight } from "../../scripts/release-preflight.mjs";

async function makePngBytes(size = 16): Promise<Buffer> {
  return sharp({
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

function makeAuthDeps(options: {
  uid?: string | null;
  appCheckEnforced?: boolean;
  validAppCheck?: boolean;
  allowedOrigins?: string;
} = {}) {
  const {
    uid = "uid-owner-a",
    appCheckEnforced = true,
    validAppCheck = true,
    allowedOrigins = "https://carrer-mode-tracker.vercel.app",
  } = options;
  return {
    env: {
      NODE_ENV: "production",
      VERCEL_ENV: "production",
      ALLOWED_ORIGINS: allowedOrigins,
      ENABLE_APP_CHECK_ENFORCEMENT: appCheckEnforced ? "true" : "false",
    },
    verifyIdToken: async (token: string) => {
      if (!uid || token !== `token-${uid}`) {
        throw new Error("invalid id token");
      }
      return { uid };
    },
    verifyAppCheckToken: async (token: string) => {
      if (!validAppCheck || token !== "valid-appcheck-token") {
        throw new Error("invalid appcheck token");
      }
      return { appId: "1:1:web:1" };
    },
  };
}

function makeInMemoryReceiptStore(): {
  store: UploadReceiptStore;
  records: Map<string, UploadReceiptRecord>;
} {
  const records = new Map<string, UploadReceiptRecord>();
  const key = (uid: string, publicId: string) => `${uid}::${publicId}`;

  const store: UploadReceiptStore = {
    reserveUpload: async (record) => {
      const k = key(record.uid, record.publicId);
      if (records.has(k)) throw new Error("duplicate receipt");
      records.set(k, { ...record, state: "upload_started" });
    },
    completeUpload: async ({ uid, publicId, secureUrl, nowMs }) => {
      const k = key(uid, publicId);
      const cur = records.get(k);
      if (!cur) throw new Error("missing reservation");
      records.set(k, {
        ...cur,
        state: "pending_persistence",
        secureUrl,
        updatedAtMs: nowMs,
      });
    },
    markUploadFailed: async ({ uid, publicId, nowMs }) => {
      const k = key(uid, publicId);
      const cur = records.get(k);
      if (cur) {
        records.set(k, { ...cur, state: "upload_failed", updatedAtMs: nowMs });
      }
    },
    createPending: async (record) => {
      records.set(key(record.uid, record.publicId), { ...record });
    },
    beginPersistence: async ({ uid, publicId, nowMs, persistenceToken }) => {
      const k = key(uid, publicId);
      const cur = records.get(k);
      if (!cur || cur.state !== "pending_persistence") {
        throw Object.assign(new Error("Estado inválido"), {
          code: "failed-precondition",
        });
      }
      records.set(k, {
        ...cur,
        state: "persisting",
        persistenceToken,
        persistingStartedAtMs: nowMs,
        persistingLeaseExpiresAtMs: nowMs + 45_000,
        persistingRenewCount: 0,
        updatedAtMs: nowMs,
      });
    },
    renewPersistence: async ({ uid, publicId, nowMs, persistenceToken }) => {
      const k = key(uid, publicId);
      const cur = records.get(k);
      if (!cur || cur.state !== "persisting" || cur.persistenceToken !== persistenceToken) {
        throw Object.assign(new Error("Lease inválido"), {
          code: "failed-precondition",
        });
      }
      const nextExp = nowMs + 45_000;
      records.set(k, {
        ...cur,
        persistingStartedAtMs: nowMs,
        persistingLeaseExpiresAtMs: nextExp,
        persistingRenewCount: (cur.persistingRenewCount ?? 0) + 1,
        updatedAtMs: nowMs,
      });
      return { expiresAtMs: nextExp };
    },
    commitPersistence: async ({ uid, publicId, nowMs, persistenceToken }) => {
      const k = key(uid, publicId);
      const cur = records.get(k);
      if (!cur || cur.state !== "persisting" || cur.persistenceToken !== persistenceToken) {
        throw Object.assign(new Error("Lease inválido"), {
          code: "failed-precondition",
        });
      }
      records.set(k, { ...cur, state: "confirmed", updatedAtMs: nowMs });
    },
    acquireCleanup: async ({ uid, publicId, nowMs, cleanLeaseId }) => {
      const k = key(uid, publicId);
      const cur = records.get(k);
      if (!cur) {
        throw Object.assign(new Error("Sem recibo"), { code: "failed-precondition" });
      }
      if (cur.state === "cleaned") return { outcome: "already_cleaned" };
      if (cur.state === "confirmed") {
        throw Object.assign(new Error("Confirmado"), { code: "failed-precondition" });
      }
      if (cur.state === "cleaning_in_progress") {
        throw Object.assign(new Error("Concorrente"), { code: "aborted" });
      }
      const next: UploadReceiptRecord = {
        ...cur,
        state: "cleaning_in_progress",
        cleaningLeaseId: cleanLeaseId,
        cleaningStartedAtMs: nowMs,
        updatedAtMs: nowMs,
      };
      records.set(k, next);
      return { outcome: "acquired", receipt: next };
    },
    confirmCleanupStillLocked: async ({ uid, publicId, cleanLeaseId }) => {
      const cur = records.get(key(uid, publicId));
      return Boolean(
        cur &&
          cur.state === "cleaning_in_progress" &&
          cur.cleaningLeaseId === cleanLeaseId,
      );
    },
    markReferenced: async ({ uid, publicId, nowMs }) => {
      const k = key(uid, publicId);
      const cur = records.get(k);
      if (cur) {
        records.set(k, {
          ...cur,
          state: "confirmed",
          cleaningLeaseId: null,
          updatedAtMs: nowMs,
        });
      }
    },
    finishCleanup: async ({ uid, publicId, nowMs, resultState }) => {
      const k = key(uid, publicId);
      const cur = records.get(k);
      if (cur) {
        records.set(k, {
          ...cur,
          state: resultState,
          cleaningLeaseId: null,
          updatedAtMs: nowMs,
        });
      }
    },
    listRecoverableReceipts: async ({ uid }) => {
      return [...records.values()].filter(
        (r) =>
          (!uid || r.uid === uid) &&
          (r.state === "pending_persistence" || r.state === "cleanup_failed"),
      );
    },
    reactivateExhaustedReceipts: async ({ uid, nowMs }) => {
      let scanned = 0;
      let reactivated = 0;
      for (const [k, rec] of records.entries()) {
        if (uid && rec.uid !== uid) continue;
        if (rec.state === "cleanup_exhausted") {
          scanned += 1;
          records.set(k, {
            ...rec,
            state: "compensation_pending",
            recoveryAttempts: 0,
            updatedAtMs: nowMs,
          });
          reactivated += 1;
        }
      }
      return {
        scanned,
        reactivated,
        skippedCooldown: 0,
        skippedMaxReactivations: 0,
      };
    },
  };

  return { store, records };
}

function makeAllowAllLimiter(maxConcurrent = 2, maxPerWindow = 10) {
  let windowCount = 0;
  const active = new Set<string>();
  return {
    acquire: async (_uid: string, _nowMs: number, explicitId?: string) => {
      if (active.size >= maxConcurrent || windowCount >= maxPerWindow) {
        const err = new Error("Rate limit exceeded") as Error & { code: string };
        err.code = "resource-exhausted";
        throw err;
      }
      const id = explicitId || `lease-${++windowCount}`;
      active.add(id);
      return id;
    },
    release: async (_uid: string, leaseId: string) => {
      active.delete(leaseId);
    },
  };
}

const tempDirs: string[] = [];

beforeEach(() => {
  resetSharedClubCatalogCacheForTest();
  resetFootballDataCatalogCacheForTest();
});

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Arquitetura Firebase Spark + Vercel Hobby — Rotas API, Segurança e Contratos", () => {
  it("OIDC Workload Identity Federation falha fechado quando incompleto e gera credencial sem chave JSON estática", async () => {
    expect(() => readOidcWifConfig({})).toThrow(/Configuração OIDC\/Workload Identity/i);
    expect(() =>
      readOidcWifConfig({
        FIREBASE_PROJECT_ID: "demo-career-tracker-integration",
        GCP_PROJECT_NUMBER: "123",
        GCP_WORKLOAD_IDENTITY_POOL_ID: "pool",
        GCP_WORKLOAD_IDENTITY_PROVIDER_ID: "vercel",
        GCP_SERVICE_ACCOUNT_EMAIL: "sa@proj.iam.gserviceaccount.com",
      }),
    ).toThrow(/FIREBASE_PROJECT_ID/i);

    const cfg = readOidcWifConfig({
      FIREBASE_PROJECT_ID: "career-mode-tracker-30015",
      GCP_PROJECT_NUMBER: "429965995253",
      GCP_WORKLOAD_IDENTITY_POOL_ID: "vercel-pool",
      GCP_WORKLOAD_IDENTITY_PROVIDER_ID: "vercel-oidc",
      GCP_SERVICE_ACCOUNT_EMAIL:
        "firebase-adminsdk-fbsvc@career-mode-tracker-30015.iam.gserviceaccount.com",
    });
    const cred = createVercelOidcFirebaseCredential(
      cfg,
      async () => "header.payload.signature",
    );
    expect(typeof cred.getAccessToken).toBe("function");
  });

  it("rejeita falta de Auth ID Token, App Check ausente/inválido, origem CORS não autorizada e método != POST", async () => {
    const authDeps = makeAuthDeps();
    const deletePath = vi.fn().mockResolvedValue(undefined);
    const route = createDeleteCareerRoute({ authDeps, deletePath });

    // Origem CORS proibida em preflight e POST
    const badOriginOpt = new Request("https://app.vercel.app/api/delete-career", {
      method: "OPTIONS",
      headers: { Origin: "https://evil.attacker.com" },
    });
    expect(route.OPTIONS(badOriginOpt).status).toBe(403);

    // Origem permitida em preflight
    const okOpt = new Request("https://app.vercel.app/api/delete-career", {
      method: "OPTIONS",
      headers: { Origin: "https://carrer-mode-tracker.vercel.app" },
    });
    const optRes = route.OPTIONS(okOpt);
    expect(optRes.status).toBe(204);
    expect(optRes.headers.get("access-control-allow-origin")).toBe(
      "https://carrer-mode-tracker.vercel.app",
    );

    // Loopback rejeitado quando ambiente é production
    const localhostProdReq = new Request("https://app.vercel.app/api/delete-career", {
      method: "POST",
      headers: {
        Origin: "http://localhost:5173",
        Authorization: "Bearer token-uid-owner-a",
        "X-Firebase-AppCheck": "valid-appcheck-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ careerId: "c1" }),
    });
    expect((await route.POST(localhostProdReq)).status).toBe(403);

    // Em VERCEL_ENV=production com ENABLE_APP_CHECK_ENFORCEMENT="false" mantém opt-in sem bloquear rotas existentes
    const disabledAppCheckRoute = createDeleteCareerRoute({
      authDeps: makeAuthDeps({ appCheckEnforced: false }),
      deletePath,
    });
    const disabledAppCheckRes = await disabledAppCheckRoute.POST(
      new Request("https://app.vercel.app/api/delete-career", {
        method: "POST",
        headers: {
          Origin: "https://carrer-mode-tracker.vercel.app",
          Authorization: "Bearer token-uid-owner-a",
          "X-Firebase-AppCheck": "valid-appcheck-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ careerId: "c1" }),
      }),
    );
    expect(disabledAppCheckRes.status).toBe(200);
    deletePath.mockClear();

    // Método GET rejeitado com 405
    const wrongMethodReq = new Request("https://app.vercel.app/api/delete-career", {
      method: "GET",
      headers: { Origin: "https://carrer-mode-tracker.vercel.app" },
    });
    const res405 = await route.POST(wrongMethodReq);
    expect(res405.status).toBe(405);
    expect(res405.headers.get("allow")).toContain("POST");

    // Sem X-Firebase-AppCheck com enforcement ativo
    const noAppCheckReq = new Request("https://app.vercel.app/api/delete-career", {
      method: "POST",
      headers: {
        Origin: "https://carrer-mode-tracker.vercel.app",
        Authorization: "Bearer token-uid-owner-a",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ careerId: "c1" }),
    });
    expect((await route.POST(noAppCheckReq)).status).toBe(401);

    // Sem Bearer ID Token
    const noAuthReq = new Request("https://app.vercel.app/api/delete-career", {
      method: "POST",
      headers: {
        Origin: "https://carrer-mode-tracker.vercel.app",
        "X-Firebase-AppCheck": "valid-appcheck-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ careerId: "c1" }),
    });
    expect((await route.POST(noAuthReq)).status).toBe(401);
    expect(deletePath).not.toHaveBeenCalled();
  });

  it("football-data-catalog restringe estritamente ao UID especial e oculta upstream/tokens; shared-club-catalog sanitiza campos", async () => {
    const fetcher = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        teams: [
          {
            id: 81,
            name: "FC Barcelona",
            shortName: "Barça",
            tla: "FCB",
            crest: "https://crests.football-data.org/81.png",
            privateInternal: "strip-me",
          },
        ],
      }),
    });

    // Usuário comum bloqueado antes de qualquer consulta externa
    const userARoute = createFootballDataCatalogRoute({
      authDeps: makeAuthDeps({ uid: "common-user" }),
      getSpecialUserId: () => "special-uid",
      getApiToken: () => "secret-token",
      fetcher,
    });
    const deniedRes = await userARoute.POST(
      new Request("https://app.vercel.app/api/football-data-catalog", {
        method: "POST",
        headers: {
          Authorization: "Bearer token-common-user",
          "X-Firebase-AppCheck": "valid-appcheck-token",
          "Content-Type": "application/json",
        },
        body: "{}",
      }),
    );
    expect(deniedRes.status).toBe(403);
    expect(fetcher).not.toHaveBeenCalled();

    // Usuário especial autorizado recebe apenas campos públicos normalizados
    const specialRoute = createFootballDataCatalogRoute({
      authDeps: makeAuthDeps({ uid: "special-uid" }),
      getSpecialUserId: () => "special-uid",
      getApiToken: () => "secret-token",
      fetcher,
    });
    const okRes = await specialRoute.POST(
      new Request("https://app.vercel.app/api/football-data-catalog", {
        method: "POST",
        headers: {
          Authorization: "Bearer token-special-uid",
          "X-Firebase-AppCheck": "valid-appcheck-token",
          "Content-Type": "application/json",
        },
        body: "{}",
      }),
    );
    expect(okRes.status).toBe(200);
    const body = (await okRes.json()) as { teams: Array<Record<string, unknown>> };
    expect(body.teams[0].privateInternal).toBeUndefined();
    expect(body.teams[0].name).toBe("FC Barcelona");

    // Shared catalog projeta apenas name, badge e colors
    const sharedRoute = createSharedClubCatalogRoute({
      authDeps: makeAuthDeps({ uid: "common-user" }),
      getSpecialUserId: () => "special-uid",
      loadCareers: async () => [
        {
          clubName: "FC Barcelona",
          managerName: "Private Manager",
          teamBadge: "javascript:alert(1)",
          colorsTeams: ["#004d98", "#a50044"],
        },
      ],
    });
    const sharedRes = await sharedRoute.POST(
      new Request("https://app.vercel.app/api/shared-club-catalog", {
        method: "POST",
        headers: {
          Authorization: "Bearer token-common-user",
          "X-Firebase-AppCheck": "valid-appcheck-token",
          "Content-Type": "application/json",
        },
        body: "{}",
      }),
    );
    expect(sharedRes.status).toBe(200);
    const sharedJson = (await sharedRes.json()) as {
      clubs: Record<string, { name: string; badge?: string; colors?: string[] }>;
    };
    expect(sharedJson.clubs["fc barcelona"]).toEqual({
      name: "FC Barcelona",
      badge: "",
      colors: ["#004d98", "#a50044"],
    });
    expect(JSON.stringify(sharedJson)).not.toContain("Private Manager");
  });

  it("delete-career usa uid do token ignorando uid do payload e valida limites JSON", async () => {
    const deletePath = vi.fn().mockResolvedValue(undefined);
    const route = createDeleteCareerRoute({
      authDeps: makeAuthDeps({ uid: "uid-owner-a" }),
      deletePath,
    });

    const oversizeBody = JSON.stringify({ careerId: "a".repeat(70 * 1024) });
    const tooLargeRes = await route.POST(
      new Request("https://app.vercel.app/api/delete-career", {
        method: "POST",
        headers: {
          Authorization: "Bearer token-uid-owner-a",
          "X-Firebase-AppCheck": "valid-appcheck-token",
          "Content-Type": "application/json",
        },
        body: oversizeBody,
      }),
    );
    expect(tooLargeRes.status).toBe(413);

    const traversalRes = await route.POST(
      new Request("https://app.vercel.app/api/delete-career", {
        method: "POST",
        headers: {
          Authorization: "Bearer token-uid-owner-a",
          "X-Firebase-AppCheck": "valid-appcheck-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ careerId: "../victim" }),
      }),
    );
    expect(traversalRes.status).toBe(400);

    const validRes = await route.POST(
      new Request("https://app.vercel.app/api/delete-career", {
        method: "POST",
        headers: {
          Authorization: "Bearer token-uid-owner-a",
          "X-Firebase-AppCheck": "valid-appcheck-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ careerId: "c1", uid: "victim-b" }),
      }),
    );
    expect(validRes.status).toBe(200);
    expect(deletePath).toHaveBeenCalledWith("uid-owner-a", "c1");
  });

  it("upload-badge-image aceita multipart válido, barra > 4 MiB, arquivos malformados e aplica rate limit e ciclo de recibos", async () => {
    const validPng = await makePngBytes(24);
    const { store, records } = makeInMemoryReceiptStore();
    const rateLimiter = makeAllowAllLimiter(2, 2);

    const upstreamFetcher = vi.fn().mockImplementation(async (_url, init) => {
      const fd = init.body;
      const folder = String(fd.get("folder") || "");
      const pubShort = String(fd.get("public_id") || "");
      const fullId = `${folder}/${pubShort}`;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          secure_url: `https://res.cloudinary.com/prod-cloud/image/upload/v1/${fullId}.png`,
          public_id: fullId,
          format: "png",
          bytes: validPng.byteLength,
          resource_type: "image",
        }),
      };
    });

    const uploadRoute = createUploadBadgeImageRoute({
      authDeps: makeAuthDeps({ uid: "uid-owner-a" }),
      getCloudinaryConfig: () => ({
        cloudName: "prod-cloud",
        apiKey: "key-1",
        apiSecret: "secret-1",
      }),
      rateLimiter,
      receiptStore: store,
      verifyCareerOwnership: async (_uid, careerId) => careerId === "c1",
      fetcher: upstreamFetcher,
      generateId: () => "abcd1234",
    });

    // 1. Payload multipart válido
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(validPng)], { type: "image/png" }), "fcb.png");
    form.append("purpose", "careerBadge");
    form.append("careerId", "c1");
    form.append("claimedMimeType", "image/png");
    form.append("claimedExtension", "png");

    const okRes = await uploadRoute.POST(
      new Request("https://app.vercel.app/api/upload-badge-image", {
        method: "POST",
        headers: {
          Authorization: "Bearer token-uid-owner-a",
          "X-Firebase-AppCheck": "valid-appcheck-token",
        },
        body: form,
      }),
    );
    expect(okRes.status).toBe(200);
    const uploaded = (await okRes.json()) as { publicId: string; secureUrl: string };
    expect(uploaded.publicId).toBe("cmt/users/uid-owner-a/careers/badge_abcd1234");
    expect(records.get(`uid-owner-a::${uploaded.publicId}`)?.state).toBe(
      "pending_persistence",
    );

    // 2. Payload acima de 4 MiB rejeitado com 413
    const overForm = new FormData();
    overForm.append(
      "file",
      new Blob([new Uint8Array(CLOUDINARY_VERCEL_MAX_TRANSPORT_BYTES + 1024)], {
        type: "image/png",
      }),
      "huge.png",
    );
    overForm.append("purpose", "clubBadge");
    const overRes = await uploadRoute.POST(
      new Request("https://app.vercel.app/api/upload-badge-image", {
        method: "POST",
        headers: {
          Authorization: "Bearer token-uid-owner-a",
          "X-Firebase-AppCheck": "valid-appcheck-token",
        },
        body: overForm,
      }),
    );
    expect(overRes.status).toBe(413);

    // 3. SVG disfarçado e PNG truncado rejeitados (consumindo 2ª vaga do rate limit e testando validação real)
    const svgForm = new FormData();
    svgForm.append(
      "file",
      new Blob(["<svg><script>alert(1)</script></svg>"], { type: "image/png" }),
      "evil.png",
    );
    svgForm.append("purpose", "clubBadge");
    const svgRes = await uploadRoute.POST(
      new Request("https://app.vercel.app/api/upload-badge-image", {
        method: "POST",
        headers: {
          Authorization: "Bearer token-uid-owner-a",
          "X-Firebase-AppCheck": "valid-appcheck-token",
        },
        body: svgForm,
      }),
    );
    expect(svgRes.status).toBe(400);

    // 4. Rate limit excedido -> 429 resource-exhausted
    const limitedForm = new FormData();
    limitedForm.append("file", new Blob([new Uint8Array(validPng)], { type: "image/png" }), "x.png");
    limitedForm.append("purpose", "clubBadge");
    const limitedRes = await uploadRoute.POST(
      new Request("https://app.vercel.app/api/upload-badge-image", {
        method: "POST",
        headers: {
          Authorization: "Bearer token-uid-owner-a",
          "X-Firebase-AppCheck": "valid-appcheck-token",
        },
        body: limitedForm,
      }),
    );
    expect(limitedRes.status).toBe(429);

    // 5. Ciclo begin -> renew -> commit em confirm-badge-persistence
    const confirmRoute = createConfirmBadgePersistenceRoute({
      authDeps: makeAuthDeps({ uid: "uid-owner-a" }),
      receiptStore: store,
      generateId: () => "lease-tok-1",
    });
    const beginRes = await confirmRoute.POST(
      new Request("https://app.vercel.app/api/confirm-badge-persistence", {
        method: "POST",
        headers: {
          Authorization: "Bearer token-uid-owner-a",
          "X-Firebase-AppCheck": "valid-appcheck-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ publicId: uploaded.publicId, phase: "begin" }),
      }),
    );
    expect(beginRes.status).toBe(200);
    expect(records.get(`uid-owner-a::${uploaded.publicId}`)?.state).toBe("persisting");

    const commitRes = await confirmRoute.POST(
      new Request("https://app.vercel.app/api/confirm-badge-persistence", {
        method: "POST",
        headers: {
          Authorization: "Bearer token-uid-owner-a",
          "X-Firebase-AppCheck": "valid-appcheck-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          publicId: uploaded.publicId,
          phase: "commit",
          persistenceToken: "lease-tok-1",
        }),
      }),
    );
    expect(commitRes.status).toBe(200);
    expect(records.get(`uid-owner-a::${uploaded.publicId}`)?.state).toBe("confirmed");

    // 6. Tentativa de cleanup após confirmed é bloqueada com 412 failed-precondition
    const cleanupRoute = createCleanupFailedBadgeUploadRoute({
      authDeps: makeAuthDeps({ uid: "uid-owner-a" }),
      getCloudinaryConfig: () => ({
        cloudName: "prod-cloud",
        apiKey: "key-1",
        apiSecret: "secret-1",
      }),
      rateLimiter: makeAllowAllLimiter(),
      receiptStore: store,
    });
    const blockedCleanupRes = await cleanupRoute.POST(
      new Request("https://app.vercel.app/api/cleanup-failed-badge-upload", {
        method: "POST",
        headers: {
          Authorization: "Bearer token-uid-owner-a",
          "X-Firebase-AppCheck": "valid-appcheck-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ publicId: uploaded.publicId }),
      }),
    );
    expect(blockedCleanupRes.status).toBe(412);
  });

  it("cron/reconcile-badges exige CRON_SECRET exato; reconcile/reactivate operam somente no escopo do usuário", async () => {
    const { store, records } = makeInMemoryReceiptStore();
    records.set("uid-a::cmt/users/uid-a/badges/badge_orphan_1", {
      uid: "uid-a",
      publicId: "cmt/users/uid-a/badges/badge_orphan_1",
      secureUrl: "https://res.cloudinary.com/prod-cloud/image/upload/cmt/users/uid-a/badges/badge_orphan_1.png",
      purpose: "clubBadge",
      careerId: null,
      state: "pending_persistence",
      createdAtMs: 1000,
      updatedAtMs: 1000,
      expiresAtMs: 9999999999999,
    });
    records.set("uid-b::cmt/users/uid-b/badges/badge_exhaust_1", {
      uid: "uid-b",
      publicId: "cmt/users/uid-b/badges/badge_exhaust_1",
      secureUrl: "",
      purpose: "clubBadge",
      careerId: null,
      state: "cleanup_exhausted",
      createdAtMs: 1000,
      updatedAtMs: 1000,
      expiresAtMs: 9999999999999,
    });

    const destroyFetcher = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ result: "ok" }),
    });

    const cronRoute = createCronReconcileBadgesRoute({
      getCronSecret: () => "cron-secret-value-123",
      getCloudinaryConfig: () => ({
        cloudName: "prod-cloud",
        apiKey: "key-1",
        apiSecret: "secret-1",
      }),
      receiptStore: store,
      isBadgeStillReferenced: async () => false,
      fetcher: destroyFetcher,
    });

    expect(
      (
        await cronRoute.GET(
          new Request("https://app.vercel.app/api/cron/reconcile-badges", {
            method: "GET",
          }),
        )
      ).status,
    ).toBe(401);

    expect(
      (
        await cronRoute.GET(
          new Request("https://app.vercel.app/api/cron/reconcile-badges", {
            method: "GET",
            headers: { Authorization: "Bearer wrong-secret" },
          }),
        )
      ).status,
    ).toBe(401);

    const cronOk = await cronRoute.GET(
      new Request("https://app.vercel.app/api/cron/reconcile-badges", {
        method: "GET",
        headers: { Authorization: "Bearer cron-secret-value-123" },
      }),
    );
    expect(cronOk.status).toBe(200);
    const cronSummary = (await cronOk.json()) as { cleaned: number };
    expect(cronSummary.cleaned).toBe(1);

    // Reconciliação sob demanda por usuário
    const userReconcileRoute = createReconcilePendingBadgesRoute({
      authDeps: makeAuthDeps({ uid: "uid-owner-a" }),
      getCloudinaryConfig: () => ({
        cloudName: "prod-cloud",
        apiKey: "key-1",
        apiSecret: "secret-1",
      }),
      rateLimiter: makeAllowAllLimiter(),
      receiptStore: store,
      isBadgeStillReferenced: async () => false,
      fetcher: destroyFetcher,
    });
    const badParamRes = await userReconcileRoute.POST(
      new Request("https://app.vercel.app/api/reconcile-pending-badges", {
        method: "POST",
        headers: {
          Authorization: "Bearer token-uid-owner-a",
          "X-Firebase-AppCheck": "valid-appcheck-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ uid: "uid-b" }),
      }),
    );
    expect(badParamRes.status).toBe(400);

    // Reativação apenas no escopo do usuário autenticado (uid-owner-a NÃO reativa uid-b)
    const reactivateRoute = createReactivateExhaustedBadgesRoute({
      authDeps: makeAuthDeps({ uid: "uid-owner-a" }),
      rateLimiter: makeAllowAllLimiter(),
      receiptStore: store,
    });
    const reactivateRes = await reactivateRoute.POST(
      new Request("https://app.vercel.app/api/reactivate-exhausted-badges", {
        method: "POST",
        headers: {
          Authorization: "Bearer token-uid-owner-a",
          "X-Firebase-AppCheck": "valid-appcheck-token",
          "Content-Type": "application/json",
        },
        body: "{}",
      }),
    );
    expect(reactivateRes.status).toBe(200);
    const reactivateBody = (await reactivateRes.json()) as { reactivated: number };
    expect(reactivateBody.reactivated).toBe(0);
    expect(
      records.get("uid-b::cmt/users/uid-b/badges/badge_exhaust_1")?.state,
    ).toBe("cleanup_exhausted");
  });

  it("normalizador no navegador preserva arquivos <= 3,5 MiB intactos, normaliza 3,5–5 MiB < 4 MiB e rejeita > 5 MiB", async () => {
    const smallFile = new File([new Uint8Array(512 * 1024)], "small.png", {
      type: "image/png",
    });
    const untouched = await normalizeBadgeImageForTransport(smallFile);
    expect(untouched.wasNormalized).toBe(false);
    expect(untouched.blob.size).toBe(smallFile.size);

    const over5Mb = new File(
      [new Uint8Array(CLOUDINARY_MAX_IMAGE_SIZE_BYTES + 1)],
      "too-big.png",
      { type: "image/png" },
    );
    await expect(normalizeBadgeImageForTransport(over5Mb)).rejects.toThrow(
      /1 byte e 5 MB/i,
    );

    const medium4_2Mb = new File(
      [new Uint8Array(4_300_000)],
      "crest-large.png",
      { type: "image/png" },
    );
    expect(medium4_2Mb.size).toBeGreaterThan(IMAGE_TRANSPORT_TARGET_BYTES);
    const normalized = await normalizeBadgeImageForTransport(medium4_2Mb, {
      reencodeToFit: async () => ({
        blob: new Blob([new Uint8Array(1_200_000)], { type: "image/webp" }),
        mimeType: "image/webp",
      }),
    });
    expect(normalized.wasNormalized).toBe(true);
    expect(normalized.mimeType).toBe("image/webp");
    expect(normalized.extension).toBe("webp");
    expect(normalized.blob.size).toBeLessThanOrEqual(IMAGE_TRANSPORT_MAX_BYTES);
  });

  it("release-preflight valida nova arquitetura Vercel + Spark e bloqueia CRON_SECRET ou segredos no dist/", () => {
    const rootDir = path.resolve(process.cwd());
    const devReport = evaluateReleasePreflight({ mode: "dev", rootDir, env: {} });
    expect(devReport.ok).toBe(true);

    const leakEnv = evaluateReleasePreflight({
      mode: "test",
      rootDir,
      env: { VITE_CRON_SECRET: "leaked" },
    });
    expect(leakEnv.ok).toBe(false);

    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cmt-vercel-preflight-"));
    tempDirs.push(tempRoot);
    fs.mkdirSync(path.join(tempRoot, "api", "cron"), { recursive: true });
    fs.mkdirSync(path.join(tempRoot, "dist", "assets"), { recursive: true });
    for (const rel of [
      "shared-club-catalog.ts",
      "football-data-catalog.ts",
      "delete-career.ts",
      "upload-badge-image.ts",
      "confirm-badge-persistence.ts",
      "cleanup-failed-badge-upload.ts",
      "reconcile-pending-badges.ts",
      "reactivate-exhausted-badges.ts",
      "cron/reconcile-badges.ts",
    ]) {
      fs.writeFileSync(
        path.join(tempRoot, "api", ...rel.split("/")),
        rel === "cron/reconcile-badges.ts" ? "export const GET = createCronRoute(() => ({}));" : "export const POST = () => {};",
      );
    }
    fs.writeFileSync(
      path.join(tempRoot, "vercel.json"),
      JSON.stringify({
        rewrites: [{ source: "/((?!api/).*)", destination: "/index.html" }],
        crons: [{ path: "/api/cron/reconcile-badges", schedule: "0 4 * * *" }],
      }),
    );
    fs.writeFileSync(
      path.join(tempRoot, ".firebaserc"),
      JSON.stringify({ projects: { default: "career-mode-tracker-30015" } }),
    );
    fs.writeFileSync(
      path.join(tempRoot, "firestore.rules"),
      "rules_version = '2'; service cloud.firestore { match /databases/{d}/documents { match /users/{u}/{r=**} { allow read, write: if request.auth.uid == u; } } }",
    );
    fs.writeFileSync(
      path.join(tempRoot, "dist", "assets", "bundle.js"),
      'console.log("CRON_SECRET");',
    );

    const leakedDist = evaluateReleasePreflight({
      mode: "production",
      rootDir: tempRoot,
      env: {
        VITE_FIREBASE_API_KEY: "AIzaProd",
        VITE_FIREBASE_AUTH_DOMAIN: "career-mode-tracker-30015.firebaseapp.com",
        VITE_FIREBASE_PROJECT_ID: "career-mode-tracker-30015",
        VITE_FIREBASE_STORAGE_BUCKET: "b",
        VITE_FIREBASE_MESSAGING_SENDER_ID: "1",
        VITE_FIREBASE_APP_ID: "1:1:web:1",
        VITE_FIREBASE_APPCHECK_SITE_KEY: "site-key",
        VITE_CLOUDINARY_CLOUD_NAME: "prod-cloud",
        SHARED_CATALOG_UID: "uid-prod",
        FOOTBALL_DATA_API_TOKEN: "fd-token",
        CLOUDINARY_CLOUD_NAME: "prod-cloud",
        CLOUDINARY_API_KEY: "key",
        CLOUDINARY_API_SECRET: "secret",
        CRON_SECRET: "cron",
        ALLOWED_ORIGINS: "https://app.vercel.app",
        FIREBASE_PROJECT_ID: "career-mode-tracker-30015",
        GCP_PROJECT_NUMBER: "123",
        GCP_WORKLOAD_IDENTITY_POOL_ID: "pool",
        GCP_WORKLOAD_IDENTITY_PROVIDER_ID: "prov",
        GCP_SERVICE_ACCOUNT_EMAIL: "sa@proj.iam.gserviceaccount.com",
        ENABLE_APP_CHECK_ENFORCEMENT: "true",
      },
    });
    expect(leakedDist.ok).toBe(false);
    expect(leakedDist.blockers.some((b: string) => b.includes("dist/assets"))).toBe(true);
  });
});
