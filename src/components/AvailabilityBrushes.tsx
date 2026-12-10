import { Check, Eraser, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { useDialogs } from './Dialog';
import { uid } from '../lib/defaults';
import { FREE_SLOT } from '../lib/schedule';
import { useStore } from '../lib/store';
import { track } from '../lib/telemetry';
import type { AvailabilityCategory } from '../lib/types';

/** The paint brush: a category id, FREE_SLOT, or RESET (follow the layer below). */
export const RESET_BRUSH = 'reset';

/** Theme-safe category hues: no greens, ambers or reds (those mean done, owed, danger) and away from the violet accent. */
export const CATEGORY_HUES: { color: string; name: string }[] = [
  { color: '#7a879e', name: 'Slate' },
  { color: '#2ea3bd', name: 'Cyan' },
  { color: '#4c8fd6', name: 'Blue' },
  { color: '#e0679f', name: 'Pink' },
  { color: '#a5876d', name: 'Taupe' },
  { color: '#b35cc2', name: 'Plum' },
  { color: '#3d5f95', name: 'Navy' },
  { color: '#9c6b84', name: 'Mauve' },
];

/** The planner sheet's pastels (and the old grey default), shown as the curated hue nearest in spirit. */
const SHEET_HUES: Record<string, string> = {
  '#e6b8af': '#7a879e',
  '#fff2cc': '#2ea3bd',
  '#cfe2f3': '#4c8fd6',
  '#ead1dc': '#b35cc2',
  '#d9d2e9': '#a5876d',
  '#d9d9d9': '#7a879e',
};

export const catColor = (c: AvailabilityCategory) => SHEET_HUES[c.color.toLowerCase()] ?? c.color;

/** The sheet's "Essential areas", shown in plain words while it still has its default name. */
export const catName = (c: AvailabilityCategory) => (c.name === 'Essential areas' ? 'Core instruction' : c.name || 'Untitled');

export function catUsed(rows: { slots: string[]; days: Partial<Record<string, string[]>> }[], id: string) {
  return rows.some((r) => r.slots.includes(id) || Object.values(r.days).some((s) => s?.includes(id)));
}

/** Sticky brush bar: Free, each category, and Reset; "Edit categories" opens rename / hue / delete / add. */
export function AvailabilityBrushes({ brush, onBrush, resetLabel }: {
  brush: string;
  onBrush: (b: string) => void;
  /** "Use grade" on the every-day layer, "Same as every day" on a weekday. */
  resetLabel: string;
}) {
  const { data, setData, patch } = useStore();
  const { confirm } = useDialogs();
  const cats = data.availabilityCategories;
  const [editing, setEditing] = useState(false);
  const [fresh, setFresh] = useState('');
  const [hueFor, setHueFor] = useState('');
  const group = useRef<HTMLDivElement>(null);

  const brushes = [
    { id: FREE_SLOT, label: 'Free', title: 'Free: nothing scheduled' },
    ...cats.map((c) => ({ id: c.id, label: catName(c), title: catName(c), color: catColor(c) })),
    { id: RESET_BRUSH, label: resetLabel, title: `${resetLabel}: clear what you painted here and follow the layer below` },
  ];

  const onKey = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const i = Math.max(0, brushes.findIndex((b) => b.id === brush));
    const next = brushes[(i + step + brushes.length) % brushes.length]!;
    onBrush(next.id);
    group.current?.querySelector<HTMLElement>(`[data-brush="${next.id}"]`)?.focus();
  };

  const addCategory = () => {
    const used = new Set(cats.map((c) => catColor(c).toLowerCase()));
    const color = (CATEGORY_HUES.find((h) => !used.has(h.color)) ?? CATEGORY_HUES[cats.length % CATEGORY_HUES.length]!).color;
    const id = uid();
    setData((d) => ({ ...d, availabilityCategories: [...d.availabilityCategories, { id, name: 'New category', color }] }));
    setFresh(id);
    onBrush(id);
    track('feature', 'availability', 'add_category');
  };

  const removeCategory = async (c: AvailabilityCategory) => {
    const used = catUsed(data.availability, c.id);
    if (
      used &&
      !(await confirm({
        title: `Delete "${catName(c)}"?`,
        message: 'Times painted with it go back to the layer below (free on a grade).',
        confirmLabel: 'Delete',
        danger: true,
      }))
    )
      return;
    const clear = (s: string[]) => (s.includes(c.id) ? s.map((v) => (v === c.id ? '' : v)) : s);
    setData(
      (d) => ({
        ...d,
        availabilityCategories: d.availabilityCategories.filter((x) => x.id !== c.id),
        availability: d.availability.map((r) => {
          if (!catUsed([r], c.id)) return r;
          const days: typeof r.days = {};
          for (const [k, s] of Object.entries(r.days) as [keyof typeof r.days, string[]][]) days[k] = clear(s);
          return { ...r, slots: clear(r.slots), days };
        }),
      }),
      `Deleted category "${catName(c)}"`,
    );
    if (brush === c.id) onBrush(FREE_SLOT);
  };

  return (
    <div className="av-brushes" data-area="brushes">
      <div className="av-brush-row">
        <div ref={group} className="av-brush-group" role="radiogroup" aria-label="Brush" onKeyDown={onKey}>
          {brushes.map((b) => {
            const on = b.id === brush;
            return (
              <button
                key={b.id}
                type="button"
                role="radio"
                aria-checked={on}
                tabIndex={on ? 0 : -1}
                data-brush={b.id}
                className={`av-brush${on ? ' on' : ''}`}
                title={b.title}
                onClick={() => onBrush(b.id)}
              >
                {b.id === FREE_SLOT ? (
                  <Eraser size={15} strokeWidth={2.2} aria-hidden />
                ) : b.id === RESET_BRUSH ? (
                  <RotateCcw size={15} strokeWidth={2.2} aria-hidden />
                ) : (
                  <span className="av-swatch" style={{ '--cat': 'color' in b ? b.color : undefined } as CSSProperties} aria-hidden />
                )}
                <span className="av-brush-name">{b.label}</span>
              </button>
            );
          })}
        </div>
        <button type="button" className="btn btn-subtle btn-small" aria-expanded={editing} onClick={() => setEditing((v) => !v)}>
          {editing ? <Check size={15} strokeWidth={2.2} aria-hidden /> : <Pencil size={15} strokeWidth={2.2} aria-hidden />}
          {editing ? 'Done' : 'Edit categories'}
        </button>
      </div>

      {editing && (
        <ul className="av-cat-list" aria-label="Categories">
          {cats.map((c) => (
            <li key={c.id} className="av-cat">
              <div className="av-hue-wrap">
                <button
                  type="button"
                  className="av-hue-btn"
                  aria-label={`Color for ${catName(c)}`}
                  aria-expanded={hueFor === c.id}
                  aria-haspopup="true"
                  onClick={() => setHueFor(hueFor === c.id ? '' : c.id)}
                >
                  <span className="av-swatch" style={{ '--cat': catColor(c) } as CSSProperties} aria-hidden />
                </button>
                {hueFor === c.id && (
                  <HuePopover
                    value={catColor(c)}
                    onPick={(color) => {
                      patch('availabilityCategories', c.id, { color });
                      setHueFor('');
                    }}
                    onClose={() => setHueFor('')}
                  />
                )}
              </div>
              <CategoryName
                value={catName(c)}
                focus={fresh === c.id}
                onCommit={(name) => name.trim() && name !== catName(c) && patch('availabilityCategories', c.id, { name: name.trim() })}
              />
              <button type="button" className="icon-btn del" aria-label={`Delete ${catName(c)}`} title="Delete category" onClick={() => void removeCategory(c)}>
                <Trash2 size={16} strokeWidth={2.2} aria-hidden />
              </button>
            </li>
          ))}
          <li>
            <button type="button" className="btn btn-quiet btn-small" onClick={addCategory}>
              <Plus size={15} strokeWidth={2.2} aria-hidden /> Add category
            </button>
          </li>
        </ul>
      )}
    </div>
  );
}

function CategoryName({ value, focus, onCommit }: { value: string; focus: boolean; onCommit: (v: string) => void }) {
  const [v, setV] = useState(value);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => setV(value), [value]);
  useEffect(() => {
    if (!focus) return;
    ref.current?.focus();
    ref.current?.select();
  }, [focus]);
  return (
    <input
      ref={ref}
      className="av-cat-name"
      aria-label="Category name"
      value={v}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => onCommit(v)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') setV(value);
      }}
    />
  );
}

function HuePopover({ value, onPick, onClose }: { value: string; onPick: (c: string) => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[aria-pressed="true"], button')?.focus();
    const away = (e: PointerEvent) => {
      if (!ref.current?.parentElement?.contains(e.target as Node)) onClose();
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [onClose]);
  return (
    <div
      ref={ref}
      className="av-hue-pop"
      role="group"
      aria-label="Colors"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      {CATEGORY_HUES.map((h) => (
        <button
          key={h.color}
          type="button"
          className="av-hue"
          aria-label={h.name}
          title={h.name}
          aria-pressed={h.color === value.toLowerCase()}
          style={{ '--cat': h.color } as CSSProperties}
          onClick={() => onPick(h.color)}
        />
      ))}
    </div>
  );
}
