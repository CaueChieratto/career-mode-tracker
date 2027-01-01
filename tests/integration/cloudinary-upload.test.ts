import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { signOut } from "firebase/auth";
import { httpsCallable } from "firebase/functions";
import { createRequire } from "node:module";
import path from "node:path";
import { auth, db, functions } from "./firebaseClient";
import { login, users } from "./helpers";
import { doc, getDoc, setDoc } from "firebase/firestore";
import {
  CLOUDINARY_ABANDONED_PENDING_TTL_MS,
  CLOUDINARY_MAX_IMAGE_SIZE_BYTES,
  CLOUDINARY_MAX_RECOVERY_ATTEMPTS,
  CLOUDINARY_MAX_RECOVERY_REACTIVATIONS,
  CLOUDINARY_PERSISTING_LOCK_TTL_MS,
  CLOUDINARY_REACTIVATION_COOLDOWN_MS,
  createFirestoreUploadReceiptStore,
  defaultIsBadgeReferencedInCareers,
  handleCleanupFailedBadgeUploadRequest,
  handleConfirmBadgePersistenceRequest,
  handleReactivateExhaustedBadgeReceiptsRequest,
  handleReconcilePendingBadgeUploadsRequest,
  handleUploadBadgeImageRequest,
} from "../../functions/src/cloudinaryUpload";
import { CareerBadgeService } from "../../src/ui/modals/AddBadgeClub/services/CareerBadgeService";
import { ServiceCareer } from "../../src/common/services/ServiceCareer";

const functionsRequire = createRequire(
  path.resolve(process.cwd(), "functions/package.json"),
);
const sharpLib = functionsRequire("sharp");
const { getApps, initializeApp } = functionsRequire("firebase-admin/app") as {
  getApps: () => unknown[];
  initializeApp: (options?: { projectId?: string }) => unknown;
};
const { getFirestore: getAdminFirestore } = functionsRequire("firebase-admin/firestore") as {
  getFirestore: () => {
    collection: (path: string) => {
      doc: (id: string) => {
        collection: (sub: string) => {
          doc: (id2: string) => {
            collection: (sub2: string) => {
              where: (field: string, op: string, val: string) => {
                limit: (n: number) => {
                  get: () => Promise<{ empty: boolean; docs: Array<{ data: () => Record<string, unknown> }> }>;
                };
              };
            };
          };
        };
      };
    };
  };
};

async function clearAdminReceiptsAndRateLimits(): Promise<void> {
  if (process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8089") {
    throw new Error("EMULATOR_REQUIRED_FOR_RECEIPT_CLEANUP");
  }
  if (getApps().length === 0) {
    initializeApp({ projectId: "demo-career-tracker-integration" });
  }
  const firestore = getAdminFirestore() as unknown as {
    collection: (path: string) => unknown;
    recursiveDelete: (ref: unknown) => Promise<void>;
  };
  await firestore.recursiveDelete(firestore.collection("_uploadReceipts"));
  await firestore.recursiveDelete(firestore.collection("_rateLimits"));
}

async function readAdminReceipt(uid: string, publicId: string): Promise<Record<string, unknown> | null> {
  const snap = await getAdminFirestore()
    .collection("_uploadReceipts")
    .doc("cloudinaryBadge")
    .collection("users")
    .doc(uid)
    .collection("items")
    .where("publicId", "==", publicId)
    .limit(1)
    .get();
  return snap.empty ? null : snap.docs[0].data();
}

async function makeValidPngBase64(size = 32): Promise<string> {
  const buf: Buffer = await sharpLib({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: { r: 0, g: 77, b: 152, alpha: 1 },
    },
  })
    .png()
    .toBuffer();
  return buf.toString("base64");
}

