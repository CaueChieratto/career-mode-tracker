// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, cleanup } from "@testing-library/react";
import { useLineup } from "../pages/Match/components/LineupTab/hooks/useLineup";
import { ClubData } from "../common/interfaces/club/clubData";
import { SavedLineup } from "../common/interfaces/Lineup";
import { Players } from "../common/interfaces/playersInfo/players";
import { LineupState } from "../pages/Match/components/LineupTab/types";

const createPlayer = (id: string, name: string, position: string): Players =>
  ({
    id,
    name,
    position,
    overall: 85,
  }) as unknown as Players;

const yamal = createPlayer("yamal", "Lamine Yamal", "PD");
const pedri = createPlayer("pedri", "Pedri", "MC");
const gavi = createPlayer("gavi", "Gavi", "MC");

const savedLineup433: SavedLineup = {
  formation: "4-3-3",
  goalkeeper: { slotId: "gk-0", playerId: "yamal", playerName: "Lamine Yamal" },
  lines: [
    { slotId: "line-0-0", playerId: "pedri", playerName: "Pedri" },
  ],
  bench: [],
};

const savedLineup442: SavedLineup = {
  formation: "4-4-2",
  goalkeeper: { slotId: "gk-0", playerId: "gavi", playerName: "Gavi" },
  lines: [],
  bench: [],
};

