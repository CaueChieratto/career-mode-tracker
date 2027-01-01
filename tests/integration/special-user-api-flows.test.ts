// @vitest-environment node
import sharp from "sharp";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { signOut } from "firebase/auth";
import { doc, getDocFromServer, setDoc } from "firebase/firestore";
vi.mock("../../src/common/services/Firebase", async () => {
  const client = await import("./firebaseClient");
  return {
    auth: client.auth,
    db: client.db,
    getFirebaseAppCheckToken: async () => null,
  };
});
import { deleteCareerViaUserTokenRest } from "../../api/_lib/deleteCareer";
import { getAdminAuth } from "../../api/_lib/firebaseAdmin";
import { resetFootballDataCatalogCacheForTest } from "../../api/_lib/footballDataCatalog";
import { resetSharedClubCatalogCacheForTest } from "../../api/_lib/sharedClubCatalog";
import { createConfirmBadgePersistenceRoute } from "../../api/confirm-badge-persistence";
import { createDeleteCareerRoute } from "../../api/delete-career";
import { createFootballDataCatalogRoute } from "../../api/football-data-catalog";
import { createSharedClubCatalogRoute } from "../../api/shared-club-catalog";
import { createUploadBadgeImageRoute } from "../../api/upload-badge-image";
import {
  clearGettersCache,
  hydrateCareerOnDemand,
  hydrateSeasonOnDemand,
} from "../../src/common/helpers/Getters";
import { ServiceMatches } from "../../src/common/services/ServiceMatches";
import { AcademyService } from "../../src/pages/Academy/layouts/AcademyContent/services/AcademyService";
import { career, match, player, season } from "../../src/test/factories/domain";
import { auth, db } from "./firebaseClient";
import { careerPath, login, put, read, resetData } from "./helpers";

async function makeTinyPngBase64(): Promise<string> {
  const buf = await sharp({
    create: {
      width: 12,
      height: 12,
      channels: 4,
      background: { r: 0, g: 77, b: 152, alpha: 1 },
    },
  })
    .png()
    .toBuffer();
  return buf.toString("base64");
}

