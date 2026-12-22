import React from "react";
import HeaderSeason from "../../../../../../../../../components/HeaderSeason";
import Navbar from "../../../../../../../../../ui/Navbar";
import Form from "../../../../../../../../../components/Form";
import FormSection from "../../../../../../../../../components/FormSection";
import Load from "../../../../../../../../../components/Load";
import { FinancialEntriesList } from "../../components/FinancialEntriesList";
import { useAddFinancialEntryContext } from "../../contexts/context";
import Styles from "../../AddFinancialEntry.module.css";

export const AddFinancialEntryScreen: React.FC = () => {
  const {
    career,
    onClose,
    errorMessage,
    formSections,
    formValues,
    activePlaceholderValues,
    searchCategory,
    setSearchCategory,
    handleInputChange,
    handleSave,
    isSaving,
    formRef,
    isEditing,
    editingEntry,
    handleCancelEdit,
    type,
    entries,
    currency,
    loadEntryForEdit,
    handleDeleteEntry,
    handleRedirectToSource,
    highlightedCategory,
    handleSelectCategoryOption,
  } = useAddFinancialEntryContext();

  return (
    <>
      <HeaderSeason
        careerId={career.id}
        career={career}
        collapsible={true}
        titleText={
          isEditing
            ? "Editar Lançamento Financeiro"
            : "Novo Lançamento Financeiro"
        }
        backSeasons={() => onClose()}
      />

      <Navbar
        save={handleSave}
        options={["", isEditing ? "Salvar Alterações" : "Salvar", ""]}
        activeOption={1}
        onOptionClick={() => {}}
        stickyTop={56}
      />

      <div className={Styles.container}>
        <Form className={Styles.form} ref={formRef}>
          {errorMessage && (
            <div className={Styles.errorMessage} role="alert">
              {errorMessage}
            </div>
          )}

          {formSections.map((section, index) => (
            <FormSection
              key={index}
              variant="grouped"
              title={section.title}
              rows={section.fields}
              formValues={formValues}
              activePlaceholderValues={activePlaceholderValues}
              onInputChange={handleInputChange}
              onSelectOption={handleSelectCategoryOption}
              isEditing={isEditing}
              onActionClick={(action) => {
                if (action === "cancel_edit") {
                  handleCancelEdit();
                }
              }}
            />
          ))}
        </Form>

        <FinancialEntriesList
          entries={entries}
          currency={currency}
          currentType={type}
          editingEntryId={editingEntry?.id}
          highlightedCategory={highlightedCategory}
          searchCategory={searchCategory}
          onSearchCategoryChange={setSearchCategory}
          onEdit={loadEntryForEdit}
          onDelete={handleDeleteEntry}
          onRedirect={handleRedirectToSource}
        />
      </div>

      {isSaving && <Load />}
    </>
  );
};

export default AddFinancialEntryScreen;
