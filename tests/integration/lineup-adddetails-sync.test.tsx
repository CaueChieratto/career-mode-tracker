// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ServiceLineup } from "../../src/pages/Match/services/ServiceLineup";
import { ServiceMatches } from "../../src/common/services/ServiceMatches";
import { useMatchData } from "../../src/pages/Match/hooks/useMatchData";
import { useLineupTabController } from "../../src/pages/Match/components/LineupTab/hooks/useLineupTabController";
import { resetCareersStoreForTests } from "../../src/common/hooks/Career/UseCareer";
import { clearGettersCache } from "../../src/common/helpers/Getters";
import {
  career,
  match,
  player,
  season,
} from "../../src/test/factories/domain";
import {
  matchPath,
  put,
  read,
  seedCareer,
  seasonPath,
} from "./helpers";
import type { SavedLineup } from "../../src/common/interfaces/Lineup";
import type { Match } from "../../src/common/interfaces/Match";
import type { LineupState } from "../../src/pages/Match/components/LineupTab/types";

vi.mock("react-router-dom", () => ({
  useParams: () => ({ careerId: "c1", seasonId: "s1", matchesId: "m1" }),
  useNavigate: () => () => {},
  useLocation: () => ({ search: "" }),
}));

afterEach(() => {
  cleanup();
  resetCareersStoreForTests();
  clearGettersCache();
});

const countAssigned = (lineup: LineupState) => {
  let count = lineup.goalkeeper.player ? 1 : 0;
  for (const line of lineup.lines) {
    for (const slot of line) {
      if (slot.player) count++;
    }
  }
  for (const slot of lineup.bench) {
    if (slot.player) count++;
  }
  return count;
};

it("Lineup -> salvar -> AddDetails -> salvar -> Lineup preserva formação e jogadores após hidratação", async () => {
  const yamal = player({ id: "yamal", name: "Lamine Yamal", position: "PD" });
  const pedri = player({ id: "pedri", name: "Pedri", position: "MC" });

  const rawSeason = { ...season({ id: "s1", seasonNumber: 1, players: [] }) };
  delete (rawSeason as Record<string, unknown>).matches;

  await seedCareer(
    career({
      id: "c1",
      clubName: "FC Barcelona",
      updatedAt: 1000,
      clubData: [rawSeason],
    }),
  );
  await put(`${seasonPath("s1")}/players/yamal`, yamal);
  await put(`${seasonPath("s1")}/players/pedri`, pedri);
  await put(
    matchPath("m1"),
    match({
      matchesId: "m1",
      homeTeam: "FC Barcelona",
      awayTeam: "Real Madrid",
      status: "SCHEDULED",
    }),
  );

  const { result: matchHook } = renderHook(() => useMatchData());

  await waitFor(() => {
    expect(matchHook.current.loading).toBe(false);
    expect(matchHook.current.match).toBeDefined();
    expect(matchHook.current.season?.players?.length).toBe(2);
  });

  // 1-3. Monta e salva formação
  const savedLineup: SavedLineup = {
    formation: "4-3-3",
    goalkeeper: { slotId: "gk-0", playerId: "yamal", playerName: "Lamine Yamal" },
    lines: [{ slotId: "line-0-0", playerId: "pedri", playerName: "Pedri" }],
    bench: [],
  };

  const lineupMount1 = renderHook(
    ({ s, m }) =>
      useLineupTabController({
        season: s,
        match: m,
        onSaved: matchHook.current.updateLocalMatch,
      }),
    {
      initialProps: {
        s: matchHook.current.season!,
        m: matchHook.current.match!,
      },
    },
  );

  await act(async () => {
    await ServiceLineup.saveLineupToMatch("c1", "s1", "m1", savedLineup, []);
    matchHook.current.updateLocalMatch({ lineup: savedLineup, playerStats: [] });
  });

  // 4. Sai da formação e entra em AddDetails (desmonta LineupTab)
  lineupMount1.unmount();

  // 5. Salva em AddDetails (dispara onSnapshot com season.players: [])
  await act(async () => {
    const prev = matchHook.current.match!;
    const next: Match = {
      ...prev,
      homeScore: 3,
      awayScore: 1,
      status: "FINISHED",
      result: "V",
    };
    await ServiceMatches.updateMatchDetailsInSeason(
      matchHook.current.career!,
      matchHook.current.season!,
      prev,
      next,
    );
    matchHook.current.updateLocalMatch(next);
  });

  // 6. Retorna imediatamente à tela de formação (sem aguardar reidratação)
  const lineupMount2 = renderHook(
    ({ s, m }) =>
      useLineupTabController({
        season: s,
        match: m,
        onSaved: matchHook.current.updateLocalMatch,
      }),
    {
      initialProps: {
        s: matchHook.current.season!,
        m: matchHook.current.match!,
      },
    },
  );

  // Reidratação conclui em background e season.players volta a ter 2 jogadores
  await waitFor(() => {
    expect(matchHook.current.loading).toBe(false);
    expect(matchHook.current.season?.players?.length).toBe(2);
    expect(matchHook.current.match?.homeScore).toBe(3);
  });

  lineupMount2.rerender({
    s: matchHook.current.season!,
    m: matchHook.current.match!,
  });

  // Sem desmontar/remontar, a formação e todos os jogadores devem aparecer
  expect(lineupMount2.result.current.selectedFormation.name).toBe("4-3-3");
  expect(countAssigned(lineupMount2.result.current.lineup)).toBe(2);
  expect(lineupMount2.result.current.lineup.goalkeeper.player?.id).toBe("yamal");

  // E os dados no Firestore continuam persistidos
  const persisted = (await read(matchPath("m1"))) as Match;
  expect(persisted.lineup?.formation).toBe("4-3-3");
  expect(persisted.lineup?.goalkeeper.playerId).toBe("yamal");

  // 7. Salvar novamente continua persistindo corretamente
  const updatedLineup: SavedLineup = {
    ...savedLineup,
    formation: "4-4-2",
  };
  await act(async () => {
    await ServiceLineup.saveLineupToMatch("c1", "s1", "m1", updatedLineup, []);
    matchHook.current.updateLocalMatch({ lineup: updatedLineup, playerStats: [] });
  });

  const persistedAgain = (await read(matchPath("m1"))) as Match;
  expect(persistedAgain.lineup?.formation).toBe("4-4-2");
});
