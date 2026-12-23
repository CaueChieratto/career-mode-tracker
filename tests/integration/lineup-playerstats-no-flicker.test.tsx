// @vitest-environment jsdom
import React from "react";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { savePlayerMatchStats } from "../../src/pages/Match/components/LineupTab/views/AddMatchStatsPlayer/services/savePlayerMatchStats";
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
import { matchPath, put, read, seedCareer, seasonPath } from "./helpers";
import type { SavedLineup } from "../../src/common/interfaces/Lineup";
import type { LineupState } from "../../src/pages/Match/components/LineupTab/types";
import type { ClubData } from "../../src/common/interfaces/club/clubData";
import type { Match } from "../../src/common/interfaces/Match";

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

const getLineupPlayerIdsList = (lineup: LineupState): string[] => {
  const ids: string[] = [];
  if (lineup.goalkeeper.player) ids.push(lineup.goalkeeper.player.id);
  for (const line of lineup.lines) {
    for (const slot of line) {
      if (slot.player) ids.push(slot.player.id);
    }
  }
  for (const slot of lineup.bench) {
    if (slot.player) ids.push(slot.player.id);
  }
  return ids;
};

it("LineupTab -> AddMatchStatsPlayer -> salvar -> retornar à LineupTab não pisca nem zera jogadores", async () => {
  const yamal = player({ id: "yamal", name: "Lamine Yamal", position: "PD" });
  const pedri = player({ id: "pedri", name: "Pedri", position: "MC" });

  const savedLineup: SavedLineup = {
    formation: "4-3-3",
    goalkeeper: { slotId: "gk-0", playerId: "yamal", playerName: "Lamine Yamal" },
    lines: [{ slotId: "line-0-0", playerId: "pedri", playerName: "Pedri" }],
    bench: [],
  };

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
      status: "FINISHED",
      lineup: savedLineup,
    }),
  );

  const rendersAfterReturn: Array<{
    seasonPlayersLen: number;
    internalLineupIds: string[];
  }> = [];
  let hasReturnedFromStats = false;

  const MockLineupTab = ({
    s,
    m,
    onSaved,
  }: {
    s: ClubData;
    m: Match;
    onSaved: (patch: Partial<Match>) => void;
  }) => {
    const ctrl = useLineupTabController({
      season: s,
      match: m,
      onSaved,
    });

    const internalIds = getLineupPlayerIdsList(ctrl.lineup);
    if (hasReturnedFromStats) {
      rendersAfterReturn.push({
        seasonPlayersLen: s.players?.length ?? 0,
        internalLineupIds: internalIds,
      });
    }

    return <div data-testid="lineup-mock">{internalIds.join(",")}</div>;
  };

  let triggerSavePlayerStats: (() => Promise<void>) | null = null;
  let triggerOpenStats: (() => void) | null = null;

  const Harness = () => {
    const data = useMatchData();
    const [screen, setScreen] = React.useState<"lineup" | "playerStats">("lineup");

    triggerOpenStats = () => setScreen("playerStats");
    triggerSavePlayerStats = async () => {
      const { updatedPlayerStats } = await savePlayerMatchStats({
        career: data.career!,
        season: data.season!,
        match: data.match!,
        player: yamal,
        formValues: {
          minutesPlayed: "90",
          matchGoals: "1",
          assists: "1",
          rating: "9.0",
        },
        booleanValues: {},
      });
      data.updateLocalMatch({ playerStats: updatedPlayerStats });
      hasReturnedFromStats = true;
      setScreen("lineup");
    };

    if (data.loading || !data.career || !data.season || !data.match) {
      return <div data-testid="loading" />;
    }

    if (screen === "playerStats") {
      return <div data-testid="player-stats-screen" />;
    }

    return (
      <MockLineupTab
        s={data.season}
        m={data.match}
        onSaved={data.updateLocalMatch}
      />
    );
  };

  const view = render(<Harness />);

  await waitFor(() => {
    expect(view.queryByTestId("lineup-mock")).toBeTruthy();
    expect(view.getByTestId("lineup-mock").textContent).toBe("yamal,pedri");
  });

  act(() => {
    triggerOpenStats?.();
  });

  await waitFor(() => {
    expect(view.queryByTestId("player-stats-screen")).toBeTruthy();
  });

  await act(async () => {
    await triggerSavePlayerStats?.();
  });

  await waitFor(() => {
    expect(view.getByTestId("lineup-mock").textContent).toBe("yamal,pedri");
  });

  // Aguarda um ciclo para garantir que qualquer onSnapshot/reidratação já foi processado
  await new Promise((r) => setTimeout(r, 150));

  expect(rendersAfterReturn.length).toBeGreaterThan(0);
  for (const snapshot of rendersAfterReturn) {
    expect(snapshot.seasonPlayersLen).toBe(2);
    expect(snapshot.internalLineupIds).toEqual(["yamal", "pedri"]);
  }

  const persisted = (await read(matchPath("m1"))) as Match;
  expect(persisted.lineup?.formation).toBe("4-3-3");
  expect(persisted.playerStats?.find((s) => s.playerId === "yamal")?.assists).toBe(1);
});
