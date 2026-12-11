import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNav, type PageId } from '../lib/nav';
import { collectPiiTerms, findPii, piiPattern, redactPii } from '../lib/knownPii';
import { describeError, removeKnownNames, type Problem } from '../lib/problems';
import { useStore, type ReportPayload } from '../lib/store';
import { bucket, recentActivity, taskEnd, telemetryPageId, track, useTask, type CancelStage } from '../lib/telemetry';
import { Modal } from './Page';
import { SaveGate } from './SaveGate';
import type { AppData } from '../lib/types';

/** Bug reports, feedback and the first-run usage-data question. */

/** How long the server keeps a report. Has to match REPORT_RETENTION_DAYS in server/wrangler.jsonc (a test checks). */
export const REPORT_RETENTION_DAYS = 90;

type Kind = 'bug' | 'feedback';
interface Reports {
  /** `about`: the error being reported, when opened from an error message. */
  open(kind: Kind, about?: Problem): void;
}
const Ctx = createContext<Reports>({ open: () => {} });
export const useReports = () => useContext(Ctx);

export function ReportProvider({ children }: { children: ReactNode }) {
  const { data } = useStore();
  const [state, setState] = useState<{ kind: Kind; about?: Problem } | null>(null);
  // The error log is written by the desktop side, which can't tell a name from any other word.
  const { students, initialEvals, staff, ageCalc } = data;
  const { userName } = data.settings;
  useEffect(() => window.desktop?.report.names?.(collectPiiTerms(data)), [students, initialEvals, staff, ageCalc, userName]);
  const api = useMemo<Reports>(() => ({ open: (kind, about) => setState({ kind, about }) }), []);
  return (
    <Ctx.Provider value={api}>
      {children}
      {state && <ReportDialog kind={state.kind} about={state.about} onClose={() => setState(null)} />}
      <ConsentPrompt />
    </Ctx.Provider>
  );
}

/** Rough sizes and consistency checks only: no names, notes, dates or exact counts. */
function dataSummary(d: AppData) {
  const ids = new Set(d.students.map((s) => s.id));
  const goalIds = new Set(d.goals.map((g) => g.id));
  const orphan = (rows: { studentId: string }[]) => bucket(rows.filter((r) => r.studentId && !ids.has(r.studentId)).length);
  return {
    sizes: {
      students: bucket(d.students.length),
      goals: bucket(d.goals.length),
      sessionLogs: bucket(d.sessionLogs.length),
      iepMeetings: bucket(d.iepMeetings.length),
      evals: bucket(d.caseloadEvals.length + d.initialEvals.length),
      plannedSessions: bucket(d.plannedSessions.length),
    },
    checks: {
      sessionsWithoutStudent: bucket(d.sessionLogs.filter((l) => !l.studentId).length),
      sessionsWithMissingStudent: orphan(d.sessionLogs),
      goalsWithMissingStudent: orphan(d.goals),
      scoresWithMissingGoal: bucket(d.sessionLogs.reduce((n, l) => n + l.goals.filter((g) => g.goalId && !goalIds.has(g.goalId)).length, 0)),
    },
  };
}

