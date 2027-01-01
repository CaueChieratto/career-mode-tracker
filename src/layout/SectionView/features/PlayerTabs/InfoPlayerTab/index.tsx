import React, { useMemo } from "react";
import { FaFileContract } from "react-icons/fa";
import { useLocation, useParams } from "react-router-dom";
import { Career } from "../../../../../common/interfaces/Career";
import { Players } from "../../../../../common/interfaces/playersInfo/players";
import { ClubData } from "../../../../../common/interfaces/club/clubData";
import { usePlayerGroupStatsContext } from "../../../../../contexts/PlayerGroupStatsContext";
import { UseOverallColor } from "../../../../../common/hooks/Colors/GetOverallColor";
import { useSeasonTheme } from "../../../../../common/hooks/Seasons/UseSeasonTheme";
import { resolveCountryFlagCode } from "../../../../../common/constants/FIFA_COUNTRY_CODES";
import { toSingular } from "../../../../../common/utils/toSingular";
import { resolvePlayerAge } from "../../../../../common/utils/calculatePlayerAge";
import {
  formatDisplayValue,
  getCurrencySymbol,
} from "../../../../../common/utils/FormatValue";
import { ContainerClubContent } from "../../../../../components/ContainerClubContent";
import LazyFlag from "../../../../../components/LazyFlag";
import CaptainArmbandIcon from "../../../../../ui/CaptainArmbandIcon";
import PlayerNotFound from "./components/PlayerNotFound";
import PlayerMonthlyHeatmapCard from "./components/PlayerMonthlyHeatmapCard";
import { calculateFinancialProjection } from "./helpers/calculateFinancialProjection";
import { calculateContractSummary } from "./helpers/calculateContractSummary";
import Styles from "./InfoPlayerTab.module.css";

type InfoPlayerTabProps = {
  player?: Players;
  career: Career;
  season?: ClubData;
  notSeason?: boolean;
};

const formatHeight = (height?: string): string => {
  if (!height || !height.trim()) return "—";
  const trimmed = height.trim();
  if (/m|cm/i.test(trimmed)) return trimmed;
  const num = Number(trimmed.replace(",", "."));
  if (!Number.isNaN(num)) {
    if (num >= 100) return `${(num / 100).toFixed(2).replace(".", ",")} m`;
    if (num > 0 && num < 3) return `${num.toFixed(2).replace(".", ",")} m`;
  }
  return trimmed;
};

const formatWeight = (weight?: string): string => {
  if (!weight || !weight.trim()) return "—";
  const trimmed = weight.trim();
  if (/kg/i.test(trimmed)) return trimmed;
  return `${trimmed} kg`;
};

