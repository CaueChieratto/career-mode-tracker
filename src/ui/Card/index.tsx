import { Dispatch, ReactNode, SetStateAction } from "react";
import Styles from "./Card.module.css";
import ContainerIcon from "../../components/ContainerIcon";
import { FaRegEdit } from "react-icons/fa";
import { ModalType } from "../../common/types/enums/ModalType";
import { Career } from "../../common/interfaces/Career";

type CardProps = {
  children: ReactNode;
  selectedCareer?: Career;
  setSelectedCareer?: Dispatch<SetStateAction<Career>>;
  onOpenModal?: (type: ModalType, selectedCareer: Career) => void;
  className?: string;
  onClick?: () => void;
  id?: string;
};

const Card = ({
  children,
  selectedCareer,
  setSelectedCareer,
  onOpenModal,
  className,
  onClick,
  id,
}: CardProps) => {
  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!onClick) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onClick();
    }
  };

  return (
    <div
      id={id}
      className={className ?? Styles.card}
      onClick={onClick}
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={onClick ? handleKeyDown : undefined}
    >
      {!className ? (
        <ContainerIcon
          className={Styles.icon_container}
          onClick={() => {
            if (selectedCareer && setSelectedCareer && onOpenModal) {
              setSelectedCareer(selectedCareer);
              onOpenModal(ModalType.EDIT_CLUB, selectedCareer);
            }
          }}
        >
          <div className={Styles.icon}>
            <FaRegEdit size={20} />
          </div>
        </ContainerIcon>
      ) : null}
      {children}
    </div>
  );
};

export default Card;
