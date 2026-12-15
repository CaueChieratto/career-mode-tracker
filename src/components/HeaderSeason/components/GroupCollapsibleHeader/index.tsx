import { FaTrophy } from "react-icons/fa";
import { Career } from "../../../../common/interfaces/Career";
import { formatSeasonHeaderYear } from "../../helpers/formatSeasonYear";
import { CollapsibleHeaderShell } from "../CollapsibleHeaderShell";
import Styles from "./GroupCollapsibleHeader.module.css";

export type GroupHeaderClubItem = {
  id: string;
  name: string;
  badge?: string;
};

export type GroupHeaderData = {
  managerName: string;
  clubs: GroupHeaderClubItem[];
  totalSeasons: number;
  trophiesCount: number;
  winRatePercentage: number | null;
};

type GroupCollapsibleHeaderProps = {
  career: Career;
  groupData: GroupHeaderData;
  clubColor: string;
  darkClubColor: string;
  onGoBack: () => void;
};

const getWinRateBadgeColor = (percentage: number): string => {
  if (percentage >= 65) return "#16a34a";
  if (percentage >= 50) return "#ca8a04";
  if (percentage >= 35) return "#ea580c";
  return "#dc2626";
};

export const GroupCollapsibleHeader = ({
  career,
  groupData,
  clubColor,
  darkClubColor,
  onGoBack,
}: GroupCollapsibleHeaderProps) => {
  const seasonsLabel =
    groupData.totalSeasons === 1
      ? "1 Temporada"
      : `${groupData.totalSeasons} Temporadas`;

  const seasonYearLabel = formatSeasonHeaderYear(
    career.createdAt,
    career.nation,
    undefined,
    career.clubData,
  );

  const clubsWithBadges = groupData.clubs.filter((c) => Boolean(c.badge));
  const visibleClubs = clubsWithBadges.slice(-3);
  const extraCount = clubsWithBadges.length - visibleClubs.length;

  const clubsLabel =
    groupData.clubs.length === 1
      ? "1 Clube"
      : `${groupData.clubs.length} Clubes`;
  const trophiesLabel =
    groupData.trophiesCount === 1
      ? "1 Título"
      : `${groupData.trophiesCount} Títulos`;

  const renderCrestsStack = (size: "sm" | "md") => {
    const stackClass =
      size === "sm" ? Styles.crests_stack_sm : Styles.crests_stack_md;
    const itemClass =
      size === "sm" ? Styles.crest_item_sm : Styles.crest_item_md;
    const extraClass =
      size === "sm" ? Styles.crest_extra_sm : Styles.crest_extra_md;
    const overlapClass =
      size === "sm" ? Styles.crest_overlap_sm : Styles.crest_overlap_md;

    return (
      <div className={stackClass}>
        {extraCount > 0 && (
          <div className={extraClass} style={{ zIndex: 0 }}>
            +{extraCount}
          </div>
        )}
        {visibleClubs.map((club, index) => (
          <div
            key={club.id}
            className={`${itemClass} ${index > 0 || extraCount > 0 ? overlapClass : ""}`.trim()}
            style={{ zIndex: index + 1 }}
            title={club.name}
          >
            <img
              src={club.badge}
              className={Styles.crest_img}
              alt={club.name}
            />
          </div>
        ))}
      </div>
    );
  };

  const compactContent = (
    <>
      {visibleClubs.length > 0 && renderCrestsStack("sm")}

      <div className={Styles.compact_text}>
        <span className={Styles.compact_manager_name}>
          {groupData.managerName}
        </span>
        <span className={Styles.compact_stats}>
          <span className={Styles.trophy_wrap}>
            <FaTrophy size={10} className={Styles.trophy_icon} aria-hidden="true" />
            <span>{groupData.trophiesCount}</span>
          </span>
          {groupData.winRatePercentage !== null && (
            <>
              <span className={Styles.summary_dot}>•</span>
              <span>{groupData.winRatePercentage}% aprov.</span>
            </>
          )}
        </span>
      </div>
    </>
  );

  const expandedContent = (
    <>
      {visibleClubs.length > 0 && renderCrestsStack("md")}

      <div className={Styles.main_info}>
        <div className={Styles.main_text_col}>
          <h1 className={Styles.manager_title}>{groupData.managerName}</h1>
          <p className={Styles.summary_line}>
            <span>{clubsLabel}</span>
            <span className={Styles.summary_dot}>•</span>
            <span className={Styles.trophy_wrap}>
              <FaTrophy
                size={12}
                className={Styles.trophy_icon}
                aria-hidden="true"
              />
              <span>{trophiesLabel}</span>
            </span>
          </p>
        </div>

        {groupData.winRatePercentage !== null && (
          <div
            className={Styles.winrate_badge}
            style={{
              backgroundColor: getWinRateBadgeColor(
                groupData.winRatePercentage,
              ),
            }}
            title="Aproveitamento no grupo"
          >
            {groupData.winRatePercentage}%
          </div>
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
      contextLabel={seasonsLabel}
      seasonYearLabel={seasonYearLabel}
      onGoBack={onGoBack}
      compactContent={compactContent}
      expandedContent={expandedContent}
    />
  );
};
