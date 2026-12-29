import { DueDate } from './DueDate';
import { cycleMark, dueText, reevalMark, peerMark } from '../lib/dueMarks';
import { useState, type ReactNode } from 'react';
import { AlertTriangle, Check } from 'lucide-react';
import { AppointmentTimeFields, appointmentTimeError } from './AppointmentTimeFields';
import { AdditionalTestingDates, additionalAssessmentsError, finalizeAdditionalAssessments } from './AdditionalTestingDates';
import { FormDrawer } from './FormDrawer';
import { useDiscardGuard } from './discardGuard';
import { datedItemPatch, tickPatch } from './evalChecklistDates';
import { useDialogs } from './Dialog';
import { useNav } from '../lib/nav';
import { addDaysISO, ageNow, ageString, fmtDate, todayISO } from '../lib/dates';
import { CASELOAD_EVAL_CHECKLIST_ITEMS, caseloadEvalInternalDue, caseloadEvalRole, checklistCount, hasConsent, nextChecklistItem, noSpeechTesting, reevalFederalDue, reevalLockDate, reevalTriennial } from '../lib/evals';
import { applyCaseloadEvalSave } from '../lib/caseloadEvalTriennial';
import { calendarNote } from '../lib/schoolDays';
import { EVAL_ROLE_LABEL, INTERNAL_DUE_SCHOOL_DAYS, PEER_REQUEST_SCHOOL_DAYS, peerRequestBy, reedBy, triennialPlanningTarget, threeYearsAfter } from '../lib/texasRules';
import { defaultReasons } from '../lib/caseloadEvalAgenda';
import { activeStudents, listName, personName } from '../lib/people';
import { DEFAULT_SCHOOL_DAY } from '../lib/schedule';
import { finalizeAppointmentTime } from '../lib/timedCommitments';
import { REED_OUTCOMES, type AppData, type CaseloadEval, type CaseloadEvalChecklist, type Settings, type Student } from '../lib/types';

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((v, i) => v === b[i]);

