import { useCallback, useEffect, useRef } from "react";
import {
  isAllowedNumericInputChunk,
  sanitizeDecimalInput,
  sanitizeDigitsInput,
  StrictNumericKind,
  syncInputDomValue,
} from "../../utils/inputSanitizers";

export type UseStrictNumericInputOptions = {
  value: string | number | undefined;
  kind: StrictNumericKind;
  maxDigits?: number;
  maxDecimals?: number;
  disabled?: boolean;
  readOnly?: boolean;
  formatValue?: (raw: string) => string;
  onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
};

const hasTextSelection = (el: HTMLInputElement | null): boolean => {
  if (!el) return false;
  try {
    return (
      typeof el.selectionStart === "number" &&
      typeof el.selectionEnd === "number" &&
      el.selectionStart !== el.selectionEnd
    );
  } catch {
    return false;
  }
};

export const useStrictNumericInput = ({
  value,
  kind,
  maxDigits,
  maxDecimals,
  disabled = false,
  readOnly = false,
  formatValue,
  onChange,
  onKeyDown,
}: UseStrictNumericInputOptions) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const lastValidValueRef = useRef<string>(
    value === undefined || value === null ? "" : String(value),
  );

  useEffect(() => {
    lastValidValueRef.current =
      value === undefined || value === null ? "" : String(value);
  }, [value]);

  const sanitizeByKind = useCallback(
    (raw: string): string => {
      if (formatValue) {
        return formatValue(raw);
      }
      if (kind === "integer") {
        return sanitizeDigitsInput(raw, maxDigits);
      }
      return sanitizeDecimalInput(raw, { maxDigits, maxDecimals });
    },
    [formatValue, kind, maxDecimals, maxDigits],
  );

  const handleBeforeInput = useCallback(
    (e: InputEvent) => {
      if (e.defaultPrevented || disabled || readOnly) return;
      const data = e.data;
      if (!data) return;

      const current = lastValidValueRef.current;

      if (!isAllowedNumericInputChunk(data, kind, current)) {
        if (e.cancelable) {
          e.preventDefault();
        }
        return;
      }

      if (
        kind === "integer" &&
        maxDigits !== undefined &&
        !hasTextSelection(inputRef.current) &&
        current.length + data.length > maxDigits
      ) {
        if (e.cancelable) {
          e.preventDefault();
        }
      }
    },
    [disabled, kind, maxDigits, readOnly],
  );

  const handleCompositionEnd = useCallback(() => {
    const el = inputRef.current;
    if (!el || disabled || readOnly) return;

    if (el.validity?.badInput) {
      syncInputDomValue(el, lastValidValueRef.current);
      return;
    }

    const sanitized = sanitizeByKind(el.value);
    syncInputDomValue(el, sanitized);
  }, [disabled, readOnly, sanitizeByKind]);

  const beforeInputRef = useRef(handleBeforeInput);
  beforeInputRef.current = handleBeforeInput;

  const compositionEndRef = useRef(handleCompositionEnd);
  compositionEndRef.current = handleCompositionEnd;

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;

    const onBeforeInputNative = (e: Event) => {
      beforeInputRef.current(e as InputEvent);
    };
    const onCompositionEndNative = () => {
      compositionEndRef.current();
    };

    el.addEventListener("beforeinput", onBeforeInputNative);
    el.addEventListener("compositionend", onCompositionEndNative);
    return () => {
      el.removeEventListener("beforeinput", onBeforeInputNative);
      el.removeEventListener("compositionend", onCompositionEndNative);
    };
  }, []);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      onKeyDown?.(e);
      if (e.defaultPrevented || disabled || readOnly) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "Unidentified" || e.key.length > 1) return;

      const current = lastValidValueRef.current;
      if (!isAllowedNumericInputChunk(e.key, kind, current)) {
        e.preventDefault();
        return;
      }

      if (
        kind === "integer" &&
        maxDigits !== undefined &&
        /^\d$/.test(e.key) &&
        !hasTextSelection(e.currentTarget) &&
        current.length >= maxDigits
      ) {
        e.preventDefault();
      }
    },
    [disabled, kind, maxDigits, onKeyDown, readOnly],
  );

  const handleChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const el = e.target;

      if (el.validity?.badInput) {
        syncInputDomValue(el, lastValidValueRef.current);
        return;
      }

      const sanitized = sanitizeByKind(el.value);
      syncInputDomValue(el, sanitized);
      lastValidValueRef.current = sanitized;

      if (onChange) {
        if (el.value !== sanitized) {
          const patchedEvent = {
            ...e,
            target: {
              ...el,
              name: el.name,
              id: el.id,
              value: sanitized,
            },
            currentTarget: {
              ...e.currentTarget,
              name: el.name,
              id: el.id,
              value: sanitized,
            },
          } as React.ChangeEvent<HTMLInputElement>;
          onChange(patchedEvent);
          return;
        }
        onChange(e);
      }
    },
    [onChange, sanitizeByKind],
  );

  return {
    inputRef,
    handleKeyDown,
    handleChange,
  };
};
