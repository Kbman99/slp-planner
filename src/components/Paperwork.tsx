import { useState, type ReactNode } from 'react';
import { Check, ChevronDown, ChevronRight, Plus } from 'lucide-react';
import { useStore, type Store } from '../lib/store';
import { deletedLabel } from '../lib/undo';
import { taskEnd, track, useTask } from '../lib/telemetry';
import { SaveGate } from './SaveGate';
import { useDialogs } from './Dialog';
import { useNav } from '../lib/nav';
import { newCaseloadEval, newIepMeeting, uid } from '../lib/defaults';
import { fmtDate, fmtDowMD, todayISO } from '../lib/dates';
import {
  CASELOAD_EVAL_CHECKLIST_ITEMS,
  EVAL_STAGE_LABEL,
  IEP_CHECKLIST_ITEMS,
  iepChecklistProgress,
  nextIepDates,
  slpSendsIepNotice,
  caseloadEvalIepDue,
  caseloadEvalStage,
  checklistProgress,
  evalDone,
  iepMeetingDue,
  reportNotExpected,
} from '../lib/evals';
import { DISMISSAL_REASONS, QUARTERS, type CaseloadEval, type IepMeeting, type Quarter, type Student } from '../lib/types';
import { Card } from './Page';
import { MeetingFollowUp } from './MeetingFollowUp';
import { MultiSelect, ProgressBar } from './cells';

/**
 * One student's paperwork: IEP meetings, re-evaluations and progress-report checkboxes.
 * Edits write to the same records the IEP Meetings, Caseload Evals and Progress Reports tabs use.
 */
