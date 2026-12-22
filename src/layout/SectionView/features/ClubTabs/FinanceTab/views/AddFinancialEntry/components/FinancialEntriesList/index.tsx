import React, { useMemo } from "react";
import { FinancialEntry } from "../../../../../../../../../common/interfaces/finance";
import { FinancialEntryCard } from "../FinancialEntryCard";
import CustomSelect from "../../../../../../../../../components/CustomSelect";
import Styles from "./FinancialEntriesList.module.css";

export interface FinancialEntriesListProps {
  entries: FinancialEntry[];
  currency: string;
  currentType?: "revenue" | "expense";
  editingEntryId?: string | null;
  highlightedCategory?: string | null;
  searchCategory?: string;
  onSearchCategoryChange?: (value: string) => void;
  onEdit: (entry: FinancialEntry) => void;
  onDelete: (entryId: string) => void;
  onRedirect: (entry: FinancialEntry) => void;
}

export const FinancialEntriesList: React.FC<FinancialEntriesListProps> = ({
  entries,
  currency,
  currentType,
  editingEntryId,
  highlightedCategory,
  searchCategory = "",
  onSearchCategoryChange,
  onEdit,
  onDelete,
  onRedirect,
}) => {
  const typeEntries = useMemo(() => {
    let list = entries;
    if (editingEntryId) {
      list = list.filter((e) => e.id !== editingEntryId);
    }
    if (currentType) {
      list = list.filter((e) => e.type === currentType);
    }
    return list;
  }, [entries, currentType, editingEntryId]);

  const searchOptions = useMemo(() => {
    const seen = new Set<string>();
    const opts: string[] = ["Todas as categorias"];
    typeEntries.forEach((e) => {
      const cat = e.category?.trim();
      if (cat && !seen.has(cat.toLowerCase())) {
        seen.add(cat.toLowerCase());
        opts.push(cat);
      }
    });
    return opts;
  }, [typeEntries]);

  const filteredEntries = useMemo(() => {
    const query = searchCategory.trim().toLowerCase();
    if (!query) return typeEntries;
    return typeEntries.filter((e) =>
      e.category?.toLowerCase().includes(query),
    );
  }, [typeEntries, searchCategory]);

  const isRevenue = currentType === "revenue";
  const isExpense = currentType === "expense";

  const title = isRevenue
    ? "Receitas da Temporada"
    : isExpense
      ? "Despesas da Temporada"
      : "Lançamentos da Temporada";

  const countLabel = isRevenue
    ? filteredEntries.length === 1
      ? "receita"
      : "receitas"
    : isExpense
      ? filteredEntries.length === 1
        ? "despesa"
        : "despesas"
      : filteredEntries.length === 1
        ? "lançamento"
        : "lançamentos";

  const emptyMessage = isRevenue
    ? "Nenhuma receita registrada nesta temporada."
    : isExpense
      ? "Nenhuma despesa registrada nesta temporada."
      : "Nenhum lançamento registrado nesta temporada.";

  return (
    <section
      className={Styles.section}
      data-testid="financial-entries-list"
      aria-labelledby="financial-entries-title"
    >
      <div className={Styles.header}>
        <h3 id="financial-entries-title" className={Styles.title}>
          {title}
        </h3>
        <span className={Styles.badgeCount}>
          {filteredEntries.length} {countLabel}
        </span>
      </div>

      <div className={Styles.groupedContainer}>
        {onSearchCategoryChange && (
          <div className={Styles.searchRow}>
            <label className={Styles.searchLabel}>Busca Rápida na Lista</label>
            <CustomSelect
              name="searchFinancialCategory"
              options={searchOptions}
              value={searchCategory}
              placeholder="Todas as categorias"
              className={Styles.searchSelectTrigger}
              onChange={(e) =>
                onSearchCategoryChange(
                  e.target.value === "Todas as categorias" ? "" : e.target.value,
                )
              }
            />
          </div>
        )}

        {filteredEntries.length === 0 ? (
          <div className={Styles.emptyState}>
            <p>{emptyMessage}</p>
          </div>
        ) : (
          <div className={Styles.list}>
            {filteredEntries.map((entry) => {
              const isHighlighted = Boolean(
                highlightedCategory &&
                  entry.category?.trim().toLowerCase() ===
                    highlightedCategory.trim().toLowerCase(),
              );
              return (
                <FinancialEntryCard
                  key={entry.id}
                  entry={entry}
                  currency={currency}
                  isHighlighted={isHighlighted}
                  grouped
                  onEdit={onEdit}
                  onDelete={onDelete}
                  onRedirect={onRedirect}
                />
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
};

export default FinancialEntriesList;
