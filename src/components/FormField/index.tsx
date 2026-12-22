import { Field } from "../FormSection/types";
import Input from "../Input";
import MaskedNumberInput from "../MaskedNumberInput";
import Styles from "./FormField.module.css";

type FormFieldProps = {
  field: Field;
  value: string;
  variant?: "default" | "grouped";
  activePlaceholderValue?: string;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  onKeyUp?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
};

const NUMERIC_TEXT_FIELDS = new Set([
  "height",
  "weight",
  "shirtNumber",
  "overall",
  "potential",
]);

const FormField = ({
  field,
  value,
  variant = "default",
  activePlaceholderValue,
  onChange,
  onKeyDown,
  onKeyUp,
}: FormFieldProps) => {
  const isGrouped = variant === "grouped";
  const hasActivePlaceholder = Boolean(activePlaceholderValue);
  const resolvedPlaceholder = activePlaceholderValue || field.placeholder;
  const resolvedInputMode =
    field.inputMode ??
    (field.inputType !== "number" && NUMERIC_TEXT_FIELDS.has(field.id)
      ? "numeric"
      : undefined);

  const handleGroupedChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.name) {
      const patchedEvent = {
        ...e,
        target: {
          name: field.id,
          value: e.target.value,
        },
      } as React.ChangeEvent<HTMLInputElement>;
      onChange(patchedEvent);
      return;
    }
    onChange(e);
  };

  if (field.numberMode) {
    const className = isGrouped
      ? hasActivePlaceholder
        ? `${Styles.grouped_input} ${Styles.grouped_input_active_placeholder}`
        : Styles.grouped_input
      : hasActivePlaceholder
        ? `${Styles.input} ${Styles.input_active_placeholder}`
        : Styles.input;

    const control = (
      <MaskedNumberInput
        id={field.id}
        name={field.id}
        mode={field.numberMode}
        value={value}
        placeholder={field.placeholder}
        activePlaceholderValue={activePlaceholderValue}
        className={className}
        disabled={field.disabled}
        required={field.required}
        min={field.min}
        max={field.max}
        maxDigits={field.maxDigits}
        maxLength={field.maxLength}
        step={field.step}
        decimalSeparator={field.decimalSeparator}
        pattern={field.pattern}
        onChange={isGrouped ? handleGroupedChange : onChange}
        onBlur={field.onBlur}
        onPaste={field.onPaste}
        onKeyDown={onKeyDown}
        onKeyUp={onKeyUp}
      />
    );

    if (isGrouped) {
      return <div className={Styles.grouped_wrapper}>{control}</div>;
    }

    return control;
  }

  if (isGrouped) {
    return (
      <div className={Styles.grouped_wrapper}>
        {hasActivePlaceholder && (
          <input
            type="hidden"
            name={field.id}
            value={value || activePlaceholderValue}
          />
        )}
        <input
          id={field.id}
          name={hasActivePlaceholder ? undefined : field.id}
          type={field.inputType || "text"}
          inputMode={resolvedInputMode}
          step={field.step}
          placeholder={resolvedPlaceholder}
          className={
            hasActivePlaceholder
              ? `${Styles.grouped_input} ${Styles.grouped_input_active_placeholder}`
              : Styles.grouped_input
          }
          value={value}
          onChange={handleGroupedChange}
          disabled={field.disabled}
          maxLength={field.maxLength}
          max={field.max}
          min={field.min}
          onBlur={field.onBlur}
          onPaste={field.onPaste}
          onKeyDown={onKeyDown}
          onKeyUp={onKeyUp}
        />
      </div>
    );
  }

  return (
    <>
      {hasActivePlaceholder && (
        <input
          type="hidden"
          name={field.id}
          value={value || activePlaceholderValue}
        />
      )}
      <Input
        id={field.id}
        name={hasActivePlaceholder ? undefined : field.id}
        type={field.inputType || "text"}
        inputMode={resolvedInputMode}
        step={field.step}
        placeholder={resolvedPlaceholder}
        className={
          hasActivePlaceholder
            ? `${Styles.input} ${Styles.input_active_placeholder}`
            : Styles.input
        }
        value={value}
        onChange={onChange}
        disabled={field.disabled}
        maxLength={field.maxLength}
        max={field.max}
        min={field.min}
        onBlur={field.onBlur}
        onPaste={field.onPaste}
        onKeyDown={onKeyDown}
        onKeyUp={onKeyUp}
      />
    </>
  );
};

export default FormField;
