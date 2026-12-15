import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useStore } from '../lib/store';
import { buildCalendar } from '../lib/ics';
import { today, todayISO } from '../lib/dates';
import { CALENDAR_NOTICE } from './ExportNotice';
import { downloadTextFile } from '../lib/download';
import { logProblem, type Problem } from '../lib/problems';
import { taskEnd, track, useTask } from '../lib/telemetry';
import { ReportProblem } from './Problems';

export type CalendarExportOutcome = 'saved' | 'canceled';

/** Persist an .ics string via Electron's Save dialog when available, or a browser download otherwise. */
export async function saveCalendarIcs({
  name,
  text,
  desktop,
  download,
}: {
  name: string;
  text: string;
  desktop?: Pick<NonNullable<Window['desktop']>, 'saveFile'>;
  download?: (name: string, text: string) => void;
}): Promise<CalendarExportOutcome> {
  if (desktop) {
    return (await desktop.saveFile(name, text)) ? 'saved' : 'canceled';
  }
  if (download) {
    download(name, text);
    return 'saved';
  }
  downloadTextFile(name, text, 'text/calendar');
  return 'saved';
}

type Feedback = { kind: 'status' | 'error'; text: string };

/** Export IEP meetings and due dates as an .ics file for Google Calendar / Outlook / Apple Calendar. */
export function CalendarExportDialog({ onClose }: { onClose: () => void }) {
  const { data } = useStore();
  const [initialsOnly, setInitialsOnly] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const box = useRef<HTMLDialogElement>(null);
  const exportRef = useRef<HTMLButtonElement>(null);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  const titleId = useId();
  useTask('calendar_export');

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useLayoutEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = box.current!;
    dialog.showModal();
    exportRef.current?.focus();
    return () => {
      if (dialog.open) dialog.close();
      if (
        opener?.isConnected &&
        (!document.activeElement || document.activeElement === document.body || dialog.contains(document.activeElement))
      ) {
        opener.focus();
      }
    };
  }, []);

  // Keep focus inside the modal while controls are disabled during save, and restore to Export after cancel/error.
  useEffect(() => {
    if (saving) {
      box.current?.focus();
    } else if (feedback) {
      exportRef.current?.focus();
    }
  }, [saving, feedback]);

  const close = () => {
    if (inFlight.current) return;
    onClose();
  };

  const exportIcs = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setFeedback(null);
    setProblem(null);
    try {
      const name = `slp-planner-calendar-${todayISO()}.ics`;
      const text = buildCalendar(data, today(), { initialsOnly });
      const outcome = await saveCalendarIcs({ name, text, desktop: window.desktop });
      if (outcome === 'saved') {
        taskEnd('calendar_export', 'done');
        if (!initialsOnly) track('feature', 'calendar_full_names');
        if (mounted.current) onClose();
        return;
      }
      if (mounted.current) {
        setFeedback({ kind: 'status', text: 'Export canceled. No file was saved.' });
      }
    } catch (e) {
      logProblem('Calendar export not saved', e);
      if (mounted.current) {
        setProblem({ title: 'The calendar file could not be saved', error: e });
        setFeedback({
          kind: 'error',
          text: 'Couldn’t save the calendar. Close the file if it’s open and try again.',
        });
      }
    } finally {
      inFlight.current = false;
      if (mounted.current) setSaving(false);
    }
  };

  return (
    <dialog
      ref={box}
      tabIndex={-1}
      className="dlg-overlay"
      aria-labelledby={titleId}
      aria-busy={saving}
      onMouseDown={(e) => e.target === e.currentTarget && close()}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          close();
        }
      }}
    >
      <form
        className="dlg"
        data-area="calendar_dialog"
        onSubmit={(e) => {
          e.preventDefault();
          void exportIcs();
        }}
      >
        <h2 id={titleId}>Export calendar</h2>
        <p className="muted">
          Export meetings, annual and triennial dates, evaluation deadlines and progress reports. Each event has a reminder
          the day before.
        </p>
        <p className="muted">Target is the planning date. Event details include the legal deadline when available.</p>
        <label>
          <input
            type="checkbox"
            checked={initialsOnly}
            disabled={saving}
            onChange={(e) => {
              setInitialsOnly(e.target.checked);
              setFeedback(null);
              setProblem(null);
            }}
          />{' '}
          Use initials and leave out meeting notes
        </label>
        {!initialsOnly && <p role="note" className="muted">{CALENDAR_NOTICE}</p>}
        <p className="muted">
          <b>Google Calendar</b> · Settings → Import &amp; export → Import
          <br />
          <b>Outlook</b> · Double-click the file.
          <br />
          <b>Apple Calendar</b> · File → Import
          <br />
          <br />
          Importing again updates events if your calendar supports it.
        </p>
        {saving && (
          <p className="rp-status" role="status">
            Saving calendar…
          </p>
        )}
        {!saving && feedback && (
          <p className={feedback.kind === 'error' ? 'lock-error' : 'rp-status'} role={feedback.kind === 'error' ? 'alert' : 'status'}>
            {feedback.text}
          </p>
        )}
        <div className="gf-actions">
          {problem && (
            <ReportProblem
              problem={problem}
              beforeOpen={() => {
                box.current?.close();
                close();
              }}
            />
          )}
          <span className="spacer" />
          <button type="button" className="btn" disabled={saving} onClick={close}>
            Cancel
          </button>
          <button ref={exportRef} type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? 'Exporting…' : feedback?.kind === 'error' ? 'Try again' : 'Export'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
