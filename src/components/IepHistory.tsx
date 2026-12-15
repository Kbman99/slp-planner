import { DueDate } from './DueDate';
import { cycleMark } from '../lib/dueMarks';
import { useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, FileClock } from 'lucide-react';
import { fmtDate, todayISO } from '../lib/dates';
import { iepDraft, iepError, saveIep, snapshotGoals, type IepDraft } from '../lib/iepHistory';
import { useStore } from '../lib/store';
import { SETTING_OPTIONS, type IepMeeting, type IepSnapshot, type Student } from '../lib/types';
import { FormDrawer } from './FormDrawer';
import { useDiscardGuard } from './discardGuard';
import './iepHistory.css';

type Props = { student: Student; meeting?: IepMeeting; onReviewGoals?: (studentId: string) => void };
const range = (iep: IepSnapshot) => `${fmtDate(iep.start)} – ${fmtDate(iep.end)}`;

function Goals({ value }: { value: Pick<IepSnapshot, 'goals' | 'goalAreas'> }) {
  return <div className="ih-goals">
    {value.goalAreas.length > 0 && <strong>{value.goalAreas.join(' · ')}</strong>}
    {!value.goals.length && <span className="muted">No active goals on this date</span>}
    {value.goals.map(g => <details key={g.id}>
      <summary>{[g.goal, g.nickname].filter(Boolean).join(' · ') || 'Goal'}</summary>
      {g.fullGoal && <p>{g.fullGoal}</p>}
      {g.targets.length > 0 && <ul>{g.targets.map((target, i) => <li key={i}>{target}</li>)}</ul>}
    </details>)}
  </div>;
}

export function IepHistory({ student, onReviewGoals }: Props) {
  const [current, ...past] = student.ieps ?? [];
  return <div className="ih-history no-print">
    <div className="ih-line">
      <FileClock size={17} aria-hidden />
      <strong>{current ? 'Current IEP' : 'IEP history'}</strong>
      <span className="muted">{current ? range(current) : 'No saved IEPs'}</span>
      <IepAction student={student} onReviewGoals={onReviewGoals} />
    </div>
    {past.length > 0 && <details className="ih-past">
      <summary>Past IEPs ({past.length})</summary>
      {past.map(iep => <details key={iep.start}>
        <summary>{range(iep)}</summary>
        <dl>
          <dt>Service minutes</dt><dd>{iep.serviceMinutes ?? '—'}</dd>
          <dt>Sessions per period</dt><dd>{iep.sessionsPerPeriod ?? '—'} · {iep.perPeriod || '—'}</dd>
          <dt>Setting</dt><dd>{iep.iepSetting || '—'}</dd>
          <dt>Primary eligibility</dt><dd>{iep.primaryEligibility || '—'}</dd>
          <dt>Secondary eligibility</dt><dd>{iep.secondaryEligibility || '—'}</dd>
          <dt>Speech only</dt><dd>{iep.speechOnly ? 'Yes' : 'No'}</dd>
          <dt>Goals</dt><dd><Goals value={iep} /></dd>
        </dl>
      </details>)}
    </details>}
  </div>;
}

export function IepAction(props: Props) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="btn btn-small" onClick={() => setOpen(true)}>Update IEP</button>
    {open && createPortal(
      <div onSubmit={e => e.stopPropagation()}>
        <IepEditor {...props} close={() => setOpen(false)} />
      </div>, document.querySelector('.app') ?? document.body)}
  </>;
}

