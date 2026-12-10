import { useState } from 'react';
import { FormDrawer } from './FormDrawer';
import { Select, toOpts } from './cells';
import { MeetingFollowUp } from './MeetingFollowUp';
import { fmtDate, fmtDowMD, toISO, today } from '../lib/dates';
import { withCurrent } from '../lib/evalColumns';
import { IEP_CHECKLIST_ITEMS, iepMeetingDue, initialArdLegal, initialReportCopyDue, nextIepDates, noticeBy, slpSendsIepNotice } from '../lib/evals';
import { personName, personOptions } from '../lib/people';
import { openReedBy, reevalDueNote } from '../lib/iepAgenda';
import type { AppData, IepMeeting, Student } from '../lib/types';

export function IepMeetingForm({ data, initial, editing, onSave, onCancel }: {
  data: AppData;
  initial: IepMeeting;
  editing: boolean;
  /** `student` holds the next due dates to save on the student's record, when they were accepted. */
  onSave: (meeting: IepMeeting, student?: { id: string; patch: Partial<Student> }) => void;
  onCancel: () => void;
}) {
  const [meeting, setMeeting] = useState(initial);
  const [moveDates, setMoveDates] = useState(true);
  const set = (patch: Partial<IepMeeting>) => setMeeting((m) => ({ ...m, ...patch }));
  const people = withCurrent(personOptions(data), meeting.person, (id) => personName(data, id));
  const todayStr = toISO(today());
  const due = iepMeetingDue(data, meeting, todayStr);
  const reeval = reevalDueNote(data, meeting.person);
  const lists = data.settings.lists;
  const sendsNotice = slpSendsIepNotice(data, meeting.person);
  const student = data.students.find((s) => s.id === meeting.person);
  const notice = noticeBy(data, meeting);
  const next = nextIepDates(data, meeting);
  const reed = openReedBy(data, meeting.person);
  // The parent's copy of the report is tied to this ARD's date, saved or not.
  const ev = meeting.meetingType === 'Initial' && !meeting.done
    ? data.initialEvals.find((e) => e.id === meeting.person || (!!e.addedStudentId && e.addedStudentId === meeting.person))
    : undefined;
  const ardLegal = ev ? initialArdLegal(ev, data.settings, todayStr) : null;
  const copyBy = ev && !ev.reportSentDate
    ? initialReportCopyDue({ ...data, iepMeetings: [meeting] }, ev)
    : '';
  const checklistItems = sendsNotice ? IEP_CHECKLIST_ITEMS : IEP_CHECKLIST_ITEMS.filter(([k]) => k !== 'sentNotice');
  return (
    <FormDrawer title={editing ? 'Edit IEP meeting' : 'Add IEP meeting'} onCancel={onCancel}
      onSubmit={() => onSave(meeting, next && moveDates ? { id: next.studentId, patch: next.dates } : undefined)} submit={{ label: 'Save meeting', disabled: !meeting.person }}>
      <div className="drawer-fields">
        <label className="field">
          Student
          <select required data-initial-focus={!initial.person ? '' : undefined} value={meeting.person} onChange={(e) => set({ person: e.target.value })}>
            <option value="">Choose a student</option>
            {people.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
          </select>
        </label>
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
        <label className="field">
          Status
          <Select className="" value={meeting.status} options={toOpts(lists.iepStatus)} onCommit={(status) => set({ status })} />
        </label>
        <p className={`iep-form-note ${ardLegal?.summerEsy ? 'tone-danger' : 'muted'}`}>
          {ardLegal?.summerEsy
            ? 'Summer ESY exception: meet as expeditiously as possible (15th-school-day summer deferral does not apply).'
            : due
            ? `IEP due ${fmtDate(due)}${ardLegal?.estimated && due === ardLegal.date ? ' (estimated)' : ''}.`
            : 'No IEP due date on file.'}{' '}
          {!meeting.date && 'Leave the meeting date blank to save it as unscheduled.'}
        </p>
        {reeval && <p className="iep-form-note muted">{reeval}</p>}
        {reed && <p className="iep-form-note muted">TEA recommendation: aim to finish the REED by {fmtDate(reed)}, 45 school days before the triennial (guidance, not a statutory deadline).</p>}
        {copyBy && (
          <p className={`iep-form-note ${copyBy < todayStr ? 'tone-danger' : 'tone-warning'}`}>
            {copyBy < todayStr ? 'Overdue: parents needed' : 'Give parents'} the eval report by {fmtDowMD(copyBy)}.
          </p>
        )}
        <fieldset className="iep-prep">
          <legend>Meeting prep</legend>
          {!sendsNotice && (
            <p className="iep-form-note muted">
              ARD notice is handled by the case manager{student?.caseManager ? ` (${student.caseManager})` : ''}.
            </p>
          )}
          {notice.date && (
            <p className={`iep-form-note ${notice.date < todayStr ? 'tone-danger' : 'tone-warning'}`}>
              {notice.date < todayStr
                ? `The ARD notice was due ${fmtDowMD(notice.date)}, ${notice.rule}. Parents can agree to a shorter notice.`
                : `Send the ARD notice by ${fmtDowMD(notice.date)}, ${notice.rule}.`}
            </p>
          )}
          {checklistItems.map(([key, label]) => (
            <label key={key}>
              <input type="checkbox" checked={meeting.checklist[key]} onChange={(e) => set({ checklist: { ...meeting.checklist, [key]: e.target.checked } })} />
              {label}
            </label>
          ))}
          <label><input type="checkbox" checked={meeting.ready} onChange={(e) => set({ ready: e.target.checked })} /> Ready for the meeting</label>
        </fieldset>
        <label className="field">Notes<textarea rows={3} value={meeting.notes} onChange={(e) => set({ notes: e.target.value })} /></label>
        <label className="iep-done"><input type="checkbox" checked={meeting.done} onChange={(e) => set({ done: e.target.checked })} /> Meeting complete</label>
        {meeting.done && (
          <MeetingFollowUp data={data} meeting={meeting} onChange={set}>
            {next && (
              <label className="iep-done iep-after-next">
                <input type="checkbox" checked={moveDates} onChange={(e) => setMoveDates(e.target.checked)} />
                <span>
                  Update {student?.firstName || 'the student'}’s dates
                  <span className="field-hint">
                    {[
                      next.dates.annualDue && `Annual ${fmtDate(next.dates.annualDue)} (365 days after this meeting)`,
                      next.dates.triennialDue && `Triennial ${fmtDate(next.dates.triennialDue)}`,
                      next.dates.transferIepDone && 'Transfer IEP done',
                    ].filter(Boolean).join(' · ')}
                  </span>
                </span>
              </label>
            )}
          </MeetingFollowUp>
        )}
      </div>
    </FormDrawer>
  );
}
