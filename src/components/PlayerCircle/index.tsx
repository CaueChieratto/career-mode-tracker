import { ReactNode } from "react";
import Styles from "./PlayerCircle.module.css";
import { MdPerson } from "react-icons/md";
import { UseOverallColor } from "../../common/hooks/Colors/GetOverallColor";

export type PlayerCircleVariant = "default" | "header" | "headerCompact";

export type PlayerCircleProps = {
  shirtNumber?: number | string | undefined;
  children?: ReactNode;
  isSquad?: boolean;
  overall?: number;
  showOverall?: boolean;
  variant?: PlayerCircleVariant;
};

export const PlayerCircle = ({
  shirtNumber,
  children,
  isSquad,
  overall,
  showOverall,
  variant = "default",
}: PlayerCircleProps) => {
  const circleClass =
    variant === "header"
      ? Styles.player_circle_header
      : variant === "headerCompact"
        ? Styles.player_circle_header_compact
        : isSquad
          ? Styles.player_circle_squad
          : Styles.player_circle;

  const shouldRenderOverall =
    variant === "default" &&
    overall !== undefined &&
    overall > 0 &&
    showOverall !== false;

  if (shouldRenderOverall) {
    const overallColor = UseOverallColor(overall);
    return (
      <div
        className={circleClass}
        style={{
          backgroundColor: overallColor,
          borderColor: overallColor,
        }}
      >
        <span
          className={Styles.shirt_number_center}
          style={{ color: "#ffffff", fontWeight: "bold" }}
        >
          {overall}
        </span>
        {children}
      </div>
    );
  }

  return (
    <div className={circleClass}>
      {shirtNumber ? (
        <span className={Styles.shirt_number_center}>{shirtNumber}</span>
      ) : (
        <MdPerson className={Styles.player_icon} />
      )}

      {children}
    </div>
  );
};

export default PlayerCircle;

