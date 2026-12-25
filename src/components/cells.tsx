import { ExternalLink } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties, type Ref } from 'react';
import { createPortal } from 'react-dom';
import { openLink } from '../lib/store';

/** Text input that keeps local state while typing and commits on blur / Enter. */
export function TextInput({
  value,
  onCommit,
  placeholder,
  className,
  type = 'text',
  ariaLabel,
  revertOnEscape = true,
  ref,
}: {
  value: string;
  onCommit: (v: string) => void;
  placeholder?: string;
  className?: string;
  type?: 'text' | 'email' | 'tel' | 'url';
  ariaLabel?: string;
  /** Escape puts the saved value back. */
  revertOnEscape?: boolean;
  ref?: Ref<HTMLInputElement>;
}) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <input
      ref={ref}
      className={className ?? 'cell-input'}
      type={type}
      value={v}
      placeholder={placeholder}
      aria-label={ariaLabel}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => {
        if (v !== value) {
          onCommit(v);
          setV(value);
        }
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (revertOnEscape && e.key === 'Escape') setV(value);
      }}
    />
  );
}

/** Multi-line text; grows while focused. Commits on blur. */
export function TextArea({
  value,
  onCommit,
  placeholder,
  className,
  rows = 1,
  ariaLabel,
}: {
  value: string;
  onCommit: (v: string) => void;
  placeholder?: string;
  className?: string;
  rows?: number;
  ariaLabel?: string;
}) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <textarea
      className={className ?? 'cell-input cell-textarea'}
      value={v}
      rows={rows}
      placeholder={placeholder}
      aria-label={ariaLabel}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => {
        if (v !== value) {
          onCommit(v);
          setV(value);
        }
      }}
    />
  );
}

export function NumberInput({
  value,
  onCommit,
  id,
  className,
  ariaLabel,
}: {
  value: number | null;
  onCommit: (v: number | null) => void;
  /** For a `<label htmlFor>` that can't wrap the input. */
  id?: string;
  className?: string;
  ariaLabel?: string;
}) {
  const str = value === null || value === undefined ? '' : String(value);
  const [v, setV] = useState(str);
  useEffect(() => setV(str), [str]);
  return (
    <input
      id={id}
      className={className ?? 'cell-input cell-number'}
      inputMode="decimal"
      value={v}
      aria-label={ariaLabel}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => {
        if (v === str) return;
        const n = v.trim() === '' ? null : Number(v);
        if (n === null || Number.isFinite(n)) onCommit(n);
        setV(str);
      }}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  );
}

/**
 * Date input. In table cells (no className) an empty date shows a faint "—" instead of the
 * browser's mm/dd/yyyy until the cell is focused.
 */
export function DateInput({
  value,
  onCommit,
  className,
  ariaLabel,
}: {
  value: string;
  onCommit: (v: string) => void;
  className?: string;
  ariaLabel?: string;
}) {
  const input = (
    <input
      className={className ?? 'cell-input cell-date'}
      type="date"
      value={value}
      aria-label={ariaLabel}
      onChange={(e) => onCommit(e.target.value)}
    />
  );
  if (className) return input;
  return (
    <span className="date-cell" data-empty={value ? undefined : ''}>
      {input}
    </span>
  );
}

export interface Opt {
  value: string;
  label: string;
}

export const toOpts = (list: readonly string[]): Opt[] => list.map((v) => ({ value: v, label: v }));

/**
 * Sizes a closed select without measuring its options, which is most of a big table's layout time.
 * One line tall, as before, at any text size; the width has to come from the column.
 */
const FIXED_WIDTH: CSSProperties = { contain: 'size', containIntrinsicSize: '0 1lh' };

