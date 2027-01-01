import { useState } from "react";
import Button from "../../../components/Button";
import ContainerButton from "../../../components/ContainerButton";
import Form from "../../../components/Form";
import MaskedNumberInput from "../../../components/MaskedNumberInput";
import Label from "../../../components/Label";
import FormSectionStyles from "../../../components/FormSection/FormSection.module.css";
import { BsCalendar2Event } from "react-icons/bs";
import Styles from "../DeleteConfirmModal/DeleteConfirmModal.module.css";
import { toast } from "../../../common/services/ToastService";
import { validateShortDate } from "../../../common/validators";

type ReturnLoanConfirmModalProps = {
  closeModal: () => void;
  onConfirm: (returnDate: string) => void | Promise<void>;
  isAcademy?: boolean;
};

const ReturnLoanConfirmModal = ({
  closeModal,
  onConfirm,
}: ReturnLoanConfirmModalProps) => {
  const [returnDate, setReturnDate] = useState("");
  const [isLoading, setIsLoading] = useState(false);

  const handleReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    const dateRes = validateShortDate(returnDate, {
      required: true,
      label: "Data de Retorno",
    });
    if (!dateRes.valid) {
      toast.warning(dateRes.error!);
      return;
    }
    if (isLoading) return;
    setIsLoading(true);
    try {
      await onConfirm(returnDate);
      toast.success("Jogador retornado do empréstimo com sucesso!");
      closeModal();
    } catch (error) {
      console.error("Erro ao retornar o jogador do empréstimo:", error);
      toast.error("Erro ao retornar o jogador do empréstimo.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <Form
      onSubmit={handleReturn}
      className={Styles.container}
      style={{ flexDirection: "column" }}
    >
      <div style={{ marginBottom: "20px", width: "100%" }}>
        <div className={FormSectionStyles.grouped_card}>
          <div className={FormSectionStyles.grouped_row}>
            <Label
              htmlFor="returnDate"
              className={`${FormSectionStyles.grouped_cell} ${FormSectionStyles.grouped_col_12}`}
            >
              <span className={FormSectionStyles.grouped_label}>
                <BsCalendar2Event size={13} />
                <span>Data de Retorno</span>
              </span>
              <MaskedNumberInput
                id="returnDate"
                name="returnDate"
                mode="date-short"
                maxDigits={4}
                maxLength={5}
                placeholder="Ex: 11/07"
                value={returnDate}
                onChange={(e) => setReturnDate(e.target.value)}
              />
            </Label>
          </div>
        </div>
      </div>
      <ContainerButton>
        <Button
          width="normal"
          size="big"
          fontWeight="bold"
          radius="square"
          typeButton="primaryDelete"
          type="button"
          onClick={closeModal}
        >
          Cancelar
        </Button>
        <Button
          width="normal"
          size="big"
          fontWeight="bold"
          radius="square"
          typeButton="secondaryDelete"
          type="submit"
          disabled={isLoading}
          style={{ backgroundColor: "#4CAF50", color: "#FFF" }}
        >
          {isLoading ? "Confirmando..." : "Confirmar"}
        </Button>
      </ContainerButton>
    </Form>
  );
};

export default ReturnLoanConfirmModal;
