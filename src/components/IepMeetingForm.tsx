import { useState } from 'react';
import { FormDrawer } from './FormDrawer';
import { Select, toOpts } from './cells';
import { fmtDate, fmtMD, subtractWeekdaysISO, toISO, today } from '../lib/dates';
import { withCurrent } from '../lib/evalColumns';
import { IEP_CHECKLIST_ITEMS, iepMeetingDue, slpSendsIepNotice } from '../lib/evals';
import { personName, personOptions } from '../lib/people';
import { reevalDueNote } from '../lib/iepAgenda';
import type { AppData, IepMeeting } from '../lib/types';

export function IepMeetingForm({ data, initial, editing, onSave, onCancel }: {
  data: AppData;
  initial: IepMeeting;
  editing: boolean;
  onSave: (meeting: IepMeeting) => void;
  onCancel: () => void;
}) {
  const [meeting, setMeeting] = useState(initial);
  const set = (patch: Partial<IepMeeting>) => setMeeting((m) => ({ ...m, ...patch }));
  const people = withCurrent(personOptions(data), meeting.person, (id) => personName(data, id));
  const due = iepMeetingDue(data, meeting);
  const reeval = reevalDueNote(data, meeting.person);
  const lists = data.settings.lists;
  const sendsNotice = slpSendsIepNotice(data, meeting.person);
  const student = data.students.find((s) => s.id === meeting.person);
  const noticeBy = sendsNotice && meeting.date ? subtractWeekdaysISO(meeting.date, 5) : '';
  const todayStr = toISO(today());
  const checklistItems = sendsNotice ? IEP_CHECKLIST_ITEMS : IEP_CHECKLIST_ITEMS.filter(([k]) => k !== 'sentNotice');
  return (
    <FormDrawer title={editing ? 'Edit IEP meeting' : 'Add IEP meeting'} onCancel={onCancel}
      onSubmit={() => onSave(meeting)} submit={{ label: 'Save meeting', disabled: !meeting.person }}>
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
        <p className="iep-form-note muted">
          {due ? `IEP due ${fmtDate(due)}.` : 'No IEP due date on file.'} {!meeting.date && 'Leave the meeting date blank to save it as unscheduled.'}
        </p>
        {reeval && <p className="iep-form-note muted">{reeval}</p>}
        <fieldset className="iep-prep">
          <legend>Meeting prep</legend>
          {!sendsNotice && (
            <p className="iep-form-note muted">
              ARD notice is handled by the case manager{student?.caseManager ? ` (${student.caseManager})` : ''}.
            </p>
          )}
          {sendsNotice && noticeBy && !meeting.checklist.sentNotice && (
            <p className={`iep-form-note ${noticeBy < todayStr ? 'tone-danger' : 'tone-warning'}`}>
              Texas 5-school-day rule: send ARD notice by {fmtMD(noticeBy)}.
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
      </div>
    </FormDrawer>
  );
}
