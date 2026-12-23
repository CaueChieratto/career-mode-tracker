import { useMemo, useState } from "react";
import { FaChevronDown, FaChevronUp } from "react-icons/fa";
import { Career } from "../../../../../common/interfaces/Career";
import { ClubData } from "../../../../../common/interfaces/club/clubData";
import { Players } from "../../../../../common/interfaces/playersInfo/players";
import { AggregatedPlayerStats } from "../../../../../common/interfaces/AggregatedPlayerStats/AggregatedPlayerStats";
import { UseMatchRatingColor } from "../../../../../common/hooks/Colors/GetOverallColor";
import { ContainerClubContent } from "../../../../../components/ContainerClubContent";
import NoStatsMessage from "../../../../../components/NoStatsMessage";
import {
  CardCategory,
  UNIFIED_CARDS_CONFIG,
  UnifiedTabConfig,
} from "../../ClubTabs/BestPlayersTab/constants/statConfigs";
import { PlayerSeasonSkeleton } from "../ui/PlayerSeasonSkeleton";
import {
  CategoryMeta,
  STAT_CATEGORIES_ORDER,
} from "./constants/categoryMeta";
import { usePlayerStats } from "./hooks/usePlayerStats";
import Styles from "./PlayerDetailedStatsTab.module.css";

type PlayerDetailedStatsTabProps = {
  season: ClubData;
  career: Career;
  player?: Players;
};

type StatRowItem = {
  id: string;
  title: string;
  totalDisplay: string;
  perGameDisplay: string;
  per90Display: string;
  isRating?: boolean;
  rawRating?: number;
};

type EfficiencyBarItem = {
  id: string;
  label: string;
  pct: number;
};

type CategoryAccordionSection = {
  meta: CategoryMeta;
  rows: StatRowItem[];
  efficiencyBars: EfficiencyBarItem[];
};

const isValidStatNumber = (val: unknown): val is number =>
  typeof val === "number" && !Number.isNaN(val) && val !== 0;

const formatCompactCell = (
  tab: UnifiedTabConfig | undefined,
  stats: AggregatedPlayerStats,
): string => {
  if (!tab) return "—";
  if (tab.filter && !tab.filter(stats)) return "—";
  const val = stats[tab.key];
  if (!isValidStatNumber(val)) return "—";

  const keyStr = String(tab.key);
  if (tab.isRating) {
    return val.toFixed(2);
  }
  if (keyStr.includes("minutes")) {
    return `${Math.round(val)}'`;
  }
  if (keyStr.includes("distanceKm") || keyStr.includes("DistanceKm")) {
    return `${val.toFixed(1).replace(".", ",")} km`;
  }
  if (tab.id === "totals" && Number.isInteger(val)) {
    return String(val);
  }
  return Number.isInteger(val)
    ? String(val)
    : val.toFixed(2).replace(".", ",");
};

