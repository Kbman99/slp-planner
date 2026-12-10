import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNav } from '../lib/nav';
import { captureWithPiiBlur } from '../lib/piiBlur';
import { useStore, type ReportPayload } from '../lib/store';
import { recentActivity, taskEnd, track, useTask, type CancelStage } from '../lib/telemetry';
import { SaveGate } from './SaveGate';
import type { AppData } from '../lib/types';

/** Bug reports, feedback and the first-run usage-data question. */

type Kind = 'bug' | 'feedback';
interface Reports {
  open(kind: Kind): void;
}
const Ctx = createContext<Reports>({ open: () => {} });
export const useReports = () => useContext(Ctx);

export function ReportProvider({ children }: { children: ReactNode }) {
  const { data } = useStore();
  const [state, setState] = useState<{ kind: Kind; screenshot: string } | null>(null);
  const open = useCallback(
    async (kind: Kind) => {
      // Captured before the dialog is drawn, with student/family PII automatically blurred out of the image.
      const screenshot =
        kind === 'bug' && window.desktop
          ? await captureWithPiiBlur(data, () => window.desktop!.report.screenshot()).catch(() => '')
          : '';
      setState({ kind, screenshot });
    },
    [data],
  );
  const api = useMemo(() => ({ open: (k: Kind) => void open(k) }), [open]);
  return (
    <Ctx.Provider value={api}>
      {children}
      {state && <ReportDialog kind={state.kind} screenshot={state.screenshot} onClose={() => setState(null)} />}
      <ConsentPrompt />
    </Ctx.Provider>
  );
}

/** Counts and consistency checks only: no names, notes or dates. */
function dataSummary(d: AppData) {
  const ids = new Set(d.students.map((s) => s.id));
  const goalIds = new Set(d.goals.map((g) => g.id));
  const orphan = (rows: { studentId: string }[]) => rows.filter((r) => r.studentId && !ids.has(r.studentId)).length;
  return {
    counts: {
      students: d.students.length,
      activeStudents: d.students.filter((s) => !s.dismissed).length,
      goals: d.goals.length,
      sessionLogs: d.sessionLogs.length,
      groupSessions: new Set(d.sessionLogs.map((l) => l.groupId).filter(Boolean)).size,
      iepMeetings: d.iepMeetings.length,
      caseloadEvals: d.caseloadEvals.length,
      initialEvals: d.initialEvals.length,
      dismissals: d.dismissals.length,
      caregiverContacts: d.caregiverContacts.length,
      staff: d.staff.length,
      staffContacts: d.staffContacts.length,
      availabilityRows: d.availability.length,
    },
    checks: {
      sessionsWithoutStudent: d.sessionLogs.filter((l) => !l.studentId).length,
      sessionsWithMissingStudent: orphan(d.sessionLogs),
      goalsWithMissingStudent: orphan(d.goals),
      scoresWithMissingGoal: d.sessionLogs.reduce(
        (n, l) => n + l.goals.filter((g) => g.goalId && !goalIds.has(g.goalId)).length,
        0,
      ),
    },
  };
}

const CATEGORIES: [NonNullable<ReportPayload['category']>, string][] = [
  ['idea', 'Idea or wish'],
  ['confusing', 'Something confusing'],
  ['praise', 'Something I love'],
  ['other', 'Other'],
];

