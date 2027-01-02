import { describe, it, expect } from "vitest";
import {
  formatDistanceKm,
  formatExpectedStat,
  formatRating,
} from "../common/utils/FormatRating";
import {
  formatMatchMinuteDisplay,
  formatMatchMinuteInput,
  parseMatchMinute,
  serializeMatchMinuteValue,
} from "../common/utils/matchMinute";
import { validateMatchMinute } from "../common/validators/numberValidators";
import { buildPlayerStats } from "../pages/Match/components/LineupTab/views/AddMatchStatsPlayer/helpers/buildPlayerStats";
import { getInitialFormValues } from "../pages/Match/components/LineupTab/views/AddMatchStatsPlayer/helpers/getInitialFormValues";
import { FormFields } from "../pages/Match/components/LineupTab/views/AddMatchStatsPlayer/constants/FormFields";
import { buildMatchEvents } from "../pages/Match/components/MatchDetailsTab/helpers/buildMatchEvents";
import { buildMatchCopyText } from "../layout/SectionView/features/ClubTabs/AllMatchesTab/components/MatchCard/helpers/buildCopyText";
import { aggregateAllPlayersStats } from "../common/stats/engine/playerStatsAggregator";
import { UNIFIED_CARDS_CONFIG } from "../layout/SectionView/features/ClubTabs/BestPlayersTab/constants/statConfigs";
import type { Career } from "../common/interfaces/Career";
import type { Match } from "../common/interfaces/Match";
import type { ClubData } from "../common/interfaces/club/clubData";

