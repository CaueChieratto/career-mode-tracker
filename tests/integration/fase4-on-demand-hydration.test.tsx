// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { signOut } from "firebase/auth";
import { doc, setDoc } from "firebase/firestore";
import {
  clearGettersCache,
  hydrateSeasonOnDemand,
} from "../../src/common/helpers/Getters";
import {
  ensureSeasonHydrated,
  invalidateCareerHydration,
  resetCareersStoreForTests,
  useCareers,
} from "../../src/common/hooks/Career/UseCareer";
import { AcademyService } from "../../src/pages/Academy/layouts/AcademyContent/services/AcademyService";
import { ServiceSeasons } from "../../src/common/services/ServiceSeasons";
import { useAcademyTabData } from "../../src/layout/SectionView/features/ClubTabs/AcademyTab/hooks/useAcademyTabData";
import { career, match, player, season } from "../../src/test/factories/domain";
import { renderHook, waitFor } from "@testing-library/react";
import { auth, db } from "./firebaseClient";
import { boundary } from "./firestoreBoundary";
import { list, login, put, read, resetData } from "./helpers";

async function seedCareerProfile(
  uid: string,
  careerId: string,
  seasonsCount: number,
  matchesPerSeason: number,
  playersPerSeason: number,
) {
  const seasons = Array.from({ length: seasonsCount }, (_, sIdx) => {
    const s = season({
      id: `s${sIdx + 1}`,
      seasonNumber: sIdx + 1,
      matches: undefined as never,
      players: undefined as never,
      table: undefined as never,
    });
    delete (s as { matches?: unknown }).matches;
    delete (s as { players?: unknown }).players;
    delete (s as { table?: unknown }).table;
    return s;
  });

  await put(
    `users/${uid}/careers/${careerId}`,
    career({
      id: careerId,
      clubName: "FC Barcelona",
      managerName: "Hansi Flick",
      updatedAt: 1000 + seasonsCount,
      clubData: seasons,
    }),
  );

  for (const s of seasons) {
    for (let m = 0; m < matchesPerSeason; m++) {
      await setDoc(
        doc(
          db,
          `users/${uid}/careers/${careerId}/seasons/${s.id}/matches/m${m + 1}`,
        ),
        { ...match({ matchesId: `m${m + 1}` }), _playerStatsVersion: 1 },
      );
    }
    for (let p = 0; p < playersPerSeason; p++) {
      await setDoc(
        doc(
          db,
          `users/${uid}/careers/${careerId}/seasons/${s.id}/players/p${p + 1}`,
        ),
        player({ id: `p${p + 1}`, name: `Atleta ${p + 1}` }),
      );
    }
  }
}

