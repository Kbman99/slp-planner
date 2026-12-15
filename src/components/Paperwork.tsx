import { DueDate } from './DueDate';
import { meetingMark, reevalMark, peerMark, type DueMark } from '../lib/dueMarks';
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
  slpSendsIepNotice,
  caseloadEvalIepDue,
  caseloadEvalStage,
  checklistProgress,
  evalDone,
  iepMeetingDue,
  reportNotExpected,
} from '../lib/evals';
import { applyPostMeetingUpdate, type PostMeetingPlan, type PostMeetingSelection } from '../lib/meetingCycle';
import { DISMISSAL_REASONS, QUARTERS, type AppData, type CaseloadEval, type IepMeeting, type Quarter, type Settings, type Student } from '../lib/types';
import { Card, Modal } from './Page';
import { MeetingCycleUpdate } from './MeetingCycleUpdate';
import { MeetingFollowUp } from './MeetingFollowUp';
import { MultiSelect, ProgressBar, Select, TextArea, toOpts } from './cells';
import { datedItemPatch, tickPatch } from './evalChecklistDates';

/**
 * One student's paperwork: IEP meetings, re-evaluations and progress-report checkboxes.
 * Edits write to the same records the IEP Meetings, Caseload Evals and Progress Reports tabs use.
 */
