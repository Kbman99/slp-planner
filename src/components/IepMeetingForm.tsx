import { DueDate } from './DueDate';
import { meetingMark } from '../lib/dueMarks';
import { useMemo, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { useDialogs } from './Dialog';
import { AppointmentTimeFields, appointmentTimeError } from './AppointmentTimeFields';
import { FormDrawer } from './FormDrawer';
import { useDiscardGuard } from './discardGuard';
import { Select, toOpts } from './cells';
import { MeetingCycleUpdate } from './MeetingCycleUpdate';
import { MeetingFollowUp } from './MeetingFollowUp';
import { fmtDate, toISO, today } from '../lib/dates';
import { withCurrent } from '../lib/evalColumns';
import { IEP_CHECKLIST_ITEMS, evalDone, iepMeetingDue, initialArdLegal, noticeBy, slpSendsIepNotice } from '../lib/evals';
import type { PostMeetingPlan, PostMeetingSelection } from '../lib/meetingCycle';
import { useNav, type NavParams, type PageId } from '../lib/nav';
import { findPerson, personName, personOptions } from '../lib/people';
import { calendarNote } from '../lib/schoolDays';
import { finalizeAppointmentTime } from '../lib/timedCommitments';
import { openReedBy, reevalDueMarks } from '../lib/iepAgenda';
import type { AppData, IepMeeting } from '../lib/types';

/** Where the form can go for the person picked: their page, or the evaluation behind this meeting. */
export function meetingLinks(data: AppData, meeting: IepMeeting): { label: string; page: PageId; params: NavParams }[] {
  const person = findPerson(data, meeting.person);
  if (!person) return [];
  const { id } = person.rec;
  if (person.kind === 'initialEval') return [{ label: 'Open initial eval', page: 'initialEvals', params: { evalId: id } }];
  const initial = meeting.person !== id
    ? data.initialEvals.find((e) => e.id === meeting.person)
    : meeting.meetingType === 'Initial' ? data.initialEvals.find((e) => e.addedStudentId === id) : undefined;
  const reeval = data.caseloadEvals.find((e) => e.studentId === id && !evalDone(e));
  return [
    { label: 'Open student page', page: 'caseload', params: { studentId: id } },
    ...(initial ? [{ label: 'Open initial eval', page: 'initialEvals' as const, params: { evalId: initial.id } }] : []),
    ...(reeval ? [{ label: 'Open re-eval', page: 'caseloadEvals' as const, params: { evalId: reeval.id } }] : []),
  ];
}

export function IepMeetingForm({ data, initial, editing, nameOf, onSave, onApplyCycleUpdate, onCancel }: {
  data: AppData;
  initial: IepMeeting;
  editing: boolean;
  /** Fuller names for people the usual ones can't tell apart, by person id. */
  nameOf: (person: string) => string;
  /** Saves only the meeting record itself (never silently mutates student cycle dates). */
  onSave: (meeting: IepMeeting) => void;
  /** Atomically saves the meeting and validated student cycle update in one undoable transaction. */
  onApplyCycleUpdate?: (meeting: IepMeeting, selection: PostMeetingSelection, plan: PostMeetingPlan) => boolean;
  onCancel: () => void;
}) {
  const { confirm } = useDialogs();
  const { go } = useNav();
  const [meeting, setMeeting] = useState(initial);
  const set = (patch: Partial<IepMeeting>) => setMeeting((m) => ({ ...m, ...patch }));
  const people = useMemo(() => {
    const options = personOptions(data);
    const seen = new Map<string, number>();
    for (const { label } of options) seen.set(label, (seen.get(label) ?? 0) + 1);
    return options.map((p) => (seen.get(p.label) === 1 ? p : { ...p, label: nameOf(p.value) || p.label }));
  }, [data, nameOf]);
  const choices = withCurrent(people, meeting.person, (id) => personName(data, id));
  const todayStr = toISO(today());
  const due = iepMeetingDue(data, meeting, todayStr);
  const dueMark = due ? meetingMark(data, meeting, todayStr) : null;
  const reeval = reevalDueMarks(data, meeting.person);
  const lists = data.settings.lists;
  const sendsNotice = slpSendsIepNotice(data, meeting.person);
  const student = data.students.find((s) => s.id === meeting.person);
  const notice = noticeBy(data, meeting);
  // Only the school-day rule rests on the calendar; from July 2027 the notice is counted in calendar days.
  const noticeNote = notice.rule.includes('school days') ? calendarNote(data.settings.tracker, notice.date, meeting.date) : '';
  const reed = openReedBy(data, meeting.person);
  const dirty = JSON.stringify(meeting) !== JSON.stringify(initial);
  const ev = meeting.meetingType === 'Initial' && !meeting.done
    ? data.initialEvals.find((e) => e.id === meeting.person || (!!e.addedStudentId && e.addedStudentId === meeting.person))
    : undefined;
  const ardLegal = ev ? initialArdLegal(ev, data.settings, todayStr) : null;
  const checklistItems = sendsNotice ? IEP_CHECKLIST_ITEMS : IEP_CHECKLIST_ITEMS.filter(([k]) => k !== 'sentNotice');
  const skippedSet = new Set(meeting.checklistSkipped ?? []);
  const toggleSkipped = (key: keyof IepMeeting['checklist']) => {
    const next = skippedSet.has(key)
      ? (meeting.checklistSkipped ?? []).filter((k) => k !== key)
      : [...(meeting.checklistSkipped ?? []), key];
    set({ checklistSkipped: next.length ? next : undefined });
  };
  const allSkipped = checklistItems.length > 0 && checklistItems.every(([k]) => skippedSet.has(k));
  const toggleAllSkipped = () => {
    if (allSkipped) set({ checklistSkipped: undefined });
    else set({ checklistSkipped: checklistItems.map(([k]) => k) });
  };
  const links = meetingLinks(data, meeting);
  const requestCancel = useDiscardGuard(dirty, onCancel, 'meeting');
  // An optional meeting time must be a whole start + length pair; it only saves with a meeting date.
  const timeError = meeting.date ? appointmentTimeError(meeting) : '';
  const saveable = (m: IepMeeting) => finalizeAppointmentTime(m, m.date);
  const leaveFor = async (page: PageId, params: NavParams) => {
    if (dirty && !(await confirm({ title: 'Leave and discard meeting changes?', confirmLabel: 'Leave', cancelLabel: 'Keep editing', danger: true }))) return;
    go(page, params, 'link');
  };
  return (
    <FormDrawer title={editing ? 'Edit meeting' : 'Add meeting'} className="iep-meeting-drawer" onCancel={requestCancel}
      onSubmit={() => onSave(saveable(meeting))} submit={{ label: 'Save meeting', disabled: !meeting.person || !!timeError }}>
      <div className="drawer-fields">
        <label className="field">
          Student
          <select required data-initial-focus={!initial.person ? '' : undefined} value={meeting.person} onChange={(e) => set({ person: e.target.value })}>
            <option value="">Choose a student</option>
            {choices.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
          </select>
        </label>
        {links.length > 0 && (
          <div className="iep-form-links">
            {links.map(({ label, page, params }) => (
              <button key={label} type="button" className="link-btn" onClick={() => leaveFor(page, params)}>
                {label} <ArrowRight size={15} strokeWidth={2.4} aria-hidden />
              </button>
            ))}
          </div>
        )}
        <div className="drawer-field-pair">
          <label className="field">
            Meeting date
            <input type="date" data-initial-focus={initial.person ? '' : undefined} value={meeting.date} onChange={(e) => set({ date: e.target.value })} />
          </label>
          <label className="field">
            Meeting type
            <Select className="" value={meeting.meetingType} options={toOpts(lists.meetingType)} onCommit={(meetingType) => set({ meetingType })} />
          </label>
        </div>
        <AppointmentTimeFields
          what="Meeting"
          date={meeting.date}
          dateLabel="Meeting date"
          value={meeting}
          schoolDay={data.settings.schoolDay}
          onChange={(time) => set(time)}
        />
        <label className="field">
          Status
          <Select className="" value={meeting.status} options={toOpts(lists.iepStatus)} onCommit={(status) => set({ status })} />
        </label>
        <p className={`iep-form-note ${ardLegal?.summerEsy ? 'tone-warning' : 'muted'}`}>
          {ardLegal?.summerEsy
            ? 'Hold the ARD as soon as possible. The summer extension does not apply.'
            : due
            ? <>{dueMark!.heading} due <DueDate mark={dueMark!} both closed={meeting.done} /></>
            : 'No due date on file.'}
        </p>
        {!meeting.date && <p className="iep-form-note muted">Leave the date blank for an unscheduled meeting.</p>}
        {reeval && (
          <p className="iep-form-note muted">
            Re-eval report due <DueDate mark={reeval.report} closed={meeting.done} />
            {/* The due line above already shows the triennial for a triennial meeting. */}
            {reeval.triennial && dueMark?.heading !== reeval.triennial.heading && <> · Triennial <DueDate mark={reeval.triennial} closed={meeting.done} /></>}
          </p>
        )}
        {reed && <p className="iep-form-note muted">TEA recommends finishing the REED by {fmtDate(reed)}, 45 school days before the triennial. Not a legal deadline.</p>}
        <fieldset className="iep-prep">
          <legend>
            Meeting prep
            {meeting.meetingType && meeting.meetingType !== 'Annual' && (
              <button type="button" className="link-btn iep-prep-all-na" onClick={toggleAllSkipped}>
                {allSkipped ? 'Restore prep items' : 'Not needed for this ARD'}
              </button>
            )}
          </legend>
          {!sendsNotice && (
            <p className="iep-form-note muted">
              {student?.caseManager ? `${student.caseManager}, the case manager, sends the ARD notice.` : 'The case manager sends the ARD notice.'}
            </p>
          )}
          {notice.date && !skippedSet.has('sentNotice') && (
            <p className={`iep-form-note ${notice.date < todayStr ? 'tone-danger' : 'tone-warning'}`}>
              {notice.date < todayStr
                ? `ARD notice was due ${fmtDate(notice.date)}, ${notice.rule}. Parents can agree to a shorter notice.`
                : `Send the ARD notice by ${fmtDate(notice.date)}, ${notice.rule}.`}
              {noticeNote && ` ${noticeNote} Add them in Session Tracker.`}
            </p>
          )}
          {checklistItems.map(([key, label]) => {
            const na = skippedSet.has(key);
            return (
              <div key={key} className={`iep-prep-row${na ? ' is-na' : ''}`}>
                <label>
                  <input
                    type="checkbox"
                    disabled={na}
                    checked={!na && meeting.checklist[key]}
                    onChange={(e) => set({ checklist: { ...meeting.checklist, [key]: e.target.checked } })}
                  />
                  <span>{label}</span>
                </label>
                <button
                  type="button"
                  className={`iep-na-btn${na ? ' on' : ''}`}
                  aria-pressed={na}
                  onClick={() => toggleSkipped(key)}
                >
                  {na ? 'Needed' : 'Not needed'}
                </button>
              </div>
            );
          })}
          <label><input type="checkbox" checked={meeting.ready} onChange={(e) => set({ ready: e.target.checked })} /> Ready for the meeting</label>
        </fieldset>
        <label className="field">Notes<textarea rows={3} value={meeting.notes} onChange={(e) => set({ notes: e.target.value })} /></label>
        <label className="iep-done"><input type="checkbox" checked={meeting.done} onChange={(e) => set({ done: e.target.checked })} /> Meeting complete</label>
        {meeting.done && (
          <MeetingFollowUp data={data} meeting={meeting} onChange={set}>
            <MeetingCycleUpdate
              key={`${meeting.id}:${meeting.person}:${meeting.meetingType}`}
              data={data}
              meeting={meeting}
              today={todayStr}
              applyLabel={dirty || !editing ? 'Save meeting & update dates' : undefined}
              onApply={(selection, plan) => (onApplyCycleUpdate && !timeError ? onApplyCycleUpdate(saveable(meeting), selection, plan) : false)}
              onReviewGoals={(studentId) => void leaveFor('caseload', { studentId, tab: 'goals' })}
            />
          </MeetingFollowUp>
        )}
      </div>
    </FormDrawer>
  );
}