export function PaperworkCard({ student }: { student: Student }) {
  const { data, add, patch, remove, setData } = useStore();
  const { confirm } = useDialogs();
  const { go } = useNav();
  const [open, setOpen] = useState('');
  const toggle = (id: string) => setOpen((o) => (o === id ? '' : id));

  // Meetings may reference the initial eval this student came from.
  const ids = new Set([student.id, ...data.initialEvals.filter((e) => e.addedStudentId === student.id).map((e) => e.id)]);
  const meetings = data.iepMeetings
    .filter((m) => ids.has(m.person))
    .sort((a, b) => Number(a.done) - Number(b.done) || (a.date || '9999').localeCompare(b.date || '9999'));
  const evals = data.caseloadEvals
    .filter((e) => e.studentId === student.id)
    .sort((a, b) => Number(evalDone(a)) - Number(evalDone(b)) || b.consentDate.localeCompare(a.consentDate));

  const addMeeting = () => {
    const m: IepMeeting = { ...newIepMeeting(), person: student.id, meetingType: student.meetingType, status: 'Tentative' };
    add('iepMeetings', m);
    setOpen(m.id);
  };
  const addEval = () => {
    const e: CaseloadEval = {
      ...newCaseloadEval(),
      studentId: student.id,
      reasons: student.meetingType === 'Triennial' ? ['Triennial'] : [],
      areasOfConcern: student.goalAreas,
    };
    add('caseloadEvals', e);
    setOpen(e.id);
  };

  const reports = data.progressReports[student.id] ?? {};
  const setReport = (q: Quarter, p: { written?: boolean; sent?: boolean }) =>
    setData((d) => {
      const cur = d.progressReports[student.id] ?? {};
      const mark = { written: false, sent: false, notes: '', ...cur[q], ...p };
      return { ...d, progressReports: { ...d.progressReports, [student.id]: { ...cur, [q]: mark } } };
    });

  return (
    <Card
      title="Paperwork"
      actions={
        <span className="pw-head-actions no-print">
          <button type="button" className="btn btn-small" onClick={addMeeting}>
            <Plus size={16} strokeWidth={2.2} /> IEP meeting
          </button>
          <button type="button" className="btn btn-small" onClick={addEval}>
            <Plus size={16} strokeWidth={2.2} /> Re-eval
          </button>
        </span>
      }
      className="pw"
    >
      <h3 className="pw-sub">
        IEP meetings
        <button type="button" className="link-btn" onClick={() => go('iep')}>
          All meetings
        </button>
      </h3>
      {meetings.length === 0 && <p className="muted">No IEP meetings yet.</p>}
      {meetings.map((m) => {
        const p = iepChecklistProgress(data, m);
        const due = iepMeetingDue(data, m);
        const next = nextIepDates(data, m);
        const set = (x: Partial<IepMeeting>) => patch('iepMeetings', m.id, x);
        return (
          <div key={m.id} className={`pw-item${m.done ? ' pw-done' : ''}`}>
            <div className="pw-line">
              <label className="pw-check" title="Meeting done">
                <input type="checkbox" checked={m.done} onChange={(e) => set({ done: e.target.checked })} />
                Done
              </label>
              <button type="button" className="pw-summary" onClick={() => toggle(m.id)}>
                <b>{m.date ? fmtDowMD(m.date) : 'No date yet'}</b>
                <span>{m.meetingType || 'Meeting'}</span>
                {m.status && <span className="muted">{m.status}</span>}
                {due && <span className="muted">IEP due {fmtDate(due)}</span>}
                <span className="pw-bar">
                  <ProgressBar value={p.value} max={p.max} />
                </span>
                <span className="muted">{m.ready ? 'Ready' : `${p.value}/${p.max}`}</span>
                <span className="pw-caret">{open === m.id ? <ChevronDown size={16} strokeWidth={2.2} /> : <ChevronRight size={16} strokeWidth={2.2} />}</span>
              </button>
            </div>
            {open === m.id && (
              <div className="pw-detail">
                <div className="pw-fields">
                  <Field label="Meeting date">
                    <input type="date" value={m.date} onChange={(e) => set({ date: e.target.value })} />
                  </Field>
                  <Field label="Meeting type">
                    <ListSelect value={m.meetingType} options={data.settings.lists.meetingType} onChange={(meetingType) => set({ meetingType })} />
                  </Field>
                  <Field label="Status">
                    <ListSelect value={m.status} options={data.settings.lists.iepStatus} onChange={(status) => set({ status })} />
                  </Field>
                </div>
                <div className="pw-chips">
                  {IEP_CHECKLIST_ITEMS.filter(([k]) => k !== 'sentNotice' || slpSendsIepNotice(data, m.person)).map(([k, label]) => (
                    <Chip key={k} on={m.checklist[k]} onClick={() => set({ checklist: { ...m.checklist, [k]: !m.checklist[k] } })}>
                      {label}
                    </Chip>
                  ))}
                  <Chip on={m.ready} ready onClick={() => set({ ready: !m.ready })}>
                    I'm ready
                  </Chip>
                </div>
                {m.done && (
                  <MeetingFollowUp data={data} meeting={m} onChange={set}>
                    {next && (
                      <p className="field-hint iep-after-note">
                        After this meeting: {[next.dates.annualDue && `annual ${fmtDate(next.dates.annualDue)}`, next.dates.triennialDue && `triennial ${fmtDate(next.dates.triennialDue)}`, next.dates.transferIepDone && 'transfer IEP done'].filter(Boolean).join(', ')}.{' '}
                        <button type="button" className="link-btn" onClick={() => patch('students', next.studentId, next.dates)}>
                          Update {student.firstName || 'the student'}’s dates
                        </button>
                      </p>
                    )}
                  </MeetingFollowUp>
                )}
                <Notes value={m.notes} onChange={(notes) => set({ notes })} />
                <div className="pw-actions">
                  <button
                    type="button"
                    className="btn btn-small btn-danger"
                    onClick={async () => (await confirm({ title: 'Delete this IEP meeting?', confirmLabel: 'Delete', danger: true })) && remove('iepMeetings', m.id, deletedLabel('IEP meeting', student.firstName))}
                  >
                    Delete meeting
                  </button>
                </div>
              </div>
            )}
          </div>
        );
      })}

      <h3 className="pw-sub">
        Re-evaluations
        <button type="button" className="link-btn" onClick={() => go('caseloadEvals')}>
          All caseload evals
        </button>
      </h3>
      {evals.length === 0 && <p className="muted">No re-evaluations.</p>}
      {evals.map((ev) => {
        const p = checklistProgress(ev.checklist);
        const stage = caseloadEvalStage(ev);
        const iepDue = caseloadEvalIepDue(ev, data);
        const set = (x: Partial<CaseloadEval>) => patch('caseloadEvals', ev.id, x);
        // Consent has one truth: the date drives the "Consent" item (and ticking it fills today's date).
        const toggleItem = (k: keyof CaseloadEval['checklist']) => {
          const on = !ev.checklist[k];
          if (k === 'consent') set({ checklist: { ...ev.checklist, consent: on }, consentDate: on ? ev.consentDate || todayISO() : '' });
          else set({ checklist: { ...ev.checklist, [k]: on } });
        };
        return (
          <div key={ev.id} className={`pw-item${stage === 'done' ? ' pw-done' : ''}`}>
            <div className="pw-line">
              <button type="button" className="pw-summary" onClick={() => toggle(ev.id)}>
                <b>{ev.reasons.join(', ') || 'Re-eval'}</b>
                <span>{EVAL_STAGE_LABEL[stage]}</span>
                {ev.consentDate && <span className="muted">consent {fmtDate(ev.consentDate)}</span>}
                {iepDue && <span className="muted">IEP due {fmtDate(iepDue)}</span>}
                {ev.peerReviewBy && <span className="muted">peer review by {fmtDate(ev.peerReviewBy)}</span>}
                <span className="pw-bar">
                  <ProgressBar value={p.value} max={p.max} />
                </span>
                <span className="muted">
                  {p.value} of {p.max}
                  {ev.ready && stage !== 'done' ? ' · Ready for the IEP meeting' : ''}
                </span>
                <span className="pw-caret">{open === ev.id ? <ChevronDown size={16} strokeWidth={2.2} /> : <ChevronRight size={16} strokeWidth={2.2} />}</span>
              </button>
            </div>
            {open === ev.id && (
              <div className="pw-detail">
                <div className="pw-fields">
                  <Field label="Consent received">
                    <input
                      type="date"
                      value={ev.consentDate}
                      onChange={(e) => set({ consentDate: e.target.value, checklist: { ...ev.checklist, consent: !!e.target.value } })}
                    />
                  </Field>
                  <Field label="Send to peer review by">
                    <input type="date" value={ev.peerReviewBy} onChange={(e) => set({ peerReviewBy: e.target.value })} />
                  </Field>
                  <Field label="Assessment given">
                    <input type="date" value={ev.assessmentDate} onChange={(e) => set({ assessmentDate: e.target.value })} />
                  </Field>
                </div>
                <div className="pw-fields">
                  <div className="field">
                    Reason(s)
                    <div className="sf-multi">
                      <MultiSelect value={ev.reasons} options={data.settings.lists.caseloadEvalReason} onCommit={(reasons) => set({ reasons })} />
                    </div>
                  </div>
                  <div className="field">
                    Areas of concern
                    <div className="sf-multi">
                      <MultiSelect
                        value={ev.areasOfConcern}
                        options={data.settings.lists.areasOfConcern}
                        onCommit={(areasOfConcern) => set({ areasOfConcern })}
                      />
                    </div>
                  </div>
                </div>
                <div className="pw-chips">
                  {CASELOAD_EVAL_CHECKLIST_ITEMS.map(([k, label]) => (
                    <Chip key={k} on={ev.checklist[k]} onClick={() => toggleItem(k)}>
                      {label}
                    </Chip>
                  ))}
                  <Chip on={ev.ready} ready onClick={() => set({ ready: !ev.ready })}>
                    Ready for the IEP meeting
                  </Chip>
                </div>
                <Notes value={ev.notes} onChange={(notes) => set({ notes })} />
                <div className="pw-actions">
                  <button
                    type="button"
                    className="btn btn-small btn-danger"
                    onClick={async () => (await confirm({ title: 'Delete this re-evaluation?', confirmLabel: 'Delete', danger: true })) && remove('caseloadEvals', ev.id, deletedLabel('re-evaluation', student.firstName))}
                  >
                    Delete re-eval
                  </button>
                </div>
              </div>
            )}
          </div>
        );
      })}

      <h3 className="pw-sub">
        Progress reports
        <button type="button" className="link-btn" onClick={() => go('progressReports')}>
          All progress reports
        </button>
      </h3>
      <div className="pw-quarters">
        {QUARTERS.map((q, i) => {
          const due = data.settings.progressDue[q];
          const notExpected = reportNotExpected(student, due);
          const mark = reports[q];
          return (
            <div key={q} className={`pw-q${notExpected ? ' pw-q-na' : ''}`}>
              <div className="pw-q-head">
                <b>Q{i + 1}</b>
                <span className="muted">{due ? `due ${fmtDate(due)}` : 'no due date'}</span>
              </div>
              {notExpected ? (
                <span className="muted">{student.enrolled === false ? 'Not expected until enrolled' : 'Not expected (joined after due date)'}</span>
              ) : (
                <>
                  <label className="pw-check">
                    <input type="checkbox" checked={Boolean(mark?.written)} onChange={(e) => setReport(q, { written: e.target.checked })} />
                    Written
                  </label>
                  <label className="pw-check">
                    <input type="checkbox" checked={Boolean(mark?.sent)} onChange={(e) => setReport(q, { sent: e.target.checked })} />
                    Sent to caregiver
                  </label>
                </>
              )}
            </div>
          );
        })}
      </div>
    </Card>
  );
}

