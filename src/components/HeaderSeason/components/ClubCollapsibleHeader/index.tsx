import { useMemo } from "react";
import { FaUserTie } from "react-icons/fa";
import { UseOverallColor } from "../../../../common/hooks/Colors/GetOverallColor";
import { Career } from "../../../../common/interfaces/Career";
import LazyFlag from "../../../LazyFlag";
import RatingBadge from "../../../RatingBadge";
import { formatSeasonHeaderYear } from "../../helpers/formatSeasonYear";
import { resolveHeaderFlagCode } from "../../helpers/resolveHeaderFlagCode";
import { CollapsibleHeaderShell } from "../CollapsibleHeaderShell";
import Styles from "./ClubCollapsibleHeader.module.css";

type ClubCollapsibleHeaderProps = {
  career: Career;
  season?: number;
  titleText?: string;
  clubColor: string;
  darkClubColor: string;
  onGoBack: () => void;
};

export const ClubCollapsibleHeader = ({
  career,
  season,
  titleText,
  clubColor,
  darkClubColor,
  onGoBack,
}: ClubCollapsibleHeaderProps) => {
  const flagCode = resolveHeaderFlagCode(career.nation);

  const isSubscreen =
    season === undefined &&
    Boolean(titleText) &&
    titleText !== "Geral" &&
    titleText !== career.managerName;

  const seasonYearLabel = isSubscreen
    ? undefined
    : formatSeasonHeaderYear(
        career.createdAt,
        career.nation,
        season,
        career.clubData,
      );

  const totalSeasons = career.clubData?.length || 1;
  const totalSeasonsLabel =
    totalSeasons === 1 ? "1 Temporada" : `${totalSeasons} Temporadas`;

  const contextLabel = isSubscreen
    ? (titleText as string)
    : season
      ? `Temporada ${season}`
      : totalSeasonsLabel;

  const managerName = career.managerName || titleText || "";

  const averageOverall = useMemo(() => {
    const clubData = career.clubData ?? [];
    const targetSeason =
      season !== undefined
        ? clubData.find((s) => s.seasonNumber === season)
        : clubData[clubData.length - 1];
    const players = targetSeason?.players ?? [];
    const ratedPlayers = players.filter(
      (p) => typeof p.overall === "number" && p.overall > 0,
    );
    if (ratedPlayers.length === 0) return undefined;
    return Math.round(
      ratedPlayers.reduce((sum, p) => sum + p.overall, 0) / ratedPlayers.length,
    );
  }, [career.clubData, season]);

  const compactContent = (
    <>
      {career.teamBadge && (
        <div className={Styles.mini_crest_wrap}>
          <img
            src={career.teamBadge}
            className={Styles.mini_crest_img}
            alt="Team Badge"
          />
          {flagCode && (
            <div className={Styles.mini_flag_wrap} title={career.nation}>
              <LazyFlag
                code={flagCode}
                style={{
                  width: "14px",
                  height: "10px",
                  objectFit: "cover",
                  borderRadius: "2px",
                  display: "block",
                }}
                alt={career.nation}
              />
            </div>
          )}
        </div>
      )}

      <div className={Styles.compact_text}>
        <span className={Styles.compact_club_name}>{career.clubName}</span>
        {managerName && (
          <span className={Styles.compact_manager}>
            <FaUserTie
              size={10}
              className={Styles.icon_small}
              aria-hidden="true"
            />
            <span>{managerName}</span>
          </span>
        )}
      </div>
    </>
  );

  const expandedContent = (
    <>
      {career.teamBadge && (
        <div className={Styles.main_crest_wrap}>
          <img
            src={career.teamBadge}
            className={Styles.main_crest_img}
            alt="Team Badge"
          />
          {flagCode && (
            <div className={Styles.main_flag_wrap} title={career.nation}>
              <LazyFlag
                code={flagCode}
                style={{
                  width: "16px",
                  height: "12px",
                  objectFit: "cover",
                  borderRadius: "2px",
                  display: "block",
                }}
                alt={career.nation}
              />
            </div>
          )}
        </div>
      )}

      <div className={Styles.main_info}>
        <div className={Styles.main_text_col}>
          <h1 className={Styles.club_title}>{career.clubName}</h1>

          {managerName && (
            <p className={Styles.manager_line}>
              <FaUserTie
                size={12}
                className={Styles.icon_small}
                aria-hidden="true"
              />
              <span>
                Técnico:{" "}
                <strong className={Styles.manager_name}>{managerName}</strong>
              </span>
            </p>
          )}
        </div>

        {averageOverall !== undefined && averageOverall > 0 && (
          <RatingBadge
            rating={averageOverall}
            customColor={UseOverallColor(averageOverall)}
            className={Styles.team_overall_badge}
          />
        )}
      </div>
    </>
  );

  return (
    <CollapsibleHeaderShell
      careerId={career.id}
      colorsTeams={career.colorsTeams}
      clubColor={clubColor}
      darkClubColor={darkClubColor}
      contextLabel={contextLabel}
      seasonYearLabel={seasonYearLabel}
      onGoBack={onGoBack}
      compactContent={compactContent}
      expandedContent={expandedContent}
    />
  );
};
