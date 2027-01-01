import Styles from "./GroupHeader.module.css";
import { FaTrophy, FaPencilAlt } from "react-icons/fa";
import { Career } from "../../../../../../common/interfaces/Career";
import { CrestStack } from "../CrestStack";

type GroupHeaderProps = {
  managerName: string;
  careers: Career[];
  careersCount: number;
  startYear: number;
  endYear: number;
  totalTrophies: number;
  onOpenEdit: () => void;
  onOpenTrophies: () => void;
  onNavigate: () => void;
};

export const GroupHeader = ({
  managerName,
  careers,
  careersCount,
  startYear,
  endYear,
  totalTrophies,
  onOpenEdit,
  onOpenTrophies,
  onNavigate,
}: GroupHeaderProps) => {
  return (
    <header className={Styles.header}>
      <div
        className={Styles.managerInfo}
        onClick={onNavigate}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onNavigate();
          }
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
          <CrestStack careers={careers} />
          <h2 className={Styles.managerName}>{managerName}</h2>
        </div>
        <span className={Styles.metaInfo}>
          {careersCount} Carreiras • {startYear} - {endYear}
        </span>
      </div>
      <div className={Styles.headerActions}>
        <div
          className={Styles.totalTitles}
          onClick={onOpenTrophies}
          role="button"
          tabIndex={0}
          aria-label="Ver troféus do save"
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onOpenTrophies();
            }
          }}
        >
          <FaTrophy size={13} />
          <span>{totalTrophies}</span>
        </div>
        <button
          type="button"
          className={Styles.editBtn}
          aria-label="Editar save"
          onClick={onOpenEdit}
        >
          <FaPencilAlt size={14} />
        </button>
      </div>
    </header>
  );
};