/** Dismiss a student: marks them dismissed and writes the Dismissals log entry in one step. */
export function DismissDialog({ student, onClose }: { student: Student; onClose: () => void }) {
  const { data, setData } = useStore();
  const existing = data.dismissals.find((d) => d.studentId === student.id);
  const [date, setDate] = useState(existing?.date || todayISO());
  const [reason, setReason] = useState(existing?.reason || DISMISSAL_REASONS[0]);
  const [notes, setNotes] = useState(existing?.notes ?? '');
  useTask('dismiss');

  const save = () => {
    setData((d) => ({
      ...d,
      students: d.students.map((s) => (s.id === student.id ? { ...s, dismissed: true } : s)),
      dismissals: existing
        ? d.dismissals.map((x) => (x.id === existing.id ? { ...x, date, reason, notes } : x))
        : [...d.dismissals, { id: uid(), studentId: student.id, date, reason, notes }],
    }));
    taskEnd('dismiss', 'done');
    onClose();
  };

  return (
    <div className="dlg-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        className="dlg"
        data-area="dismiss_dialog"
        role="dialog"
        aria-label="Dismiss student"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
      >
        <h2>
          Dismiss {student.firstName} {student.lastName}
        </h2>
        <p className="muted">They'll move off the active caseload and tracker, and this is logged on the Dismissals tab.</p>
        <Field label="Dismissal date">
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="Reason">
          <ListSelect value={reason} options={DISMISSAL_REASONS} onChange={setReason} />
        </Field>
        <Field label="Notes">
          <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <div className="gf-actions">
          <span className="spacer" />
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <SaveGate form="dismiss" missing={date ? null : "date"}>
            <button type="submit" className="btn btn-primary" disabled={!date}>
              Dismiss student
            </button>
          </SaveGate>
        </div>
      </form>
    </div>
  );
}

