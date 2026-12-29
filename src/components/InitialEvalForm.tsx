import { DueDate } from './DueDate';
import { ardMark, initialMark, peerMark } from '../lib/dueMarks';
import { AlertTriangle, Check, MessageSquarePlus, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { AppointmentTimeFields, appointmentTimeError } from './AppointmentTimeFields';
import { AdditionalTestingDates, additionalAssessmentsError, finalizeAdditionalAssessments } from './AdditionalTestingDates';
import { FormDrawer } from './FormDrawer';
import { useDiscardGuard } from './discardGuard';
import { datedItemPatch, tickPatch } from './evalChecklistDates';
import { useDialogs } from './Dialog';
import { Select, toOpts } from './cells';
import { ageString, diffDays, fmtDate, parseISO, todayISO } from '../lib/dates';
import { INITIAL_EVAL_CHECKLIST_ITEMS, checklistCount, initialArdDue, initialArdLegal, initialArdPlan, initialArdTarget, initialEvalLimit, initialEvalRole, initialEvalTarget, nextChecklistItem, reportFinished } from '../lib/evals';
import { useNav } from '../lib/nav';
import { EVAL_ROLE_LABEL, INTERNAL_DUE_SCHOOL_DAYS, PEER_REQUEST_SCHOOL_DAYS, peerRequestBy } from '../lib/texasRules';
import { schoolDayBreakdownText } from '../lib/schoolDays';
import { QUALIFIES_CHOICES, awaitingCaseload } from '../lib/initialEvalAgenda';
import { fullName } from '../lib/people';
import { finalizeAppointmentTime } from '../lib/timedCommitments';
import type { AppData, Caregiver, InitialEval } from '../lib/types';

const hasCaregiver = (c: Caregiver) => Boolean(c.name || c.phone || c.email);

/** Add or edit one initial eval in a side drawer. Changes apply on Save. */
export function InitialEvalForm({ data, initial, editing, onSave, onCancel, onDelete, onAddToCaseload, onLogContact, onOpenStudent }: {
  data: AppData;
  initial: InitialEval;
  editing: boolean;
  onSave: (ev: InitialEval) => void;
  onCancel: () => void;
  onDelete: (ev: InitialEval) => void;
  /** Saves the draft and adds the student to the caseload in one undoable step. */
  onAddToCaseload: (ev: InitialEval) => void;
  onLogContact: (ev: InitialEval) => void;
  onOpenStudent: (studentId: string) => void;
}) {
  const { confirm } = useDialogs();
  const { go } = useNav();
  const [ev, setEv] = useState(initial);
  const [overriding, setOverriding] = useState(Boolean(initial.evalDue));
  const [showCaregiver2, setShowCaregiver2] = useState(hasCaregiver(initial.caregiver2));
  const set = (patch: Partial<InitialEval>) => setEv((e) => ({ ...e, ...patch }));
  const setCaregiver = (which: 'caregiver1' | 'caregiver2', patch: Partial<Caregiver>) =>
    setEv((e) => ({ ...e, [which]: { ...e[which], ...patch } }));
  const { settings } = data;
  const lists = settings.lists;
  const name = fullName(ev);
  const first = ev.firstName || 'this student';

  // One truth for consent: the date drives the "Consent" item and ticking the item stamps today.
  const setConsentDate = (consentDate: string) => set(datedItemPatch(ev, 'consent', consentDate));
  const setReportDate = (reportDate: string) => set(datedItemPatch(ev, 'report', reportDate));
  const tick = (key: keyof InitialEval['checklist'], on: boolean) => set(tickPatch(ev, key, on));

  const today = todayISO();
  // The internal due date: 5 (speech only, report manager) or 7 (support evaluator) school days before the legal date.
  const computedDue = initialEvalTarget(ev, settings);
  const role = initialEvalRole(ev);
  const peerBy = peerRequestBy(settings.tracker, computedDue);
  const overrideDueDate = parseISO(ev.evalDue);
  const computedDueDate = parseISO(computedDue);
  const due = (overrideDueDate ? ev.evalDue : '') || computedDue;
  const drift = overrideDueDate && computedDueDate ? diffDays(computedDueDate, overrideDueDate) : 0;
  const limit = initialEvalLimit(ev, settings);
  const limitBreakdown = limit.date && !limit.june30 ? schoolDayBreakdownText(settings.tracker, ev.consentDate, limit.date) : '';
  const ardLegal = initialArdLegal(ev, settings, today);
  const ardPlan = initialArdPlan(ev, settings, today);
  const ardTarget = initialArdTarget(ev, settings, today);
  const ardDue = initialArdDue(ev, settings, today);
  const finished = reportFinished(ev);
  const next = nextChecklistItem(ev.checklist, INITIAL_EVAL_CHECKLIST_ITEMS);
  const added = ev.addedStudentId && data.students.some((s) => s.id === ev.addedStudentId) ? ev.addedStudentId : '';
  const age = ageString(ev.dob, ev.assessmentDate);
  const complete = Boolean(ev.firstName.trim() && ev.lastName.trim());
  // An optional testing time must be a whole start + length pair; it only saves with a testing date.
  const timeError = (ev.assessmentDate ? appointmentTimeError(ev) : '') || additionalAssessmentsError(ev.additionalAssessments);
  const saveable = (e: InitialEval) => {
    const base = finalizeAppointmentTime(e, e.assessmentDate);
    const additionalAssessments = finalizeAdditionalAssessments(e.additionalAssessments);
    if (!additionalAssessments) {
      const { additionalAssessments: _drop, ...rest } = base;
      return rest as InitialEval;
    }
    return { ...base, additionalAssessments };
  };
  const count = checklistCount(ev.checklist);
  const testingBeforeConsent = Boolean(parseISO(ev.assessmentDate) && parseISO(ev.consentDate) && ev.assessmentDate < ev.consentDate);

  const dirty = JSON.stringify(ev) !== JSON.stringify(initial);
  const requestCancel = useDiscardGuard(dirty, onCancel, 'eval');
  const confirmLeave = async () =>
    !dirty || (await confirm({ title: 'Leave without saving this eval?', confirmLabel: 'Leave', cancelLabel: 'Keep editing' }));
  const leaveFor = async (page: 'customize' | 'tracker') => {
    if (!(await confirmLeave())) return;
    go(page, {}, 'link');
  };
  const openStudent = async (studentId: string) => {
    if (!(await confirmLeave())) return;
    onOpenStudent(studentId);
  };

  return (
    <FormDrawer
      title={editing ? name || 'Initial eval' : 'Add referral'}
      onCancel={requestCancel}
      onSubmit={() => onSave(saveable(ev))}
      submit={{ label: editing ? 'Save eval' : 'Add referral', disabled: !complete || !!timeError }}
      footerStart={editing && <button type="button" className="btn btn-danger" onClick={() => onDelete(initial)}>Delete eval</button>}
    >
      <div className="ie-form">
        <section className="ie-section" aria-labelledby="ie-referral">
          <h3 id="ie-referral">Referral</h3>
          <div className="drawer-field-pair">
            <label className="field">
              First name
              <input required data-initial-focus={editing ? undefined : ''} value={ev.firstName} onChange={(e) => set({ firstName: e.target.value })} />
            </label>
            <label className="field">
              Last name
              <input required value={ev.lastName} onChange={(e) => set({ lastName: e.target.value })} />
            </label>
          </div>
          <div className="drawer-field-pair">
            <label className="field">
              Date of birth
              <input type="date" value={ev.dob} onChange={(e) => set({ dob: e.target.value })} />
            </label>
            <label className="field">
              Student ID
              <input value={ev.idNumber ?? ''} placeholder="District ID (optional)" onChange={(e) => set({ idNumber: e.target.value })} />
            </label>
          </div>
          <div className="drawer-field-pair">
            <label className="field">
              Grade
              <Select className="" value={ev.grade} options={toOpts(lists.grade)} onCommit={(grade) => set({ grade })} />
            </label>
            <label className="field">
              Teacher
              <input value={ev.teacher} onChange={(e) => set({ teacher: e.target.value })} />
            </label>
          </div>
          <div className="drawer-field-pair">
            <label className="field">
              Referred by
              <input value={ev.referrer} onChange={(e) => set({ referrer: e.target.value })} />
            </label>
            <label className="field">
              Referral date
              <input type="date" value={ev.referralDate} onChange={(e) => set({ referralDate: e.target.value })} />
            </label>
          </div>
          <label className="field">
            Reason
            <Select className="" value={ev.reason} options={toOpts(lists.initialEvalReason)} onCommit={(reason) => set({ reason })} />
          </label>
          <fieldset className="ie-chips">
            <legend>Areas of concern</legend>
            <div>
              {lists.areasOfConcern.map((area) => {
                const on = ev.areasOfConcern.includes(area);
                return (
                  <button key={area} type="button" className={`ie-chip${on ? ' on' : ''}`} aria-pressed={on}
                    onClick={() => set({ areasOfConcern: on ? ev.areasOfConcern.filter((a) => a !== area) : [...ev.areasOfConcern, area] })}>
                    {on && <Check size={14} strokeWidth={2.6} aria-hidden />}{area}
                  </button>
                );
              })}
            </div>
          </fieldset>
        </section>

        <section className="ie-section" aria-labelledby="ie-timeline">
          <h3 id="ie-timeline">Consent &amp; timeline</h3>
          <div className="drawer-field-pair">
            <label className="field">
              Consent received
              <input type="date" value={ev.consentDate} onChange={(e) => setConsentDate(e.target.value)} />
            </label>
            <div className="field">
              {overriding ? 'Your date' : 'Report due'}
              {overriding ? (
                <input type="date" aria-label="Your date" value={ev.evalDue}
                  onChange={(e) => set({ evalDue: e.target.value })} />
              ) : (
                <span className="ie-computed">{due ? <DueDate mark={initialMark(ev, settings, today)} both closed={!!finished} /> : 'Starts at consent'}</span>
              )}
            </div>
          </div>
          <label className="ie-ready ie-speech-only">
            <input type="checkbox" checked={Boolean(ev.speechOnly)} onChange={(e) => set({ speechOnly: e.target.checked })} />
            Speech only
          </label>
          <p className="field-hint">{ev.speechOnly ? 'You’re the report manager.' : 'You’re the support evaluator unless speech is the only area tested.'}</p>
          {!overriding && !finished && computedDue < today && limit.date >= today && (
            <p className="field-hint tone-warning">Your lists now show the legal deadline.</p>
          )}
          {overriding ? (
            <p className="field-hint">
              <DueDate mark={initialMark(ev, settings, today)} both closed={!!finished} /> Your date is for planning only.{' '}
              <button type="button" className="link-btn" onClick={() => { set({ evalDue: '' }); setOverriding(false); }}>
                Use the calculated target
              </button>
            </p>
          ) : (
            <p className="field-hint">
              <b>Target</b> {INTERNAL_DUE_SCHOOL_DAYS[role]} school days before Legal, as {EVAL_ROLE_LABEL[role]}.{' '}
              <button type="button" className="link-btn" onClick={() => { set({ evalDue: due }); setOverriding(true); }}>
                Set a different date
              </button>
            </p>
          )}
          {limit.date && (
            <div className="ie-limit">
              <p className="ie-computed-line">
                <span className="field-hint">
                  {limit.rule}.{' '}
                  {limitBreakdown && <>{limitBreakdown} </>}
                  {limit.note ? (
                    <>{limit.note} <button type="button" className="link-btn" onClick={() => leaveFor('tracker')}>Update the school calendar</button></>
                  ) : (
                    <button type="button" className="link-btn" onClick={() => leaveFor('tracker')}>Check school calendar</button>
                  )}
                </span>
              </p>
              {!finished && due > limit.date && (
                <p className="ie-warning" role="status">
                  <AlertTriangle size={16} strokeWidth={2.2} aria-hidden /> Your date is after the legal deadline, so lists and alerts use {fmtDate(limit.date)}.
                </p>
              )}
              <div className="ie-absences">
                <label className="field">
                  School days absent since consent
                  <input type="number" min={0} inputMode="numeric" value={ev.absences ?? ''} disabled={ev.notEnrolled}
                    onChange={(e) => set({ absences: e.target.value === '' ? null : Math.max(0, Math.round(Number(e.target.value))) })} />
                  <span className="field-hint">{ev.notEnrolled ? 'Absences don’t extend the deadline for this student.' : 'Three or more absences extend the deadline.'}</span>
                </label>
                <label className="ie-ready ie-not-enrolled">
                  <input type="checkbox" checked={Boolean(ev.notEnrolled)} onChange={(e) => set({ notEnrolled: e.target.checked })} />
                  Private school, homeschool, or under age 5 and not enrolled
                </label>
              </div>
            </div>
          )}
          {drift !== 0 && (
            <p className="ie-warning" role="status">
              <AlertTriangle size={16} strokeWidth={2.2} aria-hidden />
              Calculated target · {fmtDate(computedDue)} · Your date is {Math.abs(drift)} {Math.abs(drift) === 1 ? 'day' : 'days'} {drift > 0 ? 'later' : 'earlier'}.
            </p>
          )}
          <div className="drawer-field-pair">
            <label className="field">
              Testing date
              <input type="date" value={ev.assessmentDate} onChange={(e) => set({ assessmentDate: e.target.value })} />
            </label>
            <label className="field">
              Ask for peer review by
              <input type="date" value={ev.peerReviewBy} onChange={(e) => set({ peerReviewBy: e.target.value })} />
              <DueDate mark={peerMark(ev, data, today)} closed={!!finished} />
              <span className="field-hint">
                {peerBy
                  ? `Required for every speech eval. Target: ${PEER_REQUEST_SCHOOL_DAYS} school days before your report target.`
                  : 'Enter consent to see when to request peer review.'}
              </span>
            </label>
          </div>
          <AppointmentTimeFields
            what="Testing"
            date={ev.assessmentDate}
            dateLabel="Testing date"
            value={ev}
            schoolDay={settings.schoolDay}
            onChange={(time) => set(time)}
          />
          <AdditionalTestingDates
            value={ev.additionalAssessments}
            schoolDay={settings.schoolDay}
            onChange={(additionalAssessments) => set({ additionalAssessments })}
          />
          {testingBeforeConsent && (
            <p className="ie-warning" role="status">
              <AlertTriangle size={16} strokeWidth={2.2} aria-hidden /> Check the testing date. Consent was received on {fmtDate(ev.consentDate)}.
            </p>
          )}
          {age && <p className="field-hint">Age at testing: {age}</p>}
          <div className="eval-report-lock">
            <label className="ie-ready">
              <input
                type="checkbox"
                checked={ev.checklist.report}
                onChange={(e) => tick('report', e.target.checked)}
              />
              Report locked
            </label>
            <label className="field">
              Report lock date
              <input type="date" value={ev.reportDate ?? ''} onChange={(e) => setReportDate(e.target.value)} />
            </label>
          </div>
          <p className="ie-computed-line">
            Initial ARD due{' '}
            {ardLegal.summerEsy ? (
              <strong className="tone-warning">As soon as possible</strong>
            ) : (
              <strong>{ardDue ? <DueDate mark={ardMark(ev, settings, today)} both /> : '—'}</strong>
            )}
            <span className="field-hint">
              {ardLegal.summerEsy ? (
                <>Schedule the ARD in Meetings as soon as possible. The summer extension does not apply.</>
              ) : ardTarget && ardDue === ardTarget && ardLegal.date && ardTarget < ardLegal.date ? (
                <>The target is {settings.initialIepDays} calendar days after the report {finished ? 'was finished' : 'is due'}.{' '}
                  {ardLegal.june30 ? 'The June 30 rule sets the legal deadline at the 15th school day of next year, even for an early report.'
                    : ardLegal.afterSummer ? 'The legal deadline is the 15th school day of next year, because the 30th calendar day falls in summer.'
                    : `The legal deadline is 30 calendar days after ${finished ? 'completion' : 'the written report'}.`}</>
              ) : ardLegal.date ? (
                <>
                  {ardDue !== ardLegal.date && <>Planned from the eval target. </>}
                  Legal deadline{ardDue !== ardLegal.date && <>: {fmtDate(ardLegal.date)}{ardLegal.estimated ? ', estimated' : ''}</>}: {ardLegal.rule}
                  {!finished && !ardLegal.june30 ? ', projected from the report’s legal deadline' : ''}.{' '}
                  {ardLegal.note && (
                    <>{ardLegal.note} <button type="button" className="link-btn" onClick={() => leaveFor('tracker')}>Update the school calendar</button>{' '}</>
                  )}
                  It shows on Meetings.
                </>
              ) : (
                <>Hold the ARD within 30 calendar days of the written report. If the summer extension applies, use the 15th school day of the next school year.</>
              )}
            </span>
          </p>
          {(ardLegal.afterSummer || ardPlan.afterSummer) && (
            <label className="ie-ready">
              <input type="checkbox" checked={Boolean(ev.summerEsy)} onChange={(e) => set({ summerEsy: e.target.checked })} />
              The evaluation indicates a need for summer ESY
            </label>
          )}
        </section>

        <section className="ie-section" aria-labelledby="ie-checklist">
          <h3 id="ie-checklist">Checklist <span className="ie-count"><b>{count.done}</b> of {count.total}</span></h3>
          <ul className="ie-checklist">
            {INITIAL_EVAL_CHECKLIST_ITEMS.map(([key, label]) => {
              const on = ev.checklist[key];
              return (
                <li key={key} className={label === next ? 'is-next' : undefined}>
                  <label>
                    <input type="checkbox" className="ie-check" checked={on} onChange={(e) => tick(key, e.target.checked)} />
                    <span>{label}</span>
                    {key === 'consent' && ev.consentDate && <span className="ie-item-note">{fmtDate(ev.consentDate)}</span>}
                    {key === 'report' && finished && <span className="ie-item-note">{fmtDate(finished)}</span>}
                    {label === next && <span className="ie-next-tag">Next</span>}
                  </label>
                </li>
              );
            })}
          </ul>
          <label className="ie-ready">
            <input type="checkbox" checked={ev.ready} onChange={(e) => set({ ready: e.target.checked })} />
            Ready for the ARD
          </label>
        </section>

        <section className="ie-section" aria-labelledby="ie-decision">
          <h3 id="ie-decision">Does the student qualify for speech?</h3>
          <fieldset className="ie-decision" aria-label="Qualifies for speech?">
            {[...QUALIFIES_CHOICES, { value: '', label: 'Pending', next: 'Decide at the ARD.' }].map((c) => (
              <label key={c.value || 'none'}>
                <input type="radio" name="qualifies" checked={ev.qualifies === c.value} onChange={() => set({ qualifies: c.value })} />
                <span>
                  <strong>{c.label}</strong>
                  <span className="field-hint">{c.next}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {added ? (
            <p className="ie-on-caseload">
              <Check size={16} strokeWidth={2.4} aria-hidden /> On your caseload ·{' '}
              <button type="button" className="link-btn" onClick={() => void openStudent(added)}>Open {first}&rsquo;s page</button>
            </p>
          ) : awaitingCaseload(ev) && (
            <button type="button" className="btn btn-small" disabled={!complete || !!timeError} onClick={() => onAddToCaseload(saveable(ev))}>
              <UserPlus size={16} strokeWidth={2.2} aria-hidden /> Add {ev.firstName || 'student'} to caseload
            </button>
          )}
        </section>

        <section className="ie-section" aria-labelledby="ie-caregivers">
          <div className="ie-section-head">
            <h3 id="ie-caregivers">Caregivers</h3>
            {editing && (
              <button type="button" className="btn btn-small" onClick={() => onLogContact(ev)}>
                <MessageSquarePlus size={16} strokeWidth={2.2} aria-hidden /> Log contact
              </button>
            )}
          </div>
          <CaregiverFields n={1} value={ev.caregiver1} onChange={(p) => setCaregiver('caregiver1', p)} />
          {showCaregiver2 ? (
            <CaregiverFields n={2} value={ev.caregiver2} onChange={(p) => setCaregiver('caregiver2', p)} />
          ) : (
            <button type="button" className="link-btn ie-add-caregiver" onClick={() => setShowCaregiver2(true)}>
              Add a second caregiver
            </button>
          )}
        </section>

        <section className="ie-section" aria-labelledby="ie-notes">
          <h3 id="ie-notes">Notes</h3>
          <textarea aria-labelledby="ie-notes" className="ie-notes" rows={3} value={ev.notes} onChange={(e) => set({ notes: e.target.value })} />
        </section>
      </div>
    </FormDrawer>
  );
}

function CaregiverFields({ n, value, onChange }: { n: 1 | 2; value: Caregiver; onChange: (patch: Partial<Caregiver>) => void }) {
  return (
    <div className="ie-caregiver">
      <label className="field">
        {n === 1 ? 'Caregiver name' : 'Second caregiver name'}
        <input value={value.name} onChange={(e) => onChange({ name: e.target.value })} />
      </label>
      <div className="drawer-field-pair">
        <label className="field">
          Phone
          <input type="tel" value={value.phone} onChange={(e) => onChange({ phone: e.target.value })} />
        </label>
        <label className="field">
          Email
          <input type="email" value={value.email} onChange={(e) => onChange({ email: e.target.value })} />
        </label>
      </div>
    </div>
  );
}