describe("MATCH_AND_UI_IMPROVEMENTS_PLAN", () => {
  describe("1. Formatação de xG/xA, Dist. (km) e Rating", () => {
    it("formata expected stats (xG/xA/homeXG/awayXG) com 4º dígito avançando parte inteira", () => {
      expect(formatExpectedStat("")).toBe("");
      expect(formatExpectedStat("1")).toBe("1");
      expect(formatExpectedStat("10")).toBe("1.0");
      expect(formatExpectedStat("101")).toBe("1.01");
      expect(formatExpectedStat("1015")).toBe("10.15");
      expect(formatExpectedStat("10159")).toBe("10.15");
    });

    it("formata distanceKm com apenas 1 casa decimal", () => {
      expect(formatDistanceKm("")).toBe("");
      expect(formatDistanceKm("8")).toBe("8");
      expect(formatDistanceKm("08")).toBe("0.8");
      expect(formatDistanceKm("19")).toBe("1.9");
      expect(formatDistanceKm("122")).toBe("12.2");
      expect(formatDistanceKm("1229")).toBe("12.2");
    });

    it("mantém teto 10.0 em formatRating", () => {
      expect(formatRating("101")).toBe("10.0");
      expect(formatRating("85")).toBe("8.5");
    });
  });

  describe("2. matchMinute helper e validateMatchMinute", () => {
    it("interpreta minutos inteiros e com acréscimos (45,1 / 90,1 / 105,1 / 120,1)", () => {
      expect(parseMatchMinute("45,1")).toEqual({
        base: 45,
        stoppage: 1,
        totalClock: 46,
        isStoppage: true,
        hasExplicitStoppage: true,
        raw: "45,1",
      });
      expect(parseMatchMinute("90.2")).toEqual({
        base: 90,
        stoppage: 2,
        totalClock: 92,
        isStoppage: true,
        hasExplicitStoppage: true,
        raw: "90,2",
      });
      expect(parseMatchMinute(87)).toEqual({
        base: 87,
        stoppage: 0,
        totalClock: 87,
        isStoppage: false,
        hasExplicitStoppage: false,
        raw: "87",
      });
    });

    it("limita dígitos base para 2 sem prorrogação e 3 com prorrogação", () => {
      expect(formatMatchMinuteInput("120", false)).toBe("12");
      expect(formatMatchMinuteInput("45,1", false)).toBe("45,1");
      expect(formatMatchMinuteInput("120,1", true)).toBe("120,1");
      expect(formatMatchMinuteInput("105.2", true)).toBe("105,2");
    });

    it("formata exibição e serialização corretamente", () => {
      expect(formatMatchMinuteDisplay("45,1")).toBe("45' +1");
      expect(formatMatchMinuteDisplay(87)).toBe("87'");
      expect(serializeMatchMinuteValue("45,1")).toBe("45,1");
      expect(serializeMatchMinuteValue("87")).toBe(87);
    });

    it("valida minutos com e sem prorrogação", () => {
      expect(
        validateMatchMinute("45,1", "Minuto", { hasExtraTime: false }).valid,
      ).toBe(true);
      expect(
        validateMatchMinute("90,2", "Minuto", { hasExtraTime: false }).valid,
      ).toBe(true);
      expect(
        validateMatchMinute("95", "Minuto", { hasExtraTime: false }).valid,
      ).toBe(false);
      expect(
        validateMatchMinute("105,1", "Minuto", { hasExtraTime: true }).valid,
      ).toBe(true);
      expect(
        validateMatchMinute("120,1", "Minuto", { hasExtraTime: true }).valid,
      ).toBe(true);
    });
  });

  describe("3. Goleiro (penaltiesSaved) e Gol de Pênalti (penaltyGoalMinutes)", () => {
    it("persiste e carrega penaltiesSaved e penaltyGoalMinutes", () => {
      const stats = buildPlayerStats(
        "p1",
        {
          minutesPlayed: "90",
          rating: "8.2",
          matchGoals: "2",
          goalMinute_0: "45,1",
          goalMinute_1: "87",
          penaltyGoal: "87'",
          penaltiesSaved: "1",
        },
        { yellowCard: false, secondYellowCard: false, redCard: false },
      );

      expect(stats.penaltiesSaved).toBe(1);
      expect(stats.goalMinutes).toEqual(["45,1", 87]);
      expect(stats.penaltyGoalMinutes).toEqual([87]);

      const mockMatch = {
        matchesId: "m1",
        playerStats: [stats],
      } as unknown as Match;

      const initial = getInitialFormValues(mockMatch, "p1");
      expect(initial.values.penaltiesSaved).toBe("1");
      expect(initial.values.penaltyGoal).toBe("87'");
      expect(initial.values.goalMinute_0).toBe("45,1");

      const gkSections = FormFields([], true, 0, 0, [], 0, false, false, false, {}, true);
      const advancedSection = gkSections.find(
        (s) => s.title === "Estatísticas Avançadas",
      );
      const xgRow = advancedSection?.fields.find((row) =>
        row.some((f) => f.id === "xG"),
      );
      expect(xgRow?.map((f) => f.id)).toEqual(["penaltiesSaved", "xG", "xA"]);
    });
  });

  describe("4. Timeline (buildMatchEvents) com acréscimos e gol de pênalti", () => {
    it("classifica 45,1 como 1T stoppage e marca gol de pênalti", () => {
      const season = {
        id: "s1",
        seasonNumber: 1,
        players: [{ id: "p1", name: "Hugo Villar" }],
      } as unknown as ClubData;

      const match = {
        matchesId: "m1",
        homeTeam: "Meu Clube",
        awayTeam: "Rival",
        homeScore: 2,
        awayScore: 0,
        status: "FINISHED",
        stoppage1T: 2,
        stoppage2T: 3,
        playerStats: [
          {
            playerId: "p1",
            minutesPlayed: 90,
            goals: 2,
            goalMinutes: ["45,1", 87],
            penaltyGoalMinutes: [87],
            defenses: 0,
            assists: 0,
            distanceKm: 10,
            rating: 8.5,
            yellowCard: false,
            redCard: false,
          },
        ],
      } as unknown as Match;

      const result = buildMatchEvents(match, season);
      expect(result.eventsByPeriod["1T"]).toHaveLength(1);
      expect(result.eventsByPeriod["1T"][0].displayTime).toBe("45' +1");
      expect(result.eventsByPeriod["1T"][0].isStoppage).toBe(true);

      expect(result.eventsByPeriod["2T"]).toHaveLength(1);
      expect(result.eventsByPeriod["2T"][0].type).toBe("penalty_goal");
      expect(result.eventsByPeriod["2T"][0].isPenalty).toBe(true);
    });
  });

  describe("5. Copy Text (buildMatchCopyText): PEN, expulsões e cadeia de 3 substituições", () => {
    it("gera texto de copy com gol de pênalti, expulsões de ambos os times e cadeia de 3 jogadores", () => {
      const career = { id: "c1", clubName: "Meu Clube" } as unknown as Career;
      const match = {
        matchesId: "m1",
        date: "10/01/2026",
        homeTeam: "Meu Clube",
        awayTeam: "Rival FC",
        homeScore: 1,
        awayScore: 1,
        result: "E",
        homePossession: 55,
        awayPossession: 45,
        homeFinishings: 10,
        awayFinishings: 8,
        homeXG: 1.5,
        awayXG: 1.1,
        league: "Liga",
        lineup: {
          goalkeeper: { playerId: "gk1", playerName: "Goleiro" },
          lines: [{ playerId: "p1", playerName: "Titular A" }],
          bench: [
            { playerId: "p2", playerName: "Sub B" },
            { playerId: "p3", playerName: "Hugo Villar" },
          ],
        },
        playerStats: [
          {
            playerId: "gk1",
            minutesPlayed: 90,
            goals: 0,
            defenses: 3,
            assists: 0,
            distanceKm: 4,
            rating: 7.0,
            yellowCard: false,
            redCard: false,
          },
          {
            playerId: "p1",
            minutesPlayed: 60,
            goals: 0,
            defenses: 0,
            assists: 0,
            distanceKm: 7,
            rating: 7.2,
            yellowCard: false,
            redCard: false,
          },
          {
            playerId: "p2",
            minutesPlayed: 16,
            goals: 0,
            defenses: 0,
            assists: 0,
            distanceKm: 2,
            rating: 6.5,
            yellowCard: true,
            yellowCardMinute: 65,
            secondYellowCard: true,
            secondYellowCardMinute: 74,
            redCard: true,
            substituteIn: "Titular A",
          },
          {
            playerId: "p3",
            minutesPlayed: 14,
            goals: 1,
            goalMinutes: [87],
            penaltyGoalMinutes: [87],
            penaltiesWon: 1,
            defenses: 0,
            assists: 0,
            distanceKm: 2,
            rating: 6.4,
            yellowCard: false,
            redCard: false,
            substituteIn: "Sub B",
          },
        ],
        opponentEvents: {
          goals: [{ player: "Atacante Adv", minute: "45,1" }],
          cards: [
            {
              player: "Zagueiro Adv",
              yellow: true,
              yellowMinute: "30",
              secondYellow: true,
              secondYellowMinute: "90,1",
              red: false,
              redMinute: "",
            },
          ],
        },
      } as unknown as Match;

      const text = buildMatchCopyText({ match, career });
      expect(text).toContain(
        "Titular A (7.2) ⭐MVP -> Sub B (6.5) aos 60' [Expulso (65', 74')] -> Hugo Villar (6.4) aos 76' [1 gol(s) (87', PEN) | 1 pênalti(s) sofrido(s)]",
      );
      expect(text).toContain(
        "Adversário: Gols: Atacante Adv (45' +1) | Expulsões: Zagueiro Adv (30', 90' +1)",
      );
    });
  });

  describe("6. Agregador de estatísticas (BestPlayersTab / Stats)", () => {
    it("agrega penaltiesSaved e penaltyGoals em aggregateAllPlayersStats", () => {
      const career = {
        id: "c1",
        clubName: "Meu Clube",
        clubData: [],
      } as unknown as Career;
      const season = {
        id: "s1",
        seasonNumber: 1,
        players: [
          {
            id: "gk1",
            name: "Goleiro",
            position: "GOL",
            nation: "Brasil",
            statsLeagues: [
              {
                league: "Liga",
                stats: {
                  games: 1,
                  rating: 8.0,
                  goals: 0,
                  assists: 0,
                  minutesPlayed: 90,
                  cleanSheets: 1,
                  defenses: 4,
                },
              },
            ],
          },
          {
            id: "p1",
            name: "Atacante",
            position: "ATA",
            nation: "Brasil",
            statsLeagues: [
              {
                league: "Liga",
                stats: {
                  games: 1,
                  rating: 8.5,
                  goals: 2,
                  assists: 0,
                  minutesPlayed: 90,
                  cleanSheets: 0,
                  defenses: 0,
                },
              },
            ],
          },
        ],
        matches: [
          {
            matchesId: "m1",
            status: "FINISHED",
            homeTeam: "Meu Clube",
            awayTeam: "Rival",
            playerStats: [
              {
                playerId: "gk1",
                minutesPlayed: 90,
                goals: 0,
                defenses: 4,
                penaltiesSaved: 2,
                assists: 0,
                distanceKm: 4,
                rating: 8.0,
                yellowCard: false,
                redCard: false,
              },
              {
                playerId: "p1",
                minutesPlayed: 90,
                goals: 2,
                goalMinutes: [20, 87],
                penaltyGoalMinutes: [87],
                defenses: 0,
                assists: 0,
                distanceKm: 10,
                rating: 8.5,
                yellowCard: false,
                redCard: false,
              },
            ],
          },
        ],
      } as unknown as ClubData;

      const consolidated = aggregateAllPlayersStats({
        season,
        career,
        isGeralPage: false,
        minPercentage: 0,
      });

      const gk = consolidated.find((s) => s.player.id === "gk1");
      const att = consolidated.find((s) => s.player.id === "p1");
      expect(gk?.penaltiesSaved).toBe(2);
      expect(att?.penaltyGoals).toBe(1);

      expect(
        UNIFIED_CARDS_CONFIG.some((card) => card.id === "penaltiesSaved"),
      ).toBe(true);
      expect(
        UNIFIED_CARDS_CONFIG.some((card) => card.id === "penaltyGoals"),
      ).toBe(true);
    });
  });
});
