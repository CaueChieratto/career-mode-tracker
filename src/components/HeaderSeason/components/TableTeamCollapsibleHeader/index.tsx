import { FaListOl } from "react-icons/fa";
import { Career } from "../../../../common/interfaces/Career";
import { QualificationZone } from "../../../../common/interfaces/Table";
import { CollapsibleHeaderShell } from "../CollapsibleHeaderShell";
import Styles from "./TableTeamCollapsibleHeader.module.css";

export type TableTeamHeaderPreview = {
  teamName: string;
  teamBadge?: string;
  position: number;
  points: number;
  zone: QualificationZone;
};

type TableTeamCollapsibleHeaderProps = {
  career: Career;
  preview: TableTeamHeaderPreview;
  titleText?: string;
  clubColor: string;
  darkClubColor: string;
  onGoBack: () => void;
};

const ZONE_COLORS: Record<QualificationZone, string> = {
  first: "#e6b800",
  champions: "#1a9c4b",
  europa: "#004b9b",
  conference: "#008b8b",
  promotion: "#009688",
  promotion_playoff: "#49cb40",
  relegation: "#bd2027",
  none: "#9e9e9e",
};

export const TableTeamCollapsibleHeader = ({
  career,
  preview,
  titleText = "Editar Time na Tabela",
  clubColor,
  darkClubColor,
  onGoBack,
}: TableTeamCollapsibleHeaderProps) => {
  const badgeUrl = preview.teamBadge || career.teamBadge;
  const zoneColor = ZONE_COLORS[preview.zone] ?? ZONE_COLORS.none;
  const rankLabel = preview.position > 0 ? `${preview.position}°` : "-";

  const compactContent = (
    <>
      {badgeUrl && (
        <div className={Styles.mini_badge_wrap}>
          <img
            src={badgeUrl}
            className={Styles.mini_badge_img}
            alt={preview.teamName}
          />
        </div>
      )}

      <div className={Styles.compact_text}>
        <span className={Styles.compact_team_name}>{preview.teamName}</span>
        <span className={Styles.compact_rank}>
          <FaListOl
            size={10}
            className={Styles.icon_small}
            aria-hidden="true"
          />
          <span>Classificação: {rankLabel}</span>
        </span>
      </div>
    </>
  );

  const expandedContent = (
    <>
      {badgeUrl && (
        <div className={Styles.main_badge_wrap}>
          <img
            src={badgeUrl}
            className={Styles.main_badge_img}
            alt={preview.teamName}
          />
        </div>
      )}

      <div className={Styles.main_info}>
        <div className={Styles.main_text_col}>
          <h1 className={Styles.team_title}>{preview.teamName}</h1>

          <p className={Styles.rank_line}>
            <FaListOl
              size={12}
              className={Styles.icon_small}
              aria-hidden="true"
            />
            <span>
              Classificação:{" "}
              <strong className={Styles.rank_value}>{rankLabel}</strong>
            </span>
          </p>
        </div>

        <div
          className={Styles.points_badge}
          style={{ backgroundColor: zoneColor }}
          title="Pontuação"
        >
          {preview.points}
        </div>
      </div>
    </>
  );

  return (
    <CollapsibleHeaderShell
      careerId={career.id}
      colorsTeams={career.colorsTeams}
      clubColor={clubColor}
      darkClubColor={darkClubColor}
      contextLabel={titleText}
      onGoBack={onGoBack}
      compactContent={compactContent}
      expandedContent={expandedContent}
    />
  );
};
