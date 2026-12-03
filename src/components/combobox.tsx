"use client";

// Type-to-filter combobox (WAI-ARIA "combobox with listbox popup" pattern).
//
// Two modes:
// - select:   the value must be one of the options (the sale item picker).
//             While closed the input shows the selected option's label.
// - freeText: the text itself is the value; options are only suggestions
//             (customer-name autocomplete).
//
// Filtering is accent- and case-insensitive and matches every typed word
// anywhere in the option's label/detail/keywords, so "sau 50" finds
// "Sauvage (50 ML)".
import { useId, useMemo, useState } from "react";

export type ComboboxOption = {
  value: string;
  label: string;
  /** Secondary text shown on the right (price, stock, ...). Also searched. */
  detail?: string;
  /** Extra searchable text that isn't displayed (e.g. SKU). */
  keywords?: string;
  disabled?: boolean;
};

const MAX_RESULTS = 50;

function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

// A typed word matches at the START of a word ("sau" finds "Sauvage"). A
// finished word ending in a digit must not run into more digits, so
// "10 ml" finds "10 ML" but not "100 ML". The word still being typed has
// no such limit, so "1" -> "10" -> "100" narrows progressively.
function tokenMatcher(token: string, finished: boolean): RegExp {
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const numericEnd = finished && /[0-9]$/.test(token) ? "(?![0-9])" : "";
  return new RegExp(`(?:^|[^a-z0-9])${escaped}${numericEnd}`);
}

export function filterOptions(options: ComboboxOption[], query: string): ComboboxOption[] {
  const normalized = normalize(query);
  const tokens = normalized.split(/\s+/).filter(Boolean);
  const lastFinished = /\s$/.test(normalized);
  const matchers = tokens.map((t, i) => tokenMatcher(t, i < tokens.length - 1 || lastFinished));
  if (matchers.length === 0) return options.slice(0, MAX_RESULTS);
  const matches: ComboboxOption[] = [];
  for (const option of options) {
    const haystack = normalize(`${option.label} ${option.detail ?? ""} ${option.keywords ?? ""}`);
    if (matchers.every((m) => m.test(haystack))) {
      matches.push(option);
      if (matches.length === MAX_RESULTS) break;
    }
  }
  return matches;
}

type CommonProps = {
  options: ComboboxOption[];
  placeholder?: string;
  className?: string;
  inputClassName?: string;
  "aria-label"?: string;
  emptyText?: string;
};

type SelectModeProps = CommonProps & {
  mode: "select";
  value: string | null;
  onChange: (value: string | null) => void;
};

type FreeTextModeProps = CommonProps & {
  mode: "freeText";
  value: string;
  onChange: (value: string) => void;
};

export function Combobox(props: SelectModeProps | FreeTextModeProps) {
  const { options, placeholder, className, inputClassName, emptyText = "No matches" } = props;
  const id = useId();
  const listId = `${id}-list`;

  const [open, setOpen] = useState(false);
  // Select mode: what the user is typing while the list is open.
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(-1);

  const selectedLabel =
    props.mode === "select" ? (options.find((o) => o.value === props.value)?.label ?? "") : "";
  const searchText = props.mode === "select" ? query : props.value;
  const inputText = props.mode === "select" ? (open ? query : selectedLabel) : props.value;

  const results = useMemo(() => {
    const filtered = filterOptions(options, searchText);
    // Free text: don't suggest exactly what's already typed.
    return props.mode === "freeText"
      ? filtered.filter((o) => normalize(o.label) !== normalize(searchText.trim()))
      : filtered;
  }, [options, searchText, props.mode]);

  const showList = open && (results.length > 0 || props.mode === "select");

  function firstEnabled(from: number, step: 1 | -1): number {
    for (let i = from; i >= 0 && i < results.length; i += step) {
      if (!results[i].disabled) return i;
    }
    return -1;
  }

  function openList() {
    if (open) return;
    if (props.mode === "select") setQuery("");
    setActiveIndex(-1);
    setOpen(true);
  }

  function close() {
    setOpen(false);
    setActiveIndex(-1);
  }

  function choose(option: ComboboxOption) {
    if (option.disabled) return;
    if (props.mode === "select") {
      props.onChange(option.value);
    } else {
      props.onChange(option.label);
    }
    close();
  }

  function scrollIntoView(index: number) {
    if (index < 0) return;
    document.getElementById(`${id}-opt-${index}`)?.scrollIntoView({ block: "nearest" });
  }

  function move(step: 1 | -1) {
    if (!open) {
      openList();
      return;
    }
    let next = firstEnabled(activeIndex + step, step);
    if (next === -1) next = activeIndex; // stay at the edge
    setActiveIndex(next);
    scrollIntoView(next);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        move(1);
        break;
      case "ArrowUp":
        e.preventDefault();
        move(-1);
        break;
      case "Enter":
        if (open && activeIndex >= 0 && results[activeIndex]) {
          e.preventDefault();
          choose(results[activeIndex]);
        } else if (open && props.mode === "select") {
          // Enter with a single enabled match picks it.
          const enabled = results.filter((o) => !o.disabled);
          if (enabled.length === 1) {
            e.preventDefault();
            choose(enabled[0]);
          }
        }
        break;
      case "Escape":
        if (open) {
          e.preventDefault();
          close();
        }
        break;
      case "Tab":
        close();
        break;
    }
  }

  return (
    <div className={`relative ${className ?? ""}`}>
      <input
        type="text"
        role="combobox"
        aria-label={props["aria-label"]}
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && activeIndex >= 0 ? `${id}-opt-${activeIndex}` : undefined}
        autoComplete="off"
        spellCheck={false}
        value={inputText}
        placeholder={props.mode === "select" && open && selectedLabel ? selectedLabel : placeholder}
        onFocus={openList}
        onClick={openList}
        onBlur={close}
        onKeyDown={onKeyDown}
        onChange={(e) => {
          const text = e.target.value;
          if (props.mode === "select") {
            setQuery(text);
          } else {
            props.onChange(text);
          }
          setOpen(true);
          setActiveIndex(-1);
        }}
        className={inputClassName}
      />
      {showList && (
        <ul
          id={listId}
          role="listbox"
          className="absolute left-0 right-0 top-full z-20 mt-1 max-h-72 overflow-auto rounded-lg border border-border bg-surface py-1 text-sm shadow-lg"
        >
          {results.map((option, i) => (
            <li
              key={option.value}
              id={`${id}-opt-${i}`}
              role="option"
              aria-selected={props.mode === "select" ? option.value === props.value : i === activeIndex}
              aria-disabled={option.disabled || undefined}
              // mousedown, not click: keeps focus in the input so onBlur
              // doesn't close the list before the choice registers.
              onMouseDown={(e) => {
                e.preventDefault();
                choose(option);
              }}
              onMouseEnter={() => !option.disabled && setActiveIndex(i)}
              className={`flex items-baseline justify-between gap-3 px-3 py-2 ${
                option.disabled
                  ? "cursor-not-allowed text-ink-muted opacity-60"
                  : i === activeIndex
                    ? "cursor-pointer bg-accent-soft"
                    : "cursor-pointer"
              }`}
            >
              <span className="truncate">{option.label}</span>
              {option.detail && (
                <span className="tnum shrink-0 text-xs text-ink-muted">{option.detail}</span>
              )}
            </li>
          ))}
          {results.length === 0 && <li role="presentation" className="px-3 py-2 text-ink-muted">{emptyText}</li>}
        </ul>
      )}
    </div>
  );
}
