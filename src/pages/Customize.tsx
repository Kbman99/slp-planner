import { useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { Check, ChevronDown, ChevronUp, Monitor, Moon, Sun, X } from 'lucide-react';
import { Card, Page } from '../components/Page';
import { NumberInput, TextInput } from '../components/cells';
import { ACCENT_PRESETS, defaultSettings, effectivePalette } from '../lib/defaults';
import { useStore } from '../lib/store';
import { track } from '../lib/telemetry';
import type { DropdownLists, Palette, Settings as SettingsT } from '../lib/types';

const PALETTE_LABELS: [keyof Palette, string][] = [
  ['purple', 'Purple (accent)'],
  ['pink', 'Pink'],
  ['green', 'Green'],
  ['yellow', 'Yellow'],
  ['red', 'Red'],
  ['blue', 'Blue'],
  ['orange', 'Orange'],
  ['offWhite', 'Page background'],
];

const LIST_GROUPS: { tab: string; lists: [keyof DropdownLists, string][] }[] = [
  {
    tab: 'Caseload',
    lists: [
      ['grade', 'Grade'],
      ['meetingType', 'Meeting type'],
      ['perPeriod', 'Per period'],
      ['eligibility', 'Eligibility category'],
      ['goalAreas', 'Goal areas'],
    ],
  },
  { tab: 'Meetings', lists: [['iepStatus', 'Status']] },
  {
    tab: 'Re-evals',
    lists: [
      ['caseloadEvalReason', 'Reason for eval'],
      ['areasOfConcern', 'Areas of concern'],
    ],
  },
  { tab: 'Contact logs', lists: [['contactType', 'Contact type']] },
  { tab: 'Initial evals', lists: [['initialEvalReason', 'Reason for eval']] },
];

export type DayCountKey = 'caseloadEvalDays' | 'initialIepDays' | 'reevalArdDays';

/** Normalize a day-count edit: blank restores the default; values below 1 (or non-finite) are refused. */
export function normalizeDayCount(key: DayCountKey, next: number | null, current: number): number {
  if (next === null) return defaultSettings()[key];
  if (!Number.isFinite(next) || next < 1) return current;
  return Math.round(next);
}

/** Rename one dropdown list option, refusing blank, unchanged, or duplicate values. */
export function renameListItem(items: string[], index: number, raw: string): string[] | null {
  const current = items[index];
  const next = raw.trim();
  if (!next || next === current || items.includes(next)) return null;
  return items.map((x, k) => (k === index ? next : x));
}

function ListEditor({ items, onChange }: { items: string[]; onChange: (v: string[]) => void }) {
  const [draft, setDraft] = useState('');
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= items.length) return;
    const next = [...items];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };
  const addItem = () => {
    const v = draft.trim();
    if (!v || items.includes(v)) return;
    onChange([...items, v]);
    setDraft('');
  };
  return (
    <div className="list-editor">
      {items.map((it, i) => (
        <div className="list-item" key={`${i}-${it}`}>
          <TextInput
            value={it}
            onCommit={(v) => {
              const next = renameListItem(items, i, v);
              if (next) onChange(next);
            }}
          />
          <button
            type="button"
            className="icon-btn"
            title="Move up"
            aria-label={`Move ${it} up`}
            disabled={i === 0}
            onClick={() => move(i, -1)}
          >
            <ChevronUp size={16} strokeWidth={2.2} aria-hidden />
          </button>
          <button
            type="button"
            className="icon-btn"
            title="Move down"
            aria-label={`Move ${it} down`}
            disabled={i === items.length - 1}
            onClick={() => move(i, 1)}
          >
            <ChevronDown size={16} strokeWidth={2.2} aria-hidden />
          </button>
          <button
            type="button"
            className="icon-btn del"
            title="Delete"
            aria-label={`Delete ${it}`}
            onClick={() => onChange(items.filter((_, k) => k !== i))}
          >
            <X size={16} strokeWidth={2.2} aria-hidden />
          </button>
        </div>
      ))}
      <div className="list-item">
        <input
          className="cell-input"
          aria-label="Add an option"
          placeholder="Add an option…"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && addItem()}
        />
        <button type="button" className="btn btn-small" onClick={addItem}>
          Add
        </button>
      </div>
    </div>
  );
}

const ARROW_STEP: Record<string, number | undefined> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

