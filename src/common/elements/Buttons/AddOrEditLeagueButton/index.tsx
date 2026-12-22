import Button from "../../../../components/Button";
import ContainerButton from "../../../../components/ContainerButton";
import { useSeasonTheme } from "../../../hooks/Seasons/UseSeasonTheme";
import Styles from "./AddOrEditLeagueButton.module.css";

export type AddOrEditLeagueButtonProps = {
  isEditing: boolean;
  onClick: () => void;
  addLabel?: string;
  editLabel?: string;
  variant?: "default" | "grouped-footer";
};

export const AddOrEditLeagueButton = ({
  isEditing,
  onClick,
  addLabel = "Adicionar Liga",
  editLabel = "Salvar Alterações",
  variant = "default",
}: AddOrEditLeagueButtonProps) => {
  const { clubColor } = useSeasonTheme();

  if (variant === "grouped-footer") {
    return (
      <button
        type="button"
        onClick={onClick}
        className={Styles.grouped_footer_button}
        style={{ backgroundColor: clubColor, borderColor: clubColor }}
      >
        {isEditing ? editLabel : addLabel}
      </button>
    );
  }

  return (
    <ContainerButton className={Styles.container_button}>
      <Button
        shadow="yes"
        size="big"
        fontSize="large"
        fontWeight="bold"
        type="button"
        onClick={onClick}
        style={{ border: `1px solid ${clubColor}`, color: clubColor }}
      >
        {isEditing ? editLabel : addLabel}
      </Button>
    </ContainerButton>
  );
};

export default AddOrEditLeagueButton;
