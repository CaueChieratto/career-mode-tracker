// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { Match } from "../common/interfaces/Match";
import { Career } from "../common/interfaces/Career";
import { getPercentage } from "../pages/Match/components/MatchStatsTab/components/CircularStatRow/helpers/getCircularStatData";
import { buildMatchUpdate } from "../pages/Match/components/MatchStatsTab/views/AddStatsMatch/helpers/buildMatchUpdate";
import { buildInitialStats } from "../pages/Match/components/MatchStatsTab/views/AddStatsMatch/helpers/buildInitialStats";
import { updateMissedStats } from "../pages/Match/components/LineupTab/views/AddMatchStatsPlayer/helpers/updateMissedStats";
import { MatchStatsTab } from "../pages/Match/components/MatchStatsTab";

const baseMatch: Match = {
  matchesId: "match-fcb-1",
  date: "2026-10-15",
  league: "La Liga",
  homeTeam: "FC Barcelona",
  awayTeam: "Real Madrid",
  homeScore: 2,
  awayScore: 1,
  result: "V",
  status: "FINISHED",
};

const baseCareer = {
  id: "career-fcb",
  clubName: "FC Barcelona",
} as Career;

describe("MatchStatsTab pass accuracy calculations", () => {
  it("clamps getPercentage safely between 0 and 100", () => {
    expect(getPercentage({ success: 0, total: 0 })).toBe(0);
    expect(getPercentage({ success: 10, total: -5 })).toBe(0);
    expect(getPercentage({ success: -3, total: 10 })).toBe(0);
    expect(getPercentage({ success: 120, total: 100 })).toBe(100);
    expect(getPercentage({ success: 85, total: 100 })).toBe(85);
  });

  it("preserves exact pass accuracy in buildMatchUpdate and clears stale completed passes", () => {
    const updated = buildMatchUpdate(
      {
        homePasses: "74",
        homePassAccuracy: "83",
        awayPasses: "12",
        awayPassAccuracy: "85",
      },
      baseMatch,
      true,
    );

    expect(updated.homePasses).toBe(74);
    expect(updated.homePassAccuracy).toBe(83);
    expect(updated.homePassesCompleted).toBe(61);
    expect(updated.awayPasses).toBe(12);
    expect(updated.awayPassAccuracy).toBe(85);
    expect(updated.awayPassesCompleted).toBe(10);

    const cleared = buildMatchUpdate(
      {
        homePasses: "",
        homePassAccuracy: "",
      },
      {
        ...baseMatch,
        homePasses: 74,
        homePassesCompleted: 61,
        homePassAccuracy: 83,
      },
      true,
    );

    expect(cleared.homePasses).toBeNull();
    expect(cleared.homePassesCompleted).toBeNull();
    expect(cleared.homePassAccuracy).toBeNull();
  });

  it("prefers saved pass accuracy in buildInitialStats over rounded completed/total", () => {
    const initial = buildInitialStats(
      {
        ...baseMatch,
        homePasses: 74,
        homePassesCompleted: 61,
        homePassAccuracy: 83,
        awayPasses: 12,
        awayPassesCompleted: 10,
        awayPassAccuracy: 85,
      },
      true,
    );

    expect(initial.homePassAccuracy).toBe("83");
    expect(initial.awayPassAccuracy).toBe("85");
  });

  it("renders exact saved pass accuracy in MatchStatsTab without double-rounding loss", () => {
    render(
      <MatchStatsTab
        career={baseCareer}
        match={{
          ...baseMatch,
          homePasses: 74,
          homePassesCompleted: 61,
          homePassAccuracy: 83,
          awayPasses: 12,
          awayPassesCompleted: 10,
          awayPassAccuracy: 85,
        }}
      />,
    );

    expect(screen.getByText("83%")).toBeTruthy();
    expect(screen.getByText("85%")).toBeTruthy();
  });

  it("falls back to playerStats passes in MatchStatsTab when match passes are not saved", () => {
    render(
      <MatchStatsTab
        career={baseCareer}
        match={{
          ...baseMatch,
          playerStats: [
            {
              playerId: "pedri",
              minutesPlayed: 90,
              goals: 0,
              defenses: 0,
              assists: 1,
              distanceKm: 11.2,
              rating: 8.4,
              yellowCard: false,
              redCard: false,
              totalPasses: 60,
              passesMissed: 6,
            },
            {
              playerId: "gavi",
              minutesPlayed: 90,
              goals: 0,
              defenses: 0,
              assists: 0,
              distanceKm: 10.8,
              rating: 7.9,
              yellowCard: false,
              redCard: false,
              totalPasses: 40,
              passesMissed: 14,
            },
          ],
        }}
      />,
    );

    expect(screen.getByText("100")).toBeTruthy();
    expect(screen.getByText("80%")).toBeTruthy();
  });

  it("derives pass accuracy from passPrecision when legacy playerStats have passesMissed = 0", () => {
    render(
      <MatchStatsTab
        career={baseCareer}
        match={{
          ...baseMatch,
          playerStats: [
            {
              playerId: "pedri",
              minutesPlayed: 90,
              goals: 0,
              defenses: 0,
              assists: 0,
              distanceKm: 11,
              rating: 8.0,
              yellowCard: false,
              redCard: false,
              totalPasses: 10,
              passesMissed: 0,
              passPrecision: 50,
            },
            {
              playerId: "gavi",
              minutesPlayed: 90,
              goals: 0,
              defenses: 0,
              assists: 0,
              distanceKm: 11,
              rating: 8.0,
              yellowCard: false,
              redCard: false,
              totalPasses: 10,
              passesMissed: 0,
              passPrecision: 50,
            },
            {
              playerId: "yamal",
              minutesPlayed: 90,
              goals: 0,
              defenses: 0,
              assists: 0,
              distanceKm: 11,
              rating: 8.0,
              yellowCard: false,
              redCard: false,
              totalPasses: 10,
              passesMissed: 0,
              passPrecision: 80,
            },
            {
              playerId: "cubarsi",
              minutesPlayed: 90,
              goals: 0,
              defenses: 0,
              assists: 0,
              distanceKm: 11,
              rating: 8.0,
              yellowCard: false,
              redCard: false,
              totalPasses: 4,
              passesMissed: 0,
              passPrecision: 50,
            },
          ],
        }}
      />,
    );

    expect(screen.getByText("34")).toBeTruthy();
    expect(screen.getByText("59%")).toBeTruthy();
  });

  it("computes passesMissed correctly in updateMissedStats including 0% precision", () => {
    expect(
      updateMissedStats({ totalPasses: "10", passPrecision: "50" }).passesMissed,
    ).toBe("5");
    expect(
      updateMissedStats({ totalPasses: "10", passPrecision: "0" }).passesMissed,
    ).toBe("10");
  });
});
