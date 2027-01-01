import { describe, it, expect } from "vitest";
import {
  getSharedClubCatalog,
  getFootballDataTeamsCatalog,
  deleteCareerRecursive,
} from "../../functions/src/index";
import {
  handleGetFootballDataTeamsCatalogRequest,
  resetFootballDataCatalogCacheForTest,
} from "../../functions/src/footballDataCatalog";
import { fetchSharedClubCatalog } from "../../functions/src/sharedClubCatalog";
import { handleDeleteCareerRecursiveRequest } from "../../functions/src/deleteCareer";

describe("Fase D26 — Compatibilidade Firebase Admin 14 + Functions 7 e Contratos", () => {
  it("inicializa e exporta as três Cloud Functions preservando contratos v1 e params sem functions.config()", () => {
    expect(getSharedClubCatalog).toBeDefined();
    expect(getFootballDataTeamsCatalog).toBeDefined();
    expect(deleteCareerRecursive).toBeDefined();
    expect(typeof getSharedClubCatalog).toBe("function");
    expect(typeof getFootballDataTeamsCatalog).toBe("function");
    expect(typeof deleteCareerRecursive).toBe("function");
  });

  it("valida secrets e parâmetros de ambiente nas callables após migração para Functions 7", async () => {
    resetFootballDataCatalogCacheForTest();

    await expect(
      handleGetFootballDataTeamsCatalogRequest({
        auth: { uid: "special-uid" },
        specialUserId: "",
        apiToken: "token-ok",
      }),
    ).rejects.toMatchObject({ code: "failed-precondition" });

    await expect(
      handleGetFootballDataTeamsCatalogRequest({
        auth: { uid: "special-uid" },
        specialUserId: "special-uid",
        apiToken: "   ",
      }),
    ).rejects.toMatchObject({ code: "unavailable" });

    await expect(
      fetchSharedClubCatalog({ specialUserId: "" }),
    ).rejects.toMatchObject({ code: "failed-precondition" });

    await expect(
      handleDeleteCareerRecursiveRequest({
        auth: null,
        data: { careerId: "c1" },
      }),
    ).rejects.toMatchObject({ code: "unauthenticated" });
  });
});
