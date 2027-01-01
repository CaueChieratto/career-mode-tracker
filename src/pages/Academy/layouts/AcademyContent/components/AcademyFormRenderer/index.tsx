import React from "react";
import { useStrictNumericInput } from "../../../../../../common/hooks/UseStrictNumericInput";
import Button from "../../../../../../components/Button";
import CustomSelect from "../../../../../../components/CustomSelect";
import SearchableSelect from "../../../../../../components/SearchableSelect";
import FormSectionStyles from "../../../../../../components/FormSection/FormSection.module.css";
import MaskedNumberInput from "../../../../../../components/MaskedNumberInput";
import { FormInput } from "../FormInput";
import FormInputStyles from "../FormInput/FormInput.module.css";
import { FieldConfig } from "../Player/forms/types/FieldConfig";
import Styles from "./AcademyFormRenderer.module.css";

export type AcademyFormHiddenField = {
  name: string;
  value: string;
};

export type AcademyFormRendererProps = {
  formRows: FieldConfig[][];
  onSubmit: (e: React.FormEvent<HTMLFormElement>) => void;
  submitText: string;
  loadingText: string;
  isLoading: boolean;
  isEvolution?: boolean;
  hiddenFields?: AcademyFormHiddenField[];
  alwaysGridRow?: boolean;
  variant?: "default" | "grouped";
};

const AcademyGroupedInput = ({
  activePlaceholderValue,
  ...inputProps
}: React.InputHTMLAttributes<HTMLInputElement> & {
  activePlaceholderValue?: string;
}) => {
  const isNumber = inputProps.type === "number";
  const strict = useStrictNumericInput({
    value: (inputProps.value ?? inputProps.defaultValue ?? "") as string | number,
    kind:
      inputProps.step === "any" || String(inputProps.step ?? "").includes(".")
        ? "decimal"
        : "integer",
    maxDigits: inputProps.maxLength,
    disabled: inputProps.disabled,
    readOnly: inputProps.readOnly,
    onChange: inputProps.onChange,
    onKeyDown: inputProps.onKeyDown,
  });

  return (
    <input
      {...inputProps}
      ref={isNumber ? strict.inputRef : undefined}
      onChange={isNumber ? strict.handleChange : inputProps.onChange}
      onKeyDown={isNumber ? strict.handleKeyDown : inputProps.onKeyDown}
      placeholder={activePlaceholderValue || inputProps.placeholder}
      className={
        activePlaceholderValue
          ? `${Styles.grouped_input} ${Styles.grouped_input_active_placeholder}`
          : Styles.grouped_input
      }
    />
  );
};