/** Student-switch patch for a new re-eval: replaces reasons/areas when empty or still matching the previous student's defaults. */
export function pickNewReEvalStudentPatch(
  ev: Pick<CaseloadEval, 'reasons' | 'areasOfConcern'>,
  prevStudent: Student | undefined,
  nextStudent: Student | undefined,
  settings: Settings,
): Pick<CaseloadEval, 'studentId' | 'reasons' | 'areasOfConcern'> {
  const prevReasons = prevStudent ? defaultReasons(prevStudent, settings) : [];
  const prevAreas = prevStudent ? prevStudent.goalAreas : [];
  const replaceReasons = !ev.reasons.length || (Boolean(prevStudent) && sameList(ev.reasons, prevReasons));
  const replaceAreas = !ev.areasOfConcern.length || (Boolean(prevStudent) && sameList(ev.areasOfConcern, prevAreas));
  return {
    studentId: nextStudent?.id ?? '',
    reasons: replaceReasons ? (nextStudent ? defaultReasons(nextStudent, settings) : []) : ev.reasons,
    areasOfConcern: replaceAreas ? (nextStudent ? [...nextStudent.goalAreas] : []) : ev.areasOfConcern,
  };
}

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
  const report = reevalMark(ev, data);
  const due = report.shown;
  const triennial = reevalTriennial(data, ev);
  const fromConsent = addDaysISO(ev.consentDate, settings.caseloadEvalDays);
  const federal = reevalFederalDue(ev, data);
  const internal = caseloadEvalInternalDue(ev, data);
  const role = caseloadEvalRole(ev, data);
  const peerBy = peerRequestBy(settings.tracker, internal);
  const byTriennial = Boolean(triennial) && federal === triennial;
  const reed = reedBy(settings.tracker, triennial);
  const days = settings.caseloadEvalDays;
  const next = nextChecklistItem(ev.checklist, CASELOAD_EVAL_CHECKLIST_ITEMS);
  const count = checklistCount(ev.checklist);
  const name = personName(data, ev.studentId);
  const noSpeech = noSpeechTesting(ev);
  const lock = reevalLockDate(ev);
  const triennialPlan = applyCaseloadEvalSave(data, ev, editing);
  const ardDays = settings.reevalArdDays ?? 30;

  // One truth for consent: the date drives the "Consent to eval" item.
  const setConsentDate = (consentDate: string) => set(datedItemPatch(ev, 'consent', consentDate));
  // A finished date can't be in the future: that's the due date above, and saving it would tick "Write report".
  const [futureReport, setFutureReport] = useState('');
  const setReportDate = (reportDate: string) => {
    if (reportDate && reportDate > todayISO()) {
      setFutureReport(reportDate);
      return;
    }
    setFutureReport('');
    set(datedItemPatch(ev, 'report', reportDate));
  };
  const tick = (key: keyof CaseloadEvalChecklist, on: boolean) => set(tickPatch(ev, key, on));

  const pickStudent = (studentId: string) => {
    // A new re-eval starts with the student's reasons and areas, unless some were edited by hand.
    if (!editing) {
      const s = data.students.find((x) => x.id === studentId);
      set(pickNewReEvalStudentPatch(ev, student, s, settings));
    } else set({ studentId });
  };

  const dirty = JSON.stringify(ev) !== JSON.stringify(initial);
  const requestCancel = useDiscardGuard(dirty, onCancel, 're-eval');
  // An optional testing time must be a whole start + length pair; it only applies when speech testing is shown.
  const timeError =
    (!noSpeech && ev.assessmentDate ? appointmentTimeError(ev) : '') ||
    (!noSpeech ? additionalAssessmentsError(ev.additionalAssessments) : '');
  const saveable = (e: CaseloadEval) => {
    const base = finalizeAppointmentTime(e, e.assessmentDate);
    const additionalAssessments = finalizeAdditionalAssessments(e.additionalAssessments);
    if (!additionalAssessments) {
      const { additionalAssessments: _drop, ...rest } = base;
      return rest as CaseloadEval;
    }
    return { ...base, additionalAssessments };
  };
  const openSettings = async () => {
    if (dirty && !(await confirm({ title: 'Leave without saving this re-eval?', confirmLabel: 'Leave', cancelLabel: 'Keep editing' }))) return;
    go('customize', {}, 'link');
  };

  // Dates that can't happen in this order (F33).
  const testingBeforeConsent = ev.assessmentDate && ev.consentDate && ev.assessmentDate < ev.consentDate;
  const peerLate = ev.peerReviewBy && peerBy && ev.peerReviewBy > peerBy;
  const tickedWithoutConsent = !hasConsent(ev) && CASELOAD_EVAL_CHECKLIST_ITEMS.some(([k]) => k !== 'consent' && ev.checklist[k]);

  const age = student?.dob ? (ev.assessmentDate ? ageString(student.dob, ev.assessmentDate) : ageNow(student.dob)) : '';
  const context = student && [
    age && `${ev.assessmentDate ? 'Age at testing' : 'Age today'} ${age}`,
    student.triennialDue && `Triennial due ${dueText(cycleMark(student, 'triennial'))}`,
    student.annualDue && `Annual due ${dueText(cycleMark(student, 'annual'))}`,
  ].filter(Boolean).join(' · ');

  const reportField = (label: string, withLockCheck = false) => (
    <div className="eval-report-lock">
      {withLockCheck && (
        <label className="ce-ready">
          <input
            type="checkbox"
            checked={ev.checklist.report}
            onChange={(e) => {
              setFutureReport('');
              tick('report', e.target.checked);
            }}
          />
          Report locked
        </label>
      )}
      <label className="field ce-field-single">
        {label}
        <input type="date" value={futureReport || (ev.reportDate ?? '')} aria-invalid={futureReport ? true : undefined} onChange={(e) => setReportDate(e.target.value)} />
        {!futureReport && ev.reportDate && ev.reportDate > todayISO() && (
          <Hint danger>
            {fmtDate(ev.reportDate)} hasn’t happened yet, but the report counts as written.{' '}
            <button type="button" className="link-btn" onClick={() => setReportDate('')}>Clear date</button>
          </Hint>
        )}
        {futureReport && <Hint danger>{fmtDate(futureReport)} hasn’t happened yet, so it won’t be saved. Enter it once the report is written.</Hint>}
        <span className="field-hint">
          {lock
            ? <>Next triennial · {dueText(cycleMark({ annualDue: '', triennialDue: triennialPlanningTarget(lock), triennialStatutoryDue: threeYearsAfter(lock) }, 'triennial'))}<br />Revision ARD due by {fmtDate(addDaysISO(lock, ardDays))}.</>
            : `Enter the date the report was locked. This resets the student’s triennial and starts the ${ardDays}-day revision ARD deadline.`}
        </span>
      </label>
    </div>
  );

  return (
    <FormDrawer
      title={editing ? (name ? `${name}'s re-eval` : 'Edit re-eval') : 'Add re-eval'}
      onCancel={requestCancel}
      onSubmit={() => onSave(saveable(ev))}
      submit={{ label: editing ? 'Save re-eval' : 'Add re-eval', disabled: !ev.studentId || !!timeError }}
      footerStart={onDelete && <button type="button" className="btn btn-danger" onClick={onDelete}>Delete re-eval</button>}
    >
      <div className="drawer-fields ce-form" data-area="caseload-eval-form">
        {students.length === 0 && !student ? (
          <p className="ce-form-empty">
            Add a student before starting a re-eval.{' '}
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
            {fromConsent && fromConsent < triennial ? `The legal deadline is the ${days}-day date, ${fmtDate(fromConsent)}. It comes before the triennial, ${fmtDate(triennial)}.`
              : fromConsent && fromConsent > triennial ? `The legal deadline is the triennial, ${fmtDate(triennial)}. It comes before the ${days}-day date and can’t be extended.`
              : `The triennial, ${fmtDate(triennial)}, can’t be extended.`}
          </p>
        )}

        <ChipPicker legend="Reasons for the re-eval" options={lists.caseloadEvalReason} value={ev.reasons} onChange={(reasons) => set({ reasons })} />
        <ChipPicker legend="Areas of concern" options={lists.areasOfConcern} value={ev.areasOfConcern} onChange={(areasOfConcern) => set({ areasOfConcern })} />

        <label className="field ce-field-single">
          REED finished
          <input type="date" value={ev.reedDate ?? ''} onChange={(e) => set({ reedDate: e.target.value })} />
          <span className="field-hint">
            {reed && !ev.reedDate ? `TEA recommends ${fmtDate(reed)}, 45 school days before the triennial. Not a legal deadline. ${calendarNote(settings.tracker, reed, triennial)}`.trim() : 'Review of existing evaluation data.'}
          </span>
        </label>
        <fieldset className="ce-chips ce-outcomes">
          <legend>REED result</legend>
          <div role="radiogroup" aria-label="REED result">
            {REED_OUTCOMES.map((o) => {
              const on = ev.reedOutcome === o.value;
              return (
                <button key={o.value} type="button" role="radio" aria-checked={on} className={`ce-chip${on ? ' on' : ''}`}
                  onClick={() => set({ reedOutcome: on ? '' : o.value })}>
                  {on && <Check size={14} strokeWidth={2.6} aria-hidden />}
                  {o.label}
                </button>
              );
            })}
          </div>
          <span className="field-hint">{REED_OUTCOMES.find((o) => o.value === ev.reedOutcome)?.hint ?? 'Select the result after the REED.'}</span>
        </fieldset>

        {ev.reedOutcome === 'noTesting' && (
          <p className="ce-form-note">
            {lock
              ? triennialPlan.triennial.kind === 'updated'
                ? <>Saving updates the triennial dates.<br />{dueText(cycleMark({ annualDue: '', triennialDue: triennialPlanningTarget(lock), triennialStatutoryDue: threeYearsAfter(lock) }, 'triennial'))}</>
                : <>Triennial from this REED · {dueText(cycleMark({ annualDue: '', triennialDue: triennialPlanningTarget(lock), triennialStatutoryDue: threeYearsAfter(lock) }, 'triennial'))}</>
              : 'Enter the REED date to calculate the next triennial target.'}
          </p>
        )}
        {ev.reedOutcome === 'otherTesting' && reportField('Team report locked (optional)')}
        {!noSpeech && (
          <>
          <div className="drawer-field-pair">
            <label className="field">
              Consent date
              <input type="date" data-initial-focus={initial.studentId ? '' : undefined} value={ev.consentDate} onChange={(e) => setConsentDate(e.target.value)} />
            </label>
            <div className="field">
              Report due
              <p className="ce-due">
                {due ? <DueDate mark={report} both closed={!!ev.checklist.report} /> : <span className="ce-faint">Set the consent date</span>}
                <span className="ce-due-rule">
                  {due && <>
                    <b>Target</b> {INTERNAL_DUE_SCHOOL_DAYS[role]} school days before Legal, as {EVAL_ROLE_LABEL[role]}.<br />
                    <b>Legal</b> {byTriennial ? 'the triennial date, which comes first.' : `${days} calendar days after consent.`}{' '}
                    {!byTriennial && <button type="button" className="link-btn" onClick={openSettings}>Change</button>}
                  </>}
                </span>
              </p>
            </div>
          </div>
          <div className="drawer-field-pair">
            <label className="field">
              Testing date
              <input type="date" value={ev.assessmentDate} onChange={(e) => set({ assessmentDate: e.target.value })} />
              {testingBeforeConsent && <Hint danger>Check the testing date. Consent was received on {fmtDate(ev.consentDate)}.</Hint>}
            </label>
            <label className="field">
              Ask for peer review by
              <input type="date" value={ev.peerReviewBy} onChange={(e) => set({ peerReviewBy: e.target.value })} />
              <DueDate mark={peerMark(ev, data)} closed={!!ev.checklist.report} />
              {peerLate && <Hint>That’s after the target, {fmtDate(peerBy)}.</Hint>}
              <span className="field-hint">
                {peerLate ? 'Required for every speech eval.'
                  : peerBy ? `Required for every speech eval. Target: ${PEER_REQUEST_SCHOOL_DAYS} school days before your report target.`
                  : 'Enter consent to see when to request peer review.'}
              </span>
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
          <AdditionalTestingDates
            value={ev.additionalAssessments}
            schoolDay={settings.schoolDay ?? DEFAULT_SCHOOL_DAY}
            onChange={(additionalAssessments) => set({ additionalAssessments })}
          />

          {reportField('Report lock date', true)}
          </>
        )}

        {!noSpeech && (
        <fieldset className="ce-checklist">
          <legend>
            Checklist <span className="ce-count"><b>{count.done}</b> of {count.total}</span>
          </legend>
          {tickedWithoutConsent && <Hint>Later steps are checked, but consent isn’t recorded yet.</Hint>}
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
          {!next && <p className="ce-all-done tone-success"><Check size={15} strokeWidth={2.6} aria-hidden /> Save to move this re-eval to Done.</p>}
        </fieldset>
        )}
        <label className="ce-ready">
          <input type="checkbox" checked={ev.ready} onChange={(e) => set({ ready: e.target.checked })} />
          Ready for the ARD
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
        {all.length === 0 && <span className="ce-faint">Add options in Customize → Dropdown lists.</span>}
      </div>
    </fieldset>
  );
}
