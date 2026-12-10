import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNav, type PageId } from '../lib/nav';
import { captureWithPiiBlur, collectPiiTerms, containsPii, piiPattern } from '../lib/piiBlur';
import { describeError, removeKnownNames, type Problem } from '../lib/problems';
import { useStore, type ReportPayload } from '../lib/store';
import { recentActivity, taskEnd, telemetryPageId, track, useTask, type CancelStage } from '../lib/telemetry';
import { Modal } from './Page';
import { SaveGate } from './SaveGate';
import type { AppData } from '../lib/types';

/** Bug reports, feedback and the first-run usage-data question. */

type Kind = 'bug' | 'feedback';
interface Reports {
  /** `about`: the error being reported, when opened from an error message. */
  open(kind: Kind, about?: Problem): void;
}
const Ctx = createContext<Reports>({ open: () => {} });
export const useReports = () => useContext(Ctx);

export function ReportProvider({ children }: { children: ReactNode }) {
  const { data } = useStore();
  const [state, setState] = useState<{ kind: Kind; screenshot: string; about?: Problem } | null>(null);
  const opening = useRef(false);
  const open = useCallback(
    async (kind: Kind, about?: Problem) => {
      // A second click while the screenshot is taken would replace the report, or put the dialog in its picture.
      if (opening.current) return;
      opening.current = true;
      // Captured before the dialog is drawn, with student/family PII automatically blurred out of the image.
      const screenshot =
        kind === 'bug' && window.desktop
          ? await captureReport(data).catch(() => '')
          : '';
      opening.current = false;
      setState({ kind, screenshot, about });
    },
    [data],
  );
  // The error log is written by the desktop side, which can't tell a name from any other word.
  const { students, initialEvals, staff } = data;
  const { userName } = data.settings;
  useEffect(() => window.desktop?.report.names?.(collectPiiTerms(data)), [students, initialEvals, staff, userName]);
  const api = useMemo(() => ({ open: (k: Kind, about?: Problem) => void open(k, about) }), [open]);
  return (
    <Ctx.Provider value={api}>
      {children}
      {state && <ReportDialog kind={state.kind} screenshot={state.screenshot} about={state.about} onClose={() => setState(null)} />}
      <ConsentPrompt />
    </Ctx.Provider>
  );
}

