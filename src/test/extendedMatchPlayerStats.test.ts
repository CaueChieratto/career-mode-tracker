import { describe, it, expect } from "vitest";
import { FormFields } from "../pages/Match/components/LineupTab/views/AddMatchStatsPlayer/constants/FormFields";
import { buildPlayerStats } from "../pages/Match/components/LineupTab/views/AddMatchStatsPlayer/helpers/buildPlayerStats";
import { getInitialFormValues } from "../pages/Match/components/LineupTab/views/AddMatchStatsPlayer/helpers/getInitialFormValues";
import { updateMissedStats } from "../pages/Match/components/LineupTab/views/AddMatchStatsPlayer/helpers/updateMissedStats";
import {
  aggregateAllPlayersStats,
  aggregateSinglePlayerStats,
  METRICS_REGISTRY,
} from "../common/stats";
import { UNIFIED_CARDS_CONFIG } from "../layout/SectionView/features/ClubTabs/BestPlayersTab/constants/statConfigs";
import { calculateMatchStats } from "../layout/SectionView/features/ClubTabs/GeneralTab/components/MatchStatsCard/helpers/calculateMatchStats";
import { formatMatchStats } from "../layout/SectionView/features/ClubTabs/GeneralTab/components/MatchStatsCard/helpers/formatMatchStats";
import { getAggregatedStats } from "../pages/ComparePlayers/helpers/getAggregatedStats";
import { Career } from "../common/interfaces/Career";
import { ClubData } from "../common/interfaces/club/clubData";
import { Match } from "../common/interfaces/Match";
import { Players } from "../common/interfaces/playersInfo/players";

const pedri: Players = {
  id: "pedri-fcb",
  name: "Pedri",
  position: "MC",
  sector: "Meio-Campo",
  nation: "Espanha",
  age: 22,
  overall: 89,
  shirtNumber: "8",
  statsLeagues: [
    {
      leagueName: "La Liga",
      leagueImage: "",
      stats: {
        games: 1,
        goals: 1,
        assists: 1,
        cleanSheets: 0,
        rating: 8.8,
        minutesPlayed: 90,
      },
    },
  ],
} as unknown as Players;

const sampleMatch: Match = {
  matchesId: "fcb-match-1",
  date: "2026-10-20",
  league: "La Liga",
  homeTeam: "FC Barcelona",
  awayTeam: "Real Madrid",
  homeScore: 3,
  awayScore: 1,
  result: "V",
  status: "FINISHED",
  playerStats: [
    {
      playerId: "pedri-fcb",
      minutesPlayed: 90,
      goals: 1,
      assists: 1,
      defenses: 0,
      distanceKm: 11.4,
      rating: 8.8,
      yellowCard: false,
      redCard: false,
      totalFinishings: 4,
      finishingPrecision: 75,
      finishingsMissed: 1,
      totalPasses: 80,
      passPrecision: 90,
      passesMissed: 8,
      totalDribbles: 6,
      dribblePrecision: 83,
      dribblesMissed: 1,
      totalTackles: 5,
      tacklePrecision: 80,
      tacklesMissed: 1,
      offsides: 1,
      foulsCommitted: 2,
      ballsLost: 7,
      ballsRecovered: 9,
      foulsSuffered: 4,
      penaltiesWon: 1,
      xG: 0.72,
      xA: 0.55,
      preAssists: 2,
      keyPasses: 4,
      penaltiesCommitted: 0,
    },
  ],
};

const sampleSeason: ClubData = {
  id: "season-2026",
  seasonNumber: 1,
  players: [pedri],
  matches: [sampleMatch],
} as unknown as ClubData;

const sampleCareer: Career = {
  id: "career-fcb",
  clubName: "FC Barcelona",
  currency: "EUR",
  clubData: [sampleSeason],
} as unknown as Career;

