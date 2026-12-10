import classNames from "classnames";
import { FiChevronRight, FiTrash2 } from "react-icons/fi";
import { GoTrophy } from "react-icons/go";
import Styles from "./SeasonCard.module.css";
import { ClubData } from "../../../../../../common/interfaces/club/clubData";
import Load from "../../../../../../components/Load";
import Card from "../../../../../../ui/Card";

type SeasonCardProps = {
  season?: ClubData;
  title?: string;
  subtitle?: string;
  titleClassName?: string;
  isGeneral?: boolean;
  clubColor?: string;
  isLoading?: boolean;
  onClick: () => void;
  onDelete?: () => void | Promise<void>;
};

const SeasonCard = ({
  season,
  title,
  subtitle,
  titleClassName,
  isGeneral = false,
  clubColor = "#0a389e",
  isLoading = false,
  onClick,
  onDelete,
}: SeasonCardProps) => {
  const handleDeleteClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (onDelete) {
      void onDelete();
    }
  };

  const displayTitle = title ?? `Temporada ${season?.seasonNumber ?? ""}`;
  const resolvedSubtitle =
    subtitle ?? (isGeneral ? "Todos os dados da carreira" : "Toque para abrir");

  return (
    <Card
      className={classNames(Styles.card, isGeneral && Styles.generalCard)}
      onClick={!isLoading ? onClick : undefined}
    >
      {isLoading ? (
        <span className={Styles.loadingWrapper}>
          <Load />
        </span>
      ) : (
        <>
          {onDelete && (
            <div
              role="button"
              tabIndex={0}
              aria-label={`Excluir ${displayTitle}`}
              className={Styles.deleteBtn}
              onClick={handleDeleteClick}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  handleDeleteClick(e as unknown as React.MouseEvent);
                }
              }}
            >
              <FiTrash2 size={15} />
            </div>
          )}

          <span
            className={Styles.squareBadge}
            style={{
              backgroundColor: isGeneral
                ? `color-mix(in srgb, ${clubColor} 75%, transparent)`
                : clubColor,
            }}
          >
            {isGeneral ? <GoTrophy size={15} /> : season?.seasonNumber ?? ""}
          </span>

          <h1
            className={classNames(
              Styles.title,
              !resolvedSubtitle && Styles.titleOnly,
              titleClassName,
            )}
          >
            {displayTitle}
          </h1>

          {resolvedSubtitle && (
            <span
              className={classNames(
                Styles.subtitle,
                isGeneral && Styles.generalSubtitle,
              )}
            >
              {resolvedSubtitle}
            </span>
          )}

          {!onDelete && (
            <span
              className={classNames(
                Styles.chevron,
                isGeneral && Styles.generalChevron,
              )}
            >
              <FiChevronRight size={18} />
            </span>
          )}
        </>
      )}
    </Card>
  );
};

export default SeasonCard;
