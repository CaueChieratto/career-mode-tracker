import { Career } from "../../../../common/interfaces/Career";
import { Players } from "../../../../common/interfaces/playersInfo/players";
import LazyFlag from "../../../LazyFlag";
import { PlayerCircle } from "../../../PlayerCircle";
import { formatSeasonHeaderYear } from "../../helpers/formatSeasonYear";
import { resolveHeaderFlagCode } from "../../helpers/resolveHeaderFlagCode";
import { CollapsibleHeaderShell } from "../CollapsibleHeaderShell";
import Styles from "./PlayerCollapsibleHeader.module.css";

type PlayerCollapsibleHeaderProps = {
  career: Career;
  player?: Players;
  season?: number;
  titleText?: string;
  clubColor: string;
  darkClubColor: string;
  partnerClub?: {
    name?: string;
    badge?: string;
    isExit?: boolean;
  };
  onGoBack: () => void;
};

export const PlayerCollapsibleHeader = ({
  career,
  player,
  season,
  titleText,
  clubColor,
  darkClubColor,
  partnerClub,
  onGoBack,
}: PlayerCollapsibleHeaderProps) => {
  const flagCode = resolveHeaderFlagCode(player?.nation);

  const isSubscreen =
    season === undefined &&
    Boolean(titleText) &&
    !titleText?.includes("Temporada") &&
    !titleText?.includes("Clubes");

  const seasonYearLabel = isSubscreen
    ? undefined
    : formatSeasonHeaderYear(
        career.createdAt,
        career.nation,
        season,
        career.clubData,
      );

  const seasonsCountMatch = titleText?.match(/^(\d+\s+Temporadas?)/i);

  const contextLabel = isSubscreen
    ? titleText === player?.name
      ? "Editar Transferência"
      : (titleText as string)
    : season
      ? `Temporada ${season}`
      : seasonsCountMatch
        ? seasonsCountMatch[1]
        : "Geral";

  const shirtNumber = player?.shirtNumber;
  const showPartnerInSubtitle =
    Boolean(partnerClub && !partnerClub.isExit && partnerClub.name);
  const subtitleClubName = showPartnerInSubtitle
    ? (partnerClub?.name ?? "")
    : career.clubName || "";
  const subtitleClubBadge = showPartnerInSubtitle
    ? partnerClub?.badge
    : career.teamBadge;
  const showPartnerInRightSlot =
    Boolean(partnerClub?.isExit && (partnerClub.badge || partnerClub.name));

  const compactContent = (
    <>
      <PlayerCircle shirtNumber={shirtNumber} variant="headerCompact">
        {flagCode && (
          <div className={Styles.mini_flag_wrap} title={player?.nation}>
            <LazyFlag
              code={flagCode}
              style={{
                width: "14px",
                height: "10px",
                objectFit: "cover",
                borderRadius: "2px",
                display: "block",
              }}
              alt={player?.nation}
            />
          </div>
        )}
      </PlayerCircle>

      <div className={Styles.compact_text}>
        <span className={Styles.compact_player_name}>{player?.name}</span>
        {subtitleClubName && (
          <span className={Styles.compact_club}>
            {subtitleClubBadge && (
              <img
                src={subtitleClubBadge}
                className={Styles.mini_club_badge}
                alt={subtitleClubName}
              />
            )}
            <span>{subtitleClubName}</span>
          </span>
        )}
      </div>
    </>
  );

  const expandedContent = (
    <>
      <PlayerCircle shirtNumber={shirtNumber} variant="header">
        {flagCode && (
          <div className={Styles.main_flag_wrap} title={player?.nation}>
            <LazyFlag
              code={flagCode}
              style={{
                width: "16px",
                height: "12px",
                objectFit: "cover",
                borderRadius: "2px",
                display: "block",
              }}
              alt={player?.nation}
            />
          </div>
        )}
      </PlayerCircle>

      <div className={Styles.main_info}>
        <div className={Styles.main_text_col}>
          <h1 className={Styles.player_title}>{player?.name}</h1>

          {subtitleClubName && (
            <p className={Styles.club_line}>
              {subtitleClubBadge && (
                <img
                  src={subtitleClubBadge}
                  className={Styles.main_club_badge}
                  alt={subtitleClubName}
                />
              )}
              <span>{subtitleClubName}</span>
            </p>
          )}
        </div>

        {showPartnerInRightSlot ? (
          <div
            className={Styles.partner_club_badge_box}
            title={partnerClub?.name || "Clube parceiro"}
          >
            {partnerClub?.badge ? (
              <img
                src={partnerClub.badge}
                className={Styles.partner_club_badge_img}
                alt={partnerClub.name || "Clube parceiro"}
              />
            ) : (
              <span className={Styles.partner_club_initials}>
                {(partnerClub?.name || "").slice(0, 3)}
              </span>
            )}
          </div>
        ) : (
          player?.position && (
            <div className={Styles.position_badge}>{player.position}</div>
          )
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
