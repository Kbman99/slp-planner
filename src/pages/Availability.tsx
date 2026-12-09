import { Check as CheckIcon, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useDialogs } from '../components/Dialog';
import { Card, Page } from '../components/Page';
import { Check, TextInput } from '../components/cells';
import { useStore } from '../lib/store';
import { AVAILABILITY_SLOT_COUNT, uid } from '../lib/defaults';
import { activeStudents, fullName } from '../lib/people';
import type { AvailabilityRow } from '../lib/types';
import { deletedLabel } from '../lib/undo';

const AVAILABLE_COLOR = 'color-mix(in srgb, var(--green) 28%, var(--mix-base))';

/** "8:00", "8:15", … "2:30" (school-day clock, no am/pm). */
const SLOT_LABELS = Array.from({ length: AVAILABILITY_SLOT_COUNT }, (_, i) => {
  const m = 8 * 60 + 15 * i;
  const h = Math.floor(m / 60);
  return `${h > 12 ? h - 12 : h}:${String(m % 60).padStart(2, '0')}`;
});

const GRADE_ALIASES: Record<string, string> = {
  k: 'k',
  kg: 'k',
  kinder: 'k',
  kindergarten: 'k',
  pk: 'pk',
  prek: 'pk',
  preschool: 'pk',
  prekindergarten: 'pk',
};

/** Loose grade key so a student's "K" finds the "KG" row and "1" finds "1st". */
function gradeKey(g: string): string {
  const s = g.toLowerCase().replace(/[^a-z0-9]/g, '');
  const n = /^(\d+)(st|nd|rd|th)?$/.exec(s);
  if (n) return String(Number(n[1]));
  return GRADE_ALIASES[s] ?? s;
}

const blankSlots = () => Array<string>(AVAILABILITY_SLOT_COUNT).fill('');