export function PaperworkCard({ student, onReviewGoals }: { student: Student; onReviewGoals?: () => void }) {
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
            <Plus size={16} strokeWidth={2.2} /> Meeting
          </button>
          <button type="button" className="btn btn-small" onClick={addEval}>
            <Plus size={16} strokeWidth={2.2} /> Re-eval
          </button>
        </span>
      }
      className="pw"
    >
      <h3 className="pw-sub">
        Meetings
        <button type="button" className="link-btn" onClick={() => go('iep')}>
          All meetings
        </button>
      </h3>
      {meetings.length === 0 && <p className="muted">No meetings yet.</p>}
      {meetings.map((m) => {
        const p = iepChecklistProgress(data, m);
        const due = iepMeetingDue(data, m);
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
                {due && (() => { const mark = meetingMark(data, m); return <span className="muted">{mark.heading} due <DueDate mark={mark} closed={m.done} /></span>; })()}
                <span className="pw-bar">
                  <ProgressBar value={p.value} max={p.max} />
                </span>
                <span className="muted">{m.ready ? 'Ready' : `${p.value}/${p.max}`}</span>
                <span className="pw-caret">{open === m.id ? <ChevronDown size={16} strokeWidth={2.2} /> : <ChevronRight size={16} strokeWidth={2.2} />}</span>
              </button>
            </div>
            {open === m.id && (
              <MeetingPaperworkDetail
                data={data}
                student={student}
                meeting={m}
                onPatch={set}
                onApplyCycleUpdate={(selection, plan) => {
                  if (!plan.canApply || !plan.student) return false;
                  const label = `Updated ${student.firstName || 'student'}’s IEP dates`;
                  return setData((d) => {
                    const liveMeeting = d.iepMeetings.find((meeting) => meeting.id === m.id);
                    return liveMeeting === m ? applyPostMeetingUpdate(d, liveMeeting, selection).next : d;
                  }, label);
                }}
                onReviewGoals={(studentId) =>
                  onReviewGoals ? onReviewGoals() : go('caseload', { studentId, tab: 'goals' }, 'link')
                }
                onDelete={async () =>
                  (await confirm({ title: 'Delete this meeting?', confirmLabel: 'Delete', danger: true })) &&
                  remove('iepMeetings', m.id, deletedLabel('meeting', student.firstName))
                }
              />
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
        return (
          <div key={ev.id} className={`pw-item${stage === 'done' ? ' pw-done' : ''}`}>
            <div className="pw-line">
              <button type="button" className="pw-summary" onClick={() => toggle(ev.id)}>
                <b>{ev.reasons.join(', ') || 'Re-eval'}</b>
                <span>{EVAL_STAGE_LABEL[stage]}</span>
                {ev.consentDate && <span className="muted">consent {fmtDate(ev.consentDate)}</span>}
                {iepDue && <span className="muted">report due <DueDate mark={reevalMark(ev, data)} closed={!!ev.checklist.report} /></span>}
                {ev.peerReviewBy && <span className="muted">peer review <DueDate mark={peerMark(ev, data)} closed={!!ev.checklist.report} /></span>}
                <span className="pw-bar">
                  <ProgressBar value={p.value} max={p.max} />
                </span>
                <span className="muted">
                  {p.value} of {p.max}
                  {ev.ready && stage !== 'done' ? ' · Ready for the ARD' : ''}
                </span>
                <span className="pw-caret">{open === ev.id ? <ChevronDown size={16} strokeWidth={2.2} /> : <ChevronRight size={16} strokeWidth={2.2} />}</span>
              </button>
            </div>
            {open === ev.id && (
              <ReEvalPaperworkDetail
                peer={peerMark(ev, data)}
                ev={ev}
                lists={data.settings.lists}
                onPatch={set}
                onDelete={async () =>
                  (await confirm({ title: 'Delete this re-eval?', confirmLabel: 'Delete', danger: true })) &&
                  remove('caseloadEvals', ev.id, deletedLabel('re-evaluation', student.firstName))
                }
              />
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
    <Modal label="Dismiss student" onDismiss={onClose}>
      <form
        className="dlg"
        data-area="dismiss_dialog"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <h2>
          Dismiss {student.firstName} {student.lastName}
        </h2>
        <p className="muted">{student.firstName || 'They'} will leave the active caseload and tracker. You’ll find the record in Dismissals.</p>
        <Field label="Dismissal date">
          <input data-initial-focus type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="Reason">
          <Select className="" value={reason} options={toOpts(DISMISSAL_REASONS)} onCommit={setReason} />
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
    </Modal>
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

/** Expanded IEP meeting controls inside the Snapshot Paperwork card. */
export function MeetingPaperworkDetail({
  data,
  student,
  meeting,
  today,
  onPatch,
  onApplyCycleUpdate,
  onReviewGoals,
  onDelete,
}: {
  data: AppData;
  student: Student;
  meeting: IepMeeting;
  today?: string;
  onPatch: (patch: Partial<IepMeeting>) => void;
  onApplyCycleUpdate: (selection: PostMeetingSelection, plan: PostMeetingPlan) => boolean;
  onReviewGoals?: (studentId: string) => void;
  onDelete: () => void;
}) {
  return (
    <div className="pw-detail">
      <div className="pw-fields">
        <Field label="Meeting date">
          <input type="date" value={meeting.date} onChange={(e) => onPatch({ date: e.target.value })} />
        </Field>
        <Field label="Meeting type">
          <Select className="" value={meeting.meetingType} options={toOpts(data.settings.lists.meetingType)} onCommit={(meetingType) => onPatch({ meetingType })} />
        </Field>
        <Field label="Status">
          <Select className="" value={meeting.status} options={toOpts(data.settings.lists.iepStatus)} onCommit={(status) => onPatch({ status })} />
        </Field>
      </div>
      <div className="pw-chips">
        {IEP_CHECKLIST_ITEMS.filter(([k]) => k !== 'sentNotice' || slpSendsIepNotice(data, meeting.person)).map(([k, label]) => (
          <Chip key={k} on={meeting.checklist[k]} onClick={() => onPatch({ checklist: { ...meeting.checklist, [k]: !meeting.checklist[k] } })}>
            {label}
          </Chip>
        ))}
        <Chip on={meeting.ready} ready onClick={() => onPatch({ ready: !meeting.ready })}>
          I'm ready
        </Chip>
      </div>
      {meeting.done && (
        <MeetingFollowUp data={data} meeting={meeting} onChange={onPatch}>
          <MeetingCycleUpdate
            data={data}
            meeting={meeting}
            today={today}
            onApply={onApplyCycleUpdate}
            onReviewGoals={onReviewGoals ?? (() => void student.id)}
          />
        </MeetingFollowUp>
      )}
      <Field label="Notes">
        <TextArea className="" rows={2} value={meeting.notes} onCommit={(notes) => onPatch({ notes })} />
      </Field>
      <div className="pw-actions">
        <button type="button" className="btn btn-small btn-danger" onClick={onDelete}>
          Delete meeting
        </button>
      </div>
    </div>
  );
}

/** Expanded re-evaluation controls inside the Snapshot Paperwork card. */
export function ReEvalPaperworkDetail({
  peer,
  ev,
  lists,
  onPatch,
  onDelete,
}: {
  ev: CaseloadEval;
  peer?: DueMark;
  lists: Settings['lists'];
  onPatch: (patch: Partial<CaseloadEval>) => void;
  onDelete: () => void;
}) {
  // Consent and report have one truth: dates drive ticks and ticking stamps today.
  const toggleItem = (k: keyof CaseloadEval['checklist']) => onPatch(tickPatch(ev, k, !ev.checklist[k]));
  return (
    <div className="pw-detail">
      <div className="pw-fields">
        <Field label="Consent received">
          <input
            type="date"
            value={ev.consentDate}
            onChange={(e) => onPatch(datedItemPatch(ev, 'consent', e.target.value))}
          />
        </Field>
        <Field label="Send to peer review by">
          <input type="date" value={ev.peerReviewBy} onChange={(e) => onPatch({ peerReviewBy: e.target.value })} />
          {peer && <DueDate mark={peer} closed={!!ev.checklist.report} />}
        </Field>
        <Field label="Assessment given">
          <input type="date" value={ev.assessmentDate} onChange={(e) => onPatch({ assessmentDate: e.target.value })} />
        </Field>
      </div>
      <div className="pw-fields">
        <div className="field">
          Reason(s)
          <div className="sf-multi">
            <MultiSelect value={ev.reasons} options={lists.caseloadEvalReason} onCommit={(reasons) => onPatch({ reasons })} />
          </div>
        </div>
        <div className="field">
          Areas of concern
          <div className="sf-multi">
            <MultiSelect
              value={ev.areasOfConcern}
              options={lists.areasOfConcern}
              onCommit={(areasOfConcern) => onPatch({ areasOfConcern })}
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
        <Chip on={ev.ready} ready onClick={() => onPatch({ ready: !ev.ready })}>
          Ready for the ARD
        </Chip>
      </div>
      <Field label="Notes">
        <TextArea className="" rows={2} value={ev.notes} onCommit={(notes) => onPatch({ notes })} />
      </Field>
      <div className="pw-actions">
        <button type="button" className="btn btn-small btn-danger" onClick={onDelete}>
          Delete re-eval
        </button>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      {label}
      {children}
    </label>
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