describe("Fase 4 - Hidratacao sob demanda no Emulator (small, medium, large)", () => {
  beforeEach(async () => {
    resetCareersStoreForTests();
    clearGettersCache();
    await resetData();
  });

  afterEach(async () => {
    boundary.hook = undefined;
    resetCareersStoreForTests();
    clearGettersCache();
    await signOut(auth);
  });

  it.each([
    { label: "small", seasons: 1, matches: 20, players: 18 },
    { label: "medium", seasons: 2, matches: 50, players: 25 },
    { label: "large", seasons: 6, matches: 50, players: 28 },
  ])(
    "perfil $label: lista de carreiras faz 0 leituras de subcolecoes e abertura de temporada hidrata apenas 1 temporada",
    async ({ label, seasons, matches, players }) => {
      const uid = await login("a");
      const careerId = `career-${label}`;
      await seedCareerProfile(uid, careerId, seasons, matches, players);

      let subcollectionReads = 0;
      boundary.hook = (call) => {
        if (
          call.operation === "getDocs" &&
          call.phase === "before" &&
          call.path.includes("/seasons/")
        ) {
          subcollectionReads += 1;
        }
      };

      const { result, unmount } = renderHook(() => useCareers());

      await waitFor(() => {
        expect(result.current.loading).toBe(false);
        expect(result.current.careers).toHaveLength(1);
      });

      // 1. Entrada na lista de carreiras: ZERO leituras de subcolecoes
      expect(subcollectionReads).toBe(0);
      expect(result.current.careers[0].clubData[0].matches).toBeUndefined();

      // 2. Abertura de apenas 1 temporada (s1): hidrata apenas matches, players e table de s1 (3 getDocs)
      await ensureSeasonHydrated(careerId, "s1");
      expect(subcollectionReads).toBe(3);

      // 3. Segunda chamada para s1 usa cache granular (0 novas leituras)
      await ensureSeasonHydrated(careerId, "s1");
      expect(subcollectionReads).toBe(3);

      unmount();
    },
  );

  it("F-08: retornar de /Academy apos adicionar jogador invalida cache e reflete novo atleta", async () => {
    const uid = await login("a");
    await seedCareerProfile(uid, "career-academy", 1, 2, 2);

    const { result, unmount } = renderHook(() => useCareers());
    await waitFor(() => {
      expect(result.current.loading).toBe(false);
      expect(result.current.careers).toHaveLength(1);
    });

    const firstHydration = await hydrateSeasonOnDemand(
      uid,
      "career-academy",
      result.current.careers[0].clubData[0],
      { includeAcademy: true },
    );
    expect(firstHydration.academyPlayers).toHaveLength(0);

    // Simula criacao na tela /Academy (chama invalidateCareerHydration internamente)
    await AcademyService.addPlayerToAcademy("career-academy", "s1", {
      name: "Pau Cubarsí",
      nationality: "Espanha",
      overall: 78,
      position: "ZAG",
      sector: "Defesa",
      arrivalDate: "01/07/2024",
    } as never);

    // Ao re-hidratar s1, deve refletir o jogador recem adicionado
    const refreshed = await ensureSeasonHydrated("career-academy", "s1", {
      includeAcademy: true,
    });
    expect(refreshed?.academyPlayers).toHaveLength(1);
    expect(refreshed?.academyPlayers?.[0].name).toBe("Pau Cubarsí");

    // Limpeza explicita
    invalidateCareerHydration("career-academy", "s1");
    unmount();
  });

  it("F-08: deletePlayerAcademy invalida cache e impede reaparecimento na AcademyTab", async () => {
    const uid = await login("a");
    await seedCareerProfile(uid, "career-academy-del", 1, 1, 1);

    const { result, unmount } = renderHook(() => useCareers());
    await waitFor(() => {
      expect(result.current.loading).toBe(false);
      expect(result.current.careers).toHaveLength(1);
    });

    await AcademyService.addPlayerToAcademy("career-academy-del", "s1", {
      name: "Marc Bernal",
      nationality: "Espanha",
      overall: 76,
      position: "VOL",
      sector: "Meio-Campo",
      arrivalDate: "01/07/2024",
    } as never);

    const hydratedWithPlayer = await ensureSeasonHydrated(
      "career-academy-del",
      "s1",
      { includeAcademy: true },
    );
    const bernalId = hydratedWithPlayer?.academyPlayers?.[0]?.id;
    expect(bernalId).toBeTruthy();

    // Exclui o atleta e retorna para AcademyTab
    await AcademyService.deletePlayerAcademy(
      "career-academy-del",
      "s1",
      bernalId!,
    );

    const hydratedAfterDelete = await ensureSeasonHydrated(
      "career-academy-del",
      "s1",
      { includeAcademy: true },
    );
    expect(hydratedAfterDelete?.academyPlayers).toHaveLength(0);

    const updatedCareer = {
      ...result.current.careers[0],
      clubData: [hydratedAfterDelete!],
    };
    const { result: tabResult, unmount: unmountTab } = renderHook(() =>
      useAcademyTabData({
        career: updatedCareer,
        season: hydratedAfterDelete!,
        isGeral: false,
        isActive: true,
      }),
    );
    await waitFor(() => expect(tabResult.current.isLoading).toBe(false));
    expect(tabResult.current.allAcademyPlayers).toHaveLength(0);

    unmountTab();
    unmount();
  });

  it("F-02: ServiceSeasons.addSeason hidrata previousSeason sob demanda quando nao hidratada", async () => {
    const uid = await login("a");
    const s1 = season({ id: "s1", seasonNumber: 1 });
    delete (s1 as { matches?: unknown }).matches;
    delete (s1 as { players?: unknown }).players;
    delete (s1 as { table?: unknown }).table;

    const unhydratedCareer = career({
      id: "career-add-season",
      clubName: "FC Barcelona",
      managerName: "Hansi Flick",
      academy: {
        name: "La Masia",
        nickname: "La Masia",
        tournament: "Torneio de La Masia",
      },
      updatedAt: 1000,
      clubData: [s1],
    });
    await put(`users/${uid}/careers/career-add-season`, unhydratedCareer);

    await setDoc(
      doc(db, `users/${uid}/careers/career-add-season/seasons/s1/players/p1`),
      player({ id: "p1", name: "Lamine Yamal", sell: false, contractTime: 4 }),
    );
    await setDoc(
      doc(
        db,
        `users/${uid}/careers/career-add-season/seasons/s1/academyPlayers/a1`,
      ),
      {
        id: "a1",
        name: "Pau Cubarsí",
        nationality: "Espanha",
        overall: 78,
        position: "ZAG",
        sector: "Defesa",
        status: "academy",
        arrivalDate: "01/07/2024",
        evolutionHistory: [],
      },
    );

    // Chama addSeason diretamente com previousSeason ainda nao hidratada
    await ServiceSeasons.addSeason(unhydratedCareer);

    const updatedCareerDoc = (await read(
      `users/${uid}/careers/career-add-season`,
    )) as { clubData?: { id: string; seasonNumber: number }[] };
    const s2Id = updatedCareerDoc?.clubData?.find(
      (s) => s.seasonNumber === 2,
    )?.id;
    expect(s2Id).toBeTruthy();

    const s2Players = await list<{ name: string }>(
      `users/${uid}/careers/career-add-season/seasons/${s2Id}/players`,
    );
    const s2Academy = await list<{ name: string }>(
      `users/${uid}/careers/career-add-season/seasons/${s2Id}/academyPlayers`,
    );
    expect(s2Players.map((p) => p.name)).toContain("Lamine Yamal");
    expect(s2Academy.map((a) => a.name)).toContain("Pau Cubarsí");
  });
});
