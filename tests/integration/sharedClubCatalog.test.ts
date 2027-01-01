import { beforeEach, describe, expect, it, vi } from "vitest";
import { signOut } from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { auth, db, functions } from "./firebaseClient";
import { careerPath, login, put } from "./helpers";
import {
  fetchSharedClubCatalog,
  resetSharedClubCatalogCacheForTest,
} from "../../functions/src/sharedClubCatalog";

describe("Catálogo Compartilhado via Cloud Function (Emulator + handler)", () => {
  beforeEach(() => {
    resetSharedClubCatalogCacheForTest();
  });

  it("rejeita chamada nao autenticada na callable getSharedClubCatalog no Emulator", async () => {
    await signOut(auth);
    const callable = httpsCallable(functions, "getSharedClubCatalog");
    await expect(callable()).rejects.toMatchObject({
      code: "functions/unauthenticated",
    });
    await login("a");
  });

  it("E2E Emulator: usuario comum obtem catalogo sanitizado via httpsCallable enquanto leitura direta das carreiras especiais permanece bloqueada", async () => {
    await login("b");
    const uidB = auth.currentUser!.uid;
    await put(careerPath("c-shared-e2e", uidB), {
      id: "c-shared-e2e",
      clubName: "FC Barcelona",
      managerName: "Secret Manager E2E",
      nation: "Espanha",
      teamBadge: "https://crests.football-data.org/81.png",
      colorsTeams: ["#004d98", "#a50044"],
      trophies: ["Champions League"],
      clubData: [
        {
          id: "s1",
          seasonNumber: 1,
          players: [{ id: "p1", name: "Secret Player E2E", salary: 500000 }],
          teams: [
            {
              name: "Real Betis",
              badge: "https://crests.football-data.org/90.png",
              colors: ["#00954c", "#ffffff"],
            },
          ],
        },
      ],
    });

    await login("a");

    // Leitura direta da carreira do usuario B continua bloqueada pelas regras de teste do Emulator
    await expect(
      getDoc(doc(db, `users/${uidB}/careers/c-shared-e2e`)),
    ).rejects.toMatchObject({ code: "permission-denied" });

    const callable = httpsCallable<
      void,
      { clubs: Record<string, { name: string; badge?: string; colors?: string[] }> }
    >(functions, "getSharedClubCatalog");

    const response = await callable();
    expect(response.data.clubs["fc barcelona"]).toEqual({
      name: "FC Barcelona",
      badge: "https://crests.football-data.org/81.png",
      colors: ["#004d98", "#a50044"],
    });
    expect(response.data.clubs["real betis"]).toEqual({
      name: "Real Betis",
      badge: "https://crests.football-data.org/90.png",
      colors: ["#00954c", "#ffffff"],
    });

    const raw = JSON.stringify(response.data);
    expect(raw).not.toContain("Secret Manager E2E");
    expect(raw).not.toContain("Secret Player E2E");
    expect(raw).not.toContain("trophies");
    expect(raw).not.toContain("players");
    expect(raw).not.toContain("c-shared-e2e");
  });

  it("handler sanitizado retorna apenas name, badge e colors e deduplica leituras", async () => {
    const loadCareers = vi.fn().mockResolvedValue([
      {
        clubName: "FC Barcelona",
        managerName: "Private Manager",
        teamBadge: "https://crests.football-data.org/81.png",
        colorsTeams: ["#004d98", "#a50044"],
        clubData: [{ id: "s1", players: [{ id: "p1", name: "Private Player" }] }],
      },
    ]);

    const [res1, res2] = await Promise.all([
      fetchSharedClubCatalog({ specialUserId: "special-uid", loadCareers }),
      fetchSharedClubCatalog({ specialUserId: "special-uid", loadCareers }),
    ]);

    expect(loadCareers).toHaveBeenCalledTimes(1);
    expect(res1.clubs).toEqual({
      "fc barcelona": {
        name: "FC Barcelona",
        badge: "https://crests.football-data.org/81.png",
        colors: ["#004d98", "#a50044"],
      },
    });
    expect(res2.clubs).toEqual(res1.clubs);
  });
});
