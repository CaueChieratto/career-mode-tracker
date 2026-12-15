import { useMemo } from "react";
import { Career } from "../../../../common/interfaces/Career";
import { ClubData } from "../../../../common/interfaces/club/clubData";
import { Match } from "../../../../common/interfaces/Match";
import { OverflowText } from "../../../OverflowText";
import { formatMatchHeaderDate } from "../../helpers/formatMatchDate";
import { getLeagueLogo } from "../../helpers/getLeagueLogo";
import { CollapsibleHeaderShell } from "../CollapsibleHeaderShell";
import Styles from "./MatchCollapsibleHeader.module.css";

type MatchCollapsibleHeaderProps = {
  career: Career;
  match: Match;
  seasonData?: ClubData;
  titleText?: string;
  clubColor: string;
  darkClubColor: string;
  onGoBack: () => void;
};

export const MatchCollapsibleHeader = ({
  career,
  match,
  seasonData,
  titleText,
  clubColor,
  darkClubColor,
  onGoBack,
}: MatchCollapsibleHeaderProps) => {
  const leagueLogo = getLeagueLogo(career.clubData, match.league);
  const formattedDate = formatMatchHeaderDate(match.date);

  const isSubscreenTitle =
    Boolean(titleText) &&
    titleText !== `${match.homeTeam} x ${match.awayTeam}` &&
    titleText !== `${match.homeTeam} vs ${match.awayTeam}`;

  const contextLabel = isSubscreenTitle
    ? (titleText as string)
    : match.league || "Partida";

  const { homeBadge, awayBadge } = useMemo(() => {
    const teams =
      seasonData?.teams ??
      (career.clubData ?? []).flatMap((clubSeason) => clubSeason.teams ?? []);
    const isUserHome = match.homeTeam === career.clubName;
    const homeTeamData = teams.find((t) => t.name === match.homeTeam);
    const awayTeamData = teams.find((t) => t.name === match.awayTeam);

    return {
      homeBadge: isUserHome ? career.teamBadge : homeTeamData?.badge || "",
      awayBadge: !isUserHome ? career.teamBadge : awayTeamData?.badge || "",
    };
  }, [career.clubData, career.clubName, career.teamBadge, match.awayTeam, match.homeTeam, seasonData?.teams]);

  const hasScore =
    match.status === "FINISHED" ||
    (match.homeScore !== undefined && match.awayScore !== undefined);

  const hasPenalties =
    match.homePenScore !== undefined && match.awayPenScore !== undefined;

  const resultLabel = hasScore
    ? hasPenalties
      ? `${match.homeScore ?? 0} (${match.homePenScore}) - (${match.awayPenScore}) ${match.awayScore ?? 0}`
      : `${match.homeScore ?? 0} - ${match.awayScore ?? 0}`
    : "Agendado";

  const compactContent = (
    <>
      {leagueLogo && (
        <div className={Styles.mini_league_card}>
          <img
            src={leagueLogo}
            className={Styles.mini_league_img}
            alt={match.league || "League Logo"}
          />
        </div>
      )}

      <div className={Styles.compact_info}>
        <div className={Styles.compact_teams_row}>
          <div className={Styles.compact_team_side}>
            {homeBadge && (
              <img
                src={homeBadge}
                className={Styles.compact_team_badge}
                alt={match.homeTeam}
              />
            )}
            <div className={Styles.compact_team_name}>
              <OverflowText
                text={match.homeTeam}
                disableDynamicMinWidth={true}
              />
            </div>
          </div>

          <span className={Styles.compact_vs_anchor}>
            <span className={Styles.compact_vs_label}>vs</span>
            <span className={Styles.compact_result}>{resultLabel}</span>
          </span>

          <div className={Styles.compact_team_side}>
            <div className={Styles.compact_team_name}>
              <OverflowText
                text={match.awayTeam}
                disableDynamicMinWidth={true}
              />
            </div>
            {awayBadge && (
              <img
                src={awayBadge}
                className={Styles.compact_team_badge}
                alt={match.awayTeam}
              />
            )}
          </div>
        </div>
      </div>
    </>
  );

  const expandedContent = (
    <>
      {leagueLogo && (
        <div className={Styles.main_league_card}>
          <img
            src={leagueLogo}
            className={Styles.main_league_img}
            alt={match.league || "League Logo"}
          />
        </div>
      )}

      <div className={Styles.main_info}>
        <div className={Styles.teams_stack}>
          <div className={Styles.team_row}>
            {homeBadge && (
              <img
                src={homeBadge}
                className={Styles.team_badge}
                alt={match.homeTeam}
              />
            )}
            <span className={Styles.team_name}>{match.homeTeam}</span>
          </div>

          <div className={Styles.team_row}>
            {awayBadge && (
              <img
                src={awayBadge}
                className={Styles.team_badge}
                alt={match.awayTeam}
              />
            )}
            <span className={Styles.team_name_away}>{match.awayTeam}</span>
          </div>
        </div>

        {hasScore ? (
          <div className={Styles.score_box}>
            <span>
              {match.homeScore ?? 0}
              {hasPenalties ? ` (${match.homePenScore})` : ""}
            </span>
            <span className={Styles.score_divider} aria-hidden="true" />
            <span>
              {match.awayScore ?? 0}
              {hasPenalties ? ` (${match.awayPenScore})` : ""}
            </span>
          </div>
        ) : (
          <div className={Styles.scheduled_pill}>Agendado</div>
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
      seasonYearLabel={formattedDate || undefined}
      onGoBack={onGoBack}
      compactContent={compactContent}
      expandedContent={expandedContent}
    />
  );
};