export default function Availability() {
  const { data, setData, patch, remove } = useStore();
  const { confirm } = useDialogs();
  const cats = data.availabilityCategories;
  const [brush, setBrush] = useState<string>(cats[0]?.id ?? '');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const painting = useRef(false);

  useEffect(() => {
    const stop = () => {
      painting.current = false;
    };
    window.addEventListener('mouseup', stop);
    return () => window.removeEventListener('mouseup', stop);
  }, []);

  const colorOf = new Map(cats.map((c) => [c.id, c]));
  const gradeRows = data.availability.filter((r) => r.kind === 'grade');
  const studentRows = data.availability.filter((r) => r.kind === 'student');
  const gradeByKey = new Map(gradeRows.filter((r) => r.grade).map((r) => [gradeKey(r.grade), r]));

  const paint = (rowId: string, i: number) =>
    setData((d) => {
      const row = d.availability.find((r) => r.id === rowId);
      if (!row || (row.slots[i] ?? '') === brush) return d;
      const slots = Array.from({ length: AVAILABILITY_SLOT_COUNT }, (_, j) => (j === i ? brush : (row.slots[j] ?? '')));
      return { ...d, availability: d.availability.map((r) => (r.id === rowId ? { ...r, slots } : r)) };
    });

  const addRow = (kind: AvailabilityRow['kind']) =>
    setData((d) => ({
      ...d,
      availability: [...d.availability, { id: uid(), kind, grade: '', studentName: '', teacher: '', slots: blankSlots() }],
    }));

  const removeRow = async (r: AvailabilityRow) => {
    if (r.slots.some(Boolean) && !(await confirm({ title: 'Remove this row?', message: 'Its painted times are removed too.', confirmLabel: 'Remove', danger: true }))) return;
    remove('availability', r.id, deletedLabel('availability row', r.kind === 'student' ? r.studentName : r.grade && `Grade ${r.grade}`));
    if (selected.has(r.id)) {
      const next = new Set(selected);
      next.delete(r.id);
      setSelected(next);
    }
  };

  const have = new Set(studentRows.map((r) => r.studentName.trim().toLowerCase()));
  const missing = activeStudents(data).filter((s) => !have.has(fullName(s).toLowerCase()));
  const addCaseload = () =>
    setData((d) => ({
      ...d,
      availability: [
        ...d.availability,
        ...missing.map((s) => ({
          id: uid(),
          kind: 'student' as const,
          grade: s.grade,
          studentName: fullName(s),
          teacher: s.teacher,
          slots: blankSlots(),
        })),
      ],
    }));

  const addCategory = () => {
    const id = uid();
    setData((d) => ({
      ...d,
      availabilityCategories: [...d.availabilityCategories, { id, name: 'New category', color: '#d9d9d9' }],
    }));
    setBrush(id);
  };

  const removeCategory = async (id: string) => {
    const name = cats.find((c) => c.id === id)?.name;
    const used = data.availability.some((r) => r.slots.includes(id));
    if (used && !(await confirm({ title: 'Remove this category?', message: 'Cells painted with it become available.', confirmLabel: 'Remove', danger: true }))) return;
    setData((d) => ({
      ...d,
      availabilityCategories: d.availabilityCategories.filter((c) => c.id !== id),
      availability: d.availability.map((r) =>
        r.slots.includes(id) ? { ...r, slots: r.slots.map((s) => (s === id ? '' : s)) } : r,
      ),
    }), `Deleted category${name ? ` "${name}"` : ''}`);
    if (brush === id) setBrush('');
  };

  const toggleSelected = (id: string, on: boolean) => {
    const next = new Set(selected);
    if (on) next.add(id);
    else next.delete(id);
    setSelected(next);
  };

  const chosen = studentRows.filter((r) => selected.has(r.id));
  const openSlots = SLOT_LABELS.map((_, i) => chosen.every((r) => !colorOf.has(r.slots[i] ?? '')));

  const slotCells = (r: AvailabilityRow) =>
    SLOT_LABELS.map((label, i) => {
      const cat = colorOf.get(r.slots[i] ?? '');
      return (
        <td
          key={i}
          className={`av-slot${i % 4 === 0 ? ' av-hour' : ''}`}
          style={{ background: cat ? cat.color : AVAILABLE_COLOR }}
          title={`${label} · ${cat ? cat.name : 'Available'}`}
          onMouseDown={(e) => {
            e.preventDefault();
            painting.current = true;
            paint(r.id, i);
          }}
          onMouseEnter={() => painting.current && paint(r.id, i)}
        />
      );
    });

  const slotHeaders = SLOT_LABELS.map((l, i) => (
    <th key={l} className={`av-slot-head${i % 4 === 0 ? ' av-hour' : ''}`}>
      {l}
    </th>
  ));

  return (
    <Page
      title="Availability"
      stats={<span className="muted">Pick a color, then click and drag across the grid to paint times.</span>}
    >
      <Card title="Color key" className="av-key-card">
        <div className="av-key">
          <button
            type="button"
            className={`av-chip${brush === '' ? ' active' : ''}`}
            onClick={() => setBrush('')}
            title="Paint cells back to available"
          >
            <span className="av-swatch" style={{ background: AVAILABLE_COLOR }} />
            Available (eraser)
          </button>
          {cats.map((c) => (
            <div key={c.id} className={`av-chip${brush === c.id ? ' active' : ''}`} onClick={() => setBrush(c.id)}>
              <input
                type="color"
                className="av-color"
                value={c.color}
                title="Change color"
                onChange={(e) => patch('availabilityCategories', c.id, { color: e.target.value })}
              />
              <TextInput
                className="av-name"
                value={c.name}
                onCommit={(v) => patch('availabilityCategories', c.id, { name: v })}
              />
              <button
                type="button"
                className="icon-btn del"
                title="Remove category"
                onClick={(e) => {
                  e.stopPropagation();
                  removeCategory(c.id);
                }}
              >
                <X size={16} strokeWidth={2.2} />
              </button>
            </div>
          ))}
          <button type="button" className="btn btn-small" onClick={addCategory}>
            + Add category
          </button>
        </div>
      </Card>

      <Card title="Grade levels" className="av-card">
        <div className="table-scroll">
          <table className="grid av-grid">
            <thead>
              <tr>
                <th className="sticky av-label-head">Grade</th>
                {slotHeaders}
                <th />
              </tr>
            </thead>
            <tbody>
              {gradeRows.map((r) => (
                <tr key={r.id}>
                  <td className="sticky av-label">
                    <TextInput value={r.grade} placeholder="Grade" onCommit={(v) => patch('availability', r.id, { grade: v })} />
                  </td>
                  {slotCells(r)}
                  <td>
                    <button type="button" className="icon-btn del" title="Remove row" onClick={() => removeRow(r)}>
                      <Trash2 size={16} strokeWidth={2.2} />
                    </button>
                  </td>
                </tr>
              ))}
              {!gradeRows.length && (
                <tr>
                  <td className="empty" colSpan={AVAILABILITY_SLOT_COUNT + 2}>
                    No grade rows yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="row av-actions">
          <button type="button" className="btn btn-small" onClick={() => addRow('grade')}>
            + Add grade row
          </button>
        </div>
      </Card>

      <Card title="Students" className="av-card">
        <div className="table-scroll">
          <table className="grid av-grid">
            <thead>
              <tr>
                <th className="sticky av-label-head" title="Tick students to find times when they are all available">
                  Student
                </th>
                <th>Teacher</th>
                <th>Gr.</th>
                {slotHeaders}
                <th />
              </tr>
            </thead>
            <tbody>
              {studentRows.map((r) => {
                const match = r.grade ? gradeByKey.get(gradeKey(r.grade)) : undefined;
                return (
                  <tr key={r.id} className={selected.has(r.id) ? 'av-selected' : undefined}>
                    <td className="sticky av-label">
                      <div className="av-student">
                        <Check value={selected.has(r.id)} onCommit={(v) => toggleSelected(r.id, v)} title="Include in open times" />
                        <TextInput
                          value={r.studentName}
                          placeholder="Student name"
                          onCommit={(v) => patch('availability', r.id, { studentName: v })}
                        />
                      </div>
                    </td>
                    <td className="av-teacher">
                      <TextInput value={r.teacher} onCommit={(v) => patch('availability', r.id, { teacher: v })} />
                    </td>
                    <td className="av-grade">
                      <TextInput value={r.grade} onCommit={(v) => patch('availability', r.id, { grade: v })} />
                    </td>
                    {slotCells(r)}
                    <td className="av-row-actions">
                      <button
                        type="button"
                        className="btn btn-small"
                        disabled={!match}
                        title={match ? `Copy the ${match.grade} row's times` : 'No grade row matches this grade'}
                        onClick={() => match && patch('availability', r.id, { slots: [...match.slots] })}
                      >
                        Copy from grade
                      </button>
                      <button type="button" className="icon-btn del" title="Remove row" onClick={() => removeRow(r)}>
                        <Trash2 size={16} strokeWidth={2.2} />
                      </button>
                    </td>
                  </tr>
                );
              })}
              {!studentRows.length && (
                <tr>
                  <td className="empty" colSpan={AVAILABILITY_SLOT_COUNT + 4}>
                    No students yet. Add your caseload below.
                  </td>
                </tr>
              )}
              {chosen.length > 0 && (
                <tr className="av-open-row">
                  <td className="sticky av-label">
                    Open for all {chosen.length} selected
                  </td>
                  <td />
                  <td />
                  {openSlots.map((open, i) => (
                    <td
                      key={i}
                      className={`av-slot av-open${open ? ' yes' : ''}${i % 4 === 0 ? ' av-hour' : ''}`}
                      title={`${SLOT_LABELS[i]} · ${open ? 'Everyone available' : 'Someone is busy'}`}
                    >
                      {open ? <CheckIcon size={16} strokeWidth={2.2} /> : ''}
                    </td>
                  ))}
                  <td>
                    <button type="button" className="btn btn-small" onClick={() => setSelected(new Set())}>
                      Clear
                    </button>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="row av-actions">
          <button type="button" className="btn btn-small" onClick={() => addRow('student')}>
            + Add student row
          </button>
          <button
            type="button"
            className="btn btn-small btn-primary"
            disabled={!missing.length}
            onClick={addCaseload}
            title={missing.length ? missing.map(fullName).join(', ') : 'Every active caseload student already has a row'}
          >
            + Add caseload students{missing.length ? ` (${missing.length})` : ''}
          </button>
        </div>
      </Card>
    </Page>
  );
}