describe("Extended Match Player Stats (AddMatchStatsPlayer & Club/Player Tabs)", () => {
  it("1. FormFields possui as seções na ordem exata: Desempenho Geral, Estatísticas, Estatísticas Avançadas, Disciplina e Substituição", () => {
    const sections = FormFields([], true);
    expect(sections.map((s) => s.title)).toEqual([
      "Desempenho Geral",
      "Estatísticas",
      "Estatísticas Avançadas",
      "Disciplina e Substituição",
    ]);

    const statsSectionIds = sections[1].fields.flat().map((f) => f.id);
    expect(statsSectionIds).toEqual([
      "totalFinishings",
      "finishingPrecision",
      "totalPasses",
      "passPrecision",
      "totalDribbles",
      "dribblePrecision",
      "totalTackles",
      "tacklePrecision",
      "ballsRecovered",
      "ballsLost",
      "distanceKm",
      "offsides",
      "foulsCommitted",
    ]);

    const advancedSectionIds = sections[2].fields.flat().map((f) => f.id);
    expect(advancedSectionIds).toEqual([
      "foulsSuffered",
      "penaltiesWon",
      "xG",
      "xA",
      "preAssists",
      "keyPasses",
      "penaltiesCommitted",
    ]);
  });

  it("2. updateMissedStats calcula tacklesMissed corretamente a partir de totalTackles e tacklePrecision", () => {
    const updated = updateMissedStats({
      totalTackles: "10",
      tacklePrecision: "70",
    });
    expect(updated.tacklesMissed).toBe("3");
  });

  it("3. buildPlayerStats e getInitialFormValues preservam todos os novos campos", () => {
    const built = buildPlayerStats(
      "pedri-fcb",
      {
        minutesPlayed: "90",
        rating: "8.8",
        totalTackles: "5",
        tacklePrecision: "80",
        tacklesMissed: "1",
        offsides: "1",
        foulsCommitted: "2",
        foulsSuffered: "4",
        penaltiesWon: "1",
        xG: "0.72",
        xA: "0.55",
        preAssists: "2",
        keyPasses: "4",
        penaltiesCommitted: "1",
      },
      {},
    );

    expect(built).toMatchObject({
      totalTackles: 5,
      tacklePrecision: 80,
      tacklesMissed: 1,
      offsides: 1,
      foulsCommitted: 2,
      foulsSuffered: 4,
      penaltiesWon: 1,
      xG: 0.72,
      xA: 0.55,
      preAssists: 2,
      keyPasses: 4,
      penaltiesCommitted: 1,
    });

    const initial = getInitialFormValues(sampleMatch, "pedri-fcb");
    expect(initial.values.totalTackles).toBe("5");
    expect(initial.values.tacklePrecision).toBe("80");
    expect(initial.values.offsides).toBe("1");
    expect(initial.values.foulsCommitted).toBe("2");
    expect(initial.values.foulsSuffered).toBe("4");
    expect(initial.values.penaltiesWon).toBe("1");
    expect(initial.values.xG).toBe("0.72");
    expect(initial.values.xA).toBe("0.55");
    expect(initial.values.preAssists).toBe("2");
    expect(initial.values.penaltiesCommitted).toBe("");
  });

  it("4. aggregateAllPlayersStats e aggregateSinglePlayerStats agregam todas as novas métricas", () => {
    const [allStats] = aggregateAllPlayersStats({
      season: sampleSeason,
      career: sampleCareer,
      isGeralPage: false,
      minPercentage: 0,
    });

    expect(allStats.totalTackles).toBe(5);
    expect(allStats.tacklesCompleted).toBe(4);
    expect(allStats.tacklesMissed).toBe(1);
    expect(allStats.offsides).toBe(1);
    expect(allStats.foulsCommitted).toBe(2);
    expect(allStats.foulsSuffered).toBe(4);
    expect(allStats.penaltiesWon).toBe(1);
    expect(allStats.penaltiesCommitted).toBe(0);
    expect(allStats.xG).toBeCloseTo(0.72);
    expect(allStats.xA).toBeCloseTo(0.55);
    expect(allStats.preAssists).toBe(2);

    const single = aggregateSinglePlayerStats(
      pedri,
      sampleCareer as unknown as Parameters<typeof aggregateSinglePlayerStats>[1],
      "season-2026",
      "season",
    );
    expect(single?.totalTackles).toBe(5);
    expect(single?.tacklesCompleted).toBe(4);
    expect(single?.xG).toBeCloseTo(0.72);
    expect(single?.xA).toBeCloseTo(0.55);
    expect(single?.preAssists).toBe(2);
  });

  it("5. UNIFIED_CARDS_CONFIG, METRICS_REGISTRY, MatchStatsCard e ComparePlayers expõem todas as novas métricas", () => {
    const cardIds = new Set(UNIFIED_CARDS_CONFIG.map((c) => c.id));
    [
      "xG",
      "xA",
      "preAssists",
      "offsides",
      "foulsSuffered",
      "penaltiesWon",
      "totalTackles",
      "tacklesCompleted",
      "tacklesMissed",
      "foulsCommitted",
      "penaltiesCommitted",
    ].forEach((id) => {
      expect(cardIds.has(id)).toBe(true);
    });

    expect(METRICS_REGISTRY.playerXG).toBeDefined();
    expect(METRICS_REGISTRY.playerXA).toBeDefined();
    expect(METRICS_REGISTRY.preAssists).toBeDefined();
    expect(METRICS_REGISTRY.totalTackles).toBeDefined();
    expect(METRICS_REGISTRY.offsides).toBeDefined();
    expect(METRICS_REGISTRY.foulsCommitted).toBeDefined();
    expect(METRICS_REGISTRY.foulsSuffered).toBeDefined();
    expect(METRICS_REGISTRY.penaltiesWon).toBeDefined();
    expect(METRICS_REGISTRY.penaltiesCommitted).toBeDefined();

    const matchAgg = calculateMatchStats([sampleMatch], "FC Barcelona");
    expect(matchAgg.totalTackles).toBe(5);
    expect(matchAgg.totalTacklesCompleted).toBe(4);
    expect(matchAgg.totalPreAssists).toBe(2);
    expect(matchAgg.totalOffsides).toBe(1);
    expect(matchAgg.totalFoulsCommitted).toBe(2);
    expect(matchAgg.totalFoulsSuffered).toBe(4);
    expect(matchAgg.totalPenaltiesWon).toBe(1);

    const formatted = formatMatchStats(matchAgg, 1);
    const allStatNames = formatted.flatMap((c) => c.stats.map((s) => s.name));
    expect(allStatNames).toContain("Impedimentos por jogo");
    expect(allStatNames).toContain("Faltas sofridas por jogo");
    expect(allStatNames).toContain("Pênaltis sofridos");
    expect(allStatNames).toContain("Pré-assistências");
    expect(allStatNames).toContain("Divididas por jogo");
    expect(allStatNames).toContain("Faltas cometidas por jogo");
    expect(allStatNames).toContain("Pênaltis cometidos");

    const compareStats = getAggregatedStats(
      pedri,
      sampleCareer as unknown as Parameters<typeof getAggregatedStats>[1],
      "season-2026",
      "season",
    );
    expect(compareStats?.playerXG).toBe(0.72);
    expect(compareStats?.playerXA).toBe(0.55);
    expect(compareStats?.preAssists).toBe(2);
    expect(compareStats?.totalTackles).toBe(5);
  });
});
