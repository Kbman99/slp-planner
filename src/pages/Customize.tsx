import { useState } from 'react';
import { Card, Page } from '../components/Page';
import { NumberInput, TextInput } from '../components/cells';
import { defaultSettings } from '../lib/defaults';
import { useStore } from '../lib/store';
import type { DropdownLists, Palette, Settings as SettingsT } from '../lib/types';

const PALETTE_LABELS: [keyof Palette, string][] = [
  ['purple', 'Purple'],
  ['pink', 'Pink'],
  ['green', 'Green'],
  ['yellow', 'Yellow'],
  ['red', 'Red'],
  ['offWhite', 'Off-white'],
  ['blue', 'Blue'],
  ['orange', 'Orange'],
];

const LIST_GROUPS: { tab: string; lists: [keyof DropdownLists, string][] }[] = [
  {
    tab: 'Caseload tab',
    lists: [
      ['grade', 'Grade'],
      ['meetingType', 'Meeting type'],
      ['perPeriod', 'Per period'],
      ['eligibility', 'Eligibility category'],
      ['goalAreas', 'Goal areas'],
    ],
  },
  { tab: 'IEP meetings tab', lists: [['iepStatus', 'Status']] },
  {
    tab: 'Caseload evals tab',
    lists: [
      ['evalStatus', 'Status'],
      ['caseloadEvalReason', 'Reason for eval'],
      ['areasOfConcern', 'Areas of concern'],
    ],
  },
  { tab: 'Contact logs', lists: [['contactType', 'Contact type']] },
  { tab: 'Initial evals tab', lists: [['initialEvalReason', 'Reason for eval']] },
];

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
              const t = v.trim();
              if (t && t !== it) onChange(items.map((x, k) => (k === i ? t : x)));
            }}
          />
          <button type="button" className="icon-btn" title="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
            ▲
          </button>
          <button
            type="button"
            className="icon-btn"
            title="Move down"
            disabled={i === items.length - 1}
            onClick={() => move(i, 1)}
          >
            ▼
          </button>
          <button
            type="button"
            className="icon-btn del"
            title="Delete"
            onClick={() => onChange(items.filter((_, k) => k !== i))}
          >
            ✕
          </button>
        </div>
      ))}
      <div className="list-item">
        <input
          className="cell-input"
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

/** Look and planner rules: colors, day counts and the dropdown lists. */
export default function Customize() {
  const { data, setSettings } = useStore();
  const s = data.settings;
  const set = <K extends keyof SettingsT>(k: K, v: SettingsT[K]) => setSettings((p) => ({ ...p, [k]: v }));

  return (
    <Page title="Customize" icon="🎨">
      <div className="cards">
        <Card title="🎨 Colors" color="var(--pink)">
          <div className="field theme-pick">
            <span>Appearance</span>
            <div className="seg" role="radiogroup">
              {(
                [
                  ['light', '☀️ Light'],
                  ['dark', '🌙 Dark'],
                  ['system', '💻 Match computer'],
                ] as const
              ).map(([v, label]) => (
                <button
                  key={v}
                  type="button"
                  role="radio"
                  aria-checked={s.theme === v}
                  className={s.theme === v ? 'on' : ''}
                  onClick={() => set('theme', v)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="palette-grid">
            {PALETTE_LABELS.map(([k, label]) => (
              <label className="field" key={k}>
                <span>{label}</span>
                <input
                  type="color"
                  value={s.palette[k]}
                  onChange={(e) => set('palette', { ...s.palette, [k]: e.target.value })}
                />
              </label>
            ))}
          </div>
          <button type="button" className="btn" onClick={() => set('palette', defaultSettings().palette)}>
            Reset colors
          </button>
        </Card>

        <Card title="📅 Day counts" color="var(--blue)">
          <label className="field">
            <span>Days from consent to initial eval due</span>
            <NumberInput value={s.initialEvalDays} onCommit={(v) => set('initialEvalDays', v ?? 0)} />
          </label>
          <label className="field">
            <span>Days from consent to caseload eval IEP due</span>
            <NumberInput value={s.caseloadEvalDays} onCommit={(v) => set('caseloadEvalDays', v ?? 0)} />
          </label>
          <label className="field">
            <span>Days from initial eval due to initial IEP due</span>
            <NumberInput value={s.initialIepDays} onCommit={(v) => set('initialIepDays', v ?? 0)} />
          </label>
        </Card>
      </div>

      <h2>📋 Dropdown lists</h2>
      <div className="cards">
        {LIST_GROUPS.flatMap((g) =>
          g.lists.map(([key, label]) => (
            <Card key={key} title={`${g.tab}: ${label}`} color="var(--purple)">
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
