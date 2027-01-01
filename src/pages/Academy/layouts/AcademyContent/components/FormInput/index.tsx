import { useStrictNumericInput } from "../../../../../../common/hooks/UseStrictNumericInput";
import { StrictNumericKind } from "../../../../../../common/utils/inputSanitizers";
import Styles from "./FormInput.module.css";

type FormInputProps = React.InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  isLarge?: boolean;
  maxDigits?: number;
  strictKind?: StrictNumericKind;
  formatValue?: (raw: string) => string;
};

export const FormInput = ({
  label,
  isLarge,
  maxDigits,
  strictKind,
  formatValue,
  ...props
}: FormInputProps) => {
  const isNumber = props.type === "number";
  const resolvedKind: StrictNumericKind =
    strictKind ??
    (props.step === "any" || String(props.step ?? "").includes(".")
      ? "decimal"
      : "integer");

  const strict = useStrictNumericInput({
    value: (props.value ?? props.defaultValue ?? "") as string | number,
    kind: resolvedKind,
    maxDigits: maxDigits ?? props.maxLength,
    disabled: props.disabled,
    readOnly: props.readOnly,
    formatValue,
    onChange: props.onChange,
    onKeyDown: props.onKeyDown,
  });

  return (
    <div
      className={Styles.inputGroup}
      style={isLarge ? { justifyContent: "flex-end" } : {}}
    >
      <label>{label}</label>
      <input
        {...props}
        ref={isNumber ? strict.inputRef : undefined}
        onChange={isNumber ? strict.handleChange : props.onChange}
        onKeyDown={isNumber ? strict.handleKeyDown : props.onKeyDown}
      />
    </div>
  );
};