/** The accent choices as round swatches (a radio group), with a small preview of what they color. */
function AccentPicker({ value, onPick }: { value: string; onPick: (color: string) => void }) {
  const checked = ACCENT_PRESETS.findIndex((p) => p.color.toUpperCase() === value.toUpperCase());
  const [focus, setFocus] = useState(Math.max(checked, 0));
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const pick = (i: number) => {
    const p = ACCENT_PRESETS[i];
    setFocus(i);
    if (i === checked) return;
    onPick(p.color);
    track('feature', 'accent', p.name);
  };
  const onKey = (e: KeyboardEvent, i: number) => {
    const step = ARROW_STEP[e.key];
    const n = ACCENT_PRESETS.length;
    let next: number | undefined;
    if (step) next = (i + step + n) % n;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = n - 1;
    if (next === undefined) return;
    e.preventDefault();
    setFocus(next);
    refs.current[next]?.focus();
  };

  return (
    <div className="cz-accent">
      <div className="cz-accent-swatches" role="radiogroup" aria-label="Accent color">
        {ACCENT_PRESETS.map((p, i) => (
          <button
            key={p.name}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={i === checked}
            tabIndex={i === focus ? 0 : -1}
            className="cz-accent-swatch"
            style={{ '--swatch': p.color } as CSSProperties}
            onClick={() => pick(i)}
            onKeyDown={(e) => onKey(e, i)}
            onFocus={() => setFocus(i)}
          >
            <span className="cz-accent-dot" aria-hidden>
              {i === checked && <Check size={18} strokeWidth={3} />}
            </span>
            <span className="cz-accent-name">{p.name}</span>
          </button>
        ))}
      </div>
      <div className="cz-accent-preview" aria-hidden>
        <span className="btn btn-primary btn-small">Log session</span>
        <span className="cz-accent-chip">
          <Check size={14} strokeWidth={2.6} />
          Selected
        </span>
        <span className="cz-accent-link">See this week</span>
      </div>
    </div>
  );
}

/** Look and planner rules: colors, day counts and the dropdown lists. */
export default function Customize() {
  const { data, setSettings } = useStore();
  const s = data.settings;
  const set = <K extends keyof SettingsT>(k: K, v: SettingsT[K]) => setSettings((p) => ({ ...p, [k]: v }));
  const setDayCount = (k: DayCountKey, v: number | null) => {
    const next = normalizeDayCount(k, v, s[k]);
    if (next !== s[k]) set(k, next);
  };
  const palette = effectivePalette(s.palette);

  return (
    <Page title="Customize" subtitle="Colors, planner rules and the options in each dropdown.">
      <div className="cards">
        <Card title="Appearance">
          <div className="seg theme-seg" role="radiogroup" aria-label="Appearance">
            {(
              [
                ['light', 'Light', Sun],
                ['dark', 'Dark', Moon],
                ['system', 'Match computer', Monitor],
              ] as const
            ).map(([v, label, Icon]) => (
              <button
                key={v}
                type="button"
                role="radio"
                aria-checked={s.theme === v}
                className={s.theme === v ? 'on' : ''}
                onClick={() => set('theme', v)}
              >
                <Icon size={16} strokeWidth={2.2} aria-hidden /> {label}
              </button>
            ))}
          </div>
        </Card>

        <Card
          title="Colors"
          actions={
            <button type="button" className="btn btn-quiet btn-small" onClick={() => set('palette', defaultSettings().palette)}>
              Reset to defaults
            </button>
          }
        >
          <AccentPicker value={palette.purple} onPick={(color) => set('palette', { ...palette, purple: color })} />
          <details className="cz-advanced">
            <summary>Advanced colors</summary>
            <p className="muted cz-note">
              Charts and availability use these colors. Purple also highlights buttons, selections and today.
            </p>
            <div className="cz-palette">
              {PALETTE_LABELS.map(([k, label]) => (
                <label className="cz-swatch" key={k}>
                  <input
                    type="color"
                    value={palette[k]}
                    onChange={(e) => set('palette', { ...palette, [k]: e.target.value })}
                  />
                  <span>
                    {label}
                    <small>{palette[k].toUpperCase()}</small>
                  </span>
                </label>
              ))}
            </div>
          </details>
        </Card>

        <Card title="Day counts">
          <p className="muted">Target is your planning date. Lists switch to Legal when the target passes. Your date is a reminder you entered.</p>
          <div className="cz-days">
            <label className="field">
              <span>Re-eval report · Calendar days after consent</span>
              <NumberInput value={s.caseloadEvalDays} onCommit={(v) => setDayCount('caseloadEvalDays', v)} />
            </label>
            <label className="field">
              <span>Initial ARD · Calendar days after the report is locked, up to 30</span>
              <NumberInput value={s.initialIepDays} onCommit={(v) => setDayCount('initialIepDays', v)} />
            </label>
            <label className="field">
              <span>Revision ARD · Calendar days after the re-eval is locked</span>
              <NumberInput value={s.reevalArdDays} onCommit={(v) => setDayCount('reevalArdDays', v)} />
            </label>
            <p className="field-hint">The re-eval count is the legal deadline. The initial ARD’s legal deadline (30 calendar days, or the summer rule) is calculated separately. Check district breaks and summer ESY exceptions against your school calendar.</p>
          </div>
          <p className="field-hint">Initial reports use the Texas 45-school-day rule. Report targets are 5 school days earlier for speech only and 7 for other evaluations.</p>
        </Card>
      </div>

      <h2 className="cz-h2">Dropdown lists</h2>
      <div className="cards">
        {LIST_GROUPS.flatMap((g) =>
          g.lists.map(([key, label]) => (
            <Card key={key} title={`${g.tab} · ${label}`}>
              <ListEditor
                items={s.lists[key]}
                onChange={(v) => setSettings((p) => ({ ...p, lists: { ...p.lists, [key]: v } }))}
              />
            </Card>
          )),
        )}
      </div>
    </Page>
  );
}
