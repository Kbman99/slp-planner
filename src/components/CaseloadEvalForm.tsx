import { useState, type ReactNode } from 'react';
import { AlertTriangle, Check } from 'lucide-react';
import { AppointmentTimeFields, appointmentTimeError } from './AppointmentTimeFields';
import { FormDrawer } from './FormDrawer';
import { useDiscardGuard } from './discardGuard';
import { datedItemPatch, tickPatch } from './evalChecklistDates';
import { useDialogs } from './Dialog';
import { useNav } from '../lib/nav';
import { addDaysISO, ageNow, ageString, fmtDate, fmtMD, todayISO } from '../lib/dates';
import { CASELOAD_EVAL_CHECKLIST_ITEMS, caseloadEvalIepDue, checklistCount, hasConsent, nextChecklistItem, reevalTriennial } from '../lib/evals';
import { calendarNote } from '../lib/schoolDays';
import { reedBy } from '../lib/texasRules';
import { defaultReasons } from '../lib/caseloadEvalAgenda';
import { activeStudents, listName, personName } from '../lib/people';
import { DEFAULT_SCHOOL_DAY } from '../lib/schedule';
import { finalizeAppointmentTime } from '../lib/timedCommitments';
import type { AppData, CaseloadEval, CaseloadEvalChecklist } from '../lib/types';

