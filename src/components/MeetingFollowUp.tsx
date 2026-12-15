import type { ReactNode } from 'react';
import { fmtDate, todayISO } from '../lib/dates';
import { dueTone, iepCopyOwed, slpSendsIepNotice } from '../lib/evals';
import { calendarNote } from '../lib/schoolDays';
import { IEP_SENT_OPTIONS, type AppData, type IepMeeting } from '../lib/types';

/** After an IEP meeting: when the IEP was finalized, and when and how the parent got a copy. */
export function MeetingFollowUp({ data, meeting, onChange, children }: {
  data: AppData;
  meeting: IepMeeting;
  onChange: (patch: Partial<IepMeeting>) => void;
  children?: ReactNode;
}) {
  const mine = slpSendsIepNotice(data, meeting.person);
  const owed = iepCopyOwed(data, meeting);
  const how = meeting.iepSentHow ?? '';
  const tone = owed?.due ? dueTone(owed.due, todayISO(), 5) : '';
  return (
    <div className="iep-after">
      <label className="field">
        IEP finalized
        <input type="date" value={meeting.finalizedDate ?? ''} onChange={(e) => onChange({ finalizedDate: e.target.value })} />
      </label>
      {mine ? (
        <>
          <label className="field">
            Copy sent to parents
            <input type="date" value={meeting.iepSentDate ?? ''} onChange={(e) => onChange({ iepSentDate: e.target.value })} />
          </label>
          <label className="field">
            Delivery method
            <select value={how} onChange={(e) => onChange({ iepSentHow: e.target.value })}>
              <option value="">Not sent yet</option>
              {how && !(IEP_SENT_OPTIONS as readonly string[]).includes(how) && <option value={how}>{how}</option>}
              {IEP_SENT_OPTIONS.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
          </label>
          {owed && (
            <p className={`field-hint iep-after-note ${tone === 'overdue' ? 'tone-danger' : tone === 'soon' ? 'tone-warning' : ''}`}>
              {owed.due
                ? `${tone === 'overdue' ? 'Overdue: the parent’s copy was due' : 'Send the parent’s copy by'} ${fmtDate(owed.due)}, 10 school days after it was finalized. ${calendarNote(data.settings.tracker, meeting.finalizedDate ?? '', owed.due)}`.trim()
                : 'Send the parent a copy as soon as you can. From July 1, 2027 the limit is 10 school days.'}
            </p>
          )}
        </>
      ) : (
        <p className="field-hint iep-after-note">The case manager sends the parent’s copy.</p>
      )}
      {children}
    </div>
  );
}
