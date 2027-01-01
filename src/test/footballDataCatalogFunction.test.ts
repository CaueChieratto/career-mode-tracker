import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  fetchFootballDataTeamsCatalog,
  handleGetFootballDataTeamsCatalogRequest,
  resetFootballDataCatalogCacheForTest,
  type UpstreamFetcher,
} from "../../functions/src/footballDataCatalog";

describe("Cloud Function footballDataCatalog (proxy seguro)", () => {
  beforeEach(() => {
    resetFootballDataCatalogCacheForTest();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("retorna catalogo normalizado, envia X-Auth-Token apenas no upstream e aplica cache/deduplicacao", async () => {
    const fetcher = vi.fn<UpstreamFetcher>().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        count: 1,
        teams: [
          {
            id: 81,
            name: "FC Barcelona",
            shortName: "Barça",
            tla: "FCB",
            crest: "https://crests.football-data.org/81.png",
            secretExtraField: "should-be-stripped",
          },
        ],
      }),
    });

    const [res1, res2] = await Promise.all([
      fetchFootballDataTeamsCatalog({
        apiToken: "server-only-secret",
        fetcher,
      }),
      fetchFootballDataTeamsCatalog({
        apiToken: "server-only-secret",
        fetcher,
      }),
    ]);

    const res3 = await fetchFootballDataTeamsCatalog({
      apiToken: "server-only-secret",
      fetcher,
    });

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][1].headers["X-Auth-Token"]).toBe(
      "server-only-secret",
    );
    expect(res1.teams).toEqual([
      {
        id: 81,
        name: "FC Barcelona",
        shortName: "Barça",
        tla: "FCB",
        crest: "https://crests.football-data.org/81.png",
      },
    ]);
    expect(res2.teams).toEqual(res1.teams);
    expect(res3.teams).toEqual(res1.teams);
  });

  it("trata HTTP 401/403 como unavailable sem vazar token e sem cachear", async () => {
    const fetcher = vi.fn<UpstreamFetcher>().mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({}),
    });

    await expect(
      fetchFootballDataTeamsCatalog({
        apiToken: "server-only-secret",
        fetcher,
      }),
    ).rejects.toMatchObject({ code: "unavailable" });

    await expect(
      fetchFootballDataTeamsCatalog({
        apiToken: "server-only-secret",
        fetcher,
      }),
    ).rejects.toMatchObject({ code: "unavailable" });

    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("trata HTTP 429 como resource-exhausted sem cachear", async () => {
    const fetcher = vi.fn<UpstreamFetcher>().mockResolvedValue({
      ok: false,
      status: 429,
      json: async () => ({}),
    });

    await expect(
      fetchFootballDataTeamsCatalog({
        apiToken: "server-only-secret",
        fetcher,
      }),
    ).rejects.toMatchObject({ code: "resource-exhausted" });

    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("trata HTTP 5xx, JSON invalido, catalogo vazio e timeout como unavailable", async () => {
    const fetcher500 = vi.fn<UpstreamFetcher>().mockResolvedValue({
      ok: false,
      status: 503,
      json: async () => ({}),
    });
    await expect(
      fetchFootballDataTeamsCatalog({
        apiToken: "server-only-secret",
        fetcher: fetcher500,
      }),
    ).rejects.toMatchObject({ code: "unavailable" });

    const fetcherInvalidJson = vi.fn<UpstreamFetcher>().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError("Unexpected token");
      },
    });
    await expect(
      fetchFootballDataTeamsCatalog({
        apiToken: "server-only-secret",
        fetcher: fetcherInvalidJson,
      }),
    ).rejects.toMatchObject({ code: "unavailable" });

    const fetcherEmpty = vi.fn<UpstreamFetcher>().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ teams: [] }),
    });
    await expect(
      fetchFootballDataTeamsCatalog({
        apiToken: "server-only-secret",
        fetcher: fetcherEmpty,
      }),
    ).rejects.toMatchObject({ code: "unavailable" });

    const fetcherTimeout: UpstreamFetcher = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => {
          reject(new Error("Aborted"));
        });
      });
    await expect(
      fetchFootballDataTeamsCatalog({
        apiToken: "server-only-secret",
        fetcher: fetcherTimeout,
        timeoutMs: 20,
      }),
    ).rejects.toMatchObject({ code: "unavailable" });
  });

  describe("autorizacao exclusiva da conta especial (handleGetFootballDataTeamsCatalogRequest)", () => {
    it("rejeita usuario nao autenticado sem acessar upstream", async () => {
      const fetcher = vi.fn<UpstreamFetcher>();
      await expect(
        handleGetFootballDataTeamsCatalogRequest({
          auth: null,
          specialUserId: "special-test-uid",
          apiToken: "server-only-secret",
          fetcher,
        }),
      ).rejects.toMatchObject({ code: "unauthenticated" });
      expect(fetcher).not.toHaveBeenCalled();
    });

    it("rejeita usuario autenticado comum com permission-denied sem acessar upstream nem preencher cache", async () => {
      const fetcher = vi.fn<UpstreamFetcher>().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          teams: [{ id: 81, name: "FC Barcelona" }],
        }),
      });

      await expect(
        handleGetFootballDataTeamsCatalogRequest({
          auth: { uid: "regular-test-uid" },
          specialUserId: "special-test-uid",
          apiToken: "server-only-secret",
          fetcher,
        }),
      ).rejects.toMatchObject({ code: "permission-denied" });

      expect(fetcher).not.toHaveBeenCalled();

      await handleGetFootballDataTeamsCatalogRequest({
        auth: { uid: "special-test-uid" },
        specialUserId: "special-test-uid",
        apiToken: "server-only-secret",
        fetcher,
      });
      expect(fetcher).toHaveBeenCalledTimes(1);
    });

    it("rejeita requisicao quando SHARED_CATALOG_UID esta ausente (failed-precondition) sem vazar acesso", async () => {
      const fetcher = vi.fn<UpstreamFetcher>();
      await expect(
        handleGetFootballDataTeamsCatalogRequest({
          auth: { uid: "special-test-uid" },
          specialUserId: "   ",
          apiToken: "server-only-secret",
          fetcher,
        }),
      ).rejects.toMatchObject({ code: "failed-precondition" });
      expect(fetcher).not.toHaveBeenCalled();
    });

    it("permite execucao para usuario especial autorizado e mantem bloqueio para usuario comum mesmo com cache aquecido", async () => {
      const fetcher = vi.fn<UpstreamFetcher>().mockResolvedValue({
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
      });

      const res = await handleGetFootballDataTeamsCatalogRequest({
        auth: { uid: "special-test-uid" },
        specialUserId: "special-test-uid",
        apiToken: "server-only-secret",
        fetcher,
      });
      expect(res.teams).toHaveLength(1);
      expect(fetcher).toHaveBeenCalledTimes(1);

      await expect(
        handleGetFootballDataTeamsCatalogRequest({
          auth: { uid: "regular-test-uid" },
          specialUserId: "special-test-uid",
          apiToken: "server-only-secret",
          fetcher,
        }),
      ).rejects.toMatchObject({ code: "permission-denied" });
    });
  });
});
