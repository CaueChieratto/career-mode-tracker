import { Career } from "../../../../../../common/interfaces/Career";
import { ClubData } from "../../../../../../common/interfaces/club/clubData";
import { Match } from "../../../../../../common/interfaces/Match";
import { Players } from "../../../../../../common/interfaces/playersInfo/players";
import { isSamePlayerId } from "../../../../../../common/utils/playerIdentity";

export type HeatmapMetric =
  | "Nota"
  | "Gols"
  | "Defesas"
  | "Assistências"
  | "Minutos jogados";

export const getHeatmapMetricOptions = (
  isGoalkeeper: boolean,
): HeatmapMetric[] => [
  "Nota",
  isGoalkeeper ? "Defesas" : "Gols",
  "Assistências",
  "Minutos jogados",
];

export type HeatmapMatchCell = {
  matchId: string;
  minutesPlayed: number;
  goals: number;
  defenses: number;
  assists: number;
  rating: number;
  isBench: boolean;
};

export type HeatmapMonthRow = {
  key: string;
  label: string;
  year: number;
  month: number;
  cells: HeatmapMatchCell[];
};

export type PlayerMonthlyHeatmapData = {
  rows: HeatmapMonthRow[];
  maxCellsPerRow: number;
  averageRating: number;
  totalGoals: number;
  totalDefenses: number;
  totalAssists: number;
  totalMinutes: number;
};

const FULL_MONTHS_PT = [
  "Janeiro",
  "Fevereiro",
  "Março",
  "Abril",
  "Maio",
  "Junho",
  "Julho",
  "Agosto",
  "Setembro",
  "Outubro",
  "Novembro",
  "Dezembro",
];

const parseMatchDate = (dateStr?: string): Date | null => {
  if (!dateStr || !dateStr.includes("/")) return null;
  const [day, month, rawYear] = dateStr.split("/").map(Number);
  if (Number.isNaN(day) || Number.isNaN(month) || Number.isNaN(rawYear)) {
    return null;
  }
  const year = rawYear < 100 ? 2000 + rawYear : rawYear;
  return new Date(year, month - 1, day);
};

export const buildPlayerMonthlyHeatmap = (
  player: Players,
  career: Career,
  activeSeason: ClubData | undefined,
  isGeral: boolean,
): PlayerMonthlyHeatmapData => {
  const sourceMatches: Match[] = isGeral
    ? career.clubData?.flatMap((s) => s.matches || []) || []
    : activeSeason?.matches || [];

  const matchingIds = new Set<string>([player.id]);
  if (player.playedWithUs) matchingIds.add(player.playedWithUs);
  career.clubData?.forEach((s) => {
    s.players?.forEach((p) => {
      if (isSamePlayerId(p, player)) {
        matchingIds.add(p.id);
        if (p.playedWithUs) matchingIds.add(p.playedWithUs);
      }
    });
  });

  const seenMatchIds = new Set<string>();
  const playerEntries: { date: Date; cell: HeatmapMatchCell }[] = [];

  sourceMatches.forEach((match, idx) => {
    if (match.status !== "FINISHED") return;
    const matchKey = match.matchesId || `${match.date}-${idx}`;
    if (seenMatchIds.has(matchKey)) return;

    const stat = match.playerStats?.find(
      (ps) =>
        matchingIds.has(ps.playerId) || isSamePlayerId(ps.playerId, player),
    );
    const isInBench = Boolean(
      match.lineup?.bench?.some(
        (slot) =>
          slot.playerId &&
          (matchingIds.has(slot.playerId) ||
            isSamePlayerId(slot.playerId, player)),
      ),
    );

    if (!stat && !isInBench) return;

    const parsedDate = parseMatchDate(match.date);
    if (!parsedDate) return;

    seenMatchIds.add(matchKey);
    const minutes = stat ? Number(stat.minutesPlayed) || 0 : 0;

    playerEntries.push({
      date: parsedDate,
      cell: {
        matchId: matchKey,
        minutesPlayed: minutes,
        goals: stat ? Number(stat.goals) || 0 : 0,
        defenses: stat ? Number(stat.defenses) || 0 : 0,
        assists: stat ? Number(stat.assists) || 0 : 0,
        rating: stat ? Number(stat.rating) || 0 : 0,
        isBench: minutes <= 0,
      },
    });
  });

  if (playerEntries.length === 0) {
    return {
      rows: [],
      maxCellsPerRow: 0,
      averageRating: 0,
      totalGoals: 0,
      totalDefenses: 0,
      totalAssists: 0,
      totalMinutes: 0,
    };
  }

  playerEntries.sort((a, b) => a.date.getTime() - b.date.getTime());

  let filteredEntries = playerEntries;
  if (isGeral) {
    const latestDate = playerEntries[playerEntries.length - 1].date;
    const latestIndex =
      latestDate.getFullYear() * 12 + latestDate.getMonth();
    const minIndex = latestIndex - 11;

    filteredEntries = playerEntries.filter((entry) => {
      const idx = entry.date.getFullYear() * 12 + entry.date.getMonth();
      return idx >= minIndex && idx <= latestIndex;
    });
  }

  const monthMap = new Map<string, HeatmapMonthRow>();
  let ratingSum = 0;
  let ratingCount = 0;
  let totalGoals = 0;
  let totalDefenses = 0;
  let totalAssists = 0;
  let totalMinutes = 0;

  filteredEntries.forEach(({ date, cell }) => {
    const year = date.getFullYear();
    const month = date.getMonth() + 1;
    const key = `${year}-${String(month).padStart(2, "0")}`;

    if (!monthMap.has(key)) {
      monthMap.set(key, {
        key,
        label: FULL_MONTHS_PT[date.getMonth()],
        year,
        month,
        cells: [],
      });
    }
    monthMap.get(key)!.cells.push(cell);

    if (!cell.isBench) {
      totalGoals += cell.goals;
      totalDefenses += cell.defenses;
      totalAssists += cell.assists;
      totalMinutes += cell.minutesPlayed;
      if (cell.rating > 0) {
        ratingSum += cell.rating;
        ratingCount += 1;
      }
    }
  });

  const rows = Array.from(monthMap.values()).sort(
    (a, b) => b.year * 12 + b.month - (a.year * 12 + a.month),
  );

  const maxCellsPerRow = rows.reduce(
    (max, r) => Math.max(max, r.cells.length),
    0,
  );

  return {
    rows,
    maxCellsPerRow,
    averageRating: ratingCount > 0 ? ratingSum / ratingCount : 0,
    totalGoals,
    totalDefenses,
    totalAssists,
    totalMinutes,
  };
};
