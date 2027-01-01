import { afterEach, describe, expect, it } from "vitest";
import { signOut } from "firebase/auth";
import sharp from "sharp";
import { auth } from "./firebaseClient";
import { getAdminFirestore } from "../../api/_lib/firebaseAdmin";
import { career } from "../../src/test/factories/domain";
import {
  careerPath,
  login,
  put,
  read,
  seedCareer,
} from "./helpers";
import { POST as postSharedClubCatalog } from "../../api/shared-club-catalog";
import { createFootballDataCatalogRoute } from "../../api/football-data-catalog";
import { POST as postDeleteCareer } from "../../api/delete-career";
import { createUploadBadgeImageRoute } from "../../api/upload-badge-image";
import { POST as postConfirmBadgePersistence } from "../../api/confirm-badge-persistence";
import { createCronReconcileBadgesRoute } from "../../api/cron/reconcile-badges";
import {
  resetSharedClubCatalogCacheForTest,
} from "../../api/_lib/sharedClubCatalog";

async function makePngBuffer(): Promise<Buffer> {
  return sharp({
    create: {
      width: 20,
      height: 20,
      channels: 4,
      background: { r: 165, g: 0, b: 68, alpha: 1 },
    },
  })
    .png()
    .toBuffer();
}

describe("Vercel API Routes — Integração Real com Firebase Auth & Firestore Emulators", () => {
  afterEach(async () => {
    const firestore = getAdminFirestore();
    await firestore.recursiveDelete(firestore.collection("_uploadReceipts"));
    await firestore.recursiveDelete(firestore.collection("_rateLimits"));
  });

  it("POST /api/delete-career autentica ID token real, apaga carreira e órfãos via recursiveDelete e isola UID", async () => {
    await seedCareer(career({ id: "c-del-vercel" }));
    const uidA = auth.currentUser!.uid;
    const baseCareer = careerPath("c-del-vercel", uidA);
    const orphanPath = `${baseCareer}/seasons/ghost/players/p-orphan`;
    await put(`${baseCareer}/seasons/s1`, { id: "s1" });
    await put(`${baseCareer}/seasons/s1/matches/m1`, { id: "m1" });
    await put(orphanPath, { id: "p-orphan", name: "Órfão Histórico" });

    // Carreira de B não pode ser apagada por A mesmo se passar uid B no payload
    await login("b");
    const uidB = auth.currentUser!.uid;
    await put(careerPath("c-victim-b", uidB), { id: "c-victim-b", clubName: "Real Betis" });
    await login("a");
    const tokenA = await auth.currentUser!.getIdToken();

    // Chamada sem token -> 401
    await signOut(auth);
    const unauthRes = await postDeleteCareer(
      new Request("http://127.0.0.1/api/delete-career", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ careerId: "c-del-vercel" }),
      }),
    );
    expect(unauthRes.status).toBe(401);

    // A envia uid=uidB no body -> backend usa uidA exclusivamente
    const deleteVictimAttempt = await postDeleteCareer(
      new Request("http://127.0.0.1/api/delete-career", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${tokenA}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ careerId: "c-victim-b", uid: uidB }),
      }),
    );
    expect(deleteVictimAttempt.status).toBe(200);
    await login("b");
    expect(await read(careerPath("c-victim-b", uidB))).toBeDefined();

    // A deleta sua própria carreira -> apaga árvore inteira inclusive órfãos
    await login("a");
    const deleteOwnRes = await postDeleteCareer(
      new Request("http://127.0.0.1/api/delete-career", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${tokenA}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ careerId: "c-del-vercel" }),
      }),
    );
    expect(deleteOwnRes.status).toBe(200);
    expect(await read(careerPath("c-del-vercel", uidA))).toBeUndefined();
    expect(await read(orphanPath)).toBeUndefined();
  });

  it("POST /api/shared-club-catalog e /api/football-data-catalog preservam projeção e restrição especial no Emulator", async () => {
    resetSharedClubCatalogCacheForTest();
    await login("b");
    const uidB = auth.currentUser!.uid;
    const tokenB = await auth.currentUser!.getIdToken();
    await put(careerPath("c-shared-v", uidB), {
      id: "c-shared-v",
      clubName: "FC Barcelona",
      managerName: "Confidencial",
      teamBadge: "https://crests.football-data.org/81.png",
      colorsTeams: ["#004d98", "#a50044"],
      trophies: ["La Liga"],
    });

    await login("a");
    const tokenA = await auth.currentUser!.getIdToken();

    const sharedRes = await postSharedClubCatalog(
      new Request("http://127.0.0.1/api/shared-club-catalog", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${tokenA}`,
          "Content-Type": "application/json",
        },
        body: "{}",
      }),
    );
    expect(sharedRes.status).toBe(200);
    const sharedJson = (await sharedRes.json()) as {
      clubs: Record<string, { name: string; badge?: string; colors?: string[] }>;
    };
    expect(sharedJson.clubs["fc barcelona"]?.name).toBe("FC Barcelona");
    expect(JSON.stringify(sharedJson)).not.toContain("Confidencial");

    const fdRoute = createFootballDataCatalogRoute({
      getSpecialUserId: () => uidB,
      getApiToken: () => "fd-emulator-token",
      fetcher: async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          teams: [{ id: 81, name: "FC Barcelona", shortName: "Barça", tla: "FCB", crest: "https://crests.football-data.org/81.png" }],
        }),
      }),
    });

    expect(
      (
        await fdRoute.POST(
          new Request("http://127.0.0.1/api/football-data-catalog", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${tokenA}`,
              "Content-Type": "application/json",
            },
            body: "{}",
          }),
        )
      ).status,
    ).toBe(403);

    const specialRes = await fdRoute.POST(
      new Request("http://127.0.0.1/api/football-data-catalog", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${tokenB}`,
          "Content-Type": "application/json",
        },
        body: "{}",
      }),
    );
    expect(specialRes.status).toBe(200);
  });

  it("multipart /api/upload-badge-image + confirm-badge-persistence + cron/reconcile-badges no Emulator", async () => {
    await login("a");
    const tokenA = await auth.currentUser!.getIdToken();
    const pngBuf = await makePngBuffer();

    const uploadRoute = createUploadBadgeImageRoute({
      getCloudinaryConfig: () => ({
        cloudName: "demo-emulator-cloud",
        apiKey: "demo-key",
        apiSecret: "demo-secret",
      }),
      fetcher: async (_url, init) => {
        const fd = init.body;
        const folder = String(fd.get("folder") || "");
        const shortId = String(fd.get("public_id") || "");
        const fullId = `${folder}/${shortId}`;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            secure_url: `https://res.cloudinary.com/demo-emulator-cloud/image/upload/v1/${fullId}.png`,
            public_id: fullId,
            format: "png",
            bytes: pngBuf.byteLength,
            resource_type: "image",
          }),
        };
      },
    });

    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(pngBuf)], { type: "image/png" }), "crest.png");
    form.append("purpose", "clubBadge");
    form.append("claimedMimeType", "image/png");
    form.append("claimedExtension", "png");

    const upRes = await uploadRoute.POST(
      new Request("http://127.0.0.1/api/upload-badge-image", {
        method: "POST",
        headers: { Authorization: `Bearer ${tokenA}` },
        body: form,
      }),
    );
    expect(upRes.status).toBe(200);
    const upBody = (await upRes.json()) as { publicId: string };

    const beginRes = await postConfirmBadgePersistence(
      new Request("http://127.0.0.1/api/confirm-badge-persistence", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${tokenA}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ publicId: upBody.publicId, phase: "begin" }),
      }),
    );
    expect(beginRes.status).toBe(200);
    const beginJson = (await beginRes.json()) as { persistenceToken: string };

    const commitRes = await postConfirmBadgePersistence(
      new Request("http://127.0.0.1/api/confirm-badge-persistence", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${tokenA}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          publicId: upBody.publicId,
          phase: "commit",
          persistenceToken: beginJson.persistenceToken,
        }),
      }),
    );
    expect(commitRes.status).toBe(200);

    const cronRoute = createCronReconcileBadgesRoute({
      getCronSecret: () => "emu-cron-secret",
      getCloudinaryConfig: () => ({
        cloudName: "demo-emulator-cloud",
        apiKey: "demo-key",
        apiSecret: "demo-secret",
      }),
      fetcher: async () => ({
        ok: true,
        status: 200,
        json: async () => ({ result: "not found" }),
      }),
    });
    expect(
      (
        await cronRoute.GET(
          new Request("http://127.0.0.1/api/cron/reconcile-badges", {
            method: "GET",
            headers: { Authorization: "Bearer wrong" },
          }),
        )
      ).status,
    ).toBe(401);
    const cronOk = await cronRoute.GET(
      new Request("http://127.0.0.1/api/cron/reconcile-badges", {
        method: "GET",
        headers: { Authorization: "Bearer emu-cron-secret" },
      }),
    );
    expect(cronOk.status).toBe(200);
  });
});
