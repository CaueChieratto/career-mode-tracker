import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import {
  formatCanonicalValue,
  formatMaskedDisplay,
  getDefaultMaxDigits,
} from "./helpers/formatters";
import {
  decomposeInitialValue,
  expandCurrencyMultiplier,
  parsePastedText,
  sanitizeCurrencyRaw,
  sanitizeDigits,
  validateMaskedValue,
} from "./helpers/parsers";
import Styles from "./MaskedNumberInput.module.css";
import { MaskedNumberInputProps } from "./types";

const BLOCKED_INTEGER_KEYS = new Set(["e", "E", "+", "-", ".", ","]);
const BLOCKED_CURRENCY_KEYS = new Set(["e", "E", "+", "-"]);
const CURRENCY_SUFFIX_KEYS = new Set(["k", "K", "m", "M", "b", "B"]);

const MaskedNumberInput = forwardRef<HTMLInputElement, MaskedNumberInputProps>(
  (
    {
      id,
      name,
      mode,
      value,
      defaultValue,
      placeholder,
      activePlaceholderValue,
      className,
      wrapperClassName,
      disabled = false,
      readOnly = false,
      required = false,
      min,
      max,
      maxDigits,
      maxLength,
      step,
      decimalSeparator = ".",
      pattern,
      autoComplete = "off",
      title,
      tabIndex,
      dataTestId,
      ariaLabel,
      onChange,
      onInput,
      onBlur,
      onFocus,
      onKeyDown,
      onKeyUp,
      onPaste,
    },
    ref,
  ) => {
    const isControlled = value !== undefined;
    const isMasked = mode !== "integer";
    const resolvedMaxDigits = maxDigits ?? getDefaultMaxDigits(mode);
    const hasActivePlaceholder = Boolean(activePlaceholderValue);
    const useHiddenNamedInput = isMasked || hasActivePlaceholder;
    const resolvedStep = step ?? (mode === "currency-compact" ? "any" : "1");
    const resolvedInputMode =
      mode === "currency-compact" ? "decimal" : "numeric";
    const effectiveName = name || id || "";

    const inputRef = useRef<HTMLInputElement>(null);
    useImperativeHandle(ref, () => inputRef.current as HTMLInputElement);

    const lastEmittedCanonicalRef = useRef<string | null>(null);
    const [isFocused, setIsFocused] = useState(false);

    const [rawValue, setRawValue] = useState<string>(() => {
      const initial = isControlled ? value : String(defaultValue ?? "");
      return decomposeInitialValue(initial, mode, resolvedMaxDigits);
    });

    // Keep internal raw buffer in sync when parent changes controlled value externally
    useEffect(() => {
      if (!isControlled) return;
      if (value === lastEmittedCanonicalRef.current) {
        return;
      }
      lastEmittedCanonicalRef.current = null;
      const decomposed = decomposeInitialValue(value, mode, resolvedMaxDigits);
      setRawValue(decomposed);
    }, [isControlled, value, mode, resolvedMaxDigits]);

    const canonicalValue = formatCanonicalValue(rawValue, mode);
    const displayValue = formatMaskedDisplay(rawValue, mode, decimalSeparator);
    const showActivePlaceholder = !rawValue && hasActivePlaceholder;
    const visibleText =
      displayValue || activePlaceholderValue || placeholder || "";

    // Sync HTML5 custom validity for masked modes (pattern / required length)
    useEffect(() => {
      const el = inputRef.current;
      if (!el) return;
      const message = validateMaskedValue(
        mode === "currency-compact" ? rawValue : sanitizeDigits(rawValue),
        canonicalValue,
        mode,
        required,
        pattern,
      );
      el.setCustomValidity(message);
    }, [rawValue, canonicalValue, mode, required, pattern]);

    const emitSyntheticChange = useCallback(
      (
        nextRaw: string,
        originalEvent?: React.SyntheticEvent<HTMLInputElement>,
      ) => {
        const nextCanonical = formatCanonicalValue(nextRaw, mode);
        lastEmittedCanonicalRef.current = nextCanonical;

        const targetPatch = {
          ...(originalEvent?.target as HTMLInputElement | undefined),
          name: effectiveName,
          id: id || "",
          value: nextCanonical,
          type: "number",
        } as unknown as HTMLInputElement;

        if (onInput) {
          const inputEvt = {
            ...(originalEvent || {}),
            target: targetPatch,
            currentTarget: targetPatch,
          } as unknown as React.FormEvent<HTMLInputElement>;
          onInput(inputEvt);
        }

        if (onChange) {
          const changeEvt = {
            ...(originalEvent || {}),
            target: targetPatch,
            currentTarget: targetPatch,
          } as unknown as React.ChangeEvent<HTMLInputElement>;
          onChange(changeEvt);
        }
      },
      [effectiveName, id, mode, onChange, onInput],
    );

    const applyRawUpdate = useCallback(
      (
        nextRaw: string,
        originalEvent?: React.SyntheticEvent<HTMLInputElement>,
      ) => {
        setRawValue(nextRaw);
        emitSyntheticChange(nextRaw, originalEvent);
      },
      [emitSyntheticChange],
    );

    const sanitizeByMode = useCallback(
      (incoming: string): string => {
        if (mode === "currency-compact") {
          return sanitizeCurrencyRaw(incoming, resolvedMaxDigits);
        }
        return sanitizeDigits(incoming, resolvedMaxDigits);
      },
      [mode, resolvedMaxDigits],
    );

    const handleChange = useCallback(
      (e: React.ChangeEvent<HTMLInputElement>) => {
        const nativeEvt = e.nativeEvent as InputEvent | undefined;
        const incoming = e.target.value;

        // Protect against browser clearing value on transient badInput (e.g., trailing comma/dot in mobile IME)
        if (
          mode === "currency-compact" &&
          incoming === "" &&
          e.target.validity?.badInput
        ) {
          return;
        }

        // Protect leading zero from being dropped unexpectedly when user explicitly inserts "0"
        if (
          incoming !== "" &&
          nativeEvt?.inputType === "insertText" &&
          nativeEvt?.data === "0" &&
          mode !== "currency-compact"
        ) {
          const nextCandidate = sanitizeByMode(rawValue + "0");
          if (incoming !== nextCandidate && rawValue.startsWith("0")) {
            applyRawUpdate(nextCandidate, e);
            return;
          }
        }

        const sanitized = sanitizeByMode(incoming);
        applyRawUpdate(sanitized, e);
      },
      [applyRawUpdate, mode, rawValue, sanitizeByMode],
    );

    const handleBeforeInput = useCallback(
      (e: React.FormEvent<HTMLInputElement>) => {
        if (readOnly || disabled) return;
        const nativeEvt = e.nativeEvent as InputEvent | undefined;
        const data = nativeEvt?.data;
        if (!data) return;

        if (mode === "currency-compact") {
          if (data === "," || data === ".") {
            e.preventDefault();
            if (!rawValue.includes(".")) {
              const nextRaw = rawValue === "" ? "0." : `${rawValue}.`;
              applyRawUpdate(nextRaw, e);
            }
            return;
          }

          if (CURRENCY_SUFFIX_KEYS.has(data)) {
            e.preventDefault();
            const expanded = expandCurrencyMultiplier(
              rawValue,
              data,
              resolvedMaxDigits ?? 12,
            );
            if (expanded !== null) {
              applyRawUpdate(expanded, e);
            }
            return;
          }

          if (/[^0-9]/.test(data)) {
            e.preventDefault();
          }
          return;
        }

        if (/\D/.test(data)) {
          e.preventDefault();
          return;
        }

        // Enforce leading zero stability and maxDigits for digit-only modes
        if (
          resolvedMaxDigits !== undefined &&
          rawValue.length + data.length > resolvedMaxDigits
        ) {
          e.preventDefault();
          const available = resolvedMaxDigits - rawValue.length;
          if (available > 0) {
            applyRawUpdate(rawValue + data.slice(0, available), e);
          }
          return;
        }

        if (data === "0" && rawValue === "") {
          e.preventDefault();
          applyRawUpdate("0", e);
        }
      },
      [applyRawUpdate, disabled, mode, rawValue, readOnly, resolvedMaxDigits],
    );

    const handleKeyDown = useCallback(
      (e: React.KeyboardEvent<HTMLInputElement>) => {
        onKeyDown?.(e);
        if (e.defaultPrevented || readOnly || disabled) return;

        // Allow shortcuts like Ctrl/Cmd+C/V/A/X/Z and navigation keys
        if (e.ctrlKey || e.metaKey || e.altKey) return;

        if (mode === "currency-compact") {
          if (CURRENCY_SUFFIX_KEYS.has(e.key)) {
            e.preventDefault();
            const expanded = expandCurrencyMultiplier(
              rawValue,
              e.key,
              resolvedMaxDigits ?? 12,
            );
            if (expanded !== null) {
              applyRawUpdate(expanded, e);
            }
            return;
          }

          if (e.key === "," || e.key === ".") {
            e.preventDefault();
            if (!rawValue.includes(".")) {
              const nextRaw = rawValue === "" ? "0." : `${rawValue}.`;
              applyRawUpdate(nextRaw, e);
            }
            return;
          }

          if (e.key === "Backspace" && rawValue.endsWith(".")) {
            e.preventDefault();
            applyRawUpdate(rawValue.slice(0, -1), e);
            return;
          }

          if (BLOCKED_CURRENCY_KEYS.has(e.key)) {
            e.preventDefault();
          }
          return;
        }

        if (BLOCKED_INTEGER_KEYS.has(e.key)) {
          e.preventDefault();
          return;
        }

        if (
          resolvedMaxDigits !== undefined &&
          /^\d$/.test(e.key) &&
          rawValue.length >= resolvedMaxDigits
        ) {
          e.preventDefault();
        }
      },
      [
        applyRawUpdate,
        disabled,
        mode,
        onKeyDown,
        rawValue,
        readOnly,
        resolvedMaxDigits,
      ],
    );

    const handlePaste = useCallback(
      (e: React.ClipboardEvent<HTMLInputElement>) => {
        onPaste?.(e);
        if (e.defaultPrevented || readOnly || disabled) return;

        const pasted = e.clipboardData?.getData("text") ?? "";
        if (!pasted) return;

        e.preventDefault();
        const parsed = parsePastedText(pasted, mode, resolvedMaxDigits);
        applyRawUpdate(parsed, e);
      },
      [applyRawUpdate, disabled, mode, onPaste, readOnly, resolvedMaxDigits],
    );

    const handleWheel = useCallback(
      (e: React.WheelEvent<HTMLInputElement>) => {
        if (document.activeElement === e.currentTarget) {
          e.currentTarget.blur();
        }
      },
      [],
    );

    const handleFocus = useCallback(
      (e: React.FocusEvent<HTMLInputElement>) => {
        setIsFocused(true);
        onFocus?.(e);
      },
      [onFocus],
    );

    const handleBlur = useCallback(
      (e: React.FocusEvent<HTMLInputElement>) => {
        setIsFocused(false);
        if (mode === "currency-compact" && rawValue.endsWith(".")) {
          const trimmed = rawValue.slice(0, -1);
          applyRawUpdate(trimmed, e);
        }
        onBlur?.(e);
      },
      [applyRawUpdate, mode, onBlur, rawValue],
    );

    const inputMin = mode === "integer" ? min : undefined;
    const inputMax = mode === "integer" ? max : undefined;
    const hiddenValue = canonicalValue || activePlaceholderValue || "";

    // For plain integer mode without active placeholder, render visible native <input type="number">
    if (!isMasked) {
      const plainClassName = [Styles.plainNumberInput, className]
        .filter(Boolean)
        .join(" ");

      return (
        <>
          {hasActivePlaceholder && name && (
            <input type="hidden" name={name} value={hiddenValue} />
          )}
          <input
            ref={inputRef}
            id={id}
            name={hasActivePlaceholder ? undefined : name}
            type="number"
            inputMode={resolvedInputMode}
            step={resolvedStep}
            min={inputMin}
            max={inputMax}
            maxLength={maxLength}
            value={rawValue}
            placeholder={activePlaceholderValue || placeholder}
            className={plainClassName}
            disabled={disabled}
            readOnly={readOnly}
            required={required}
            autoComplete={autoComplete}
            title={title}
            tabIndex={tabIndex}
            data-testid={dataTestId}
            aria-label={ariaLabel}
            onChange={handleChange}
            onBeforeInput={handleBeforeInput}
            onKeyDown={handleKeyDown}
            onKeyUp={onKeyUp}
            onPaste={handlePaste}
            onWheel={handleWheel}
            onFocus={handleFocus}
            onBlur={handleBlur}
          />
        </>
      );
    }

    const wrapperClasses = [
      Styles.wrapper,
      disabled ? Styles.disabled : "",
      wrapperClassName,
    ]
      .filter(Boolean)
      .join(" ");

    const displayClasses = [Styles.displayLayer, className]
      .filter(Boolean)
      .join(" ");

    const textClass = displayValue
      ? Styles.valueText
      : showActivePlaceholder
        ? Styles.activePlaceholder
        : Styles.placeholder;

    return (
      <div className={wrapperClasses} data-focused={isFocused || undefined}>
        {useHiddenNamedInput && name && (
          <input type="hidden" name={name} value={hiddenValue} />
        )}
        <div className={displayClasses} aria-hidden="true">
          {isFocused && !displayValue && (
            <span className={`${Styles.fakeCaret} ${Styles.fakeCaretStart}`} />
          )}
          {visibleText && <span className={textClass}>{visibleText}</span>}
          {isFocused && displayValue && <span className={Styles.fakeCaret} />}
        </div>
        <input
          ref={inputRef}
          id={id}
          name={undefined}
          type="number"
          inputMode={resolvedInputMode}
          step={resolvedStep}
          value={rawValue}
          placeholder={activePlaceholderValue || placeholder}
          className={Styles.hiddenNumberInput}
          disabled={disabled}
          readOnly={readOnly}
          required={required}
          autoComplete={autoComplete}
          title={title}
          tabIndex={tabIndex}
          data-testid={dataTestId}
          aria-label={ariaLabel}
          aria-valuetext={displayValue || activePlaceholderValue || undefined}
          onChange={handleChange}
          onBeforeInput={handleBeforeInput}
          onKeyDown={handleKeyDown}
          onKeyUp={onKeyUp}
          onPaste={handlePaste}
          onWheel={handleWheel}
          onFocus={handleFocus}
          onBlur={handleBlur}
        />
      </div>
    );
  },
);

MaskedNumberInput.displayName = "MaskedNumberInput";

export default MaskedNumberInput;
export type { MaskedNumberInputProps, NumberInputMode } from "./types";
