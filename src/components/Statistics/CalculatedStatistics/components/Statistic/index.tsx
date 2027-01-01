import { ReactNode } from "react";
import Styles from "./CalculatedStatistics.module.css";
import { UseRatingColor } from "../../../../../common/hooks/Colors/GetOverallColor";

type StatisticProps = {
  label: string;
  icon: ReactNode;
  value: number | undefined;
  isLeague?: boolean;
  isInfo?: boolean;
  getColor?: boolean;
  className?: string;
  deleteIcon?: ReactNode;
  onClick?: () => void;
  isPlayer?: boolean;
};

const Statistic = ({
  label,
  icon,
  value,
  isLeague,
  isInfo,
  getColor,
  className,
  deleteIcon,
  onClick,
  isPlayer,
}: StatisticProps) => {
  const divClass = isInfo ? Styles.icons : `${Styles.icons} ${className ?? ""}`;

  const divStyle = {
    ...(!isInfo && getColor && typeof value === "number"
      ? { backgroundColor: UseRatingColor(value) }
      : {}),
    ...(isPlayer ? { height: "26px", fontSize: "20px" } : {}),
  };

  return (
    <div className={divClass} style={divStyle}>
      {deleteIcon ? (
        <button
          type="button"
          className={Styles.deleteIcon}
          onClick={onClick}
          aria-label={label ? `Excluir ${label}` : "Excluir estatística"}
          style={{ background: "transparent", border: "none", padding: 0 }}
        >
          {deleteIcon}
        </button>
      ) : isInfo ? (
        <>
          <span className={Styles.hidden}>{label}</span>
          {icon}
        </>
      ) : (
        <span
          className={!isLeague ? Styles.stats : Styles.statsLeague}
          style={isPlayer ? { fontSize: "16px" } : {}}
        >
          {typeof value === "number" ? value : 0}
        </span>
      )}
    </div>
  );
};

export default Statistic;
