import { UI_TEXT } from "../../constants/uiText";
import { Row } from "../Row";
import Styles from "./EmptySlotRow.module.css";

type EmptySlotRowProps = {
  slotId: string;
  isActive: boolean;
  onSelect: (slotId: string) => void;
};

export const EmptySlotRow = ({
  slotId,
  isActive,
  onSelect,
}: EmptySlotRowProps) => {
  const handleSelect = () => onSelect(slotId);

  return (
    <Row data-slot-id={slotId}>
      <button
        type="button"
        data-bench-add-button="true"
        className={`${Styles.empty_avatar} ${
          isActive ? Styles.empty_avatar_active : ""
        }`}
        onClick={handleSelect}
      >
        <span className={Styles.plus}>+</span>
      </button>

      <span
        className={Styles.empty_text}
        onClick={handleSelect}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            handleSelect();
          }
        }}
      >
        {UI_TEXT.addPlayer}
      </span>
    </Row>
  );
};
