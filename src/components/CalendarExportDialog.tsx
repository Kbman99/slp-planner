import { useState } from 'react';
import { useStore } from '../lib/store';
import { buildCalendar } from '../lib/ics';
import { today, todayISO } from '../lib/dates';
import { taskEnd, track, useTask } from '../lib/telemetry';

/** Export IEP meetings and due dates as an .ics file for Google Calendar / Outlook / Apple Calendar. */
export function CalendarExportDialog({ onClose }: { onClose: () => void }) {
  const { data } = useStore();
  const [initialsOnly, setInitialsOnly] = useState(true);
  useTask('calendar_export');

  const exportIcs = async () => {
    const name = `slp-planner-calendar-${todayISO()}.ics`;
    const text = buildCalendar(data, today(), { initialsOnly });
    const finish = () => {
      taskEnd('calendar_export', 'done');
      if (!initialsOnly) track('feature', 'calendar_full_names');
    };
    if (window.desktop) {
      if (await window.desktop.saveFile(name, text)) {
        finish();
        onClose();
      }
      return;
    }
    const url = URL.createObjectURL(new Blob([text], { type: 'text/calendar' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
    finish();
    onClose();
  };

  return (
    <div className="dlg-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        className="dlg"
        data-area="calendar_dialog"
        role="dialog"
        aria-label="Export calendar"
        onSubmit={(e) => {
          e.preventDefault();
          void exportIcs();
        }}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
      >
        <h2>Export calendar</h2>
        <p className="muted">
          Upcoming IEP meetings, annual/triennial due dates, eval deadlines and progress report dates, each with a
          reminder the day before.
        </p>
        <label>
          <input type="checkbox" checked={initialsOnly} onChange={(e) => setInitialsOnly(e.target.checked)} /> Use
          initials and leave out meeting notes
        </label>
        <p className="muted">
          To import: Google Calendar → Settings → Import &amp; export → Import. Outlook: double-click the file. Apple
          Calendar: File → Import. Re-importing updates existing events where the calendar supports it.
        </p>
        <div className="gf-actions">
          <span className="spacer" />
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary">
            Export
          </button>
        </div>
      </form>
    </div>
  );
}