/** Undo a dismissal: student back to active, dismissal log entries for them removed. */
export function reactivate(setData: Store['setData'], studentId: string) {
  setData((d) => ({
    ...d,
    students: d.students.map((s) => (s.id === studentId ? { ...s, dismissed: false } : s)),
    dismissals: d.dismissals.filter((x) => x.studentId !== studentId),
  }));
  track('feature', 'reactivate');
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      {label}
      {children}
    </label>
  );
}

function ListSelect({ value, options, onChange }: { value: string; options: readonly string[]; onChange: (v: string) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="" />
      {value && !options.includes(value) && <option value={value}>{value}</option>}
      {options.map((o) => (
        <option key={o} value={o}>
          {o}
        </option>
      ))}
    </select>
  );
}

function Chip({ on, ready, onClick, children }: { on: boolean; ready?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className={`pw-chip${on ? ' on' : ''}${ready ? ' ready' : ''}`} aria-pressed={on} onClick={onClick}>
      {on && <Check size={14} strokeWidth={2.6} />}
      {children}
    </button>
  );
}

/** Notes textarea that saves on blur (so typing doesn't write on every key). */
function Notes({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [v, setV] = useState(value);
  return (
    <label className="field">
      Notes
      <textarea rows={2} value={v} onChange={(e) => setV(e.target.value)} onBlur={() => v !== value && onChange(v)} />
    </label>
  );
}
