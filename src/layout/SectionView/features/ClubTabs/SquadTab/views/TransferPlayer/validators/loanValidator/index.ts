import { FormValues, BooleanValues } from "../../types";
import { parseValue } from "../../../../../../../../../common/utils/FormatValue";
import { LoanTerms } from "../../../../../../../../../common/interfaces/playersInfo/transferTerms";
import { parseLoanDuration } from "../../../../../../../../../common/utils/parseLoanDuration";
import {
  validateEntityName,
  validatePercentage,
  validateShortDate,
} from "../../../../../../../../../common/validators";

export const validateLoan = (
  formValues: FormValues,
  booleanValues: Partial<BooleanValues> = {},
) => {
  const dateLoan = formValues.dateExit || "";

  if (booleanValues.isReturnLoan) {
    if (!dateLoan) {
      return {
        isValid: false,
        error: "Por favor, preencha a data de retorno.",
      };
    }
    return { isValid: true, data: { isReturning: true, dateLoan } };
  }

  if (dateLoan) {
    const dateLoanRes = validateShortDate(dateLoan, {
      required: false,
      label: "Data",
    });
    if (!dateLoanRes.valid) {
      return { isValid: false, error: dateLoanRes.error };
    }
  }

  const toClub = (formValues.toClub || "").trim();
  const loanDuration = (formValues.loanDuration || "").trim();
  const wagePercentage = (formValues.wagePercentage || "").trim();
  const hasBuyOption = Boolean(booleanValues.hasBuyOption);
  const buyOption = hasBuyOption ? (formValues.buyOption || "").trim() : "";
  const sellOnRaw = hasBuyOption
    ? (formValues.sellOnPercentage || "").trim()
    : "";

  if (!toClub || !loanDuration || !wagePercentage) {
    return {
      isValid: false,
      error: "Por favor, preencha os campos obrigatórios de empréstimo.",
    };
  }

  const toClubRes = validateEntityName(toClub, "Clube de destino", {
    required: true,
  });
  if (!toClubRes.valid) {
    return { isValid: false, error: toClubRes.error };
  }

  const wageRes = validatePercentage(
    wagePercentage,
    "% de salário pago pelo clube",
    { required: true },
  );
  if (!wageRes.valid) {
    return { isValid: false, error: wageRes.error };
  }

  let loanTerms: LoanTerms | undefined;

  if (hasBuyOption) {
    if (!buyOption) {
      return {
        isValid: false,
        error:
          "Por favor, preencha a taxa de transferência da opção de compra.",
      };
    }

    if (parseValue(buyOption) <= 0) {
      return {
        isValid: false,
        error:
          "Por favor, informe um valor válido para a taxa de transferência da opção de compra.",
      };
    }

    let parsedSellOn: number | undefined;
    if (sellOnRaw !== "") {
      parsedSellOn = Number(sellOnRaw.replace("%", "").trim());
      if (isNaN(parsedSellOn) || parsedSellOn <= 0 || parsedSellOn > 100) {
        return {
          isValid: false,
          error:
            "A cláusula de futura venda deve ser uma porcentagem válida entre 1 e 100.",
        };
      }
    }

    const wageNum = Number(wagePercentage) || 0;
    const durationNum =
      parseLoanDuration(loanDuration) ?? (Number(loanDuration) || 1);

    loanTerms = {
      durationYears: durationNum,
      ourWagePercentage: Math.max(0, 100 - wageNum),
      theirWagePercentage: Math.min(100, Math.max(0, wageNum)),
      hasBuyOption: true,
      buyOptionFee: parseValue(buyOption),
      ...(parsedSellOn !== undefined ? { sellOnPercentage: parsedSellOn } : {}),
      partnerClub: toClub,
    };
  }

  return {
    isValid: true,
    data: {
      isReturning: false,
      dateLoan,
      toClub,
      loanDuration,
      wagePercentage,
      buyOption,
      loanTerms,
    },
  };
};