/** Add or edit one re-eval: who, why, the dates in the order of the work, and the checklist. */
export function CaseloadEvalForm({ data, initial, editing, onSave, onDelete, onCancel }: {
  data: AppData;
  initial: CaseloadEval;
  editing: boolean;
  onSave: (ev: CaseloadEval) => void;
  onDelete?: () => void;
  onCancel: () => void;
}) {
  const { confirm } = useDialogs();
  const { go } = useNav();
  const [ev, setEv] = useState(initial);
  const set = (patch: Partial<CaseloadEval>) => setEv((e) => ({ ...e, ...patch }));
  const { settings } = data;
  const lists = settings.lists;
  const students = activeStudents(data);
  const student = data.students.find((s) => s.id === ev.studentId);
  const dismissedCurrent = student && !students.includes(student) ? student : undefined;
  const due = caseloadEvalIepDue(ev, data);
  const triennial = reevalTriennial(data, ev);
  const target = addDaysISO(ev.consentDate, settings.caseloadEvalDays);
  const byTriennial = Boolean(triennial) && due === triennial;
  const reed = reedBy(settings.tracker, triennial);
  const days = settings.caseloadEvalDays;
  const next = nextChecklistItem(ev.checklist, CASELOAD_EVAL_CHECKLIST_ITEMS);
  const count = checklistCount(ev.checklist);
  const name = personName(data, ev.studentId);

  // One truth for consent: the date drives the "Consent to eval" item.
  const setConsentDate = (consentDate: string) => set(datedItemPatch(ev, 'consent', consentDate));
  const setReportDate = (reportDate: string) => set(datedItemPatch(ev, 'report', reportDate));
  const tick = (key: keyof CaseloadEvalChecklist, on: boolean) => set(tickPatch(ev, key, on));

  const pickStudent = (studentId: string) => {
    const s = data.students.find((x) => x.id === studentId);
    // A new re-eval starts with the student's reasons and areas, unless some were already picked.
    if (!editing && s) {
      set({
        studentId,
        reasons: ev.reasons.length ? ev.reasons : defaultReasons(s, settings),
        areasOfConcern: ev.areasOfConcern.length ? ev.areasOfConcern : [...s.goalAreas],
      });
    } else set({ studentId });
  };

  const dirty = JSON.stringify(ev) !== JSON.stringify(initial);
  const requestCancel = useDiscardGuard(dirty, onCancel, 're-eval');
  // An optional testing time must be a whole start + length pair; it only saves with a testing date.
  const timeError = ev.assessmentDate ? appointmentTimeError(ev) : '';
  const openSettings = async () => {
    if (dirty && !(await confirm({ title: 'Leave without saving this re-eval?', confirmLabel: 'Leave', cancelLabel: 'Keep editing' }))) return;
    go('customize', {}, 'link');
  };

  // Dates that can't happen in this order (F33).
  const testingBeforeConsent = ev.assessmentDate && ev.consentDate && ev.assessmentDate < ev.consentDate;
  const peerAfterDue = ev.peerReviewBy && due && ev.peerReviewBy > due;
  const tickedWithoutConsent = !hasConsent(ev) && CASELOAD_EVAL_CHECKLIST_ITEMS.some(([k]) => k !== 'consent' && ev.checklist[k]);

  const age = student?.dob ? (ev.assessmentDate ? ageString(student.dob, ev.assessmentDate) : ageNow(student.dob)) : '';
  const context = student && [
    age && `${ev.assessmentDate ? 'Age at testing' : 'Age today'} ${age}`,
    student.triennialDue && `Triennial due ${fmtDate(student.triennialDue)}`,
    student.annualDue && `Annual due ${fmtDate(student.annualDue)}`,
  ].filter(Boolean).join(' · ');

  return (
    <FormDrawer
      title={editing ? (name ? `${name}'s re-eval` : 'Edit re-eval') : 'Add re-eval'}
      onCancel={requestCancel}
      onSubmit={() => onSave(finalizeAppointmentTime(ev, ev.assessmentDate))}
      submit={{ label: editing ? 'Save re-eval' : 'Add re-eval', disabled: !ev.studentId || !!timeError }}
      footerStart={onDelete && <button type="button" className="btn btn-danger" onClick={onDelete}>Delete re-eval</button>}
    >
      <div className="drawer-fields ce-form" data-area="caseload-eval-form">
        {students.length === 0 && !student ? (
          <p className="ce-form-empty">
            Add students to your caseload first.{' '}
            <button type="button" className="link-btn" onClick={() => go('caseload', {}, 'link')}>Go to Caseload</button>
          </p>
        ) : (
          <label className="field">
            Student
            <select required data-initial-focus={!initial.studentId ? '' : undefined} value={ev.studentId} onChange={(e) => pickStudent(e.target.value)}>
              <option value="">Choose a student</option>
              {dismissedCurrent && <option value={dismissedCurrent.id}>{listName(data, dismissedCurrent, 'dismissed')}</option>}
              {students.map((s) => <option key={s.id} value={s.id}>{listName(data, s)}</option>)}
            </select>
          </label>
        )}
        {context && <p className="ce-form-context">{context}</p>}
        {triennial && (
          <p className="ce-form-note">
            The triennial date, {fmtDate(triennial)}, is the legal limit and can't be extended.
            {target && target < triennial && ` ${fmtDate(target)} is your district's target, ${days} calendar days after consent.`}
            {target && target > triennial && ` It comes before your district's ${days}-day target (${fmtDate(target)}), so work to the triennial.`}
          </p>
        )}

        <ChipPicker legend="Reasons for the re-eval" options={lists.caseloadEvalReason} value={ev.reasons} onChange={(reasons) => set({ reasons })} />
        <ChipPicker legend="Areas of concern" options={lists.areasOfConcern} value={ev.areasOfConcern} onChange={(areasOfConcern) => set({ areasOfConcern })} />

        <div className="drawer-field-pair">
          <label className="field">
            Consent date
            <input type="date" data-initial-focus={initial.studentId ? '' : undefined} value={ev.consentDate} onChange={(e) => setConsentDate(e.target.value)} />
          </label>
          <div className="field">
            IEP due
            <p className="ce-due">
              {due ? <strong>{fmtDate(due)}</strong> : <span className="ce-faint">Set the consent date</span>}
              <span className="ce-due-rule">
                {byTriennial ? 'The triennial date' : (
                  <>
                    District target: {days} calendar days after consent ·{' '}
                    <button type="button" className="link-btn" onClick={openSettings}>Change in Settings</button>
                  </>
                )}
              </span>
            </p>
          </div>
        </div>
        <div className="drawer-field-pair">
          <label className="field">
            REED finished
            <input type="date" value={ev.reedDate ?? ''} onChange={(e) => set({ reedDate: e.target.value })} />
            {reed && !ev.reedDate && !ev.consentDate && reed < todayISO() && <Hint>TEA recommendation: aim to finish by {fmtMD(reed)}.</Hint>}
            <span className="field-hint">
              {reed && !ev.reedDate ? `TEA guidance (not a statutory deadline): aim for ${fmtDate(reed)}, 45 school days before the triennial. ${calendarNote(settings.tracker, reed, triennial)}`.trim() : 'The review of existing data.'}
            </span>
          </label>
          <label className="field">
            Report finished
            <input type="date" value={ev.reportDate ?? ''} onChange={(e) => setReportDate(e.target.value)} />
            <span className="field-hint">If the REED shows no new testing is needed, leave this blank; the three years restart from the REED.</span>
          </label>
        </div>
        <div className="drawer-field-pair">
          <label className="field">
            Testing date
            <input type="date" value={ev.assessmentDate} onChange={(e) => set({ assessmentDate: e.target.value })} />
            {testingBeforeConsent && <Hint danger>Testing is before consent ({fmtMD(ev.consentDate)}).</Hint>}
          </label>
          <label className="field">
            Peer review by
            <input type="date" value={ev.peerReviewBy} onChange={(e) => set({ peerReviewBy: e.target.value })} />
            {peerAfterDue && <Hint danger>Peer review is after the IEP due date ({fmtMD(due)}).</Hint>}
          </label>
        </div>
        <AppointmentTimeFields
          what="Testing"
          date={ev.assessmentDate}
          dateLabel="Testing date"
          value={ev}
          schoolDay={settings.schoolDay ?? DEFAULT_SCHOOL_DAY}
          onChange={(time) => set(time)}
        />

        <fieldset className="ce-checklist">
          <legend>
            Checklist <span className="ce-count"><b>{count.done}</b> of {count.total}</span>
          </legend>
          {tickedWithoutConsent && <Hint>Some items are ticked, but consent isn't in yet.</Hint>}
          <ul>
            {CASELOAD_EVAL_CHECKLIST_ITEMS.map(([key, label]) => {
              const on = ev.checklist[key];
              return (
                <li key={key} className={`ce-item${on ? ' on' : ''}${label === next ? ' next' : ''}`}>
                  <label>
                    <input type="checkbox" className="ce-check" checked={on} onChange={(e) => tick(key, e.target.checked)} />
                    <span>{label}</span>
                    {label === next && <span className="ce-next-tag">Next</span>}
                  </label>
                </li>
              );
            })}
          </ul>
          {!next && <p className="ce-all-done tone-success"><Check size={15} strokeWidth={2.6} aria-hidden /> All done. This re-eval moves to Done when you save.</p>}
        </fieldset>
        <label className="ce-ready">
          <input type="checkbox" checked={ev.ready} onChange={(e) => set({ ready: e.target.checked })} />
          Ready for the IEP meeting
        </label>
        <label className="field">Notes<textarea rows={3} value={ev.notes} onChange={(e) => set({ notes: e.target.value })} /></label>
      </div>
    </FormDrawer>
  );
}

function Hint({ danger, children }: { danger?: boolean; children: ReactNode }) {
  return (
    <span className={`ce-hint ${danger ? 'tone-danger' : 'tone-warning'}`}>
      <AlertTriangle size={14} strokeWidth={2.4} aria-hidden /> {children}
    </span>
  );
}

/** Pick several options as toggle chips; values no longer in the list stay visible. */
function ChipPicker({ legend, options, value, onChange }: {
  legend: string;
  options: readonly string[];
  value: string[];
  onChange: (v: string[]) => void;
}) {
  const all = [...options, ...value.filter((v) => !options.includes(v))];
  return (
    <fieldset className="ce-chips">
      <legend>{legend}</legend>
      <div>
        {all.map((o) => {
          const on = value.includes(o);
          return (
            <button key={o} type="button" className={`ce-chip${on ? ' on' : ''}`} aria-pressed={on}
              onClick={() => onChange(on ? value.filter((v) => v !== o) : [...value, o])}>
              {on && <Check size={14} strokeWidth={2.6} aria-hidden />}
              {o}
            </button>
          );
        })}
        {all.length === 0 && <span className="ce-faint">No options yet. Add some in Settings.</span>}
      </div>
    </fieldset>
  );
}
