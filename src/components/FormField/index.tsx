import { useStrictNumericInput } from "../../common/hooks/UseStrictNumericInput";
import {
  formatDistanceKm,
  formatExpectedStat,
  formatRating,
} from "../../common/utils/FormatRating";
import { syncInputDomValue } from "../../common/utils/inputSanitizers";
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

const RATING_DECIMAL_FIELDS = new Set(["rating", "opponentMvpRating"]);

const EXPECTED_DECIMAL_FIELDS = new Set(["xG", "xA", "homeXG", "awayXG"]);

const DISTANCE_DECIMAL_FIELDS = new Set(["distanceKm"]);

const isMatchMinuteField = (id: string): boolean =>
  id.startsWith("goalMinute_") ||
  id.startsWith("ownGoalMinute_") ||
  id === "yellowCardMinute" ||
  id === "secondYellowCardMinute" ||
  id === "redCardMinute" ||
  id.startsWith("opponentGoalMinute_") ||
  id.startsWith("opponentYellowMin_") ||
  id.startsWith("opponentSecondYellowMin_") ||
  id.startsWith("opponentRedMin_") ||
  id.startsWith("opponentOwnGoalMinute_");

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
          ...e.target,
          name: field.id,
          value: e.target.value,
        },
      } as React.ChangeEvent<HTMLInputElement>;
      onChange(patchedEvent);
      return;
    }
    onChange(e);
  };

  const isMinuteField = isMatchMinuteField(field.id);
  const isPlainNumberInput =
    !field.numberMode && (field.inputType === "number" || isMinuteField);
  const isRatingField = RATING_DECIMAL_FIELDS.has(field.id);
  const isExpectedField = EXPECTED_DECIMAL_FIELDS.has(field.id);
  const isDistanceField = DISTANCE_DECIMAL_FIELDS.has(field.id);
  const isAutoDecimalField =
    isRatingField || isExpectedField || isDistanceField;
  const isFreeDecimal =
    isMinuteField ||
    field.step === "any" ||
    String(field.step ?? "").includes(".");
  const strictKind = isAutoDecimalField
    ? "rating"
    : isFreeDecimal
      ? "decimal"
      : "integer";

  const formatValue = isRatingField
    ? formatRating
    : isExpectedField
      ? formatExpectedStat
      : isDistanceField
        ? formatDistanceKm
        : undefined;

  const strictNumeric = useStrictNumericInput({
    value,
    kind: strictKind,
    maxDigits: field.maxDigits ?? field.maxLength,
    disabled: field.disabled,
    formatValue,
    onChange: isGrouped ? handleGroupedChange : onChange,
    onKeyDown,
  });

  const handleTextChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (field.maxLength !== undefined && e.target.value.length > field.maxLength) {
      const sliced = e.target.value.slice(0, field.maxLength);
      syncInputDomValue(e.target, sliced);
    }
    if (isGrouped) {
      handleGroupedChange(e);
    } else {
      onChange(e);
    }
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
          ref={isPlainNumberInput ? strictNumeric.inputRef : undefined}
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
          onChange={isPlainNumberInput ? strictNumeric.handleChange : handleTextChange}
          disabled={field.disabled}
          maxLength={field.maxLength}
          max={field.max}
          min={field.min}
          onBlur={field.onBlur}
          onPaste={field.onPaste}
          onKeyDown={isPlainNumberInput ? strictNumeric.handleKeyDown : onKeyDown}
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
        ref={isPlainNumberInput ? strictNumeric.inputRef : undefined}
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
        onChange={isPlainNumberInput ? strictNumeric.handleChange : handleTextChange}
        disabled={field.disabled}
        maxLength={field.maxLength}
        max={field.max}
        min={field.min}
        onBlur={field.onBlur}
        onPaste={field.onPaste}
        onKeyDown={isPlainNumberInput ? strictNumeric.handleKeyDown : onKeyDown}
        onKeyUp={onKeyUp}
      />
    </>
  );
};

export default FormField;
