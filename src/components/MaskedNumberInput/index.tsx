import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { syncInputDomValue } from "../../common/utils/inputSanitizers";
import {
  formatCanonicalValue,
  formatMaskedDisplay,
  getDefaultMaxDigits,
} from "./helpers/formatters";
import {
  decomposeCurrencyValue,
  decomposeInitialValue,
  normalizeCurrencyUnitKey,
  parseCurrencyPasteValue,
  parsePastedText,
  sanitizeCurrencyRaw,
  sanitizeDigits,
  validateMaskedValue,
} from "./helpers/parsers";
import Styles from "./MaskedNumberInput.module.css";
import { CurrencyUnit, MaskedNumberInputProps } from "./types";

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
    const resolvedMaxDigits =
      mode === "currency-compact"
        ? undefined
        : (maxDigits ??
          getDefaultMaxDigits(mode) ??
          (mode === "integer" ? maxLength : undefined));
    const hasActivePlaceholder = Boolean(activePlaceholderValue);
    const useHiddenNamedInput = isMasked || hasActivePlaceholder;
    const resolvedStep = step ?? (mode === "currency-compact" ? "any" : "1");
    const effectiveName = name || id || "";

    const inputRef = useRef<HTMLInputElement>(null);
    useImperativeHandle(ref, () => inputRef.current as HTMLInputElement);

    const lastEmittedCanonicalRef = useRef<string | null>(null);
    const [isFocused, setIsFocused] = useState(false);

    const [rawValue, setRawValue] = useState<string>(() => {
      const initial = isControlled ? value : String(defaultValue ?? "");
      return mode === "currency-compact"
        ? decomposeCurrencyValue(initial, resolvedMaxDigits).raw
        : decomposeInitialValue(initial, mode, resolvedMaxDigits);
    });
    const [currencyUnit, setCurrencyUnit] = useState<CurrencyUnit>(() => {
      if (mode !== "currency-compact") return "";
      const initial = isControlled ? value : String(defaultValue ?? "");
      return decomposeCurrencyValue(initial, resolvedMaxDigits).unit;
    });
    const lastValidRawRef = useRef<string>(rawValue);
    lastValidRawRef.current = rawValue;

    // Keep internal raw buffer in sync when parent changes controlled value externally
    useEffect(() => {
      if (!isControlled) return;
      if (value === lastEmittedCanonicalRef.current) {
        return;
      }
      lastEmittedCanonicalRef.current = null;
      if (mode === "currency-compact") {
        const decomposed = decomposeCurrencyValue(value, resolvedMaxDigits);
        setRawValue(decomposed.raw);
        setCurrencyUnit(decomposed.unit);
      } else {
        setRawValue(decomposeInitialValue(value, mode, resolvedMaxDigits));
        setCurrencyUnit("");
      }
    }, [isControlled, value, mode, resolvedMaxDigits]);

    const canonicalValue = formatCanonicalValue(rawValue, mode, currencyUnit);
    const displayValue = formatMaskedDisplay(
      rawValue,
      mode,
      decimalSeparator,
      currencyUnit,
    );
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
        nextUnit: CurrencyUnit,
        originalEvent?: React.SyntheticEvent<HTMLInputElement>,
      ) => {
        const nextCanonical = formatCanonicalValue(nextRaw, mode, nextUnit);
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
        nextUnit: CurrencyUnit = currencyUnit,
        originalEvent?: React.SyntheticEvent<HTMLInputElement>,
      ) => {
        setRawValue(nextRaw);
        setCurrencyUnit(nextUnit);
        emitSyntheticChange(nextRaw, nextUnit, originalEvent);
      },
      [currencyUnit, emitSyntheticChange],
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

        if (mode === "currency-compact") {
          // Protect against browser clearing value on transient badInput (e.g., trailing comma/dot or ":" on mobile)
          if (incoming === "" && e.target.validity?.badInput) {
            syncInputDomValue(inputRef.current, lastValidRawRef.current);
            return;
          }

          if (incoming === "") {
            applyRawUpdate("", "", e);
            return;
          }

          if (/[kmb]\s*$/i.test(incoming)) {
            const decomposed = decomposeCurrencyValue(
              incoming,
              resolvedMaxDigits,
            );
            syncInputDomValue(inputRef.current, decomposed.raw);
            applyRawUpdate(decomposed.raw, decomposed.unit, e);
            return;
          }

          const sanitized = sanitizeCurrencyRaw(incoming, resolvedMaxDigits);
          syncInputDomValue(inputRef.current, sanitized);
          applyRawUpdate(sanitized, currencyUnit, e);
          return;
        }

        if (e.target.validity?.badInput) {
          syncInputDomValue(inputRef.current, lastValidRawRef.current);
          return;
        }

        // Protect leading zero from being dropped unexpectedly when user explicitly inserts "0"
        if (
          incoming !== "" &&
          nativeEvt?.inputType === "insertText" &&
          nativeEvt?.data === "0"
        ) {
          const nextCandidate = sanitizeByMode(rawValue + "0");
          if (incoming !== nextCandidate && rawValue.startsWith("0")) {
            syncInputDomValue(inputRef.current, nextCandidate);
            applyRawUpdate(nextCandidate, "", e);
            return;
          }
        }

        const sanitized = sanitizeByMode(incoming);
        syncInputDomValue(inputRef.current, sanitized);
        applyRawUpdate(sanitized, "", e);
      },
      [
        applyRawUpdate,
        currencyUnit,
        mode,
        rawValue,
        resolvedMaxDigits,
        sanitizeByMode,
      ],
    );

    const handleNativeBeforeInput = useCallback(
      (e: InputEvent) => {
        if (e.defaultPrevented || readOnly || disabled) return;
        const data = e.data;
        if (!data) return;

        const syntheticEvent = {
          target: e.target,
          currentTarget: e.currentTarget,
        } as unknown as React.SyntheticEvent<HTMLInputElement>;

        if (mode === "currency-compact") {
          if (data === "," || data === ".") {
            e.preventDefault();
            if (!rawValue.includes(".")) {
              const nextRaw = rawValue === "" ? "0." : `${rawValue}.`;
              applyRawUpdate(nextRaw, currencyUnit, syntheticEvent);
            }
            return;
          }

          const unitKey = normalizeCurrencyUnitKey(data);
          if (unitKey) {
            e.preventDefault();
            applyRawUpdate(rawValue, unitKey, syntheticEvent);
            return;
          }

          if (rawValue.endsWith(".") && /^\d+$/.test(data)) {
            e.preventDefault();
            const nextRaw = sanitizeCurrencyRaw(
              rawValue + data,
              resolvedMaxDigits,
            );
            applyRawUpdate(nextRaw, currencyUnit, syntheticEvent);
            return;
          }

          if (/[^0-9]/.test(data)) {
            if (e.cancelable) e.preventDefault();
          }
          return;
        }

        if (/\D/.test(data)) {
          if (e.cancelable) e.preventDefault();
          return;
        }

        // Enforce leading zero stability and maxDigits for digit-only modes
        if (
          resolvedMaxDigits !== undefined &&
          rawValue.length + data.length > resolvedMaxDigits
        ) {
          if (e.cancelable) e.preventDefault();
          const available = resolvedMaxDigits - rawValue.length;
          if (available > 0) {
            const nextRaw = rawValue + data.slice(0, available);
            syncInputDomValue(inputRef.current, nextRaw);
            applyRawUpdate(nextRaw, "", syntheticEvent);
          }
          return;
        }

        if (data === "0" && rawValue === "") {
          e.preventDefault();
          applyRawUpdate("0", "", syntheticEvent);
        }
      },
      [
        applyRawUpdate,
        currencyUnit,
        disabled,
        mode,
        rawValue,
        readOnly,
        resolvedMaxDigits,
      ],
    );

    const beforeInputRef = useRef(handleNativeBeforeInput);
    beforeInputRef.current = handleNativeBeforeInput;

    const handleNativeCompositionEnd = useCallback(() => {
      const el = inputRef.current;
      if (!el || readOnly || disabled) return;
      if (el.validity?.badInput) {
        syncInputDomValue(el, lastValidRawRef.current);
        return;
      }
      const sanitized = sanitizeByMode(el.value);
      syncInputDomValue(el, sanitized);
    }, [disabled, readOnly, sanitizeByMode]);

    const compositionEndRef = useRef(handleNativeCompositionEnd);
    compositionEndRef.current = handleNativeCompositionEnd;

    useEffect(() => {
      const el = inputRef.current;
      if (!el) return;
      const listener = (e: Event) => {
        beforeInputRef.current(e as InputEvent);
      };
      const compListener = () => {
        compositionEndRef.current();
      };
      el.addEventListener("beforeinput", listener);
      el.addEventListener("compositionend", compListener);
      return () => {
        el.removeEventListener("beforeinput", listener);
        el.removeEventListener("compositionend", compListener);
      };
    }, [isMasked]);

    const handleKeyDown = useCallback(
      (e: React.KeyboardEvent<HTMLInputElement>) => {
        onKeyDown?.(e);
        if (e.defaultPrevented || readOnly || disabled) return;

        // Allow shortcuts like Ctrl/Cmd+C/V/A/X/Z and navigation keys
        if (e.ctrlKey || e.metaKey || e.altKey) return;

        if (mode === "currency-compact") {
          if (CURRENCY_SUFFIX_KEYS.has(e.key)) {
            e.preventDefault();
            const nextUnit = normalizeCurrencyUnitKey(e.key);
            if (nextUnit) {
              applyRawUpdate(rawValue, nextUnit, e);
            }
            return;
          }

          if (e.key === "," || e.key === ".") {
            e.preventDefault();
            if (!rawValue.includes(".")) {
              const nextRaw = rawValue === "" ? "0." : `${rawValue}.`;
              applyRawUpdate(nextRaw, currencyUnit, e);
            }
            return;
          }

          if (e.key === "Backspace" && (rawValue.length > 0 || currencyUnit !== "")) {
            e.preventDefault();
            let start: number | null = null;
            let end: number | null = null;
            try {
              start = e.currentTarget.selectionStart;
              end = e.currentTarget.selectionEnd;
            } catch {
              // Ignore browsers where selectionStart throws on type="number"
            }

            if (
              typeof start === "number" &&
              typeof end === "number" &&
              start !== end
            ) {
              const nextRaw = rawValue.slice(0, start) + rawValue.slice(end);
              applyRawUpdate(
                nextRaw,
                nextRaw === "" ? "" : currencyUnit,
                e,
              );
              return;
            }

            // If there is an active multiplier unit and cursor is at the end (or unavailable on type="number"),
            // erase the multiplier unit first ("3.5M" -> "3.5")
            if (
              currencyUnit !== "" &&
              (start === null || start === rawValue.length)
            ) {
              applyRawUpdate(rawValue, "", e);
              return;
            }

            let nextRaw = rawValue.slice(0, -1);
            if (typeof start === "number" && start < rawValue.length) {
              nextRaw =
                start > 0
                  ? rawValue.slice(0, start - 1) + rawValue.slice(start)
                  : rawValue;
            }
            applyRawUpdate(nextRaw, nextRaw === "" ? "" : currencyUnit, e);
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
        currencyUnit,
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
        if (mode === "currency-compact") {
          const parsed = parseCurrencyPasteValue(
            pasted,
            resolvedMaxDigits ?? 12,
          );
          applyRawUpdate(parsed.raw, parsed.unit, e);
          return;
        }

        const parsed = parsePastedText(pasted, mode, resolvedMaxDigits);
        applyRawUpdate(parsed, "", e);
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
          applyRawUpdate(trimmed, trimmed === "" ? "" : currencyUnit, e);
        }
        onBlur?.(e);
      },
      [applyRawUpdate, currencyUnit, mode, onBlur, rawValue],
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