export const AcademyFormRenderer = ({
  formRows,
  onSubmit,
  submitText,
  loadingText,
  isLoading,
  isEvolution = false,
  hiddenFields = [],
  alwaysGridRow = false,
  variant = "default",
}: AcademyFormRendererProps) => {
  const isGrouped = variant === "grouped";

  const renderField = (field: FieldConfig) => {
    if (field.fieldType === "select") {
      return (
        <div
          className={isGrouped ? FormSectionStyles.grouped_cell : Styles.wrapper}
          key={field.name}
        >
          <label
            className={isGrouped ? FormSectionStyles.grouped_label : Styles.label}
          >
            {field.label}
          </label>
          <CustomSelect
            name={field.name}
            options={field.options || []}
            value={field.value || ""}
            placeholder={field.placeholder}
            className={
              isGrouped
                ? FormSectionStyles.grouped_select_trigger
                : Styles.selectTrigger
            }
            onChange={field.onChange || (() => {})}
            disabled={field.disabled}
          />
        </div>
      );
    }

    if (field.fieldType === "searchable-select") {
      return (
        <div
          className={isGrouped ? FormSectionStyles.grouped_cell : Styles.wrapper}
          key={field.name}
        >
          <label
            className={isGrouped ? FormSectionStyles.grouped_label : Styles.label}
          >
            {field.label}
          </label>
          <SearchableSelect
            name={field.name}
            options={field.options || []}
            value={field.value || ""}
            placeholder={field.placeholder}
            onChange={field.onChange || (() => {})}
            disabled={field.disabled}
            maxLength={field.name === "nationality" ? 3 : field.maxLength}
            transform={field.name === "nationality" ? "uppercase" : undefined}
            lettersOnly={field.name === "nationality"}
            className={
              isGrouped
                ? FormSectionStyles.grouped_select_trigger
                : Styles.selectTrigger
            }
          />
        </div>
      );
    }

    const {
      label,
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      hideOnEvolution,
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      fieldType,
      numberMode,
      maxDigits,
      activePlaceholderValue,
      ...inputProps
    } = field;

    if (numberMode) {
      const maskedControl = (
        <MaskedNumberInput
          id={field.name}
          name={field.name}
          mode={numberMode}
          maxDigits={maxDigits}
          value={field.value}
          defaultValue={field.defaultValue}
          placeholder={field.placeholder}
          activePlaceholderValue={isGrouped ? activePlaceholderValue : undefined}
          className={
            isGrouped
              ? activePlaceholderValue
                ? `${Styles.grouped_input} ${Styles.grouped_input_active_placeholder}`
                : Styles.grouped_input
              : FormInputStyles.maskedInput
          }
          disabled={field.disabled}
          required={field.required}
          min={field.min}
          max={field.max}
          maxLength={field.maxLength}
          step={field.step}
          pattern={field.pattern}
          onInput={field.onInput}
          onChange={
            field.onChange as React.ChangeEventHandler<HTMLInputElement> | undefined
          }
        />
      );

      if (isGrouped) {
        return (
          <div className={FormSectionStyles.grouped_cell} key={field.name}>
            <label className={FormSectionStyles.grouped_label}>{label}</label>
            {maskedControl}
          </div>
        );
      }

      return (
        <div className={FormInputStyles.inputGroup} key={field.name}>
          <label>{label}</label>
          {maskedControl}
        </div>
      );
    }

    if (isGrouped) {
      return (
        <div className={FormSectionStyles.grouped_cell} key={field.name}>
          <label className={FormSectionStyles.grouped_label}>{label}</label>
          <AcademyGroupedInput
            {...inputProps}
            activePlaceholderValue={activePlaceholderValue}
          />
        </div>
      );
    }

    return <FormInput key={field.name} label={label} {...inputProps} />;
  };

  const rowsContent = formRows.map((row, rowIndex) => {
    const visibleFields = row.filter(
      (field) => !(isEvolution && field.hideOnEvolution),
    );

    if (visibleFields.length === 0) return null;

    if (isGrouped) {
      return (
        <div
          className={FormSectionStyles.grouped_row}
          style={{
            gridTemplateColumns: `repeat(${visibleFields.length}, minmax(0, 1fr))`,
          }}
          key={rowIndex}
        >
          {visibleFields.map(renderField)}
        </div>
      );
    }

    const rowClass =
      row.length === 3
        ? Styles.rowThree
        : row.length === 2
          ? Styles.row
          : alwaysGridRow
            ? Styles.row
            : "";

    return (
      <div className={rowClass} key={rowIndex}>
        {visibleFields.map(renderField)}
      </div>
    );
  });

  return (
    <form
      className={`${Styles.formContainer} ${isGrouped ? Styles.formContainerGrouped : ""}`}
      onSubmit={onSubmit}
    >
      {hiddenFields.map((hidden) => (
        <input
          key={hidden.name}
          type="hidden"
          name={hidden.name}
          value={hidden.value}
        />
      ))}

      {isGrouped ? (
        <div className={Styles.grouped_card_wrapper}>
          <div
            className={`${FormSectionStyles.grouped_form_section} ${FormSectionStyles.grouped_with_footer}`}
          >
            {rowsContent}
          </div>
          <Button
            className={`${Styles.submitBtn} ${Styles.submitBtnGrouped}`}
            type="submit"
            disabled={isLoading}
          >
            {isLoading ? loadingText : submitText}
          </Button>
        </div>
      ) : (
        <>
          {rowsContent}
          <Button className={Styles.submitBtn} type="submit" disabled={isLoading}>
            {isLoading ? loadingText : submitText}
          </Button>
        </>
      )}
    </form>
  );
};

export default AcademyFormRenderer;
