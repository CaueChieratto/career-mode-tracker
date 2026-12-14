import { FinancialEntry } from "../../../../../../../../../common/interfaces/finance";

export interface BudgetCategoryCopyItem {
  category: string;
  amount: number;
}

export interface BuildBudgetCopyTextParams {
  totalRevenue: number;
  totalExpense: number;
  revenueCategories: BudgetCategoryCopyItem[];
  expenseCategories: BudgetCategoryCopyItem[];
  entries?: FinancialEntry[];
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

const formatMovementCopyLine = (entry: FinancialEntry): string => {
  const sign = entry.type === "revenue" ? "+" : "-";
  const value = formatFinanceCopyValue(Math.abs(entry.amount || 0));
  const category = entry.category?.trim() || "Outros";
  const desc = entry.description?.trim();
  const datePart = entry.date?.trim() ? ` (${entry.date.trim()})` : "";
  const detailPart = desc && desc !== category ? ` - ${desc}` : "";
  return `${sign} ${value} | ${category}${detailPart}${datePart}`;
};

export const buildBudgetCopyText = ({
  totalRevenue,
  totalExpense,
  revenueCategories,
  expenseCategories,
  entries,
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

  if (entries && entries.length > 0) {
    const revenues = entries.filter((e) => e.type === "revenue");
    const expenses = entries.filter((e) => e.type === "expense");

    lines.push("", `Movimentações (${entries.length}):`);
    if (revenues.length > 0) {
      lines.push(`Receitas (${revenues.length}):`);
      lines.push(...revenues.map(formatMovementCopyLine));
    }
    if (expenses.length > 0) {
      lines.push(`Despesas (${expenses.length}):`);
      lines.push(...expenses.map(formatMovementCopyLine));
    }
  }

  return lines.join("\n");
};