function ReportDialog({ kind, screenshot, onClose }: { kind: Kind; screenshot: string; onClose: () => void }) {
  const { data, saveError } = useStore();
  const nav = useNav();
  const bug = kind === 'bug';
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [expected, setExpected] = useState('');
  const [steps, setSteps] = useState('');
  const [category, setCategory] = useState<NonNullable<ReportPayload['category']>>('idea');
  const [rating, setRating] = useState(0);
  const [contact, setContact] = useState('');
  const [withDiag, setWithDiag] = useState(true);
  const [withShot, setWithShot] = useState(false);
  const [diag, setDiag] = useState<Record<string, unknown> | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [sentId, setSentId] = useState('');
  const stage = useRef<CancelStage>('empty');
  stage.current = title.trim() || message.trim() ? 'partial' : 'empty';
  useTask(bug ? 'bug_report' : 'feedback', nav.page, stage);

  useEffect(() => {
    if (!bug) return;
    const s = data.settings;
    void (window.desktop?.report.diagnostics() ?? Promise.resolve({})).then((main) =>
      setDiag({
        ...main,
        page: nav.page,
        settings: {
          theme: s.theme,
          autoLockMinutes: s.autoLockMinutes,
          autoBackup: s.backupFolder !== '',
          dayCounts: [s.initialEvalDays, s.caseloadEvalDays, s.initialIepDays],
        },
        saveError: saveError ? 'yes' : 'no',
        data: dataSummary(data),
        recentActivity: recentActivity(),
      }),
    );
    // Snapshot once when the dialog opens.
  }, []);

  const valid = message.trim() !== '' && (bug ? title.trim() !== '' : true);
  const send = async () => {
    if (!window.desktop || !valid) return;
    setSending(true);
    setError('');
    const payload: ReportPayload = bug
      ? {
          kind,
          page: nav.page,
          title: title.trim(),
          message: message.trim(),
          expected: expected.trim() || undefined,
          steps: steps.trim() || undefined,
          contact: contact.trim() || undefined,
          diagnostics: withDiag && diag ? diag : undefined,
          screenshot: withShot && screenshot ? screenshot : undefined,
        }
      : {
          kind,
          page: nav.page,
          category,
          rating: rating || undefined,
          message: message.trim(),
          contact: contact.trim() || undefined,
        };
    try {
      const r = await window.desktop.report.send(payload);
      setSentId(r.id);
      taskEnd(bug ? 'bug_report' : 'feedback', 'done');
      if (!bug) {
        track('report', 'category', category);
        if (rating) track('report', 'rating', rating);
      }
    } catch (e) {
      setError(String(e).replace(/^Error: (Error invoking remote method '[^']+': )?(Error: )?/, ''));
    } finally {
      setSending(false);
    }
  };

  if (sentId)
    return (
      <Overlay onClose={onClose}>
        <h2>{bug ? 'Bug report sent' : 'Thanks for the feedback'}</h2>
        <p>
          {bug ? 'Thank you — this helps a lot.' : 'Every note gets read.'} Reference: <b>{sentId}</b>
        </p>
        <div className="gf-actions">
          <span className="spacer" />
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Close
          </button>
        </div>
      </Overlay>
    );

  return (
    <Overlay onClose={onClose} wide>
      <h2>{bug ? 'Report a bug' : 'Send feedback'}</h2>
      {bug ? (
        <>
          <label className="field">
            <span>What went wrong? (short summary)</span>
            <input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} autoFocus />
          </label>
          <label className="field">
            <span>What happened</span>
            <textarea rows={4} value={message} onChange={(e) => setMessage(e.target.value)} />
          </label>
          <label className="field">
            <span>What did you expect to happen? (optional)</span>
            <textarea rows={2} value={expected} onChange={(e) => setExpected(e.target.value)} />
          </label>
          <label className="field">
            <span>Steps to make it happen again (optional)</span>
            <textarea rows={3} placeholder={'1. Open Sessions\n2. Click …'} value={steps} onChange={(e) => setSteps(e.target.value)} />
          </label>
        </>
      ) : (
        <>
          <div className="field">
            <span>What's it about?</span>
            <div className="seg fb-cats" role="radiogroup">
              {CATEGORIES.map(([v, label]) => (
                <button key={v} type="button" role="radio" aria-checked={category === v} className={category === v ? 'on' : ''} onClick={() => setCategory(v)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="field">
            <span>How is the app working for you? (optional)</span>
            <div className="fb-rating" role="radiogroup">
              {['Poorly', 'Not great', 'Okay', 'Well', 'Great'].map((f, i) => (
                <button key={f} type="button" role="radio" aria-checked={rating === i + 1} className={rating === i + 1 ? 'on' : ''} onClick={() => setRating(rating === i + 1 ? 0 : i + 1)}>
                  {f}
                </button>
              ))}
            </div>
          </div>
          <label className="field">
            <span>Your feedback</span>
            <textarea rows={5} value={message} onChange={(e) => setMessage(e.target.value)} autoFocus />
          </label>
        </>
      )}
      <label className="field">
        <span>Email, if you'd like a reply (optional)</span>
        <input type="email" value={contact} maxLength={200} onChange={(e) => setContact(e.target.value)} />
      </label>

      {bug && (
        <div className="report-extras">
          <label className="check">
            <input type="checkbox" checked={withDiag} onChange={(e) => setWithDiag(e.target.checked)} />
            Include technical details (app version, computer type, record counts, recent errors — no student information)
          </label>
          {withDiag && diag && (
            <details className="report-diag">
              <summary>See exactly what's included</summary>
              <pre>{JSON.stringify(diag, null, 2)}</pre>
            </details>
          )}
          {screenshot && (
            <label className="check">
              <input type="checkbox" checked={withShot} onChange={(e) => setWithShot(e.target.checked)} />
              Include a screenshot of the app (student &amp; family details blurred)
            </label>
          )}
          {withShot && (
            <>
              <p className="backup-warn">
                Student names, IDs, dates of birth, contacts, and notes are blurred automatically before capture.
                Please review the preview below before sending to make sure nothing sensitive is still visible.
              </p>
              <img className="report-shot" src={screenshot} alt="Blurred screenshot that will be sent" />
            </>
          )}
        </div>
      )}

      {error && <p className="lock-error">{error}</p>}
      <div className="gf-actions">
        <span className="spacer" />
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <SaveGate form={bug ? 'bug_report' : 'feedback'} missing={bug && !title.trim() ? 'title' : !message.trim() ? 'message' : null}>
          <button type="button" className="btn btn-primary" disabled={!valid || sending} onClick={send}>
            {sending ? 'Sending…' : bug ? 'Send bug report' : 'Send feedback'}
          </button>
        </SaveGate>
      </div>
    </Overlay>
  );
}

function Overlay({ children, onClose, wide }: { children: ReactNode; onClose: () => void; wide?: boolean }) {
  return (
    <div className="dlg-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`dlg${wide ? ' dlg-wide' : ''}`} data-area="report_dialog" role="dialog" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
        {children}
      </div>
    </div>
  );
}

/** What usage sharing includes; shown in the consent prompt and in Settings → Privacy. */
export function WhatWeCollect() {
  return (
    <ul className="consent-list">
      <li className="cl-yes">Which pages and features are used, how often, and whether tasks get finished</li>
      <li className="cl-yes">
        Where things go wrong: errors, slow clicks, a save blocked by an empty required field (which field, not what
        you typed), searches with no results (never the search text), and your answer if you rate how easy something was
      </li>
      <li className="cl-yes">
        Roughly how much the app is used: minutes per day, days used in the last week, weeks since installing (worked
        out on your computer and sent only as ranges)
      </li>
      <li className="cl-yes">
        The order of steps within one sitting, e.g. “opened Sessions → started logging → saved 1–2 minutes later”,
        under a random code that's thrown away when you close the app, so sittings can't be linked to each other or to
        you
      </li>
      <li className="cl-yes">App version, Windows or Mac, screen size, theme, language, startup speed, which settings are on (backups, app lock) and caseload size as a rough range (like “11–25”)</li>
      <li className="cl-no">Never student or staff names, notes, dates, or anything you type</li>
      <li className="cl-no">No ID for your computer or account, and no location or IP address is stored</li>
    </ul>
  );
}

/** Asked on first launch, and again whenever what's collected changes. Nothing is recorded or sent until the user says yes. */
function ConsentPrompt() {
  const [ask, setAsk] = useState<{ changed: boolean } | null>(null);
  useEffect(() => {
    void window.desktop?.telemetry.consent().then((c) => setAsk(c.value === null ? { changed: c.changed } : null));
  }, []);
  if (!ask) return null;
  const answer = async (yes: boolean) => {
    await window.desktop?.telemetry.setConsent(yes);
    setAsk(null);
  };
  return (
    <div className="dlg-overlay">
      <div className="dlg dlg-wide" role="dialog" aria-label="Share anonymous usage data?">
        <h2>Help improve SLP Planner?</h2>
        {ask.changed && (
          <p className="consent-changed">
            <b>What we collect has changed</b>: it now also includes the order of steps within one sitting and more
            detail on where things go wrong (both listed below). You agreed to the earlier version, so we&apos;re asking
            again. Nothing is sent until you choose.
          </p>
        )}
        <p>May the app send anonymous usage data to help make it better?</p>
        <WhatWeCollect />
        <p className="muted">You can change this any time in Settings → Privacy, and see exactly what's waiting to be sent.</p>
        <div className="gf-actions">
          <span className="spacer" />
          <button type="button" className="btn" onClick={() => void answer(false)}>
            No thanks
          </button>
          <button type="button" className="btn btn-primary" onClick={() => void answer(true)}>
            Yes, share anonymous usage
          </button>
        </div>
      </div>
    </div>
  );
}