/** A print preview is a PDF, whose text can't be searched for names, so its pages are left out of the picture. */
async function captureReport(data: AppData): Promise<string> {
  const pages = document.querySelectorAll('.pv-pages');
  for (const el of pages) el.setAttribute('data-pii-blur', '1');
  try {
    return await captureWithPiiBlur(data, () => window.desktop!.report.screenshot());
  } finally {
    for (const el of pages) el.removeAttribute('data-pii-blur');
  }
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

export interface ReportDraft {
  kind: Kind;
  page: PageId;
  title: string;
  message: string;
  expected: string;
  steps: string;
  category: NonNullable<ReportPayload['category']>;
  rating: number;
  contact: string;
  withDiag: boolean;
  diag: Record<string, unknown> | null;
  withShot: boolean;
  screenshot: string;
}

export function buildReportPayload(draft: ReportDraft): ReportPayload {
  const page = telemetryPageId(draft.page);
  return draft.kind === 'bug'
    ? {
        kind: draft.kind,
        page,
        title: draft.title.trim(),
        message: draft.message.trim() || 'Sent from an error message, with nothing added.',
        expected: draft.expected.trim() || undefined,
        steps: draft.steps.trim() || undefined,
        contact: draft.contact.trim() || undefined,
        diagnostics: draft.withDiag && draft.diag ? draft.diag : undefined,
        screenshot: draft.withShot && draft.screenshot ? draft.screenshot : undefined,
      }
    : {
        kind: draft.kind,
        page,
        category: draft.category,
        rating: draft.rating || undefined,
        message: draft.message.trim(),
        contact: draft.contact.trim() || undefined,
      };
}

function ReportDialog({ kind, screenshot, about, onClose }: { kind: Kind; screenshot: string; about?: Problem; onClose: () => void }) {
  const { data, saveError } = useStore();
  const nav = useNav();
  const bug = kind === 'bug';
  const [title, setTitle] = useState(about?.title ?? '');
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
  const titleId = useId();
  const primary = useRef<HTMLButtonElement>(null);
  // Sending disables the button in use, which drops focus: put it on Close once sent, or back on Send to try again.
  useEffect(() => {
    if (!sending && document.activeElement === document.body) primary.current?.focus();
  }, [sending]);
  const stage = useRef<CancelStage>('empty');
  stage.current = (!about && title.trim()) || message.trim() ? 'partial' : 'empty';
  useTask(bug ? 'bug_report' : 'feedback', nav.page, stage);

  useEffect(() => {
    if (!bug) return;
    const s = data.settings;
    void (window.desktop?.report.diagnostics() ?? Promise.resolve({})).then((main) =>
      setDiag({
        // Error text is the only free text here: the desktop side strips it by shape, this strips known names.
        ...removeKnownNames({ ...(about?.error ? { reportedError: describeError(about.error).slice(0, 4000) } : {}), ...main }, data),
        page: telemetryPageId(nav.page),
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

  // Reporting an error: the app already knows what went wrong, so nothing has to be typed.
  const valid = about ? true : message.trim() !== '' && (bug ? title.trim() !== '' : true);
  const names = useMemo(() => piiPattern(collectPiiTerms(data)), [data]);
  const hasNames = [title, message, expected, steps].some((t) => containsPii(t, names));
  const send = async () => {
    if (!window.desktop || !valid) return;
    setSending(true);
    setError('');
    const payload = buildReportPayload({
      kind,
      page: nav.page,
      title,
      message,
      expected,
      steps,
      category,
      rating,
      contact,
      withDiag,
      diag,
      withShot,
      screenshot,
    });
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
      <Overlay titleId={titleId} onClose={onClose}>
        <h2 id={titleId}>{bug ? 'Bug report sent' : 'Thanks for the feedback'}</h2>
        <p>
          {bug ? 'Thank you — this helps a lot.' : 'Every note gets read.'} Reference: <b>{sentId}</b>
        </p>
        <div className="gf-actions">
          <span className="spacer" />
          <button ref={primary} type="button" className="btn btn-primary" onClick={onClose}>
            Close
          </button>
        </div>
      </Overlay>
    );

  return (
    <Overlay titleId={titleId} onClose={onClose} wide>
      <h2 id={titleId}>{about ? 'Report this problem' : bug ? 'Report a bug' : 'Send feedback'}</h2>
      {about ? (
        <>
          <p className="report-about">{about.title}.</p>
          <label className="field">
            <span>What were you doing when it happened? (optional)</span>
            <textarea rows={3} value={message} onChange={(e) => setMessage(e.target.value)} data-initial-focus />
          </label>
        </>
      ) : bug ? (
        <>
          <label className="field">
            <span>What went wrong? (short summary)</span>
            <input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} data-initial-focus />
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
            <textarea rows={5} value={message} onChange={(e) => setMessage(e.target.value)} data-initial-focus />
          </label>
        </>
      )}
      {hasNames && (
        <p className="backup-warn" role="status">
          This seems to include a name or contact from your planner. Please take it out or use initials before sending.
        </p>
      )}
      <label className="field">
        <span>Email, if you'd like a reply (optional)</span>
        <input type="email" value={contact} maxLength={200} onChange={(e) => setContact(e.target.value)} />
      </label>

      {bug && (
        <div className="report-extras">
          <label className="check">
            <input type="checkbox" checked={withDiag} onChange={(e) => setWithDiag(e.target.checked)} />
            Include technical details (app version, computer type, record counts, recent errors — names and contacts removed)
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
        <SaveGate form={bug ? 'bug_report' : 'feedback'} missing={valid ? null : bug && !title.trim() ? 'title' : 'message'}>
          <button ref={primary} type="button" className="btn btn-primary" disabled={!valid || sending} onClick={send}>
            {sending ? 'Sending…' : about ? 'Send report' : bug ? 'Send bug report' : 'Send feedback'}
          </button>
        </SaveGate>
      </div>
    </Overlay>
  );
}

function Overlay({ children, titleId, onClose, wide }: { children: ReactNode; titleId: string; onClose: () => void; wide?: boolean }) {
  return (
    <Modal labelledBy={titleId} onDismiss={onClose}>
      <div className={`dlg${wide ? ' dlg-wide' : ''}`} data-area="report_dialog">
        {children}
      </div>
    </Modal>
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
    <Modal label="Share anonymous usage data?">
      <div className="dlg dlg-wide">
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
    </Modal>
  );
}