export function Select({
  value,
  options,
  onCommit,
  id,
  className,
  placeholder = '',
  ariaLabel,
  describedBy,
  fixedWidth = false,
  ref,
}: {
  value: string;
  options: Opt[];
  onCommit: (v: string) => void;
  id?: string;
  className?: string;
  placeholder?: string;
  ariaLabel?: string;
  /** Id of the element that describes this field. */
  describedBy?: string;
  /** The column or class sets the width, so long option text can't widen it. Renders faster in big tables. */
  fixedWidth?: boolean;
  ref?: Ref<HTMLSelectElement>;
}) {
  // Keep values that are no longer in the list visible instead of silently blanking them.
  const missing = value && !options.some((o) => o.value === value);
  return (
    <select
      ref={ref}
      id={id}
      className={className ?? 'cell-input cell-select'}
      value={value}
      aria-label={ariaLabel}
      aria-describedby={describedBy}
      style={fixedWidth ? FIXED_WIDTH : undefined}
      onChange={(e) => onCommit(e.target.value)}
    >
      <option value="">{placeholder}</option>
      {missing && <option value={value}>{value}</option>}
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/** Room the list needs below its button before it opens upward instead. */
const MULTI_POP_ROOM = 280;

/**
 * Chip-style multi-select (sheet cells like "Pragmatics, Language"). The list is portaled to the
 * app root so a table's scroll box can't clip it, and opens upward near the bottom of the window.
 * Escape, a click outside or tabbing away closes it.
 */
export function MultiSelect({
  value,
  options,
  onCommit,
  ariaLabel,
  placeholder = '—',
}: {
  value: string[];
  options: readonly string[];
  onCommit: (v: string[]) => void;
  ariaLabel?: string;
  /** Shown while nothing is picked. */
  placeholder?: string;
}) {
  const [pos, setPos] = useState<CSSProperties | null>(null);
  const open = pos !== null;
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const inside = (t: EventTarget | null) => !!t && (!!btn.current?.contains(t as Node) || !!pop.current?.contains(t as Node));

  const toggle = () => {
    if (open || !btn.current) return setPos(null);
    const r = btn.current.getBoundingClientRect();
    const below = window.innerHeight - r.bottom;
    const up = below < MULTI_POP_ROOM && r.top > below;
    setPos(up ? { left: r.left, bottom: window.innerHeight - r.top + 4, minWidth: r.width } : { left: r.left, top: r.bottom + 4, minWidth: r.width });
  };

  useEffect(() => {
    if (!open) return;
    pop.current?.querySelector('input')?.focus();
    const down = (e: MouseEvent) => !inside(e.target) && setPos(null);
    // The list is fixed to the window, so it closes rather than drift when its table scrolls.
    const scroll = (e: Event) => !pop.current?.contains(e.target as Node) && setPos(null);
    const resize = () => setPos(null);
    document.addEventListener('mousedown', down);
    document.addEventListener('scroll', scroll, true);
    window.addEventListener('resize', resize);
    return () => {
      document.removeEventListener('mousedown', down);
      document.removeEventListener('scroll', scroll, true);
      window.removeEventListener('resize', resize);
    };
  }, [open]);

  const all = [...options, ...value.filter((v) => !options.includes(v))];
  // React events bubble through the portal, so the wrapper sees the list's keys and focus too.
  return (
    <div
      className="multi"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return;
        // Close just the list, not the dialog it's in.
        e.preventDefault();
        e.stopPropagation();
        setPos(null);
        btn.current?.focus();
      }}
      onBlur={(e) => open && e.relatedTarget && !inside(e.relatedTarget) && setPos(null)}
    >
      <button
        ref={btn}
        type="button"
        className="multi-btn"
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={ariaLabel ? `${ariaLabel}: ${value.length ? value.join(', ') : 'none'}` : undefined}
        onClick={toggle}
      >
        {value.length ? value.join(', ') : <span className="muted">{placeholder}</span>}
      </button>
      {open &&
        createPortal(
          <div className="multi-pop" ref={pop} style={pos} role="group" aria-label={ariaLabel}>
            {all.map((o) => (
              <label key={o}>
                <input
                  type="checkbox"
                  checked={value.includes(o)}
                  onChange={(e) => onCommit(e.target.checked ? [...value, o] : value.filter((x) => x !== o))}
                />
                {o}
              </label>
            ))}
          </div>,
          // An open dialog covers and blocks everything outside it, so the list has to live inside.
          btn.current?.closest('dialog, .app') ?? document.body,
        )}
    </div>
  );
}

export function Check({
  value,
  onCommit,
  ariaLabel,
}: {
  value: boolean;
  onCommit: (v: boolean) => void;
  ariaLabel?: string;
}) {
  return (
    <input
      type="checkbox"
      className="cell-check"
      checked={value}
      aria-label={ariaLabel}
      onChange={(e) => onCommit(e.target.checked)}
    />
  );
}

/** Editable URL with an open button. */
export function LinkInput({ value, onCommit, ariaLabel }: { value: string; onCommit: (v: string) => void; ariaLabel?: string }) {
  return (
    <div className="link-cell">
      <TextInput value={value} onCommit={onCommit} type="url" placeholder="https://…" ariaLabel={ariaLabel} />
      {value && (
        <button type="button" className="icon-btn" title="Open link" aria-label="Open link" onClick={() => openLink(value)}>
          <ExternalLink size={16} strokeWidth={2.2} />
        </button>
      )}
    </div>
  );
}

/** Horizontal progress bar (the sheet's SPARKLINE bar): accent while under way, green when complete. */
export function ProgressBar({ value, max, color, label }: { value: number; max: number; color?: string; label?: string }) {
  const pct = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  return (
    <div
      className="pbar"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={`${value} of ${max}`}
    >
      <div
        className="pbar-fill"
        style={{ width: `${pct * 100}%`, background: color ?? (max > 0 && value >= max ? 'var(--success)' : 'var(--accent)') }}
      />
    </div>
  );
}

/** Copy-to-clipboard button. */
export function CopyButton({ text, label = 'Copy', className = 'btn btn-small' }: { text: string; label?: string; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={className}
      onClick={() =>
        navigator.clipboard.writeText(text).then(() => {
          setDone(true);
          window.setTimeout(() => setDone(false), 1200);
        })
      }
    >
      {done ? 'Copied' : label}
    </button>
  );
}
