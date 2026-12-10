import { UseOverallColor } from "../../../../../../../../../../common/hooks/Colors/GetOverallColor";
import { ColorAssessment } from "../../../../../../../../../../common/types/enums/ColorAssessment";
import Styles from "./PlayerRatings.module.css";

type PlayerRatingsProps = {
  overall?: number;
  potential?: number;
};

const getOvrTextColor = (color: ColorAssessment): string => {
  if (
    color === ColorAssessment.Average ||
    color === ColorAssessment.Legendary
  ) {
    return "#0b0f14";
  }
  return "#ffffff";
};

const hexToDilutedRgba = (hex: string, alpha = 0.16): string => {
  const clean = hex.replace("#", "").slice(0, 6);
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
};

export const PlayerRatings = ({ overall, potential }: PlayerRatingsProps) => {
  const hasOverall = overall !== undefined && overall > 0;
  const hasPotential = potential !== undefined && potential > 0;

  if (!hasOverall && !hasPotential) {
    return null;
  }

  const ovrColor = hasOverall ? UseOverallColor(overall) : undefined;
  const potColor = hasPotential ? UseOverallColor(potential) : undefined;

  return (
    <div className={Styles.ratings_group}>
      {hasOverall && ovrColor && (
        <div className={Styles.rating_item}>
          <span className={Styles.rating_label}>OVR</span>
          <span
            className={Styles.ovr_badge}
            style={{
              backgroundColor: ovrColor,
              color: getOvrTextColor(ovrColor),
            }}
          >
            {overall}
          </span>
        </div>
      )}

      {hasPotential && potColor && (
        <div className={Styles.rating_item}>
          <span className={Styles.rating_label}>POT</span>
          <span
            className={Styles.pot_badge}
            style={{
              color: potColor,
              borderColor: potColor,
              backgroundColor: hexToDilutedRgba(potColor, 0.05),
            }}
          >
            {potential}
          </span>
        </div>
      )}
    </div>
  );
};