const PlayerDetailedStatsTab = ({
  season,
  career,
  player,
}: PlayerDetailedStatsTabProps) => {
  const { playerStats, isLoadingGroup, isGeralPage } = usePlayerStats({
    season,
    career,
    player,
  });

  const activePlayer = playerStats?.player || player;
  const fullPlayerStats = useMemo(() => {
    if (!playerStats) return null;
    return (
      activePlayer ? { ...playerStats, player: activePlayer } : playerStats
    ) as AggregatedPlayerStats;
  }, [playerStats, activePlayer]);

  const sections = useMemo<CategoryAccordionSection[]>(() => {
    if (!fullPlayerStats) return [];

    const map = new Map<CardCategory, StatRowItem[]>();

    UNIFIED_CARDS_CONFIG.forEach((card) => {
      if (card.filter && !card.filter(fullPlayerStats)) return;

      const totalsTab =
        card.tabs.find((t) => t.id === "totals") || card.tabs[0];
      const perGameTab = card.tabs.find((t) => t.id === "perGame");
      const per90Tab = card.tabs.find((t) => t.id === "per90");

      const totalDisplay = formatCompactCell(totalsTab, fullPlayerStats);
      const perGameDisplay = formatCompactCell(perGameTab, fullPlayerStats);
      const per90Display = formatCompactCell(per90Tab, fullPlayerStats);

      if (
        totalDisplay === "—" &&
        perGameDisplay === "—" &&
        per90Display === "—"
      ) {
        return;
      }

      const rawTotal = totalsTab ? fullPlayerStats[totalsTab.key] : undefined;
      const list = map.get(card.category) || [];
      list.push({
        id: card.id,
        title: card.title,
        totalDisplay,
        perGameDisplay,
        per90Display,
        isRating: totalsTab?.isRating,
        rawRating: typeof rawTotal === "number" ? rawTotal : undefined,
      });
      map.set(card.category, list);
    });

    const efficiencyByCategory = new Map<CardCategory, EfficiencyBarItem[]>();

    if (fullPlayerStats.totalFinishings > 0) {
      const pct = Math.round(
        (fullPlayerStats.finishingsOnTarget / fullPlayerStats.totalFinishings) *
          100,
      );
      efficiencyByCategory.set("ataque", [
        { id: "eff_shots", label: "Precisão nos Chutes", pct },
      ]);
    }

    if (fullPlayerStats.totalPasses > 0) {
      const pct = Math.round(
        (fullPlayerStats.passesCompleted / fullPlayerStats.totalPasses) * 100,
      );
      efficiencyByCategory.set("criacao", [
        { id: "eff_passes", label: "Precisão de Passes", pct },
      ]);
    }

    if (fullPlayerStats.totalDribbles > 0) {
      const pct = Math.round(
        (fullPlayerStats.dribblesCompleted / fullPlayerStats.totalDribbles) *
          100,
      );
      efficiencyByCategory.set("conducoes", [
        { id: "eff_dribbles", label: "Eficiência nos Dribles", pct },
      ]);
    }

    const defenseBars: EfficiencyBarItem[] = [];
    if ((fullPlayerStats.totalTackles || 0) > 0) {
      const pct = Math.round(
        ((fullPlayerStats.tacklesCompleted || 0) /
          fullPlayerStats.totalTackles) *
          100,
      );
      defenseBars.push({
        id: "eff_tackles",
        label: "Precisão nas Divididas",
        pct,
      });
    }

    const totalBalls =
      (fullPlayerStats.ballsRecovered || 0) + (fullPlayerStats.ballsLost || 0);
    if (totalBalls > 0) {
      const pct = Math.round(
        ((fullPlayerStats.ballsRecovered || 0) / totalBalls) * 100,
      );
      defenseBars.push({
        id: "eff_balls",
        label: "Recuperação vs Perda de Bola",
        pct,
      });
    }

    if (defenseBars.length > 0) {
      efficiencyByCategory.set("defesa", defenseBars);
    }

    return STAT_CATEGORIES_ORDER.filter(
      (cat) => map.has(cat.id) || efficiencyByCategory.has(cat.id),
    ).map((cat) => ({
      meta: cat,
      rows: map.get(cat.id) || [],
      efficiencyBars: efficiencyByCategory.get(cat.id) || [],
    }));
  }, [fullPlayerStats]);

  const [openCategories, setOpenCategories] = useState<
    Record<string, boolean>
  >({
    ataque: true,
    goleiro: true,
  });

  const toggleCategory = (id: string) => {
    setOpenCategories((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  if (isLoadingGroup) {
    return (
      <ContainerClubContent>
        <PlayerSeasonSkeleton count={1} />
      </ContainerClubContent>
    );
  }

  if (!playerStats || !fullPlayerStats || playerStats.games === 0) {
    return (
      <ContainerClubContent>
        <NoStatsMessage
          textOne="Nenhuma estatística detalhada"
          textTwo={
            isGeralPage
              ? "Este jogador não possui estatísticas detalhadas de partidas registradas no geral."
              : "Este jogador não possui estatísticas detalhadas de partidas registradas nesta temporada."
          }
        />
      </ContainerClubContent>
    );
  }

  const isGoalkeeper =
    activePlayer?.position === "GOL" || activePlayer?.sector === "Goleiro";

  const avgRating = Number(playerStats.avgRating) || 0;
  const ratingColor = UseMatchRatingColor(avgRating);

  const passAccuracyPct =
    fullPlayerStats.totalPasses > 0
      ? Math.round(
          (fullPlayerStats.passesCompleted / fullPlayerStats.totalPasses) * 100,
        )
      : null;

  const dribbleAccuracyPct =
    fullPlayerStats.totalDribbles > 0
      ? Math.round(
          (fullPlayerStats.dribblesCompleted / fullPlayerStats.totalDribbles) *
            100,
        )
      : null;

  const ballsPct =
    (fullPlayerStats.ballsRecovered || 0) + (fullPlayerStats.ballsLost || 0) > 0
      ? Math.round(
          ((fullPlayerStats.ballsRecovered || 0) /
            ((fullPlayerStats.ballsRecovered || 0) +
              (fullPlayerStats.ballsLost || 0))) *
            100,
        )
      : null;

  const thirdHighlightLabel = isGoalkeeper
    ? "Sem Sofrer"
    : dribbleAccuracyPct !== null
      ? "Dribles"
      : ballsPct !== null
        ? "Bolas Rec."
        : "Part. Gols";

  const thirdHighlightValue = isGoalkeeper
    ? String(fullPlayerStats.cleanSheets || 0)
    : dribbleAccuracyPct !== null
      ? `${dribbleAccuracyPct}%`
      : ballsPct !== null
        ? `${ballsPct}%`
        : String(fullPlayerStats.goalParticipations || 0);

  return (
    <ContainerClubContent>
      <div className={Styles.container} data-testid="player-detailed-stats">
        {/* Topo: 3 Cards de Destaque (Opção 7) */}
        <section className={`${Styles.card} ${Styles.heroCard}`}>
          <div className={Styles.heroHighlightsGrid}>
            <div className={Styles.highlightBox}>
              <span
                className={Styles.highlightValue}
                style={{ color: avgRating > 0 ? ratingColor : undefined }}
              >
                {avgRating > 0 ? avgRating.toFixed(2) : "—"}
              </span>
              <span className={Styles.highlightLabel}>Nota Média</span>
            </div>

            <div className={Styles.highlightBox}>
              <span
                className={`${Styles.highlightValue} ${Styles.highlightValueBlue}`}
              >
                {isGoalkeeper
                  ? String(fullPlayerStats.defenses || 0)
                  : passAccuracyPct !== null
                    ? `${passAccuracyPct}%`
                    : String(fullPlayerStats.passesCompleted || "—")}
              </span>
              <span className={Styles.highlightLabel}>
                {isGoalkeeper ? "Defesas" : "Passes"}
              </span>
            </div>

            <div className={Styles.highlightBox}>
              <span
                className={`${Styles.highlightValue} ${Styles.highlightValueAmber}`}
              >
                {thirdHighlightValue}
              </span>
              <span className={Styles.highlightLabel}>
                {thirdHighlightLabel}
              </span>
            </div>
          </div>

          <div className={Styles.heroMetaGrid}>
            <div className={Styles.heroMetaBox}>
              <span className={Styles.heroMetaValue}>
                {fullPlayerStats.games}
              </span>
              <span className={Styles.heroMetaLabel}>Jogos</span>
            </div>

            <div className={Styles.heroMetaBox}>
              <span className={Styles.heroMetaValue}>
                {Math.round(fullPlayerStats.minutesPlayed || 0)}&apos;
              </span>
              <span className={Styles.heroMetaLabel}>Minutos</span>
            </div>

            {isGoalkeeper ? (
              <>
                <div className={Styles.heroMetaBox}>
                  <span className={Styles.heroMetaValue}>
                    {fullPlayerStats.defenses || 0}
                  </span>
                  <span className={Styles.heroMetaLabel}>Defesas</span>
                </div>
                <div className={Styles.heroMetaBox}>
                  <span className={Styles.heroMetaValue}>
                    {fullPlayerStats.cleanSheets || 0}
                  </span>
                  <span className={Styles.heroMetaLabel}>SG</span>
                </div>
              </>
            ) : (
              <>
                <div className={Styles.heroMetaBox}>
                  <span className={Styles.heroMetaValue}>
                    {fullPlayerStats.goals || 0}
                  </span>
                  <span className={Styles.heroMetaLabel}>Gols</span>
                </div>
                <div className={Styles.heroMetaBox}>
                  <span className={Styles.heroMetaValue}>
                    {fullPlayerStats.assists || 0}
                  </span>
                  <span className={Styles.heroMetaLabel}>Assist.</span>
                </div>
              </>
            )}
          </div>
        </section>

        {/* Accordions Expansíveis por Categoria com Tabela Multi-Coluna + Barras */}
        {sections.map(({ meta, rows, efficiencyBars }, idx) => {
          const isOpen =
            openCategories[meta.id] !== undefined
              ? openCategories[meta.id]
              : idx === 0;

          return (
            <section
              key={meta.id}
              className={Styles.accordionCard}
              data-testid={`stats-accordion-${meta.id}`}
            >
              <button
                type="button"
                className={Styles.accordionTrigger}
                onClick={() => toggleCategory(meta.id)}
                aria-expanded={isOpen}
              >
                <div className={Styles.accordionLeft}>
                  <span className={Styles.categoryIcon}>{meta.icon}</span>
                  <span className={Styles.accordionTitle}>{meta.label}</span>
                </div>
                <div className={Styles.accordionRight}>
                  <span>{rows.length + efficiencyBars.length}</span>
                  {isOpen ? <FaChevronUp size={12} /> : <FaChevronDown size={12} />}
                </div>
              </button>

              {isOpen && (
                <div className={Styles.accordionBody}>
                  {rows.length > 0 && (
                    <>
                      <div className={Styles.tableHeader}>
                        <span className={Styles.colStat}>Estatística</span>
                        <span className={Styles.colNum}>Total</span>
                        <span className={Styles.colNum}>/J</span>
                        <span className={Styles.colNum}>/90&apos;</span>
                      </div>
                      <div className={Styles.tableRows}>
                        {rows.map((row) => (
                          <div key={row.id} className={Styles.tableRow}>
                            <span className={Styles.statName}>{row.title}</span>
                            <span className={Styles.statTotal}>
                              {row.totalDisplay}
                            </span>
                            <span className={Styles.statPerGame}>
                              {row.perGameDisplay}
                            </span>
                            <span className={Styles.statPer90}>
                              {row.per90Display}
                            </span>
                          </div>
                        ))}
                      </div>
                    </>
                  )}

                  {efficiencyBars.map((bar) => {
                    const fillClass =
                      bar.pct >= 75
                        ? Styles.fillGreen
                        : bar.pct >= 55
                          ? Styles.fillBlue
                          : Styles.fillAmber;

                    return (
                      <div key={bar.id} className={Styles.efficiencyBlock}>
                        <div className={Styles.efficiencyHeader}>
                          <span className={Styles.efficiencyLabel}>
                            {bar.label}
                          </span>
                          <span className={Styles.efficiencyValue}>
                            {bar.pct}%
                          </span>
                        </div>
                        <div className={Styles.efficiencyTrack}>
                          <div
                            className={`${Styles.efficiencyFill} ${fillClass}`}
                            style={{ width: `${bar.pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </ContainerClubContent>
  );
};

export default PlayerDetailedStatsTab;
