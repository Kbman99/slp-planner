import { ExternalLink } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { openLink } from '../lib/store';

/** Text input that keeps local state while typing and commits on blur / Enter. */
export function TextInput({
  value,
  onCommit,
  placeholder,
  className,
  type = 'text',
}: {
  value: string;
  onCommit: (v: string) => void;
  placeholder?: string;
  className?: string;
  type?: 'text' | 'email' | 'tel' | 'url';
}) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <input
      className={className ?? 'cell-input'}
      type={type}
      value={v}
      placeholder={placeholder}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => v !== value && onCommit(v)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') setV(value);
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
}: {
  value: string;
  onCommit: (v: string) => void;
  placeholder?: string;
  className?: string;
  rows?: number;
}) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <textarea
      className={className ?? 'cell-input cell-textarea'}
      value={v}
      rows={rows}
      placeholder={placeholder}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => v !== value && onCommit(v)}
    />
  );
}

export function NumberInput({
  value,
  onCommit,
  className,
}: {
  value: number | null;
  onCommit: (v: number | null) => void;
  className?: string;
}) {
  const str = value === null || value === undefined ? '' : String(value);
  const [v, setV] = useState(str);
  useEffect(() => setV(str), [str]);
  return (
    <input
      className={className ?? 'cell-input cell-number'}
      inputMode="decimal"
      value={v}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => {
        if (v === str) return;
        const n = v.trim() === '' ? null : Number(v);
        if (n === null || Number.isFinite(n)) onCommit(n);
        else setV(str);
      }}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  );
}

export function DateInput({
  value,
  onCommit,
  className,
}: {
  value: string;
  onCommit: (v: string) => void;
  className?: string;
}) {
  return (
    <input
      className={className ?? 'cell-input cell-date'}
      type="date"
      value={value}
      onChange={(e) => onCommit(e.target.value)}
    />
  );
}

export interface Opt {
  value: string;
  label: string;
}

export const toOpts = (list: readonly string[]): Opt[] => list.map((v) => ({ value: v, label: v }));

export function Select({
  value,
  options,
  onCommit,
  className,
  placeholder = '',
}: {
  value: string;
  options: Opt[];
  onCommit: (v: string) => void;
  className?: string;
  placeholder?: string;
}) {
  // Keep values that are no longer in the list visible instead of silently blanking them.
  const missing = value && !options.some((o) => o.value === value);
  return (
    <select className={className ?? 'cell-input cell-select'} value={value} onChange={(e) => onCommit(e.target.value)}>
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

/** Chip-style multi-select (sheet cells like "Pragmatics, Language"). */
export function MultiSelect({
  value,
  options,
  onCommit,
}: {
  value: string[];
  options: readonly string[];
  onCommit: (v: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  const all = [...options, ...value.filter((v) => !options.includes(v))];
  return (
    <div className="multi" ref={ref}>
      <button type="button" className="multi-btn" onClick={() => setOpen(!open)}>
        {value.length ? value.join(', ') : <span className="muted">—</span>}
      </button>
      {open && (
        <div className="multi-pop">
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
        </div>
      )}
    </div>
  );
}

export function Check({
  value,
  onCommit,
  title,
}: {
  value: boolean;
  onCommit: (v: boolean) => void;
  title?: string;
}) {
  return (
    <input
      type="checkbox"
      className="cell-check"
      checked={value}
      title={title}
      onChange={(e) => onCommit(e.target.checked)}
    />
  );
}

/** Editable URL with an open button. */
export function LinkInput({ value, onCommit }: { value: string; onCommit: (v: string) => void }) {
  return (
    <div className="link-cell">
      <TextInput value={value} onCommit={onCommit} type="url" placeholder="https://…" />
      {value && (
        <button type="button" className="icon-btn" title="Open link" onClick={() => openLink(value)}>
          <ExternalLink size={16} strokeWidth={2.2} />
        </button>
      )}
    </div>
  );
}

/** Horizontal progress bar (the sheet's SPARKLINE bar). */
export function ProgressBar({ value, max, color }: { value: number; max: number; color?: string }) {
  const pct = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  return (
    <div className="pbar" title={`${value} / ${max}`}>
      <div className="pbar-fill" style={{ width: `${pct * 100}%`, background: color ?? 'var(--green)' }} />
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
