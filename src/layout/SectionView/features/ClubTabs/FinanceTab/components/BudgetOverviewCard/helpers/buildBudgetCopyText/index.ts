export interface BudgetCategoryCopyItem {
  category: string;
  amount: number;
}

export interface BuildBudgetCopyTextParams {
  totalRevenue: number;
  totalExpense: number;
  revenueCategories: BudgetCategoryCopyItem[];
  expenseCategories: BudgetCategoryCopyItem[];
}

const truncateToTwoDecimals = (value: number, divisor: number): number => {
  const sign = value < 0 ? -1 : 1;
  const scaled = Math.floor((Math.abs(value) * 100 + 1e-6) / divisor);
  return (sign * scaled) / 100;
};

export const formatFinanceCopyValue = (value: number): string => {
  if (!Number.isFinite(value) || value === 0) {
    return "0";
  }

  const abs = Math.abs(value);

  if (abs >= 1_000_000_000) {
    const billions = truncateToTwoDecimals(value, 1_000_000_000);
    const formatted = billions.toFixed(2).replace(".", ",");
    const unit = Math.abs(billions) === 1 ? "Bilhão" : "Bilhões";
    return `${formatted} ${unit}`;
  }

  if (abs >= 1_000_000) {
    const millions = truncateToTwoDecimals(value, 1_000_000);
    const formatted = millions.toFixed(2).replace(".", ",");
    const unit = Math.abs(millions) === 1 ? "Milhão" : "Milhões";
    return `${formatted} ${unit}`;
  }

  if (abs >= 1_000) {
    const thousands = truncateToTwoDecimals(value, 1_000);
    const formatted = thousands.toFixed(2).replace(".", ",");
    return `${formatted} Mil`;
  }

  return Number.isInteger(value)
    ? String(value)
    : (Math.trunc(value * 100) / 100).toFixed(2).replace(".", ",");
};

export const buildBudgetCopyText = ({
  totalRevenue,
  totalExpense,
  revenueCategories,
  expenseCategories,
}: BuildBudgetCopyTextParams): string => {
  const lines: string[] = [
    "Receitas:",
    `Total - ${formatFinanceCopyValue(totalRevenue)}`,
    ...revenueCategories.map(
      (item) => `${item.category} - ${formatFinanceCopyValue(item.amount)}`,
    ),
    "Despesas:",
    `Total - ${formatFinanceCopyValue(totalExpense)}`,
    ...expenseCategories.map(
      (item) => `${item.category} - ${formatFinanceCopyValue(item.amount)}`,
    ),
  ];

  return lines.join("\n");
};
