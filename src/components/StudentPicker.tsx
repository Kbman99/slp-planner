import { useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type Ref } from 'react';
import { nameMatches } from '../lib/people';
import type { Opt } from './cells';
import './StudentPicker.css';

/**
 * Type-to-filter student picker. Adds a student only on Enter or a click.
 * (A native <select> picks the first name starting with each typed letter and fires onChange
 * right away, so typing "Ja" added two wrong students.)
 */
export function StudentPicker({
  id,
  options,
  onPick,
  placeholder,
  ariaLabel,
  className,
  initialFocus,
  ref,
}: {
  id?: string;
  options: Opt[];
  onPick: (value: string) => void;
  placeholder: string;
  ariaLabel?: string;
  className?: string;
  initialFocus?: boolean;
  ref?: Ref<HTMLInputElement>;
}) {
  const uid = useId();
  const listId = `${uid}-list`;
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);

  const matches = useMemo(() => (query.trim() ? options.filter((o) => nameMatches(o.label, query)) : options), [options, query]);
  const safeActive = Math.min(active, Math.max(matches.length - 1, 0));
  const showList = open && options.length > 0;

  const move = (to: number) => {
    setOpen(true);
    const next = Math.max(0, Math.min(to, matches.length - 1));
    setActive(next);
    listRef.current?.querySelector<HTMLElement>(`[data-index="${next}"]`)?.scrollIntoView({ block: 'nearest' });
  };
  const pick = (value: string) => {
    onPick(value);
    setQuery('');
    setActive(0);
    setOpen(false);
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      move(open ? safeActive + 1 : 0);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      move(safeActive - 1);
    } else if (e.key === 'Enter') {
      if (query) e.preventDefault();
      if (!showList || !matches.length) return;
      e.preventDefault();
      pick(matches[safeActive].value);
    } else if (e.key === 'Escape') {
      // First Esc closes the list or clears the text; only an idle picker lets Esc close what it sits in.
      if (!open && !query) return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      setQuery('');
    } else if (e.key === 'Tab') {
      setOpen(false);
    }
  };

  return (
    <div className={`sp${className ? ` ${className}` : ''}`}>
      <input
        ref={ref}
        id={id}
        className="sp-input"
        type="text"
        role="combobox"
        autoComplete="off"
        spellCheck={false}
        aria-label={ariaLabel}
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showList && matches.length ? `${uid}-opt-${safeActive}` : undefined}
        data-initial-focus={initialFocus ? '' : undefined}
        placeholder={placeholder}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onKeyDown={onKeyDown}
        onMouseDown={() => setOpen((o) => !o)}
        onBlur={() => setOpen(false)}
      />
      {showList && (
        <ul ref={listRef} id={listId} className="sp-list" role="listbox" aria-label={ariaLabel ?? 'Students'} onMouseDown={(e) => e.preventDefault()}>
          {matches.length ? (
            matches.map((o, i) => (
              <li
                key={o.value}
                id={`${uid}-opt-${i}`}
                data-index={i}
                data-value={o.value}
                role="option"
                aria-selected={i === safeActive}
                className="sp-option"
                onMouseEnter={() => setActive(i)}
                onClick={() => pick(o.value)}
              >
                {o.label}
              </li>
            ))
          ) : (
            <li className="sp-empty" role="presentation">No student matches “{query.trim()}”</li>
          )}
        </ul>
      )}
    </div>
  );
}
