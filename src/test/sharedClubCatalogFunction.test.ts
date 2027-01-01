import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  extractSharedClubCatalogFromCareers,
  fetchSharedClubCatalog,
  resetSharedClubCatalogCacheForTest,
  SHARED_CATALOG_CACHE_TTL_MS,
} from "../../functions/src/sharedClubCatalog";

describe("Cloud Function sharedClubCatalog", () => {
  beforeEach(() => {
    resetSharedClubCatalogCacheForTest();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("projeta exclusivamente name, badge e colors e remove todos os campos privados", () => {
    const catalog = extractSharedClubCatalogFromCareers([
      {
        id: "career-secret-id",
        clubName: "FC Barcelona",
        managerName: "Private Manager Name",
        nation: "Espanha",
        teamBadge: "https://crests.football-data.org/81.png",
        colorsTeams: ["#004d98", "#a50044"],
        trophies: ["Champions League"],
        groupId: "group-private",
        clubData: [
          {
            id: "s1",
            seasonNumber: 1,
            players: [{ id: "p1", name: "Secret Player", salary: 999999 }],
            matches: [{ matchesId: "m1", homeGoals: 3 }],
            teams: [
              {
                name: "Real Betis",
                badge: "https://crests.football-data.org/90.png",
                colors: ["#00954c", "#ffffff"],
                privateNotes: "should-not-leak",
              },
            ],
            table: [
              {
                id: "row-1",
                name: "Girona FC",
                badge: "https://crests.football-data.org/298.png",
                points: 80,
              },
            ],
          },
        ],
      },
    ]);

    expect(catalog["fc barcelona"]).toEqual({
      name: "FC Barcelona",
      badge: "https://crests.football-data.org/81.png",
      colors: ["#004d98", "#a50044"],
    });
    expect(catalog["real betis"]).toEqual({
      name: "Real Betis",
      badge: "https://crests.football-data.org/90.png",
      colors: ["#00954c", "#ffffff"],
    });
    expect(catalog["girona fc"]).toEqual({
      name: "Girona FC",
      badge: "https://crests.football-data.org/298.png",
    });

    const serialized = JSON.stringify(catalog);
    expect(serialized).not.toContain("Private Manager Name");
    expect(serialized).not.toContain("Secret Player");
    expect(serialized).not.toContain("trophies");
    expect(serialized).not.toContain("players");
    expect(serialized).not.toContain("matches");
    expect(serialized).not.toContain("career-secret-id");
    expect(serialized).not.toContain("group-private");
    expect(serialized).not.toContain("should-not-leak");
  });

  it("falha com failed-precondition se specialUserId nao estiver configurado", async () => {
    await expect(
      fetchSharedClubCatalog({ specialUserId: "   " }),
    ).rejects.toMatchObject({ code: "failed-precondition" });
  });

  it("deduplica chamadas simultaneas, aplica cache dentro do TTL e recarrega apos expiracao", async () => {
    let nowMs = 1_000_000;
    const loadCareers = vi.fn().mockResolvedValue([
      {
        clubName: "FC Barcelona",
        teamBadge: "https://crests.football-data.org/81.png",
        colorsTeams: ["#004d98", "#a50044"],
      },
    ]);

    const [r1, r2] = await Promise.all([
      fetchSharedClubCatalog({
        specialUserId: "special-uid",
        loadCareers,
        now: () => nowMs,
      }),
      fetchSharedClubCatalog({
        specialUserId: "special-uid",
        loadCareers,
        now: () => nowMs,
      }),
    ]);

    expect(loadCareers).toHaveBeenCalledTimes(1);
    expect(r1.clubs["fc barcelona"].name).toBe("FC Barcelona");
    expect(r2.clubs).toEqual(r1.clubs);

    // Dentro do TTL
    nowMs += SHARED_CATALOG_CACHE_TTL_MS - 1000;
    await fetchSharedClubCatalog({
      specialUserId: "special-uid",
      loadCareers,
      now: () => nowMs,
    });
    expect(loadCareers).toHaveBeenCalledTimes(1);

    // Apos expiracao do TTL
    nowMs += 2000;
    await fetchSharedClubCatalog({
      specialUserId: "special-uid",
      loadCareers,
      now: () => nowMs,
    });
    expect(loadCareers).toHaveBeenCalledTimes(2);
  });

  it("propaga erro unavailable sem cachear falhas do Firestore", async () => {
    const loadCareers = vi
      .fn()
      .mockRejectedValueOnce(new Error("firestore-down"))
      .mockResolvedValueOnce([{ clubName: "FC Barcelona", teamBadge: "b.png" }]);

    await expect(
      fetchSharedClubCatalog({ specialUserId: "special-uid", loadCareers }),
    ).rejects.toMatchObject({ code: "unavailable" });

    const recovered = await fetchSharedClubCatalog({
      specialUserId: "special-uid",
      loadCareers,
    });
    expect(recovered.clubs["fc barcelona"].badge).toBe("b.png");
    expect(loadCareers).toHaveBeenCalledTimes(2);
  });
});