describe("Integração Emulator — Autenticação Real e Autorização com Special User", () => {
  beforeEach(async () => {
    resetFootballDataCatalogCacheForTest();
    await resetData();
  });

  afterEach(async () => {
    await signOut(auth);
  });

  it("rejeita token ausente, malformado e revogado com 401 via Firebase Auth Emulator verifyIdToken(token, true)", async () => {
    const uid = await login("b");
    const validToken = await auth.currentUser!.getIdToken();

    const deleteRoute = createDeleteCareerRoute();
    const footballRoute = createFootballDataCatalogRoute();
    const uploadRoute = createUploadBadgeImageRoute();

    const makeReq = (route: string, headers: Record<string, string>, body: unknown) =>
      new Request(`http://127.0.0.1${route}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(body),
      });

    // 1. Token ausente
    for (const [route, handler, body] of [
      ["/api/delete-career", deleteRoute.POST, { careerId: "c1" }],
      ["/api/football-data-catalog", footballRoute.POST, {}],
      ["/api/upload-badge-image", uploadRoute.POST, { purpose: "clubBadge", imageBase64: "AA==" }],
    ] as const) {
      const res = await handler(makeReq(route, {}, body));
      expect(res.status).toBe(401);
    }

    // 2. Token inválido/malformado
    for (const [route, handler, body] of [
      ["/api/delete-career", deleteRoute.POST, { careerId: "c1" }],
      ["/api/football-data-catalog", footballRoute.POST, {}],
      ["/api/upload-badge-image", uploadRoute.POST, { purpose: "clubBadge", imageBase64: "AA==" }],
    ] as const) {
      const res = await handler(
        makeReq(route, { Authorization: "Bearer malformed.jwt.value" }, body),
      );
      expect(res.status).toBe(401);
    }

    // 3. Token revogado via Admin Auth revokeRefreshTokens -> verifyIdToken(token, true) rejeita com 401
    // (Auth Emulator compara validSince com iat em granularidade de segundos)
    await new Promise((r) => setTimeout(r, 1100));
    await getAdminAuth().revokeRefreshTokens(uid);
    const revokedRes = await deleteRoute.POST(
      makeReq(
        "/api/delete-career",
        { Authorization: `Bearer ${validToken}` },
        { careerId: "c1" },
      ),
    );
    expect(revokedRes.status).toBe(401);
  });

  it("valida usuário comum vs Special User real nos 3 endpoints com tokens do Auth Emulator", async () => {
    const specialUid = (process.env.SHARED_CATALOG_UID || "emulator-fixture-b").trim();

    // Usuário comum ("a")
    const normalUid = await login("a");
    await put(
      careerPath("c-normal", normalUid),
      career({ id: "c-normal", clubData: [season({ id: "s1" })] }),
    );
    const normalToken = await auth.currentUser!.getIdToken(true);

    const deleteRoute = createDeleteCareerRoute();
    const footballRoute = createFootballDataCatalogRoute({
      getSpecialUserId: () => specialUid,
      getApiToken: () => "demo-fd-token",
      fetcher: async () => ({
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
            },
          ],
        }),
      }),
    });

    // Normal user: football-data-catalog retorna 403 permission-denied; delete-career apaga própria carreira (200)
    const normalFdRes = await footballRoute.POST(
      new Request("http://127.0.0.1/api/football-data-catalog", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${normalToken}`,
        },
        body: "{}",
      }),
    );
    expect(normalFdRes.status).toBe(403);

    const normalDelRes = await deleteRoute.POST(
      new Request("http://127.0.0.1/api/delete-career", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${normalToken}`,
        },
        body: JSON.stringify({ careerId: "c-normal" }),
      }),
    );
    expect(normalDelRes.status).toBe(200);
    expect(await read(careerPath("c-normal", normalUid))).toBeUndefined();

    // Special User ("b" === SHARED_CATALOG_UID)
    const loggedSpecialUid = await login("b");
    expect(loggedSpecialUid).toBe(specialUid);
    await put(
      careerPath("c-special", specialUid),
      career({ id: "c-special", clubData: [season({ id: "s1" })] }),
    );
    const specialToken = await auth.currentUser!.getIdToken(true);

    // 1. Delete career com Special User -> 200 + removido do Firestore Emulator
    const specialDelRes = await deleteRoute.POST(
      new Request("http://127.0.0.1/api/delete-career", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${specialToken}`,
        },
        body: JSON.stringify({ careerId: "c-special" }),
      }),
    );
    expect(specialDelRes.status).toBe(200);
    expect(await read(careerPath("c-special", specialUid))).toBeUndefined();

    // 2. Football Data com Special User -> 200 via stub local + 503 sem token externo (nunca 401/403)
    const specialFdRes = await footballRoute.POST(
      new Request("http://127.0.0.1/api/football-data-catalog", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${specialToken}`,
        },
        body: "{}",
      }),
    );
    expect(specialFdRes.status).toBe(200);
    const fdBody = (await specialFdRes.json()) as { teams: Array<{ name: string }> };
    expect(fdBody.teams[0].name).toBe("FC Barcelona");

    resetFootballDataCatalogCacheForTest();
    const footballMissingSecretRoute = createFootballDataCatalogRoute({
      getSpecialUserId: () => specialUid,
      getApiToken: () => "",
    });
    const missingTokenRes = await footballMissingSecretRoute.POST(
      new Request("http://127.0.0.1/api/football-data-catalog", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${specialToken}`,
        },
        body: "{}",
      }),
    );
    expect(missingTokenRes.status).toBe(503);

    // 3. Upload badge image com Special User -> 200 com upstream stub local (rateLimiter + receiptStore reais no Emulator!)
    const pngBase64 = await makeTinyPngBase64();
    const cloudName =
      process.env.CLOUDINARY_CLOUD_NAME || "demo-emulator-cloud";
    const uploadRoute = createUploadBadgeImageRoute({
      fetcher: async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          public_id: `cmt/users/${specialUid}/badges/badge_local`,
          secure_url: `https://res.cloudinary.com/${cloudName}/image/upload/v1/cmt/users/${specialUid}/badges/badge_local.png`,
          format: "png",
          bytes: 120,
          resource_type: "image",
        }),
      }),
      generateId: () => "local",
    });

    const specialUploadRes = await uploadRoute.POST(
      new Request("http://127.0.0.1/api/upload-badge-image", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${specialToken}`,
        },
        body: JSON.stringify({
          purpose: "clubBadge",
          imageBase64: pngBase64,
          claimedMimeType: "image/png",
          claimedExtension: "png",
        }),
      }),
    );
    expect(specialUploadRes.status).toBe(200);
    const upJson = (await specialUploadRes.json()) as { secureUrl: string };
    expect(upJson.secureUrl).toContain(specialUid);

    const uploadMissingSecretRoute = createUploadBadgeImageRoute({
      getCloudinaryConfig: () => ({
        cloudName,
        apiKey: "",
        apiSecret: "",
      }),
    });
    const missingCloudinaryRes = await uploadMissingSecretRoute.POST(
      new Request("http://127.0.0.1/api/upload-badge-image", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${specialToken}`,
        },
        body: JSON.stringify({
          purpose: "clubBadge",
          imageBase64: pngBase64,
          claimedMimeType: "image/png",
          claimedExtension: "png",
        }),
      }),
    );
    expect(missingCloudinaryRes.status).toBe(503);

    // 4. Exclusão recursiva via Firestore REST API usando o token real do usuário (usada no dev local sem Admin SDK)
    await put(
      careerPath("c-rest-del", specialUid),
      career({ id: "c-rest-del", clubData: [season({ id: "s1" })] }),
    );
    await put(
      `${careerPath("c-rest-del", specialUid)}/seasons/s1/matches/m1`,
      { matchesId: "m1", homeTeam: "FC Barcelona", awayTeam: "Sevilla" },
    );
    await put(
      `${careerPath("c-rest-del", specialUid)}/seasons/s1/matches/m1/playerStats/p1`,
      { playerId: "p1", goals: 2, assists: 1, rating: 8.5 },
    );

    await deleteCareerViaUserTokenRest({
      uid: specialUid,
      careerId: "c-rest-del",
      bearerToken: specialToken,
    });

    expect(await read(careerPath("c-rest-del", specialUid))).toBeUndefined();
    expect(
      await read(`${careerPath("c-rest-del", specialUid)}/seasons/s1/matches/m1`),
    ).toBeUndefined();
    expect(
      await read(
        `${careerPath("c-rest-del", specialUid)}/seasons/s1/matches/m1/playerStats/p1`,
      ),
    ).toBeUndefined();
  });

  it("matriz usuário comum vs Special User: catálogo compartilhado, upload+confirm em carreira própria, bloqueio cross-UID e hidratação completa", async () => {
    resetSharedClubCatalogCacheForTest();
    const specialUid = (process.env.SHARED_CATALOG_UID || "emulator-fixture-b").trim();

    // 1. Seed da carreira do Special User com clube para catálogo compartilhado e dados privados
    await login("b");
    await put(
      careerPath("c-special-catalog", specialUid),
      career({
        id: "c-special-catalog",
        clubName: "FC Barcelona",
        managerName: "Hansi Flick",
        teamBadge: "https://res.cloudinary.com/demo/image/upload/v1/fcb.png",
        colorsTeams: ["#004d98", "#a50044"],
        clubData: [season({ id: "s1" })],
      }),
    );

    // 2. Usuário comum ("a") cria carreira própria, hidrata Temporada, Geral, Base e Partida
    const normalUid = await login("a");
    clearGettersCache();
    const unhydratedSeason = season({ id: "s1", seasonNumber: 1 });
    delete (unhydratedSeason as { players?: unknown }).players;
    delete (unhydratedSeason as { matches?: unknown }).matches;
    delete (unhydratedSeason as { table?: unknown }).table;
    const ownCareer = career({
      id: "c-user-a",
      clubName: "Arsenal",
      managerName: "Mikel Arteta",
      clubData: [unhydratedSeason],
    });
    await setDoc(doc(db, `users/${normalUid}/careers/c-user-a`), ownCareer);
    await setDoc(
      doc(db, `users/${normalUid}/careers/c-user-a/seasons/s1/players/p1`),
      player({ id: "p1", name: "Bukayo Saka" }),
    );
    await setDoc(
      doc(db, `users/${normalUid}/careers/c-user-a/seasons/s1/matches/m1`),
      { ...match({ matchesId: "m1", homeTeam: "Arsenal", awayTeam: "Chelsea" }), _playerStatsVersion: 1 },
    );
    await setDoc(
      doc(db, `users/${normalUid}/careers/c-user-a/seasons/s1/matches/m1/playerStats/p1`),
      { playerId: "p1", goals: 1, assists: 1, rating: 8.4 },
    );
    await setDoc(
      doc(db, `users/${normalUid}/careers/c-user-a/seasons/s1/academyPlayers/ap1`),
      { id: "ap1", name: "Ethan Nwaneri", overall: 74, status: "academy" },
    );
    await setDoc(
      doc(db, `users/${normalUid}/careers/c-user-a/seasons/s1/academyTournaments/t1`),
      { id: "t1", name: "Copa Sub-18", date: "10/08", matches: [], isFinished: false },
    );

    const hydratedSeason = await hydrateSeasonOnDemand(normalUid, "c-user-a", ownCareer.clubData[0]);
    expect(hydratedSeason.players).toHaveLength(1);
    expect(hydratedSeason.matches).toHaveLength(1);

    const hydratedGeral = await hydrateCareerOnDemand(normalUid, ownCareer);
    expect(hydratedGeral.clubData[0].players).toHaveLength(1);

    const academyPlayers = await AcademyService.getCachedPlayersAcademy("c-user-a", "s1");
    const academyTournaments = await AcademyService.getCachedTournamentsAcademy("c-user-a", "s1");
    expect(academyPlayers).toHaveLength(1);
    expect(academyTournaments).toHaveLength(1);

    const matchStats = await ServiceMatches.getMatchPlayerStats("c-user-a", "s1", "m1");
    expect(matchStats).toHaveLength(1);

    // 3. Usuário comum consulta catálogo compartilhado (/api/shared-club-catalog) -> 200 sem vazar managerName
    const normalToken = await auth.currentUser!.getIdToken(true);
    const sharedRoute = createSharedClubCatalogRoute({
      getSpecialUserId: () => specialUid,
    });
    const sharedRes = await sharedRoute.POST(
      new Request("http://127.0.0.1/api/shared-club-catalog", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${normalToken}`,
        },
        body: "{}",
      }),
    );
    expect(sharedRes.status).toBe(200);
    const sharedJson = (await sharedRes.json()) as {
      clubs: Record<string, { name: string; badge?: string; managerName?: string }>;
    };
    expect(sharedJson.clubs["fc barcelona"]?.name).toBe("FC Barcelona");
    expect(sharedJson.clubs["fc barcelona"]?.managerName).toBeUndefined();

    // 4. Usuário comum faz upload + begin/commit em carreira própria ("c-user-a") e é bloqueado em carreira alheia
    const pngBase64 = await makeTinyPngBase64();
    const cloudName = process.env.CLOUDINARY_CLOUD_NAME || "demo-emulator-cloud";
    const uploadRoute = createUploadBadgeImageRoute({
      getCloudinaryConfig: () => ({
        cloudName,
        apiKey: "demo-key",
        apiSecret: "demo-secret",
      }),
      fetcher: async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          public_id: `cmt/users/${normalUid}/careers/badge_own01`,
          secure_url: `https://res.cloudinary.com/${cloudName}/image/upload/v1/cmt/users/${normalUid}/careers/badge_own01.png`,
          format: "png",
          bytes: 120,
          resource_type: "image",
        }),
      }),
      generateId: () => "own01",
    });
    const confirmRoute = createConfirmBadgePersistenceRoute();

    const uploadOwnRes = await uploadRoute.POST(
      new Request("http://127.0.0.1/api/upload-badge-image", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${normalToken}`,
        },
        body: JSON.stringify({
          purpose: "careerBadge",
          careerId: "c-user-a",
          imageBase64: pngBase64,
          claimedMimeType: "image/png",
          claimedExtension: "png",
        }),
      }),
    );
    expect(uploadOwnRes.status).toBe(200);
    const uploaded = (await uploadOwnRes.json()) as { publicId: string };

    const beginRes = await confirmRoute.POST(
      new Request("http://127.0.0.1/api/confirm-badge-persistence", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${normalToken}`,
        },
        body: JSON.stringify({
          publicId: uploaded.publicId,
          phase: "begin",
        }),
      }),
    );
    expect(beginRes.status).toBe(200);
    const { persistenceToken } = (await beginRes.json()) as {
      persistenceToken: string;
    };

    const commitRes = await confirmRoute.POST(
      new Request("http://127.0.0.1/api/confirm-badge-persistence", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${normalToken}`,
        },
        body: JSON.stringify({
          publicId: uploaded.publicId,
          phase: "commit",
          persistenceToken,
        }),
      }),
    );
    expect(commitRes.status).toBe(200);

    // Tentativa de upload vinculada à carreira do Special User falha com 403
    const crossCareerUploadRes = await uploadRoute.POST(
      new Request("http://127.0.0.1/api/upload-badge-image", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${normalToken}`,
        },
        body: JSON.stringify({
          purpose: "careerBadge",
          careerId: "c-special-catalog",
          imageBase64: pngBase64,
          claimedMimeType: "image/png",
          claimedExtension: "png",
        }),
      }),
    );
    expect(crossCareerUploadRes.status).toBe(403);

    // 5. Isolamento Firestore Rules & /api/delete-career entre contas
    let crossReadErr: unknown;
    try {
      await getDocFromServer(
        doc(db, `users/${specialUid}/careers/c-special-catalog`),
      );
    } catch (err) {
      crossReadErr = err;
    }
    expect(crossReadErr).toMatchObject({ code: "permission-denied" });

    let crossWriteErr: unknown;
    try {
      await setDoc(doc(db, `users/${specialUid}/careers/c-special-catalog`), {
        clubName: "Hack",
      });
    } catch (err) {
      crossWriteErr = err;
    }
    expect(crossWriteErr).toMatchObject({ code: "permission-denied" });

    // /api/delete-career sempre opera apenas em users/{caller.uid} -> não exclui carreira do Special User
    const deleteRoute = createDeleteCareerRoute();
    await deleteRoute.POST(
      new Request("http://127.0.0.1/api/delete-career", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${normalToken}`,
        },
        body: JSON.stringify({ careerId: "c-special-catalog" }),
      }),
    );
    await login("b");
    expect(await read(careerPath("c-special-catalog", specialUid))).toBeDefined();
  });
});