/** Why a reply address can't be sent, or ''. It is kept as typed, so it has to be an email and not a family's. */
export function contactProblem(contact: string, data: AppData): string {
  const c = contact.trim().toLowerCase();
  if (!c) return '';
  if (!/^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(c)) return 'Please enter just an email address, or leave this empty.';
  const families = [...data.students, ...data.initialEvals].flatMap((p) => [p.caregiver1, p.caregiver2]);
  return families.some((f) => f?.email?.trim().toLowerCase() === c) ? "That's a family's email in your planner. Please use your own." : '';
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

function ReportDialog({ kind, about, onClose }: { kind: Kind; about?: Problem; onClose: () => void }) {
  const { data, saveError } = useStore();
  const nav = useNav();
  const bug = kind === 'bug';
  const names = useMemo(() => piiPattern(collectPiiTerms(data), 'giu'), [data]);
  const redact = (text: string) => redactPii(text, names);
  // An error's title is written by the app, but can name what it was working on.
  const [title, setTitle] = useState(() => redact(about?.title ?? ''));
  const [message, setMessage] = useState('');
  const [expected, setExpected] = useState('');
  const [steps, setSteps] = useState('');
  const [category, setCategory] = useState<NonNullable<ReportPayload['category']>>('idea');
  const [rating, setRating] = useState(0);
  const [contact, setContact] = useState('');
  const [withDiag, setWithDiag] = useState(true);
  const [diag, setDiag] = useState<Record<string, unknown> | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [sentId, setSentId] = useState('');
  const titleId = useId();
  const primary = useRef<HTMLButtonElement>(null);
  const found = useMemo(() => findPii([title, message, expected, steps], names), [title, message, expected, steps, names]);
  const hasPii = found.length > 0;
  // Sending disables the button in use and "Replace" goes away with the warning, which drops focus: put it on Close
  // once sent, or on Send.
  useEffect(() => {
    if (!sending && document.activeElement === document.body) primary.current?.focus();
  }, [sending, hasPii]);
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
        settings: { theme: s.theme, autoBackup: s.backupFolder !== '' },
        saveError: saveError ? 'yes' : 'no',
        data: dataSummary(data),
        recentActivity: recentActivity(),
      }),
    );
    // Snapshot once when the dialog opens.
  }, []);

  // Reporting an error: the app already knows what went wrong, so nothing has to be typed.
  const missing = about ? null : bug && !title.trim() ? 'title' : !message.trim() ? 'message' : null;
  const contactError = contactProblem(contact, data);
  const blocked = missing ?? (hasPii ? 'personal_details' : contactError ? 'contact' : null);
  const replaceFound = () => {
    setTitle((t) => redact(t).slice(0, 200));
    setMessage((t) => redact(t).slice(0, 10_000));
    setExpected((t) => redact(t).slice(0, 5000));
    setSteps((t) => redact(t).slice(0, 5000));
  };
  const send = async () => {
    if (!window.desktop || blocked) return;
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
        <p className="muted">Keep the reference if you might ask about this later, or want it deleted early.</p>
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
      <p>
        Please leave out student and family details: no names, initials, ID numbers or birthdays, and nothing copied from a
        student's record. The app stops names and contacts saved in your planner, but it can't catch everything.
      </p>
      {about ? (
        <>
          <p className="report-about">{about.title}.</p>
          <label className="field">
            <span>What were you doing when it happened? (optional)</span>
            <textarea rows={3} maxLength={10_000} value={message} onChange={(e) => setMessage(e.target.value)} data-initial-focus />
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
            <textarea rows={4} maxLength={10_000} value={message} onChange={(e) => setMessage(e.target.value)} />
          </label>
          <label className="field">
            <span>What did you expect to happen? (optional)</span>
            <textarea rows={2} maxLength={5000} value={expected} onChange={(e) => setExpected(e.target.value)} />
          </label>
          <label className="field">
            <span>Steps to make it happen again (optional)</span>
            <textarea rows={3} maxLength={5000} placeholder={'1. Open Sessions\n2. Click …'} value={steps} onChange={(e) => setSteps(e.target.value)} />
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
            <textarea rows={5} maxLength={10_000} value={message} onChange={(e) => setMessage(e.target.value)} data-initial-focus />
          </label>
        </>
      )}
      {hasPii && (
        <div className="report-pii" role="status">
          <p className="backup-warn">
            Take out personal details before sending: {found.slice(0, 5).join(', ')}
            {found.length > 5 ? ` and ${found.length - 5} more` : ''}
          </p>
          <button type="button" className="btn" onClick={replaceFound}>
            Replace with “[private]”
          </button>
        </div>
      )}
      <label className="field">
        <span>Email, if you'd like a reply (optional)</span>
        <input type="email" value={contact} maxLength={200} onChange={(e) => setContact(e.target.value)} />
      </label>
      {contactError && (
        <p className="backup-warn" role="status">
          {contactError}
        </p>
      )}

      {bug && (
        <div className="report-extras">
          <label className="check">
            <input type="checkbox" checked={withDiag} onChange={(e) => setWithDiag(e.target.checked)} />
            Include technical details (app version, computer type, rough record counts, recent errors — known names and contacts removed)
          </label>
          {withDiag && diag && (
            <details className="report-diag">
              <summary>See exactly what's included</summary>
              <pre>{JSON.stringify(diag, null, 2)}</pre>
            </details>
          )}
        </div>
      )}

      <p className="muted">
        This goes to SLP Planner's developer, not to your school or district. It is stored on the app's server, hosted by
        Cloudflare, and deleted after {REPORT_RETENTION_DAYS} days (backup copies up to 30 days
        later), unless the law requires keeping it.
      </p>
      {error && <p className="lock-error">{error}</p>}
      <div className="gf-actions">
        <span className="spacer" />
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <SaveGate form={bug ? 'bug_report' : 'feedback'} missing={blocked}>
          <button ref={primary} type="button" className="btn btn-primary" disabled={blocked !== null || sending} onClick={send}>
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
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  useEffect(() => {
    void window.desktop?.telemetry.consent().then((c) => setAsk(c.value === null ? { changed: c.changed } : null));
  }, []);
  const desktop = window.desktop;
  if (!ask || !desktop) return null;
  const answer = async (yes: boolean) => {
    setSaving(true);
    setSaveError('');
    try {
      if (await desktop.telemetry.setConsent(yes)) setAsk(null);
      else setSaveError(`Usage sharing is ${yes ? 'on' : 'off'} for this session. The app couldn't save your choice and will keep trying.`);
    } catch {
      setSaveError("Couldn't update usage sharing. Try again.");
    } finally {
      setSaving(false);
    }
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
        {saveError && <p className="banner error" role="alert">{saveError}</p>}
        <div className="gf-actions">
          {saveError && <button type="button" className="btn" onClick={() => setAsk(null)}>Continue</button>}
          <span className="spacer" />
          <button type="button" className="btn" disabled={saving} onClick={() => void answer(false)}>
            No thanks
          </button>
          <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void answer(true)}>
            Yes, share anonymous usage
          </button>
        </div>
      </div>
    </Modal>
  );
}