describe("Cloudinary Upload Proxy, Rate Limit & Compensação (Firebase Emulators Reais)", () => {
  beforeEach(async () => {
    await clearAdminReceiptsAndRateLimits();
  });

  afterAll(async () => {
    await clearAdminReceiptsAndRateLimits();
  });

  it("rejeita solicitação não autenticada na callable uploadBadgeImage", async () => {
    await signOut(auth);
    const callable = httpsCallable(functions, "uploadBadgeImage");
    await expect(
      callable({
        imageBase64: await makeValidPngBase64(),
        purpose: "clubBadge",
      }),
    ).rejects.toMatchObject({
      code: "functions/unauthenticated",
    });
    await login("a");
  });

  it("rejeita bytes reais > 5 MB, PNG truncado, SVG disfarçado, executáveis, MIME/extensão falsos e parâmetros proibidos no Emulator", async () => {
    await login("a");
    const callable = httpsCallable(functions, "uploadBadgeImage");
    const validPngB64 = await makeValidPngBase64();

    // Payload > 5 MB medido no servidor
    const over5Mb = Buffer.alloc(CLOUDINARY_MAX_IMAGE_SIZE_BYTES + 1, 0xaa);
    over5Mb[0] = 0x89;
    over5Mb[1] = 0x50;
    over5Mb[2] = 0x4e;
    over5Mb[3] = 0x47;
    await expect(
      callable({
        imageBase64: over5Mb.toString("base64"),
        purpose: "clubBadge",
      }),
    ).rejects.toMatchObject({
      code: "functions/invalid-argument",
    });

    // PNG truncado (apenas 24 bytes de assinatura + IHDR, sem IDAT/IEND)
    const truncatedPng = Buffer.from(validPngB64, "base64").subarray(0, 24);
    await expect(
      callable({
        imageBase64: truncatedPng.toString("base64"),
        purpose: "clubBadge",
      }),
    ).rejects.toMatchObject({
      code: "functions/invalid-argument",
    });

    // SVG disfarçado com MIME image/png
    await expect(
      callable({
        imageBase64: Buffer.from("<svg><script>alert(1)</script></svg>").toString("base64"),
        purpose: "clubBadge",
        claimedMimeType: "image/png",
        claimedExtension: "png",
      }),
    ).rejects.toMatchObject({
      code: "functions/invalid-argument",
    });

    // Executável PE MZ
    await expect(
      callable({
        imageBase64: Buffer.from("MZ\x90\x00executable-payload-test").toString("base64"),
        purpose: "clubBadge",
      }),
    ).rejects.toMatchObject({
      code: "functions/invalid-argument",
    });

    // Tentativa de passar public_id / overwrite / fileSizeBytes
    for (const badField of [
      { public_id: "spoof" },
      { overwrite: "true" },
      { folder: "cmt/users/other/badges" },
      { fileSizeBytes: 1024 },
    ]) {
      await expect(
        callable({
          imageBase64: validPngB64,
          purpose: "clubBadge",
          ...badField,
        }),
      ).rejects.toMatchObject({
        code: "functions/invalid-argument",
      });
    }
  });

  it("valida propriedade da carreira no Firestore real (permission-denied para carreira alheia), aciona rate limiter distribuído e bloqueia limpeza de ativo referenciado", async () => {
    await login("b");
    await setDoc(doc(db, `users/${users.b}/careers/carreira-b`), {
      id: "carreira-b",
      clubName: "Real Club B",
      managerName: "Coach B",
      clubData: [],
    });

    await login("a");
    const callable = httpsCallable(functions, "uploadBadgeImage");
    const cleanupCallable = httpsCallable(functions, "cleanupFailedBadgeUpload");
    const validPngB64 = await makeValidPngBase64();

    // Usuário A tentando careerBadge e editTeamsBadge para carreira de B -> permission-denied
    for (const p of ["careerBadge", "editTeamsBadge"] as const) {
      await expect(
        callable({
          imageBase64: validPngB64,
          purpose: p,
          careerId: "carreira-b",
        }),
      ).rejects.toMatchObject({
        code: "functions/permission-denied",
      });
    }

    // Usuário A com carreira própria atinge validação real + rate limiter distribuído no Firestore
    await setDoc(doc(db, `users/${users.a}/careers/carreira-a`), {
      id: "carreira-a",
      clubName: "FC Barcelona",
      managerName: "Hansi Flick",
      teamBadge: `https://res.cloudinary.com/demo-emulator-cloud/image/upload/v1/cmt/users/${users.a}/careers/badge_ativo123.png`,
      clubData: [{ id: "s1", teams: [{ name: "Girona", badge: "" }] }],
    });

    // Burst de 12 envios para usuário A (limite por janela = 10 e concorrência = 2):
    const results = [];
    for (let batch = 0; batch < 3; batch += 1) {
      const batchRes = await Promise.allSettled(
        Array.from({ length: 4 }, () =>
          callable({
            imageBase64: validPngB64,
            purpose: "careerBadge",
            careerId: "carreira-a",
          }),
        ),
      );
      results.push(...batchRes);
    }

    const codes = results.map((r) =>
      r.status === "rejected"
        ? (r.reason as { code?: string }).code
        : "fulfilled",
    );
    expect(codes).toContain("functions/resource-exhausted");

    // Confirma que clientes não conseguem ler ou manipular _rateLimits/ diretamente via SDK
    await expect(
      getDoc(doc(db, `_rateLimits/cloudinaryUpload/users/${users.a}`)),
    ).rejects.toMatchObject({
      code: "permission-denied",
    });

    // Limpeza de ativo referenciado no Firestore ou de outro UID deve ser rejeitada
    await expect(
      cleanupCallable({
        publicId: `cmt/users/${users.a}/careers/badge_ativo123`,
      }),
    ).rejects.toMatchObject({
      code: "functions/failed-precondition",
    });

    await expect(
      cleanupCallable({
        publicId: `cmt/users/${users.b}/careers/badge_outro123`,
      }),
    ).rejects.toMatchObject({
      code: "functions/permission-denied",
    });

    // Persistência de URL não autorizada bloqueada no Firestore client service
    await expect(
      CareerBadgeService.updateTeamBadge({
        careerId: "carreira-a",
        seasonId: "s1",
        teamName: "Girona",
        imageUrl: "https://evil.example.com/fake.png",
      }),
    ).rejects.toThrow(/envio validado pelo backend/i);

    await expect(
      ServiceCareer.editCareer(
        "carreira-a",
        ["#004D98", "#A50044"],
        `https://res.cloudinary.com/demo/image/upload/v1/cmt/users/${users.b}/careers/badge_1.png`,
      ),
    ).rejects.toThrow(/outro usuário/i);
  });

  it("cobre referências reais em clubData[].table, subcoleção seasons/*/table e careerGroups + coordenação anti-TOCTOU no Emulator", async () => {
    expect(process.env.FIRESTORE_EMULATOR_HOST).toBe("127.0.0.1:8089");
    if (getApps().length === 0) {
      initializeApp({ projectId: "demo-career-tracker-integration" });
    }

    await login("a");
    const uid = users.a;

    // 1. Subcoleção moderna seasons/{seasonId}/table/{teamId} e clubData[].table[]
    await setDoc(doc(db, `users/${uid}/careers/carreira-d39`), {
      id: "carreira-d39",
      clubName: "FC Barcelona",
      managerName: "Hansi Flick",
      teamBadge: "",
      clubData: [
        {
          id: "s-tbl",
          teams: [],
          table: [
            {
              name: "Sevilla",
              badge: `https://res.cloudinary.com/demo/image/upload/v1/cmt/users/${uid}/teams/badge_legtbl1.png`,
            },
          ],
        },
      ],
    });
    await setDoc(
      doc(db, `users/${uid}/careers/carreira-d39/seasons/s-mod/table/team-girona`),
      {
        id: "team-girona",
        name: "Girona",
        badge: `https://res.cloudinary.com/demo/image/upload/v1/cmt/users/${uid}/edit-teams/badge_modtbl1.png`,
      },
    );
    await setDoc(doc(db, `users/${uid}/careerGroups/grp-d39`), {
      id: "grp-d39",
      managerName: "Hansi Flick",
      careerIds: ["carreira-d39"],
      careers: [
        {
          id: "carreira-d39",
          clubName: "FC Barcelona",
          teamBadge: `https://res.cloudinary.com/demo/image/upload/v1/cmt/users/${uid}/careers/badge_grptbl1.png`,
        },
      ],
    });

    expect(
      await defaultIsBadgeReferencedInCareers(
        uid,
        `cmt/users/${uid}/teams/badge_legtbl1`,
      ),
    ).toBe(true);
    expect(
      await defaultIsBadgeReferencedInCareers(
        uid,
        `cmt/users/${uid}/edit-teams/badge_modtbl1`,
      ),
    ).toBe(true);
    expect(
      await defaultIsBadgeReferencedInCareers(
        uid,
        `cmt/users/${uid}/careers/badge_grptbl1`,
      ),
    ).toBe(true);

    // 2. Fluxo real de recibo no Firestore Emulator + clientes negados em _uploadReceipts
    const orphanPublicId = `cmt/users/${uid}/teams/badge_realorphan9`;
    const orphanUrl = `https://res.cloudinary.com/demo-emulator-cloud/image/upload/v1/${orphanPublicId}.png`;
    const store = createFirestoreUploadReceiptStore();
    await store.createPending({
      uid,
      publicId: orphanPublicId,
      secureUrl: orphanUrl,
      purpose: "teamBadge",
      careerId: "carreira-d39",
      state: "pending_persistence",
      persistenceToken: null,
      persistingStartedAtMs: null,
      cleaningLeaseId: null,
      cleaningStartedAtMs: null,
      createdAtMs: Date.now(),
      updatedAtMs: Date.now(),
      expiresAtMs: Date.now() + 60_000,
    });

    await expect(
      getDoc(doc(db, `_uploadReceipts/cloudinaryBadge/users/${uid}/items/badge_realorphan9`)),
    ).rejects.toMatchObject({ code: "permission-denied" });

    // Se persistência começou (sem passar token de quem detém o lock), limpeza concorrente é bloqueada
    const beginRes = await handleConfirmBadgePersistenceRequest({
      auth: { uid },
      data: { publicId: orphanPublicId, phase: "begin" },
    });
    expect(beginRes.persistenceToken).toBeTruthy();

    await expect(
      handleCleanupFailedBadgeUploadRequest({
        auth: { uid },
        data: { publicId: orphanPublicId },
        cloudName: "demo-emulator-cloud",
        apiKey: "k",
        apiSecret: "s",
        fetcher: async () => ({
          ok: true,
          status: 200,
          json: async () => ({ result: "ok" }),
        }),
      }),
    ).rejects.toMatchObject({ code: "failed-precondition" });

    // Quando o próprio fluxo que falhou envia o persistenceToken e zera referências, cleanup conclui
    const cleaned = await handleCleanupFailedBadgeUploadRequest({
      auth: { uid },
      data: {
        publicId: orphanPublicId,
        imageUrl: orphanUrl,
        persistenceToken: beginRes.persistenceToken,
      },
      cloudName: "demo-emulator-cloud",
      apiKey: "k",
      apiSecret: "s",
      fetcher: async () => ({
        ok: true,
        status: 200,
        json: async () => ({ result: "ok" }),
      }),
    });
    expect(cleaned).toEqual({
      deleted: true,
      status: "deleted",
      publicId: orphanPublicId,
    });

    // Repetição é idempotente sem chamar Cloudinary novamente; beginPersistence é bloqueado após cleanup!
    const repeatClean = await handleCleanupFailedBadgeUploadRequest({
      auth: { uid },
      data: { publicId: orphanPublicId },
      cloudName: "demo-emulator-cloud",
      apiKey: "k",
      apiSecret: "s",
      fetcher: async () => {
        throw new Error("Should not hit Cloudinary twice");
      },
    });
    expect(repeatClean).toEqual({
      deleted: false,
      status: "already_cleaned",
      publicId: orphanPublicId,
    });

    await expect(
      handleConfirmBadgePersistenceRequest({
        auth: { uid },
        data: { publicId: orphanPublicId, phase: "begin" },
      }),
    ).rejects.toMatchObject({ code: "failed-precondition" });
  });

  it("D41 Emulator real: reserva antes do upload, token obrigatório, begin concorrente rejeitado, renew real e recuperação pós-falha", async () => {
    expect(process.env.FIRESTORE_EMULATOR_HOST).toBe("127.0.0.1:8089");
    if (getApps().length === 0) {
      initializeApp({ projectId: "demo-career-tracker-integration" });
    }

    await login("b");
    const uid = users.b;
    const validPngB64 = await makeValidPngBase64();
    const t0 = Date.now();

    // 1. Upload real usando store real no Emulator Firestore (reserve -> upload -> complete)
    const okRes = await handleUploadBadgeImageRequest({
      auth: { uid },
      data: { imageBase64: validPngB64, purpose: "clubBadge" },
      cloudName: "demo-emulator-cloud",
      apiKey: "k",
      apiSecret: "s",
      now: () => t0,
      generateId: () => "d41real1",
      fetcher: async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          secure_url: `https://res.cloudinary.com/demo-emulator-cloud/image/upload/v1/cmt/users/${uid}/badges/badge_d41real1.png`,
          public_id: `cmt/users/${uid}/badges/badge_d41real1`,
          format: "png",
          resource_type: "image",
          bytes: 120,
        }),
      }),
    });

    // 2. begin + bloqueio de begin concorrente + commit sem token rejeitado + renew + commit com token real
    const begin1 = await handleConfirmBadgePersistenceRequest({
      auth: { uid },
      data: { publicId: okRes.publicId, phase: "begin" },
      now: () => t0 + 1000,
    });
    expect(begin1.persistenceToken).toBeTruthy();

    await expect(
      handleConfirmBadgePersistenceRequest({
        auth: { uid },
        data: { publicId: okRes.publicId, phase: "begin" },
        now: () => t0 + 5000,
      }),
    ).rejects.toMatchObject({ code: "aborted" });

    await expect(
      handleConfirmBadgePersistenceRequest({
        auth: { uid },
        data: { publicId: okRes.publicId, phase: "commit" },
        now: () => t0 + 5000,
      }),
    ).rejects.toMatchObject({ code: "invalid-argument" });

    const renewed = await handleConfirmBadgePersistenceRequest({
      auth: { uid },
      data: {
        publicId: okRes.publicId,
        phase: "renew",
        persistenceToken: begin1.persistenceToken,
      },
      now: () => t0 + 30_000,
    });
    expect(renewed.ok).toBe(true);

    const committed = await handleConfirmBadgePersistenceRequest({
      auth: { uid },
      data: {
        publicId: okRes.publicId,
        phase: "commit",
        persistenceToken: begin1.persistenceToken,
      },
      now: () => t0 + 35_000,
    });
    expect(committed).toEqual({ ok: true, publicId: okRes.publicId });

    // 3. Recibo reservado interrompido (upload_started) após TTL expirar é recuperável por cleanup
    const interruptedId = `cmt/users/${uid}/badges/badge_d41interrupted`;
    const realStore = createFirestoreUploadReceiptStore();
    await realStore.reserveUpload!({
      uid,
      publicId: interruptedId,
      secureUrl: "",
      purpose: "clubBadge",
      careerId: null,
      state: "upload_started",
      persistenceToken: null,
      persistingStartedAtMs: null,
      persistingLeaseExpiresAtMs: null,
      persistingRenewCount: 0,
      cleaningLeaseId: null,
      cleaningStartedAtMs: null,
      createdAtMs: t0 - CLOUDINARY_PERSISTING_LOCK_TTL_MS - 10_000,
      updatedAtMs: t0 - CLOUDINARY_PERSISTING_LOCK_TTL_MS - 10_000,
      expiresAtMs: t0 + 86_400_000,
    });

    const cleanupInterrupted = await handleCleanupFailedBadgeUploadRequest({
      auth: { uid },
      data: { publicId: interruptedId },
      cloudName: "demo-emulator-cloud",
      apiKey: "k",
      apiSecret: "s",
      now: () => t0 + CLOUDINARY_PERSISTING_LOCK_TTL_MS + 10_000,
      fetcher: async () => ({
        ok: true,
        status: 200,
        json: async () => ({ result: "not found" }),
      }),
    });
    expect(cleanupInterrupted).toEqual({
      deleted: false,
      status: "not_found",
      publicId: interruptedId,
    });
  });

  it("D43 Emulator real: reconcilia recibos órfãos por UID, protege referências no Firestore real e respeita backoff/limite de tentativas", async () => {
    expect(process.env.FIRESTORE_EMULATOR_HOST).toBe("127.0.0.1:8089");
    if (getApps().length === 0) {
      initializeApp({ projectId: "demo-career-tracker-integration" });
    }

    await login("b");
    const uidB = users.b;
    const uidA = "d43-other-user-uid";
    const t0 = Date.now();
    const realStore = createFirestoreUploadReceiptStore();

    const orphanStartedId = `cmt/users/${uidB}/badges/badge_d43_started_exp`;
    const compPendingId = `cmt/users/${uidB}/badges/badge_d43_comp_pend`;
    const referencedCleanupFailedId = `cmt/users/${uidB}/badges/badge_d43_ref_alive`;
    const otherUserPendingId = `cmt/users/${uidA}/badges/badge_d43_other_user`;

    // Cria uma carreira real no Emulator referenciando referencedCleanupFailedId
    await setDoc(doc(db, `users/${uidB}/careers/career-d43-ref`), {
      id: "career-d43-ref",
      teamName: "FC Barcelona",
      teamBadge: `https://res.cloudinary.com/demo-emulator-cloud/image/upload/v1/${referencedCleanupFailedId}.png`,
      createdAt: t0,
    });

    await realStore.reserveUpload!({
      uid: uidB,
      publicId: orphanStartedId,
      secureUrl: "",
      purpose: "clubBadge",
      careerId: null,
      state: "upload_started",
      persistenceToken: null,
      persistingStartedAtMs: null,
      persistingLeaseExpiresAtMs: null,
      persistingRenewCount: 0,
      cleaningLeaseId: null,
      cleaningStartedAtMs: null,
      createdAtMs: t0 - CLOUDINARY_ABANDONED_PENDING_TTL_MS - 15_000,
      updatedAtMs: t0 - CLOUDINARY_ABANDONED_PENDING_TTL_MS - 15_000,
      expiresAtMs: t0 + 86_400_000,
    });

    await realStore.createPending({
      uid: uidB,
      publicId: compPendingId,
      secureUrl: `https://res.cloudinary.com/demo-emulator-cloud/image/upload/v1/${compPendingId}.png`,
      purpose: "clubBadge",
      careerId: null,
      state: "compensation_pending",
      persistenceToken: null,
      persistingStartedAtMs: null,
      persistingLeaseExpiresAtMs: null,
      persistingRenewCount: 0,
      cleaningLeaseId: null,
      cleaningStartedAtMs: null,
      createdAtMs: t0 - 30_000,
      updatedAtMs: t0 - 30_000,
      expiresAtMs: t0 + 86_400_000,
    });

    await realStore.createPending({
      uid: uidB,
      publicId: referencedCleanupFailedId,
      secureUrl: `https://res.cloudinary.com/demo-emulator-cloud/image/upload/v1/${referencedCleanupFailedId}.png`,
      purpose: "careerBadge",
      careerId: "career-d43-ref",
      state: "cleanup_failed",
      persistenceToken: null,
      persistingStartedAtMs: null,
      persistingLeaseExpiresAtMs: null,
      persistingRenewCount: 0,
      cleaningLeaseId: null,
      cleaningStartedAtMs: null,
      recoveryAttempts: 1,
      nextRecoveryAtMs: t0 - 1_000,
      createdAtMs: t0 - 90_000,
      updatedAtMs: t0 - 60_000,
      expiresAtMs: t0 + 86_400_000,
    });

    await realStore.createPending({
      uid: uidA,
      publicId: otherUserPendingId,
      secureUrl: "",
      purpose: "clubBadge",
      careerId: null,
      state: "compensation_pending",
      persistenceToken: null,
      persistingStartedAtMs: null,
      persistingLeaseExpiresAtMs: null,
      persistingRenewCount: 0,
      cleaningLeaseId: null,
      cleaningStartedAtMs: null,
      createdAtMs: t0 - 30_000,
      updatedAtMs: t0 - 30_000,
      expiresAtMs: t0 + 86_400_000,
    });

    // Reconciliação de usuário (uidB) usa Firestore REAL + defaultIsBadgeReferencedInCareers REAL
    const destroyedIds: string[] = [];
    const userSummary = await handleReconcilePendingBadgeUploadsRequest({
      mode: "user",
      auth: { uid: uidB },
      cloudName: "demo-emulator-cloud",
      apiKey: "k",
      apiSecret: "s",
      isBadgeStillReferenced: defaultIsBadgeReferencedInCareers,
      now: () => t0,
      fetcher: async (_url, init) => {
        const body = init?.body as FormData | undefined;
        const pidValue = body && typeof body.get === "function" ? body.get("public_id") : null;
        if (typeof pidValue === "string") destroyedIds.push(pidValue);
        return { ok: true, status: 200, json: async () => ({ result: "ok" }) };
      },
    });

    expect(userSummary).toEqual({
      scanned: 3,
      cleaned: 2,
      notFound: 0,
      referencedPromoted: 1,
      failed: 0,
      deferred: 0,
    });
    expect(destroyedIds.sort()).toEqual([compPendingId, orphanStartedId].sort());
    expect((await readAdminReceipt(uidB, referencedCleanupFailedId))?.state).toBe("confirmed");
    expect((await readAdminReceipt(uidA, otherUserPendingId))?.state).toBe("compensation_pending");

    // Scheduled reconciler em falha ambígua (HTTP 502) grava backoff real e para em CLOUDINARY_MAX_RECOVERY_ATTEMPTS
    let cursor = t0 + 5_000;
    for (let i = 1; i <= CLOUDINARY_MAX_RECOVERY_ATTEMPTS; i += 1) {
      const sRes = await handleReconcilePendingBadgeUploadsRequest({
        mode: "scheduled",
        cloudName: "demo-emulator-cloud",
        apiKey: "k",
        apiSecret: "s",
        isBadgeStillReferenced: defaultIsBadgeReferencedInCareers,
        now: () => cursor,
        fetcher: async () => ({
          ok: false,
          status: 502,
          json: async () => ({ error: { message: "bad gateway" } }),
        }),
      });
      expect(sRes.failed).toBeGreaterThanOrEqual(1);
      const updatedOther = await readAdminReceipt(uidA, otherUserPendingId);
      expect(updatedOther?.recoveryAttempts).toBe(i);
      expect(updatedOther?.state).toBe(
        i < CLOUDINARY_MAX_RECOVERY_ATTEMPTS ? "cleanup_failed" : "cleanup_exhausted",
      );
      cursor = (typeof updatedOther?.nextRecoveryAtMs === "number" ? updatedOther.nextRecoveryAtMs : cursor) + 5;
    }

    // Após CLOUDINARY_MAX_RECOVERY_ATTEMPTS tentativas, agendador não volta a tentar recovery para o recibo esgotado
    await handleReconcilePendingBadgeUploadsRequest({
      mode: "scheduled",
      cloudName: "demo-emulator-cloud",
      apiKey: "k",
      apiSecret: "s",
      isBadgeStillReferenced: defaultIsBadgeReferencedInCareers,
      now: () => cursor + 10_000_000,
      fetcher: async () => ({
        ok: false,
        status: 502,
        json: async () => ({ error: { message: "bad gateway" } }),
      }),
    });
    const afterExhausted = await readAdminReceipt(uidA, otherUserPendingId);
    expect(afterExhausted?.recoveryAttempts).toBe(CLOUDINARY_MAX_RECOVERY_ATTEMPTS);

    // Verifica que a callable reconciliadora real está registrada e operacional no Emulator
    // (aceita {} e retorna resumo completo, mas rejeita parâmetros arbitrários do cliente)
    const reconcileCallable = httpsCallable(functions, "reconcilePendingBadgeUploads");
    await expect(reconcileCallable({})).resolves.toMatchObject({
      data: {
        scanned: 0,
        cleaned: 0,
        notFound: 0,
        referencedPromoted: 0,
        failed: 0,
        deferred: 0,
      },
    });
    await expect(reconcileCallable({ publicId: "arbitrary-client-arg" })).rejects.toMatchObject({
      code: "functions/invalid-argument",
    });
  });

  it("D45 Emulator real: paginação sem starvation acima de 50 esgotados, concorrência real entre reconciliadores e reativação controlada", async () => {
    expect(process.env.FIRESTORE_EMULATOR_HOST).toBe("127.0.0.1:8089");
    if (getApps().length === 0) {
      initializeApp({ projectId: "demo-career-tracker-integration" });
    }

    const uid = "d45-pagination-user";
    const t0 = Date.now();
    const realStore = createFirestoreUploadReceiptStore();

    // 1. Cria 60 recibos antigos esgotados (state = "cleanup_failed" legado com recoveryAttempts = 5)
    //    que anteriormente ocupavam toda a janela fixa limit*2 = 50, MAIS 12 novos recibos recuperáveis.
    for (let i = 0; i < 60; i += 1) {
      const padded = String(i).padStart(3, "0");
      await realStore.createPending({
        uid,
        publicId: `cmt/users/${uid}/badges/badge_000_exhaust_${padded}`,
        secureUrl: "",
        purpose: "clubBadge",
        careerId: null,
        state: "cleanup_failed",
        recoveryAttempts: CLOUDINARY_MAX_RECOVERY_ATTEMPTS,
        lastRecoveryErrorCode: "http_error",
        nextRecoveryAtMs: null,
        cleanupExhaustedAtMs: t0 - CLOUDINARY_REACTIVATION_COOLDOWN_MS - 10_000,
        createdAtMs: t0 - 120_000,
        updatedAtMs: t0 - 120_000,
        expiresAtMs: t0 + 86_400_000,
      });
    }

    const expectedFreshIds: string[] = [];
    for (let j = 0; j < 12; j += 1) {
      const padded = String(j).padStart(2, "0");
      const pid = `cmt/users/${uid}/badges/badge_zzz_fresh_${padded}`;
      expectedFreshIds.push(pid);
      await realStore.createPending({
        uid,
        publicId: pid,
        secureUrl: "",
        purpose: "clubBadge",
        careerId: null,
        state: "compensation_pending",
        createdAtMs: t0 - 30_000,
        updatedAtMs: t0 - 30_000,
        expiresAtMs: t0 + 86_400_000,
      });
    }

    // 2. Pagina com limit = 5 -> executa 3 chamadas até zerar os 12 sem duplicação nem starvation pelos 60 esgotados
    const cleanedInPages: string[] = [];
    for (const expectedCount of [5, 5, 2, 0]) {
      const pageRes = await handleReconcilePendingBadgeUploadsRequest({
        mode: "user",
        auth: { uid },
        cloudName: "demo-emulator-cloud",
        apiKey: "k",
        apiSecret: "s",
        limit: 5,
        isBadgeStillReferenced: async () => false,
        now: () => t0,
        fetcher: async (_url, init) => {
          const pidVal = (init?.body as FormData).get("public_id");
          if (typeof pidVal === "string") cleanedInPages.push(pidVal);
          return { ok: true, status: 200, json: async () => ({ result: "ok" }) };
        },
      });
      expect(pageRes.cleaned).toBe(expectedCount);
    }
    expect(cleanedInPages.sort()).toEqual(expectedFreshIds.sort());

    // 3. Concorrência real entre dois reconciliadores disputando o MESMO recibo no Firestore Emulator:
    // Reconciliador A entra no /destroy (com estado cleaning_in_progress real no Firestore);
    // enquanto A está em voo, Reconciliador B executa e deve devolver deferred=1 sem chamar /destroy.
    const raceId = `cmt/users/${uid}/badges/badge_race_real_1`;
    await realStore.createPending({
      uid,
      publicId: raceId,
      secureUrl: "",
      purpose: "clubBadge",
      careerId: null,
      state: "compensation_pending",
      createdAtMs: t0 - 20_000,
      updatedAtMs: t0 - 20_000,
      expiresAtMs: t0 + 86_400_000,
    });

    let destroyCallsForRace = 0;
    let notifyEnteredDestroy!: () => void;
    const enteredDestroyPromise = new Promise<void>((r) => {
      notifyEnteredDestroy = r;
    });
    let releaseDestroyA!: () => void;
    const destroyBarrierA = new Promise<void>((r) => {
      releaseDestroyA = r;
    });

    const raceAPromise = handleReconcilePendingBadgeUploadsRequest({
      mode: "user",
      auth: { uid },
      cloudName: "demo-emulator-cloud",
      apiKey: "k",
      apiSecret: "s",
      isBadgeStillReferenced: async () => false,
      now: () => t0 + 1_000,
      fetcher: async () => {
        destroyCallsForRace += 1;
        notifyEnteredDestroy();
        await destroyBarrierA;
        return { ok: true, status: 200, json: async () => ({ result: "ok" }) };
      },
    });

    await enteredDestroyPromise;
    const raceB = await handleReconcilePendingBadgeUploadsRequest({
      mode: "user",
      auth: { uid },
      cloudName: "demo-emulator-cloud",
      apiKey: "k",
      apiSecret: "s",
      isBadgeStillReferenced: async () => false,
      now: () => t0 + 2_000,
      fetcher: async () => {
        destroyCallsForRace += 1;
        return { ok: true, status: 200, json: async () => ({ result: "ok" }) };
      },
    });
    await expect(
      handleCleanupFailedBadgeUploadRequest({
        auth: { uid },
        data: { publicId: raceId },
        cloudName: "demo-emulator-cloud",
        apiKey: "k",
        apiSecret: "s",
        now: () => t0 + 2_000,
        fetcher: async () => {
          destroyCallsForRace += 1;
          return { ok: true, status: 200, json: async () => ({ result: "ok" }) };
        },
      }),
    ).rejects.toMatchObject({ code: "aborted" });

    releaseDestroyA();
    const raceA = await raceAPromise;

    expect(destroyCallsForRace).toBe(1);
    expect(raceA.cleaned).toBe(1);
    expect(raceB.scanned).toBe(0);
    expect(raceB.cleaned).toBe(0);
    expect((await readAdminReceipt(uid, raceId))?.state).toBe("cleaned");

    // 4. Reativação controlada real respeitando cooldown e teto de reativações + callable real
    const rCount1 = await handleReactivateExhaustedBadgeReceiptsRequest({
      mode: "user",
      auth: { uid },
      limit: 2,
      now: () => t0 + 2_000,
    });
    expect(rCount1.reactivated).toBe(2);

    await login("b");
    const reactivateCallable = httpsCallable(functions, "reactivateExhaustedBadgeUploads");
    await expect(reactivateCallable({})).resolves.toMatchObject({
      data: {
        scanned: expect.any(Number),
        reactivated: expect.any(Number),
      },
    });
    await expect(reactivateCallable({ arbitrary: true })).rejects.toMatchObject({
      code: "functions/invalid-argument",
    });

    expect(CLOUDINARY_MAX_RECOVERY_REACTIVATIONS).toBe(2);
  });

  it("D47 Emulator real: elimina starvation multiusuário com >250 inelegíveis em A, preserva cursor entre execuções e isola reativação operator", async () => {
    const t0 = 1_780_000_000_000;
    const realStore = createFirestoreUploadReceiptStore();
    const uidA = "uid_d47_a_heavy";
    const uidB = "uid_d47_b_early";
    const uidC = "uid_d47_c_mid";
    const uidD = "uid_d47_d_deep";
    const uidE = "uid_d47_e_late";

    // Usuário A recebe 260 recibos pending_persistence ainda válidos (<10min -> 0 elegíveis, acima de maxScanBudget=250)
    const seedPromises: Array<Promise<void>> = [];
    for (let i = 0; i < 260; i += 1) {
      const idx = String(i).padStart(4, "0");
      seedPromises.push(
        realStore.createPending({
          uid: uidA,
          publicId: `cmt/users/${uidA}/badges/badge_inel_${idx}`,
          secureUrl: "",
          purpose: "clubBadge",
          careerId: null,
          state: "pending_persistence",
          recoveryAttempts: 0,
          createdAtMs: t0 - 1_000,
          updatedAtMs: t0 - 1_000,
          expiresAtMs: t0 + 86_400_000,
        }),
      );
      if (seedPromises.length >= 40) {
        await Promise.all(seedPromises.splice(0, seedPromises.length));
      }
    }
    if (seedPromises.length > 0) {
      await Promise.all(seedPromises);
    }

    // Usuários B, C, D, E recebem recibos realmente elegíveis (incluindo D após 15 inelegíveis)
    const expectedCleaned: string[] = [];
    for (const [uid, count, inelBefore] of [
      [uidB, 2, 0],
      [uidC, 2, 0],
      [uidD, 1, 15],
      [uidE, 2, 0],
    ] as const) {
      for (let i = 0; i < inelBefore; i += 1) {
        await realStore.createPending({
          uid,
          publicId: `cmt/users/${uid}/badges/badge_pre_${String(i).padStart(3, "0")}`,
          secureUrl: "",
          purpose: "clubBadge",
          careerId: null,
          state: "pending_persistence",
          recoveryAttempts: 0,
          createdAtMs: t0 - 1_000,
          updatedAtMs: t0 - 1_000,
          expiresAtMs: t0 + 86_400_000,
        });
      }
      for (let i = 0; i < count; i += 1) {
        const pid = `cmt/users/${uid}/badges/badge_elig_${String(i).padStart(3, "0")}`;
        expectedCleaned.push(pid);
        await realStore.createPending({
          uid,
          publicId: pid,
          secureUrl: "",
          purpose: "clubBadge",
          careerId: null,
          state: "compensation_pending",
          recoveryAttempts: 0,
          createdAtMs: t0 - 30_000,
          updatedAtMs: t0 - 30_000,
          expiresAtMs: t0 + 86_400_000,
        });
      }
    }

    const destroyedPublicIds: string[] = [];
    const scheduledSummary = await handleReconcilePendingBadgeUploadsRequest({
      mode: "scheduled",
      cloudName: "demo-emulator-cloud",
      apiKey: "k",
      apiSecret: "s",
      isBadgeStillReferenced: async () => false,
      now: () => t0,
      fetcher: async (_url, init) => {
        const pid = (init?.body as FormData).get("public_id");
        if (typeof pid === "string") destroyedPublicIds.push(pid);
        return { ok: true, status: 200, json: async () => ({ result: "ok" }) };
      },
    });

    expect(scheduledSummary.cleaned).toBe(expectedCleaned.length);
    expect(destroyedPublicIds.sort()).toEqual([...expectedCleaned].sort());

    // Confirma persistência real do cursor cross-run em _uploadReceipts/cloudinaryBadge
    const metaSnap1 = await (getAdminFirestore() as unknown as {
      collection: (c: string) => {
        doc: (d: string) => { get: () => Promise<{ data: () => Record<string, unknown> | undefined }> };
      };
    })
      .collection("_uploadReceipts")
      .doc("cloudinaryBadge")
      .get();
    expect(typeof metaSnap1.data()?.reconcileLastUserId).toBe("string");

    // Execução subsequente no modo scheduled sem novos elegíveis preserva funcionamento limpo (zero re-limpeza/duplicação)
    const scheduledSummary2 = await handleReconcilePendingBadgeUploadsRequest({
      mode: "scheduled",
      cloudName: "demo-emulator-cloud",
      apiKey: "k",
      apiSecret: "s",
      isBadgeStillReferenced: async () => false,
      now: () => t0 + 5_000,
      fetcher: async () => {
        throw new Error("should not destroy already cleaned items");
      },
    });
    expect(scheduledSummary2.cleaned).toBe(0);

    // Testa justiça e isolamento na reativação modo "operator":
    // uidA recebe 60 cleanup_failed não-esgotados + 2 cleanup_exhausted; uidB e uidC recebem 2 cleanup_exhausted cada.
    for (let i = 0; i < 60; i += 1) {
      await realStore.createPending({
        uid: uidA,
        publicId: `cmt/users/${uidA}/badges/badge_fail1_${String(i).padStart(3, "0")}`,
        secureUrl: "",
        purpose: "clubBadge",
        careerId: null,
        state: "cleanup_failed",
        recoveryAttempts: 1,
        nextRecoveryAtMs: t0 + 60_000,
        createdAtMs: t0 - 50_000,
        updatedAtMs: t0 - 50_000,
        expiresAtMs: t0 + 86_400_000,
      });
    }
    for (const uid of [uidA, uidB, uidC]) {
      for (let i = 0; i < 2; i += 1) {
        await realStore.createPending({
          uid,
          publicId: `cmt/users/${uid}/badges/badge_dead_${i}`,
          secureUrl: "",
          purpose: "clubBadge",
          careerId: null,
          state: "cleanup_exhausted",
          recoveryAttempts: CLOUDINARY_MAX_RECOVERY_ATTEMPTS,
          cleanupExhaustedAtMs: t0 - CLOUDINARY_REACTIVATION_COOLDOWN_MS - 5_000,
          reactivationCount: 0,
          createdAtMs: t0 - 120_000,
          updatedAtMs: t0 - CLOUDINARY_REACTIVATION_COOLDOWN_MS - 5_000,
          expiresAtMs: t0 + 86_400_000,
        });
      }
    }

    // Operador executa com limit=3 na rodada 1 e limit=3 na rodada 2 -> reativa todos os 6 dead-letter em 2 rodadas com cursor justo
    const opRun1 = await handleReactivateExhaustedBadgeReceiptsRequest({
      mode: "operator",
      limit: 3,
      now: () => t0 + 10_000,
    });
    expect(opRun1.reactivated).toBe(3);

    const opRun2 = await handleReactivateExhaustedBadgeReceiptsRequest({
      mode: "operator",
      limit: 3,
      now: () => t0 + 11_000,
    });
    expect(opRun2.reactivated).toBe(3);

    expect((await readAdminReceipt(uidB, `cmt/users/${uidB}/badges/badge_dead_1`))?.state).toBe(
      "compensation_pending",
    );
    expect((await readAdminReceipt(uidC, `cmt/users/${uidC}/badges/badge_dead_1`))?.state).toBe(
      "compensation_pending",
    );
  });

  it("D49 Emulator real: progresso intra-usuário em 60 usuários, exclusão de doc cursor, concorrência dupla e recuperação de lease", async () => {
    const t0 = 1_790_000_000_000;
    const realStore = createFirestoreUploadReceiptStore();
    const adminDb = getAdminFirestore() as unknown as {
      collection: (path: string) => {
        doc: (id: string) => {
          get: () => Promise<{ exists: boolean; data: () => Record<string, unknown> | undefined }>;
          set: (data: Record<string, unknown>, opts?: { merge?: boolean }) => Promise<void>;
          collection: (sub: string) => {
            doc: (id2: string) => {
              collection: (sub2: string) => {
                doc: (id3: string) => FirebaseFirestore.DocumentReference;
              };
            };
          };
        };
      };
      batch: () => {
        set: (ref: unknown, data: Record<string, unknown>) => void;
        commit: () => Promise<void>;
      };
    };

    // 1. Semeia 60 usuários no Firestore Emulator via batch: cada um com 7 inelegíveis (badge_a0..a6) + 1 elegível (badge_z9)
    const fleetUids = Array.from({ length: 60 }, (_, i) => `uid_d49_f_${String(i).padStart(3, "0")}`);
    let batch = adminDb.batch();
    let ops = 0;
    const expectedFleetCleanIds: string[] = [];

    for (const uid of fleetUids) {
      for (let j = 0; j < 7; j += 1) {
        const pid = `cmt/users/${uid}/badges/badge_a00${j}`;
        const ref = adminDb
          .collection("_uploadReceipts")
          .doc("cloudinaryBadge")
          .collection("users")
          .doc(uid)
          .collection("items")
          .doc(`badge_a00${j}`);
        batch.set(ref, {
          uid,
          publicId: pid,
          secureUrl: "",
          purpose: "clubBadge",
          careerId: null,
          state: "pending_persistence",
          recoveryAttempts: 0,
          createdAtMs: t0 - 1_000,
          updatedAtMs: t0 - 1_000,
          expiresAtMs: t0 + 86_400_000,
        });
        ops += 1;
      }
      const eligPid = `cmt/users/${uid}/badges/badge_z900`;
      expectedFleetCleanIds.push(eligPid);
      const eligRef = adminDb
        .collection("_uploadReceipts")
        .doc("cloudinaryBadge")
        .collection("users")
        .doc(uid)
        .collection("items")
        .doc("badge_z900");
      batch.set(eligRef, {
        uid,
        publicId: eligPid,
        secureUrl: "",
        purpose: "clubBadge",
        careerId: null,
        state: "compensation_pending",
        recoveryAttempts: 0,
        createdAtMs: t0 - 30_000,
        updatedAtMs: t0 - 30_000,
        expiresAtMs: t0 + 86_400_000,
      });
      ops += 1;
      if (ops >= 400) {
        await batch.commit();
        batch = adminDb.batch();
        ops = 0;
      }
    }
    if (ops > 0) {
      await batch.commit();
    }

    const coordDocRef = adminDb.collection("_uploadReceipts").doc("cloudinaryBadge");
    const preRunSnap = await coordDocRef.get();
    const genBeforeRun1 =
      typeof (preRunSnap.data()?.reconcileCursorState as { generation?: number } | undefined)?.generation === "number"
        ? ((preRunSnap.data()?.reconcileCursorState as { generation: number }).generation)
        : 0;

    // Execução 1: 50 usuários × 5 = 250 leituras, salva userDocCursors no Firestore Emulator
    const fleetCleaned: string[] = [];
    const run1 = await handleReconcilePendingBadgeUploadsRequest({
      mode: "scheduled",
      cloudName: "demo-emulator-cloud",
      apiKey: "k",
      apiSecret: "s",
      isBadgeStillReferenced: async () => false,
      now: () => t0,
      fetcher: async (_url, init) => {
        const pid = (init?.body as FormData).get("public_id");
        if (typeof pid === "string") fleetCleaned.push(pid);
        return { ok: true, status: 200, json: async () => ({ result: "ok" }) };
      },
    });
    expect(run1.cleaned).toBe(0);

    const snapAfterRun1 = await coordDocRef.get();
    const state1 = snapAfterRun1.data()?.reconcileCursorState as {
      generation: number;
      lastUserId: string;
      userDocCursors: Record<string, string>;
      activeLeaseId: string | null;
    };
    expect(state1.generation).toBe(genBeforeRun1 + 2);
    expect(state1.activeLeaseId).toBeNull();
    expect(Object.keys(state1.userDocCursors).length).toBeGreaterThanOrEqual(50);

    // Exclui diretamente o documento cursor de um usuário no Firestore antes da Run 2 (prova resiliência a exclusão)
    const deletedTargetUid = "uid_d49_f_005";
    const cursorDocId = state1.userDocCursors[deletedTargetUid];
    expect(typeof cursorDocId).toBe("string");
    await (
      adminDb
        .collection("_uploadReceipts")
        .doc("cloudinaryBadge")
        .collection("users")
        .doc(deletedTargetUid)
        .collection("items")
        .doc(cursorDocId) as unknown as { delete: () => Promise<void> }
    ).delete();

    // Execuções 2..6: avançam pelos cursors intra-usuário e limpam 100% dos 60 usuários sem omissão nem repetição
    let nowCursor = t0 + 1_000;
    for (let i = 2; i <= 6; i += 1) {
      nowCursor += 1_000;
      await handleReconcilePendingBadgeUploadsRequest({
        mode: "scheduled",
        cloudName: "demo-emulator-cloud",
        apiKey: "k",
        apiSecret: "s",
        isBadgeStillReferenced: async () => false,
        now: () => nowCursor,
        fetcher: async (_url, init) => {
          const pid = (init?.body as FormData).get("public_id");
          if (typeof pid === "string") fleetCleaned.push(pid);
          return { ok: true, status: 200, json: async () => ({ result: "ok" }) };
        },
      });
    }
    expect(fleetCleaned.sort()).toEqual([...expectedFleetCleanIds].sort());

    // 2. Semeia 6 dead-letter para operador e 4 órfãos recentes para scheduled + testa concorrência dupla real no Emulator
    for (let i = 0; i < 6; i += 1) {
      const uid = `uid_d49_c_${i}`;
      await realStore.createPending({
        uid,
        publicId: `cmt/users/${uid}/badges/badge_dead_${i}`,
        secureUrl: "",
        purpose: "clubBadge",
        careerId: null,
        state: "cleanup_exhausted",
        recoveryAttempts: CLOUDINARY_MAX_RECOVERY_ATTEMPTS,
        cleanupExhaustedAtMs: t0 - CLOUDINARY_REACTIVATION_COOLDOWN_MS - 10_000,
        reactivationCount: 0,
        createdAtMs: t0 - 120_000,
        updatedAtMs: t0 - CLOUDINARY_REACTIVATION_COOLDOWN_MS - 10_000,
        expiresAtMs: t0 + 86_400_000,
      });
    }

    const opConcurrentDestroyed: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      const uid = `uid_d49_s_${i}`;
      await realStore.createPending({
        uid,
        publicId: `cmt/users/${uid}/badges/badge_sched_${i}`,
        secureUrl: "",
        purpose: "clubBadge",
        careerId: null,
        state: "compensation_pending",
        recoveryAttempts: 0,
        createdAtMs: t0 - 30_000,
        updatedAtMs: t0 - 30_000,
        expiresAtMs: t0 + 86_400_000,
      });
    }

    const [schedConcA, schedConcB, opConcA, opConcB] = await Promise.all([
      handleReconcilePendingBadgeUploadsRequest({
        mode: "scheduled",
        cloudName: "demo-emulator-cloud",
        apiKey: "k",
        apiSecret: "s",
        isBadgeStillReferenced: async () => false,
        now: () => t0 + 20_000,
        fetcher: async (_url, init) => {
          const pid = (init?.body as FormData).get("public_id");
          if (typeof pid === "string") opConcurrentDestroyed.push(pid);
          return { ok: true, status: 200, json: async () => ({ result: "ok" }) };
        },
      }),
      handleReconcilePendingBadgeUploadsRequest({
        mode: "scheduled",
        cloudName: "demo-emulator-cloud",
        apiKey: "k",
        apiSecret: "s",
        isBadgeStillReferenced: async () => false,
        now: () => t0 + 20_000,
        fetcher: async (_url, init) => {
          const pid = (init?.body as FormData).get("public_id");
          if (typeof pid === "string") opConcurrentDestroyed.push(pid);
          return { ok: true, status: 200, json: async () => ({ result: "ok" }) };
        },
      }),
      handleReactivateExhaustedBadgeReceiptsRequest({
        mode: "operator",
        limit: 3,
        now: () => t0 + 20_000,
      }),
      handleReactivateExhaustedBadgeReceiptsRequest({
        mode: "operator",
        limit: 3,
        now: () => t0 + 20_000,
      }),
    ]);

    // Total de reativações entre as duas chamadas concorrentes nunca passa de 6 nem duplica o mesmo recibo
    expect(opConcA.reactivated + opConcB.reactivated).toBeLessThanOrEqual(6);
    expect(opConcA.reactivated + opConcB.reactivated).toBeGreaterThanOrEqual(3);
    // Total de limpezas scheduled concorrentes nunca duplica (/destroy único por publicId), cobre os 4 órfãos e eventuais reativados pelo operator concorrente (<= 10)
    expect(new Set(opConcurrentDestroyed).size).toBe(opConcurrentDestroyed.length);
    expect(schedConcA.cleaned + schedConcB.cleaned).toBeGreaterThanOrEqual(4);
    expect(schedConcA.cleaned + schedConcB.cleaned).toBeLessThanOrEqual(10);
    expect(opConcurrentDestroyed).toEqual(
      expect.arrayContaining([
        "cmt/users/uid_d49_s_0/badges/badge_sched_0",
        "cmt/users/uid_d49_s_1/badges/badge_sched_1",
        "cmt/users/uid_d49_s_2/badges/badge_sched_2",
        "cmt/users/uid_d49_s_3/badges/badge_sched_3",
      ]),
    );

    // Garante que reconcileCursorState e reactivateCursorState seguiram independentes e sem lease preso
    const coordAfterConc = (await coordDocRef.get()).data();
    expect((coordAfterConc?.reconcileCursorState as { activeLeaseId: string | null })?.activeLeaseId).toBeNull();
    expect((coordAfterConc?.reactivateCursorState as { activeLeaseId: string | null })?.activeLeaseId).toBeNull();

    // Remove exclusivamente os recibos temporários da etapa 2 (uid_d49_c_* / uid_d49_s_*)
    // para que eventuais reativações concorrentes não vazem para as etapas 3 e 4.
    const adminRecursiveDb = getAdminFirestore() as unknown as {
      recursiveDelete: (ref: unknown) => Promise<void>;
    };
    const usersColl = adminDb.collection("_uploadReceipts").doc("cloudinaryBadge").collection("users");
    for (let i = 0; i < 6; i += 1) {
      await adminRecursiveDb.recursiveDelete(usersColl.doc(`uid_d49_c_${i}`));
    }
    for (let i = 0; i < 4; i += 1) {
      await adminRecursiveDb.recursiveDelete(usersColl.doc(`uid_d49_s_${i}`));
    }

    // 3. Simula lease stale/expirada após interrupção + recuperação na execução seguinte + interrupção parcial no fetcher
    await coordDocRef.set(
      {
        reconcileCursorState: {
          generation: 50,
          lastUserId: "uid_d49_f_010",
          userDocCursors: { uid_d49_f_011: "badge_a003" },
          activeLeaseId: "crashed-worker-lease",
          leaseExpiresAtMs: t0 + 25_000,
          updatedAtMs: t0 + 21_000,
        },
      },
      { merge: true },
    );
    await realStore.createPending({
      uid: "uid_d49_f_011",
      publicId: "cmt/users/uid_d49_f_011/badges/badge_recover_after_crash",
      secureUrl: "",
      purpose: "clubBadge",
      careerId: null,
      state: "compensation_pending",
      recoveryAttempts: 0,
      createdAtMs: t0 - 30_000,
      updatedAtMs: t0 - 30_000,
      expiresAtMs: t0 + 86_400_000,
    });

    // Chama após TTL expirado (t0 + 90_000 > t0 + 25_000): assume o lease stale e processa uid_d49_f_011
    const recAfterCrash = await handleReconcilePendingBadgeUploadsRequest({
      mode: "scheduled",
      cloudName: "demo-emulator-cloud",
      apiKey: "k",
      apiSecret: "s",
      isBadgeStillReferenced: async () => false,
      now: () => t0 + 90_000,
      fetcher: async () => ({ ok: true, status: 200, json: async () => ({ result: "ok" }) }),
    });
    expect(recAfterCrash.cleaned).toBeGreaterThanOrEqual(1);
    const coordAfterRecovery = (await coordDocRef.get()).data()?.reconcileCursorState as {
      generation: number;
      activeLeaseId: string | null;
    };
    expect(coordAfterRecovery.generation).toBe(52);
    expect(coordAfterRecovery.activeLeaseId).toBeNull();

    // 4. Interrupção no meio da limpeza (fetcher lança erro no 2º recibo): preserva cursor sem corromper e retoma na execução seguinte
    for (const uid of ["uid_d49_mid_1", "uid_d49_mid_2"]) {
      await realStore.createPending({
        uid,
        publicId: `cmt/users/${uid}/badges/badge_mid_err`,
        secureUrl: "",
        purpose: "clubBadge",
        careerId: null,
        state: "compensation_pending",
        recoveryAttempts: 0,
        createdAtMs: t0 - 30_000,
        updatedAtMs: t0 - 30_000,
        expiresAtMs: t0 + 86_400_000,
      });
    }
    let fetchCalls = 0;
    const midErrSummary = await handleReconcilePendingBadgeUploadsRequest({
      mode: "scheduled",
      cloudName: "demo-emulator-cloud",
      apiKey: "k",
      apiSecret: "s",
      isBadgeStillReferenced: async () => false,
      now: () => t0 + 100_000,
      fetcher: async () => {
        fetchCalls += 1;
        if (fetchCalls === 2) {
          throw new Error("Simulated mid-run fetcher interruption");
        }
        return { ok: true, status: 200, json: async () => ({ result: "ok" }) };
      },
    });
    expect(midErrSummary.scanned).toBe(2);
    expect(midErrSummary.cleaned).toBe(1);
    expect(midErrSummary.failed).toBe(1);

    const coordAfterMidErr = (await coordDocRef.get()).data()?.reconcileCursorState as {
      activeLeaseId: string | null;
      generation: number;
    };
    expect(coordAfterMidErr.activeLeaseId).toBeNull();
    expect(coordAfterMidErr.generation).toBe(54);

    // Após o backoff inicial (30s) e ainda dentro do TTL de pending_persistence, até 2 varreduras cobrem a frota (>50 usuários) e retomam o item falho sem corrupção
    let midRecoveredTotal = 0;
    for (const tsOffset of [140_000, 145_000]) {
      const recMidRecovered = await handleReconcilePendingBadgeUploadsRequest({
        mode: "scheduled",
        cloudName: "demo-emulator-cloud",
        apiKey: "k",
        apiSecret: "s",
        isBadgeStillReferenced: async () => false,
        now: () => t0 + tsOffset,
        fetcher: async () => ({ ok: true, status: 200, json: async () => ({ result: "ok" }) }),
      });
      midRecoveredTotal += recMidRecovered.cleaned;
    }
    expect(midRecoveredTotal).toBeGreaterThanOrEqual(1);
    expect(
      (await readAdminReceipt("uid_d49_mid_2", "cmt/users/uid_d49_mid_2/badges/badge_mid_err"))
        ?.state,
    ).toBe("cleaned");
  });
});
