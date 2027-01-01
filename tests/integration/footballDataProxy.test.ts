import { beforeEach, describe, expect, it, vi } from "vitest";
import { signOut } from "firebase/auth";
import { httpsCallable } from "firebase/functions";
import { auth, functions } from "./firebaseClient";
import { login } from "./helpers";
import {
  fetchFootballDataTeamsCatalog,
  resetFootballDataCatalogCacheForTest,
  type UpstreamFetcher,
} from "../../functions/src/footballDataCatalog";

describe("Proxy seguro Football Data API (Emulator + upstream mock)", () => {
  beforeEach(() => {
    resetFootballDataCatalogCacheForTest();
  });

  it("rejeita chamada nao autenticada na Cloud Function getFootballDataTeamsCatalog", async () => {
    await signOut(auth);
    const callable = httpsCallable(functions, "getFootballDataTeamsCatalog");
    await expect(callable()).rejects.toMatchObject({
      code: "functions/unauthenticated",
    });
    await login("a");
  });

  it("rejeita usuario autenticado comum na callable getFootballDataTeamsCatalog com permission-denied", async () => {
    await login("a");
    const callable = httpsCallable(functions, "getFootballDataTeamsCatalog");
    await expect(callable()).rejects.toMatchObject({
      code: "functions/permission-denied",
    });
  });

  it("executa callable autenticada para usuario especial no Emulator sem vazar segredos em falha externa", async () => {
    await login("b");
    const callable = httpsCallable(functions, "getFootballDataTeamsCatalog");
    await expect(callable()).rejects.toMatchObject({
      code: "functions/unavailable",
    });
    await login("a");
  });

  it("executa fluxo completo com mock upstream: sucesso, deduplicacao, cache e erros (401/429/5xx/timeout/JSON/vazio)", async () => {
    let hits = 0;
    const okFetcher: UpstreamFetcher = async (_url, init) => {
      hits += 1;
      expect(init.headers["X-Auth-Token"]).toBe("emulator-test-token");
      return {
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
            },
          ],
        }),
      };
    };

    const [r1, r2] = await Promise.all([
      fetchFootballDataTeamsCatalog({
        apiToken: "emulator-test-token",
        fetcher: okFetcher,
      }),
      fetchFootballDataTeamsCatalog({
        apiToken: "emulator-test-token",
        fetcher: okFetcher,
      }),
    ]);
    expect(hits).toBe(1);
    expect(r1.teams[0].name).toBe("FC Barcelona");
    expect(r2.teams).toEqual(r1.teams);

    resetFootballDataCatalogCacheForTest();
    await expect(
      fetchFootballDataTeamsCatalog({
        apiToken: "emulator-test-token",
        fetcher: async () => ({ ok: false, status: 401, json: async () => ({}) }),
      }),
    ).rejects.toMatchObject({ code: "unavailable" });

    await expect(
      fetchFootballDataTeamsCatalog({
        apiToken: "emulator-test-token",
        fetcher: async () => ({ ok: false, status: 429, json: async () => ({}) }),
      }),
    ).rejects.toMatchObject({ code: "resource-exhausted" });

    await expect(
      fetchFootballDataTeamsCatalog({
        apiToken: "emulator-test-token",
        fetcher: async () => ({ ok: false, status: 503, json: async () => ({}) }),
      }),
    ).rejects.toMatchObject({ code: "unavailable" });

    await expect(
      fetchFootballDataTeamsCatalog({
        apiToken: "emulator-test-token",
        fetcher: async () => ({
          ok: true,
          status: 200,
          json: async () => {
            throw new SyntaxError("Invalid JSON");
          },
        }),
      }),
    ).rejects.toMatchObject({ code: "unavailable" });

    await expect(
      fetchFootballDataTeamsCatalog({
        apiToken: "emulator-test-token",
        fetcher: async () => ({ ok: true, status: 200, json: async () => ({ teams: [] }) }),
      }),
    ).rejects.toMatchObject({ code: "unavailable" });

    const timeoutFetcher: UpstreamFetcher = (_u, init) =>
      new Promise((_res, rej) => {
        init.signal.addEventListener("abort", () => rej(new Error("Aborted")));
      });
    await expect(
      fetchFootballDataTeamsCatalog({
        apiToken: "emulator-test-token",
        fetcher: timeoutFetcher,
        timeoutMs: 15,
      }),
    ).rejects.toMatchObject({ code: "unavailable" });

    vi.restoreAllMocks();
  });
});