const InfoPlayerTab: React.FC<InfoPlayerTabProps> = ({
  player: propPlayer,
  career,
  season: propSeason,
  notSeason: propNotSeason,
}) => {
  const location = useLocation();
  const groupStatsCtx = usePlayerGroupStatsContext();
  const { clubColor } = useSeasonTheme();
  const { seasonId: paramSeasonId } = useParams<{ seasonId?: string }>();
  const effectiveSeasonId = propSeason?.id ?? paramSeasonId;
  const isNotSeason =
    groupStatsCtx?.isGeralPage ??
    propNotSeason ??
    (location.pathname.includes("/Geral") || !effectiveSeasonId);

  const activeSeason = useMemo(() => {
    if (!effectiveSeasonId || !career?.clubData) return propSeason;
    return (
      career.clubData.find((s) => s.id === effectiveSeasonId) || propSeason
    );
  }, [career, effectiveSeasonId, propSeason]);

  const player = useMemo(() => {
    if (isNotSeason || !activeSeason || !propPlayer) return propPlayer;
    return activeSeason.players.find((p) => p.id === propPlayer.id) || propPlayer;
  }, [propPlayer, activeSeason, isNotSeason]);

  const financial = useMemo(() => {
    if (!player) return null;
    return calculateFinancialProjection(
      player,
      career,
      isNotSeason ? undefined : activeSeason,
    );
  }, [player, career, isNotSeason, activeSeason]);

  const contractSummary = useMemo(() => {
    if (!player) return null;
    return calculateContractSummary(
      player,
      career,
      isNotSeason ? undefined : activeSeason,
    );
  }, [player, career, isNotSeason, activeSeason]);

  if (!player || !financial || !contractSummary) {
    return <PlayerNotFound />;
  }

  const symbol = getCurrencySymbol(career.currency);
  const overall = Number(player.overall) || 0;
  const overallColor = UseOverallColor(overall);
  const potential = Number(player.potential) || 0;
  const hasPotential = potential > 0;
  const potentialPct = hasPotential
    ? Math.min(100, Math.round((overall / potential) * 100))
    : 0;

  const resolvedAge = resolvePlayerAge(player, career, activeSeason);

  const countryCode = resolveCountryFlagCode(player.nation);

  const marketValueDisplay =
    financial.marketValue > 0
      ? formatDisplayValue(financial.marketValue, symbol)
      : "—";

  const weeklySalaryDisplay =
    financial.weeklySalary > 0
      ? formatDisplayValue(financial.weeklySalary, symbol)
      : "—";

  const sellValueDisplay =
    financial.sellValue > 0
      ? formatDisplayValue(financial.sellValue, symbol)
      : "";

  return (
    <ContainerClubContent>
      <div className={Styles.container}>
        <section className={Styles.card} data-testid="player-single-card">
          {/* Topo: Badge OVR + Posição + Identidade + Evolução */}
          <div className={Styles.heroRow}>
            <div
              className={Styles.ovrPosBadge}
              style={{ backgroundColor: overallColor }}
              data-testid="player-hero-overall"
            >
              <span className={Styles.ovrValue}>{player.overall ?? "—"}</span>
              <span className={Styles.posValue}>{player.position}</span>
            </div>

            <div className={Styles.heroBody}>
              <div className={Styles.nameRow}>
                <h2 className={Styles.playerName}>{player.name}</h2>
                <span className={Styles.shirtPill}>
                  #{player.shirtNumber || "—"}
                </span>
              </div>

              <div className={Styles.metaBadgesRow}>
                {countryCode && (
                  <LazyFlag
                    code={countryCode}
                    style={{
                      width: "20px",
                      height: "14px",
                      objectFit: "cover",
                      borderRadius: "2px",
                    }}
                    title={player.nation}
                  />
                )}
                {player.sector && (
                  <span className={Styles.sectorText}>{player.sector}</span>
                )}
                {player.captain && (
                  <span
                    className={Styles.captainPill}
                    data-testid="player-captain-badge"
                  >
                    <CaptainArmbandIcon />
                    <span>
                      {player.captainRank
                        ? `${player.captainRank}º Capitão`
                        : "Capitão"}
                    </span>
                  </span>
                )}
                {player.isAcademy && player.academyNickname && (
                  <span
                    className={Styles.academyPill}
                    data-testid="player-academy-badge"
                  >
                    {toSingular(player.academyNickname)}
                  </span>
                )}
              </div>

              {hasPotential && (
                <div
                  className={Styles.potProgressBlock}
                  data-testid="player-hero-potential"
                >
                  <div className={Styles.potHeader}>
                    <span className={Styles.potLabel}>
                      Evolução (OVR / POT)
                    </span>
                    <span className={Styles.potValues}>
                      {overall} / {potential}
                    </span>
                  </div>
                  <div className={Styles.progressTrack}>
                    <div
                      className={Styles.progressFill}
                      style={{
                        width: `${potentialPct}%`,
                        backgroundColor: clubColor || overallColor,
                      }}
                    />
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Faixa Física: Idade, Altura, Peso */}
          <div className={Styles.physicalStrip} data-testid="player-bio-grid">
            <div className={Styles.physicalCol}>
              <span className={Styles.physicalValue}>
                {resolvedAge ? `${resolvedAge} anos` : "—"}
              </span>
              <span className={Styles.physicalLabel}>Idade</span>
            </div>

            <div
              className={`${Styles.physicalCol} ${Styles.physicalColBordered}`}
            >
              <span className={Styles.physicalValue}>
                {formatHeight(player.height)}
              </span>
              <span className={Styles.physicalLabel}>Altura</span>
            </div>

            <div className={Styles.physicalCol}>
              <span className={Styles.physicalValue}>
                {formatWeight(player.weight)}
              </span>
              <span className={Styles.physicalLabel}>Peso</span>
            </div>
          </div>

          {/* Financeiro & Projeção Financeira */}
          <div
            className={Styles.financeSection}
            data-testid="player-financial-projection"
          >
            <div className={Styles.financeHeader}>
              <h3 className={Styles.financeTitle}>Projeção Financeira</h3>
              {player.sell && (
                <span className={Styles.soldPill}>Vendido</span>
              )}
            </div>

            <div className={Styles.financeMainGrid}>
              <div className={Styles.financeBox}>
                <span className={Styles.financeBoxLabel}>Valor de Mercado</span>
                <span className={Styles.financeBoxValue}>
                  {marketValueDisplay}
                </span>
              </div>

              <div className={Styles.financeBox}>
                <span className={Styles.financeBoxLabel}>Salário Semanal</span>
                <span className={Styles.financeBoxValue}>
                  {weeklySalaryDisplay}
                </span>
              </div>

              {player.sell && sellValueDisplay && (
                <div
                  className={`${Styles.financeBox} ${Styles.financeBoxFull}`}
                  data-testid="player-sell-value"
                >
                  <span className={Styles.financeBoxLabel}>Valor da Venda</span>
                  <span
                    className={`${Styles.financeBoxValue} ${Styles.sellValueText}`}
                  >
                    {sellValueDisplay}
                  </span>
                </div>
              )}
            </div>

            <div className={Styles.projectionGrid}>
              <div className={Styles.projectionBox}>
                <div className={Styles.projectionLabelRow}>
                  <span className={`${Styles.dot} ${Styles.dotBlue}`} />
                  <span className={Styles.projectionLabel}>Média Anual</span>
                </div>
                <span className={Styles.projectionValue}>
                  {formatDisplayValue(financial.averagePerSeason, symbol)}
                </span>
              </div>

              <div className={Styles.projectionBox}>
                <div className={Styles.projectionLabelRow}>
                  <span className={`${Styles.dot} ${Styles.dotGreen}`} />
                  <span className={Styles.projectionLabel}>Garantido</span>
                </div>
                <span className={Styles.projectionValue}>
                  {formatDisplayValue(financial.totalGuaranteed, symbol)}
                </span>
              </div>

              <div className={Styles.projectionBox}>
                <div className={Styles.projectionLabelRow}>
                  <span className={`${Styles.dot} ${Styles.dotAmber}`} />
                  <span className={Styles.projectionLabel}>Potencial</span>
                </div>
                <span className={Styles.projectionValue}>
                  {formatDisplayValue(financial.totalPotential, symbol)}
                </span>
              </div>
            </div>
          </div>

          {/* Contrato & Tempo de Vínculo */}
          <div
            className={Styles.contractBlock}
            data-testid="player-contract-summary"
          >
            <div className={Styles.contractTopRow}>
              <div className={Styles.contractLeft}>
                <div className={Styles.contractIconBox}>
                  <FaFileContract />
                </div>
                <div className={Styles.contractClubGroup}>
                  <span className={Styles.contractTitle}>Contrato</span>
                  <span className={Styles.contractClubName}>
                    {contractSummary.clubName}
                  </span>
                </div>
              </div>

              <div className={Styles.contractRight}>
                <span className={Styles.contractRightLabel}>
                  {contractSummary.rightLabel}
                </span>
                <span
                  className={Styles.contractRightValue}
                  data-testid="player-contract-right-value"
                >
                  {contractSummary.rightValue}
                </span>
              </div>
            </div>

            <div className={Styles.contractProgressBlock}>
              <div className={Styles.contractDatesRow}>
                <span className={Styles.contractDatePair}>
                  <span className={Styles.contractDateLabel}>Ingressou</span>{" "}
                  {contractSummary.joinedLabel}
                </span>
                <span className={Styles.contractDatePair}>
                  <span className={Styles.contractDateLabel}>Termina</span>{" "}
                  {contractSummary.endsLabel}
                </span>
              </div>
              <div className={Styles.progressTrack}>
                <div
                  className={Styles.progressFill}
                  style={{
                    width: `${contractSummary.progressPct}%`,
                    backgroundColor: clubColor || overallColor,
                  }}
                />
              </div>
            </div>
          </div>
        </section>

        <PlayerMonthlyHeatmapCard
          player={player}
          career={career}
          activeSeason={isNotSeason ? undefined : activeSeason}
          isGeral={isNotSeason}
        />
      </div>
    </ContainerClubContent>
  );
};

export default InfoPlayerTab;
