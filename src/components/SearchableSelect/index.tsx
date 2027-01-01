import { useState, useRef, useEffect, useMemo } from "react";
import { FaChevronDown } from "react-icons/fa";
import Styles from "./SearchableSelect.module.css";

type SearchableSelectProps = {
  name: string;
  options: readonly string[];
  value: string;
  placeholder?: string;
  onChange: (event: {
    target: { name: string; value: string; isExplicitSelection?: boolean };
  }) => void;
  onSelectOption?: (option: string, name: string) => void;
  disabled?: boolean;
  className?: string;
  useAlternateStyle?: boolean;
  getOptionBadge?: (option: string) => string | undefined;
  maxLength?: number;
  transform?: "uppercase" | "capitalize";
  lettersOnly?: boolean;
};

const getClubInitials = (name: string): string => {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
};

const OptionBadge = ({
  name,
  badgeUrl,
  size = 22,
}: {
  name: string;
  badgeUrl?: string;
  size?: number;
}) => {
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setHasError(false);
  }, [badgeUrl]);

  if (!name.trim()) return null;

  if (badgeUrl && !hasError) {
    return (
      <span
        className={Styles.option_badge}
        style={{ width: size, height: size, backgroundColor: "#ffffff" }}
      >
        <img
          src={badgeUrl}
          alt={name}
          className={Styles.option_badge_img}
          onError={() => setHasError(true)}
        />
      </span>
    );
  }

  return (
    <span
      className={Styles.option_badge_fallback}
      style={{ width: size, height: size }}
    >
      {getClubInitials(name)}
    </span>
  );
};

const normalize = (str: string) =>
  str
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

const SearchableSelect = ({
  name,
  options,
  value,
  placeholder,
  onChange,
  onSelectOption,
  className,
  disabled = false,
  useAlternateStyle,
  getOptionBadge,
  maxLength,
  transform,
  lettersOnly = false,
}: SearchableSelectProps) => {
  const [isOpen, setIsOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const selectRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const filteredOptions = useMemo(() => {
    const query = normalize(value || "").trim();
    if (!query) return options;
    return options.filter((opt) => normalize(opt).includes(query));
  }, [options, value]);

  const handleOptionClick = (optionValue: string) => {
    onChange({ target: { name, value: optionValue, isExplicitSelection: true } });
    onSelectOption?.(optionValue, name);
    setIsOpen(false);
    inputRef.current?.blur();
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    let nextValue = e.target.value;
    if (lettersOnly) {
      nextValue = nextValue.replace(/[^a-zA-Z]/g, "");
    }
    if (transform === "uppercase") {
      nextValue = nextValue.toUpperCase();
    }
    if (maxLength !== undefined && nextValue.length > maxLength) {
      nextValue = nextValue.slice(0, maxLength);
    }
    if (e.target.value !== nextValue) {
      e.target.value = nextValue;
    }
    onChange({ target: { name, value: nextValue, isExplicitSelection: false } });
    setIsOpen(true);
  };

  useEffect(() => {
    const handleInteractionOutside = (event: MouseEvent) => {
      if (
        selectRef.current &&
        !selectRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    };
    if (isOpen) {
      document.addEventListener("mousedown", handleInteractionOutside);
    }
    return () => {
      document.removeEventListener("mousedown", handleInteractionOutside);
    };
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) {
      setHighlightedIndex(-1);
    }
  }, [isOpen, filteredOptions]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;

    switch (event.key) {
      case "Enter":
        event.preventDefault();
        if (
          isOpen &&
          highlightedIndex >= 0 &&
          filteredOptions[highlightedIndex]
        ) {
          handleOptionClick(filteredOptions[highlightedIndex]);
        } else {
          setIsOpen(false);
        }
        break;
      case "ArrowDown":
      case "ArrowUp":
        event.preventDefault();
        if (!isOpen) {
          setIsOpen(true);
        } else if (filteredOptions.length > 0) {
          const modifier = event.key === "ArrowDown" ? 1 : -1;
          setHighlightedIndex((prev) => {
            return (
              (prev + modifier + filteredOptions.length) %
              filteredOptions.length
            );
          });
        }
        break;
      case "Escape":
      case "Tab":
        setIsOpen(false);
        break;
    }
  };

  const handleTriggerClick = () => {
    if (!disabled) {
      inputRef.current?.focus();
      setIsOpen(true);
    }
  };

  return (
    <div
      className={`${
        useAlternateStyle ? Styles.container : Styles.custom_select_container
      } ${disabled ? Styles.disabled : ""} swiper-no-swiping`}
      ref={selectRef}
      onKeyDown={handleKeyDown}
    >
      <div
        className={className ? className : Styles.select_trigger}
        onClick={handleTriggerClick}
      >
        {getOptionBadge && value.trim() && (
          <OptionBadge
            name={value}
            badgeUrl={getOptionBadge(value)}
            size={24}
          />
        )}
        <input
          ref={inputRef}
          type="text"
          name={name}
          value={value}
          placeholder={placeholder}
          onChange={handleInputChange}
          onFocus={() => !disabled && setIsOpen(true)}
          className={Styles.search_input}
          disabled={disabled}
          maxLength={maxLength}
          autoComplete="off"
        />
        <FaChevronDown
          className={`${Styles.chevron} ${isOpen ? Styles.open : ""}`}
          onClick={(e) => {
            e.stopPropagation();
            if (!disabled) {
              if (!isOpen) inputRef.current?.focus();
              setIsOpen(!isOpen);
            }
          }}
        />
      </div>
      {isOpen && (
        <ul className={Styles.options_list}>
          {filteredOptions.length > 0 ? (
            filteredOptions.map((option, index) => (
              <li
                key={`${option}-${index}`}
                className={`${Styles.option_item} ${
                  value === option ? Styles.selected : ""
                } ${index === highlightedIndex ? Styles.highlighted : ""}`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  handleOptionClick(option);
                }}
                onMouseEnter={() => setHighlightedIndex(index)}
              >
                {getOptionBadge ? (
                  <span className={Styles.option_with_badge}>
                    <OptionBadge
                      name={option}
                      badgeUrl={getOptionBadge(option)}
                      size={22}
                    />
                    <span>{option}</span>
                  </span>
                ) : (
                  option
                )}
              </li>
            ))
          ) : (
            <li className={Styles.no_options}>Nenhuma opção encontrada</li>
          )}
        </ul>
      )}
    </div>
  );
};

export default SearchableSelect;