const countAssigned = (lineup: LineupState): number => {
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

describe("useLineup - sincronização após hidratação de season.players", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("popula a escalação automaticamente quando season.players termina de hidratar sem remontar", () => {
    const unhydratedSeason = {
      id: "s1",
      seasonNumber: 1,
      players: [],
    } as unknown as ClubData;

    const hydratedSeason = {
      id: "s1",
      seasonNumber: 1,
      players: [yamal, pedri],
      matches: [],
    } as unknown as ClubData;

    const { result, rerender } = renderHook(
      ({ season, initialLineup, matchId }) =>
        useLineup(season, initialLineup, matchId),
      {
        initialProps: {
          season: unhydratedSeason,
          initialLineup: savedLineup433,
          matchId: "m1",
        },
      },
    );

    // Na montagem com season.players vazio, formação está definida mas slots estão vazios
    expect(result.current.selectedFormation.name).toBe("4-3-3");
    expect(countAssigned(result.current.lineup)).toBe(0);

    // Reidratação termina e entrega season.players sem remontar o componente
    rerender({
      season: hydratedSeason,
      initialLineup: savedLineup433,
      matchId: "m1",
    });

    expect(result.current.selectedFormation.name).toBe("4-3-3");
    expect(countAssigned(result.current.lineup)).toBe(2);
    expect(result.current.lineup.goalkeeper.player?.id).toBe("yamal");
  });

  it("não sobrescreve alterações manuais feitas pelo usuário durante a hidratação", () => {
    const unhydratedSeason = {
      id: "s1",
      seasonNumber: 1,
      players: [],
    } as unknown as ClubData;

    const hydratedSeason = {
      id: "s1",
      seasonNumber: 1,
      players: [yamal, pedri, gavi],
      matches: [],
    } as unknown as ClubData;

    const { result, rerender } = renderHook(
      ({ season, initialLineup, matchId }) =>
        useLineup(season, initialLineup, matchId),
      {
        initialProps: {
          season: unhydratedSeason,
          initialLineup: savedLineup433,
          matchId: "m1",
        },
      },
    );

    // Usuário altera formação manualmente antes da hidratação concluir
    act(() => {
      result.current.handleFormationChange("4-4-2");
      result.current.openPlayerPicker("gk-0");
    });
    act(() => {
      result.current.assignPlayer(gavi);
    });

    expect(result.current.selectedFormation.name).toBe("4-4-2");
    expect(result.current.lineup.goalkeeper.player?.id).toBe("gavi");

    // Hidratação conclui em background com o initialLineup antigo (4-3-3 / yamal)
    rerender({
      season: hydratedSeason,
      initialLineup: savedLineup433,
      matchId: "m1",
    });

    // Alteração manual do usuário deve permanecer intacta
    expect(result.current.selectedFormation.name).toBe("4-4-2");
    expect(result.current.lineup.goalkeeper.player?.id).toBe("gavi");
  });

  it("não reaproveita a escalação anterior ao trocar de partida", () => {
    const hydratedSeason = {
      id: "s1",
      seasonNumber: 1,
      players: [yamal, pedri, gavi],
      matches: [],
    } as unknown as ClubData;

    const { result, rerender } = renderHook(
      ({ season, initialLineup, matchId }) =>
        useLineup(season, initialLineup, matchId),
      {
        initialProps: {
          season: hydratedSeason,
          initialLineup: savedLineup433 as SavedLineup | undefined,
          matchId: "m1",
        },
      },
    );

    // Edita partida 1 manualmente
    act(() => {
      result.current.handleFormationChange("4-4-2");
    });
    expect(result.current.selectedFormation.name).toBe("4-4-2");

    // Troca para partida 2 (que tem outra escalação ou nenhuma)
    rerender({
      season: hydratedSeason,
      initialLineup: savedLineup442,
      matchId: "m2",
    });

    expect(result.current.selectedFormation.name).toBe("4-4-2");
    expect(result.current.lineup.goalkeeper.player?.id).toBe("gavi");

    // Troca para partida 3 sem escalação salva
    rerender({
      season: hydratedSeason,
      initialLineup: undefined,
      matchId: "m3",
    });

    expect(countAssigned(result.current.lineup)).toBe(0);
  });

  it("ressincroniza quando um novo salvamento atualiza initialLineup", () => {
    const hydratedSeason = {
      id: "s1",
      seasonNumber: 1,
      players: [yamal, pedri, gavi],
      matches: [],
    } as unknown as ClubData;

    const { result, rerender } = renderHook(
      ({ season, initialLineup, matchId }) =>
        useLineup(season, initialLineup, matchId),
      {
        initialProps: {
          season: hydratedSeason,
          initialLineup: savedLineup433,
          matchId: "m1",
        },
      },
    );

    // Usuário faz edição local
    act(() => {
      result.current.removePlayer("gk-0");
    });
    expect(result.current.lineup.goalkeeper.player).toBeNull();

    // Novo salvamento atualiza initialLineup
    rerender({
      season: hydratedSeason,
      initialLineup: savedLineup442,
      matchId: "m1",
    });

    expect(result.current.selectedFormation.name).toBe("4-4-2");
    expect(result.current.lineup.goalkeeper.player?.id).toBe("gavi");
  });

  it("não zera uma escalação já preenchida ao receber temporada temporariamente desidratada", () => {
    const hydratedSeason = {
      id: "s1",
      seasonNumber: 1,
      players: [yamal, pedri],
      matches: [],
    } as unknown as ClubData;

    const unhydratedSeason = {
      id: "s1",
      seasonNumber: 1,
      players: [],
    } as unknown as ClubData;

    const { result, rerender } = renderHook(
      ({ season, initialLineup, matchId }) =>
        useLineup(season, initialLineup, matchId),
      {
        initialProps: {
          season: hydratedSeason,
          initialLineup: savedLineup433,
          matchId: "m1",
        },
      },
    );

    expect(countAssigned(result.current.lineup)).toBe(2);

    // Recebe temporada temporariamente desidratada (matches undefined, players [])
    rerender({
      season: unhydratedSeason,
      initialLineup: savedLineup433,
      matchId: "m1",
    });

    // Os jogadores devem permanecer no estado interno sem piscar para vazio
    expect(countAssigned(result.current.lineup)).toBe(2);
    expect(result.current.lineup.goalkeeper.player?.id).toBe("yamal");
  });

  it("sincroniza corretamente uma escalação intencionalmente vazia quando a temporada está hidratada", () => {
    const hydratedSeason = {
      id: "s1",
      seasonNumber: 1,
      players: [yamal, pedri],
      matches: [],
    } as unknown as ClubData;

    const emptySavedLineup: SavedLineup = {
      formation: "4-3-3",
      goalkeeper: { slotId: "gk-0", playerId: null, playerName: null },
      lines: [],
      bench: [],
    };

    const { result, rerender } = renderHook(
      ({ season, initialLineup, matchId }) =>
        useLineup(season, initialLineup, matchId),
      {
        initialProps: {
          season: hydratedSeason,
          initialLineup: savedLineup433,
          matchId: "m1",
        },
      },
    );

    expect(countAssigned(result.current.lineup)).toBe(2);

    rerender({
      season: hydratedSeason,
      initialLineup: emptySavedLineup,
      matchId: "m1",
    });

    expect(countAssigned(result.current.lineup)).toBe(0);
  });
});