function IepEditor({ student, meeting, onReviewGoals, close }: Props & { close: () => void }) {
  const { data, setData } = useStore();
  const current = student.ieps?.[0];
  const latest = meeting ?? data.iepMeetings.filter(m => m.person === student.id && m.done &&
    ['Annual', 'Revision'].includes(m.meetingType) && m.date <= todayISO() && m.date > (current?.start ?? ''))
    .sort((a, b) => b.date.localeCompare(a.date))[0];
  const [capture, setCapture] = useState(false);
  const [initial] = useState(() => iepDraft(student, latest));
  const [original] = useState(() => ({ ...initial, start: '', end: student.annualDue }));
  const [newDraft, setNewDraft] = useState(initial);
  const [recordDraft, setRecordDraft] = useState(original);
  const [draft, setDraft] = capture ? [recordDraft, setRecordDraft] : [newDraft, setNewDraft];
  const [failed, setFailed] = useState(false);
  const edit = (fields: Partial<IepDraft>) => setDraft(prev => ({ ...prev, ...fields }));
  const newDirty = JSON.stringify(initial) !== JSON.stringify(newDraft);
  const dirty = newDirty || (!current && JSON.stringify(original) !== JSON.stringify(recordDraft));
  const cancel = useDiscardGuard(dirty, close, 'IEP');
  const review = useDiscardGuard(dirty, () => { close(); onReviewGoals?.(student.id); }, 'IEP');
  const error = iepError(student, draft);
  const lists = data.settings.lists;
  const row = (label: string, before: ReactNode, input: ReactNode) =>
    <div className="ih-row"><span>{label}</span><div>{before === '' || before == null ? '—' : before}</div><div className="field">{input}</div></div>;
  const number = (key: 'serviceMinutes' | 'sessionsPerPeriod', label: string) =>
    row(label, (current ?? initial)[key], <input type="number" min="0" step="any" aria-label={label}
      value={draft[key] ?? ''} onChange={e => edit({ [key]: e.target.value === '' ? null : e.target.valueAsNumber })} />);
  const select = (key: 'perPeriod' | 'primaryEligibility' | 'secondaryEligibility', label: string, options: string[]) =>
    row(label, (current ?? initial)[key], <select aria-label={label} value={draft[key]} onChange={e => edit({ [key]: e.target.value })}>
      <option value="">Not set</option>
      {[...new Set([...options, draft[key]])].filter(Boolean).map(v => <option key={v}>{v}</option>)}
    </select>);
  return <FormDrawer wide className="ih-editor" title={`Update IEP · ${student.firstName} ${student.lastName}`}
    onCancel={cancel} submit={{ label: capture ? 'Save current IEP' : 'Save IEP', disabled: !!error }}
    onSubmit={() => {
      const saved = setData(d => saveIep(d, student.id, draft, todayISO(), capture ? 'record' : 'new'),
        capture ? 'Saved current IEP' : 'Updated IEP');
      if (!saved) setFailed(true);
      else if (capture && newDirty) {
        setCapture(false);
        setFailed(false);
      } else close();
    }}>
    {!current && <div className="ih-intro">
      <span>{capture ? 'Enter the original dates. Saving this copy leaves the student profile unchanged.' : 'Save a copy of the current IEP before entering the new one.'}</span>
      <button type="button" className="link-btn" onClick={() => {
        setCapture(!capture);
        setFailed(false);
      }}>{capture ? 'Back to new IEP' : 'Record current IEP'}</button>
    </div>}
    <div className="drawer-field-pair">
      <label className="field">Start date (ARD)<input data-initial-focus="" type="date" required max={todayISO()}
        value={draft.start} onChange={e => edit({ start: e.target.value })} /></label>
      <label className="field">End date (next annual)<input type="date" required value={draft.end}
        onChange={e => edit({ end: e.target.value })} /></label>
    </div>
    {capture && draft.end && draft.end === student.annualDue && <p className="field-hint">
      From the annual IEP record · <DueDate mark={cycleMark(student, 'annual')} both />
    </p>}
    <p className="field-hint" role="status">{error || (current && draft.start < current.end
      ? `The current IEP will end on ${fmtDate(draft.start)}. Planner deadlines stay unchanged.`
      : 'Saving these dates won’t change planner deadlines.')}</p>
    <div className="ih-table">
      <div className="ih-row ih-heading"><span>Review</span><div>{current ? 'Current IEP' : 'Student profile'}
        {current && <small>{range(current)}</small>}</div><div>{capture ? 'Current IEP' : 'New IEP'}</div></div>
      {number('serviceMinutes', 'Service minutes')}
      {number('sessionsPerPeriod', 'Sessions per period')}
      {select('perPeriod', 'Per period', lists.perPeriod)}
      {row('Setting', (current ?? initial).iepSetting, <>
        <input aria-label="Setting" list="iep-settings" value={draft.iepSetting} placeholder="Choose or type" onChange={e => edit({ iepSetting: e.target.value })} />
        <datalist id="iep-settings">{SETTING_OPTIONS.map(v => <option key={v}>{v}</option>)}</datalist>
      </>)}
      {select('primaryEligibility', 'Primary eligibility', lists.eligibility)}
      {select('secondaryEligibility', 'Secondary eligibility', lists.eligibility)}
      {row('Speech only', (current ?? initial).speechOnly ? 'Yes' : 'No', <label className="ih-check">
        <input type="checkbox" aria-label="Speech only" checked={draft.speechOnly} onChange={e => edit({ speechOnly: e.target.checked })} />
        {draft.speechOnly ? 'Yes' : 'No'}</label>)}
      {row('Goals', <Goals value={current ?? snapshotGoals(data, student, initial.start)} />,
        draft.start ? <Goals value={snapshotGoals(data, student, draft.start)} /> : 'Choose an ARD date')}
    </div>
    <div className="ih-intro">
      <span>This IEP will include goals active on the ARD date. Review them before saving.</span>
      {onReviewGoals && <button type="button" className="link-btn" onClick={review}>Review goals <ArrowRight size={14} /></button>}
    </div>
    {failed && <p role="alert">Check the IEP dates and try saving again.</p>}
  </FormDrawer>;
}
