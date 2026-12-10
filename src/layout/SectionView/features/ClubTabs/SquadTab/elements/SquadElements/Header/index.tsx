import { UseOverallColor } from "../../../../../../../../common/hooks/Colors/GetOverallColor";
import Styles from "./Header.module.css";

type HeaderProps = {
  name: string;
  color: string;
  quantity?: number;
  averageOverall?: number;
};

export const Header = ({
  name,
  color,
  quantity,
  averageOverall,
}: HeaderProps) => (
  <header className={Styles.header}>
    <div className={Styles.header_left}>
      <div className={Styles.bar} style={{ backgroundColor: color }}></div>
      <div className={Styles.container_header}>
        <h1 className={Styles.h1} style={{ color: color }}>
          {name} {quantity}
        </h1>
      </div>
    </div>
    {averageOverall !== undefined && averageOverall > 0 && (
      <span
        className={Styles.avg_overall}
        style={{ color: UseOverallColor(averageOverall) }}
      >
        {averageOverall}
      </span>
    )}
  </header>
);
