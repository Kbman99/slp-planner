import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, CircleAlert } from 'lucide-react';
import { confirmExport } from '../components/ExportNotice';
import { useDialogs } from '../components/Dialog';
import { Card, Page } from '../components/Page';
import { BackupFileError, backupText, countsText, isSealedBackup, readBackup, recordCounts, replaceFailureMessage } from '../lib/backupFile';
import { emptyData } from '../lib/defaults';
import { todayISO } from '../lib/dates';
import { downloadTextFile } from '../lib/download';
import type { ImportValidation } from '../lib/importXlsx';
import { useStore, type BackupStatus, type PendingUsage, type ReplaceReason, type UpdateState } from '../lib/store';
import { useAppLock } from '../components/AppLock';
import type { AppData, Settings as SettingsData } from '../lib/types';
import { logProblem, type Problem } from '../lib/problems';
import { taskEnd, taskOpen, track } from '../lib/telemetry';
import { ReportProblem } from '../components/Problems';
import { useReports, WhatWeCollect } from '../components/Feedback';
import { LockCard } from '../components/LockCard';
import { useNav } from '../lib/nav';

/** Browser fallback for window.desktop.openFile. */
function pickFile(input: HTMLInputElement | null, accept: string): Promise<{ name: string; bytes: ArrayBuffer } | null> {
  // Promise.withResolvers is not in this project's TS lib target.
  return new Promise((resolve, reject) => {
    if (!input) return resolve(null);
    input.accept = accept;
    input.value = '';
    input.onchange = () => {
      const f = input.files?.[0];
      if (!f) return resolve(null);
      f.arrayBuffer().then((bytes) => resolve({ name: f.name, bytes }), reject);
    };
    input.click();
  });
}

export const UNREADABLE_XLSX_MSG =
  "That file couldn't be opened. Check that it's available on this computer and not locked by another app, then try again.";

export interface PendingImportState {
  name: string;
  bytes: ArrayBuffer | null;
  validation: ImportValidation;
  imported?: boolean;
}

export type ParseImportResult =
  | { ok: true; data: AppData; pending: PendingImportState }
  | { ok: false; outcome: 'error_unreadable' | 'error_invalid'; pending: PendingImportState; error?: unknown };

/** Parse an .xlsx workbook safely and return either validated data or an actionable error review state. */
export async function parseImportWorkbook(
  name: string,
  bytes: ArrayBuffer,
  settings: SettingsData,
  parse?: (bytes: ArrayBuffer, settings: SettingsData) => { data: AppData; validation: ImportValidation },
): Promise<ParseImportResult> {
  let result: { data: AppData; validation: ImportValidation };
  try {
    // Code-split: SheetJS is large and only needed when importing, so keep it out of the startup bundle.
    const run = parse ?? (await import('../lib/importXlsx')).importFromXlsx;
    result = run(bytes, settings);
  } catch (e) {
    return {
      ok: false,
      outcome: 'error_unreadable',
      error: e,
      pending: {
        name,
        bytes: null,
        validation: {
          ok: false,
          errors: [`Could not open ${name} as an Excel (.xlsx) workbook: ${String(e)}`],
          warnings: [],
          notes: [],
          counts: [],
          tabsFound: [],
        },
      },
    };
  }
  if (!result.validation.ok) {
    return {
      ok: false,
      outcome: 'error_invalid',
      pending: { name, bytes: null, validation: result.validation },
    };
  }
  return {
    ok: true,
    data: result.data,
    pending: { name, bytes, validation: result.validation },
  };
}

/** Re-parse and commit a pending import against current settings; never replaces data if re-parse throws or fails validation. */
export async function commitPendingImport(opts: {
  pendingImport: PendingImportState | null;
  hasExisting: boolean;
  confirmReplace: () => Promise<boolean>;
  getSettings: () => SettingsData;
  parse?: (bytes: ArrayBuffer, settings: SettingsData) => { data: AppData; validation: ImportValidation };
  replace: (all: AppData, done: string) => Promise<boolean>;
  onPending: (next: PendingImportState | null) => void;
  onMessage: (msg: string) => void;
  onUnreadable?: (error: unknown) => void;
  onTaskEnd: (outcome: 'done' | 'error_unreadable' | 'error_invalid') => void;
}): Promise<boolean> {
  const { pendingImport } = opts;
  if (!pendingImport?.bytes) return false;
  if (opts.hasExisting && !(await opts.confirmReplace())) return false;
  // Re-parse against current settings so changes made while the review was open are not rolled back.
  const fresh = await parseImportWorkbook(pendingImport.name, pendingImport.bytes, opts.getSettings(), opts.parse);
  if (!fresh.ok) {
    opts.onPending(fresh.pending);
    if (fresh.outcome === 'error_unreadable') {
      opts.onMessage(`${pendingImport.name} could not be read. Nothing was changed. Dismiss this notice and choose the file again.`);
      opts.onUnreadable?.(fresh.error);
    } else {
      opts.onMessage(`${pendingImport.name} could not be imported. Nothing was changed. Review the errors below or choose another file.`);
    }
    opts.onTaskEnd(fresh.outcome);
    return false;
  }
  // A failure leaves the review open, so Import can be pressed again.
  if (!(await opts.replace(fresh.data, `Imported ${pendingImport.name}. Your caseload is ready.`))) return false;
  opts.onTaskEnd('done');
  opts.onPending({ ...fresh.pending, bytes: null, imported: true });
  return true;
}

/** Read a picked .xlsx file without leaking unhandled rejections; reports failures through callbacks. */
export async function readPickedXlsx(
  open: () => Promise<{ name: string; bytes: ArrayBuffer } | null>,
  handlers: {
    onFile: (f: { name: string; bytes: ArrayBuffer }) => Promise<void>;
    onCancel: () => void;
    onError: (e: unknown) => void;
  },
): Promise<void> {
  let f: { name: string; bytes: ArrayBuffer } | null;
  try {
    f = await open();
  } catch (e) {
    handlers.onError(e);
    return;
  }
  if (f) await handlers.onFile(f);
  else handlers.onCancel();
}

export default function Settings() {
  const { data, replaceAll, setSettings, loadFailed, localBackupFailed } = useStore();
  const { go, params } = useNav();
  const { confirm, password } = useDialogs();
  const s = data.settings;
  const settingsRef = useRef(s);
  settingsRef.current = s;
  const fileRef = useRef<HTMLInputElement>(null);
  const importButtonRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (params.setup === 'import') importButtonRef.current?.focus();
  }, [params.setup]);
  const [msg, setMsg] = useState<string>('');
  const [problem, setProblem] = useState<(Problem & { from: ReplaceReason | 'export' }) | null>(null);
  const problemFrom = (...from: (ReplaceReason | 'export')[]) => problem && from.includes(problem.from) && <ReportProblem problem={problem} />;
  const [eraseText, setEraseText] = useState('');
  const [sheetUrl, setSheetUrl] = useState('');
  const [importMsg, setImportMsg] = useState('');
  const [pendingImport, setPendingImport] = useState<PendingImportState | null>(null);
  const [busy, setBusy] = useState(false);
  // True while a restore, import or erase is being chosen or carried out, so a second one can't start.
  const [replacing, setReplacing] = useState(false);
  const [eraseMsg, setEraseMsg] = useState('');

  /** Replace everything and say how it went through `say`. False when nothing was replaced. */
  const replaceWith = async (all: AppData, reason: ReplaceReason, done: string, say: (text: string) => void): Promise<boolean> => {
    setReplacing(true);
    setProblem(null);
    try {
      const recovery = await replaceAll(all, reason);
      say(recovery ? `${done} What was here before is kept on this computer as ${recovery}.` : done);
      return true;
    } catch (e) {
      logProblem(`Planner not replaced (${reason})`, e);
      say(replaceFailureMessage(e));
      setProblem({ title: 'The planner could not be replaced', error: e, from: reason });
      return false;
    } finally {
      setReplacing(false);
    }
  };
  const currentText = countsText(data, 'no student records');

  const openFile = (ext: string) =>
    window.desktop ? window.desktop.openFile([ext]) : pickFile(fileRef.current, `.${ext}`);

  const { enabled: encrypted } = useAppLock();
  const exportBackup = async () => {
    if (!encrypted && !(await confirmExport(confirm, 'backup'))) return;
    const name = `slp-planner-backup-${todayISO()}.json`;
    const text = backupText(data, 2);
    setProblem(null);
    if (!window.desktop) {
      downloadTextFile(name, text, 'application/json');
      setMsg(`Backup downloaded as ${name}.`);
      return;
    }
    try {
      if (!(await window.desktop.saveFile(name, text))) return;
      setMsg('Backup saved.');
      track('feature', 'export_backup');
    } catch (e) {
      logProblem('Backup not exported', e);
      setMsg("That backup couldn't be saved. Check that the folder is still there and has room, then try again.");
      setProblem({ title: 'A backup could not be saved', error: e, from: 'export' });
    }
  };

  const restore = async () => {
    setMsg('');
    setProblem(null);
    const fail = (name: string, e: unknown) => {
      logProblem('Backup not readable', e);
      const why = e instanceof BackupFileError ? e.message : "This file can't be read as a planner backup.";
      setMsg(`${name} wasn't restored. ${why} Nothing was changed.`);
      setProblem({ title: 'A backup file could not be read', error: e, from: 'restore' });
    };
    let f: Awaited<ReturnType<typeof openFile>>;
    try {
      f = await openFile('json');
    } catch (e) {
      fail('That file', e);
      return;
    }
    if (!f) return;
    let restored: AppData;
    try {
      let text = new TextDecoder().decode(f.bytes);
      if (isSealedBackup(text)) {
        if (!window.desktop) throw new BackupFileError('It is password-protected, so it can only be opened in the desktop app.');
        // Saved while the app lock was on: needs the password it was made with.
        const pw = await password({
          title: 'This backup is password-protected',
          message: 'Enter the app lock password you used when you made this backup.',
          confirmLabel: 'Open backup',
        });
        if (!pw) return;
        const plain = await window.desktop.lock.openBackup(text, pw);
        if (plain === null) {
          setMsg('Wrong password for that backup. Nothing was changed.');
          return;
        }
        text = plain;
      }
      restored = readBackup(text);
    } catch (e) {
      fail(f.name, e);
      return;
    }
    const ok = await confirm({
      title: `Restore from ${f.name}?`,
      message: `This backup contains ${countsText(restored, 'no student records (an empty planner)')}. Restoring replaces the entire planner, which currently contains ${currentText}.\n\nThe planner saves a copy on this computer first.`,
      confirmLabel: 'Restore',
      danger: true,
    });
    if (!ok) return;
    if (await replaceWith(restored, 'restore', `Restored from ${f.name}.`, setMsg)) track('feature', 'restore');
  };

  /** Validate a spreadsheet laid out like the original SLP planner Google Sheet and show a review before replacing data. */
  const importSheet = async (name: string, bytes: ArrayBuffer) => {
    setImportMsg('');
    setProblem(null);
    const parsed = await parseImportWorkbook(name, bytes, settingsRef.current);
    setPendingImport(parsed.pending);
    if (!parsed.ok) taskEnd('import', parsed.outcome);
  };

  const confirmPendingImport = async () => {
    await commitPendingImport({
      pendingImport,
      hasExisting: recordCounts(data).length > 0,
      confirmReplace: () =>
        confirm({
          title: `Replace current data with ${pendingImport!.name}?`,
          message: `Importing replaces the entire planner, which currently contains ${currentText}.\n\nThe planner saves a copy on this computer first.`,
          confirmLabel: 'Replace and import',
          danger: true,
        }),
      getSettings: () => settingsRef.current,
      replace: (all, done) => replaceWith(all, 'import', done, setImportMsg),
      onPending: setPendingImport,
      onMessage: setImportMsg,
      onUnreadable: (e) => {
        logProblem('Spreadsheet not readable', e);
        setProblem({ title: 'A spreadsheet file could not be read', error: e, from: 'import' });
      },
      onTaskEnd: (outcome) => taskEnd('import', outcome),
    });
  };

  const importXlsx = async () => {
    setImportMsg('');
    setProblem(null);
    taskOpen('import', 'xlsx');
    await readPickedXlsx(() => openFile('xlsx'), {
      onFile: (f) => importSheet(f.name, f.bytes),
      onCancel: () => taskEnd('import', 'cancel'),
      onError: (e) => {
        logProblem('Spreadsheet not readable', e);
        setImportMsg(UNREADABLE_XLSX_MSG);
        setProblem({ title: 'A spreadsheet file could not be read', error: e, from: 'import' });
        taskEnd('import', 'error_unreadable');
      },
    });
  };

  const importLink = async () => {
    if (!window.desktop || !sheetUrl.trim()) return;
    taskOpen('import', 'link');
    setBusy(true);
    setImportMsg('Downloading the sheet from Google…');
    try {
      const f = await window.desktop.downloadSheet(sheetUrl.trim());
      setImportMsg('');
      await importSheet(f.name, f.bytes);
    } catch (e) {
      const msg = String(e).replace(/^Error: (Error invoking remote method '[^']+': )?(Error: )?/, '');
      setImportMsg(`${msg}`);
      taskEnd('import', /Anyone with the link/.test(msg) ? 'error_not_shared' : /doesn't look like/.test(msg) ? 'error_bad_link' : 'error_download');
    } finally {
      setBusy(false);
    }
  };

  const erase = async () => {
    if (!(await replaceWith(emptyData(), 'erase', 'The planner is empty and ready for a fresh start.', setEraseMsg))) return;
    setEraseText('');
    setPendingImport(null);
  };

  return (
    <Page title="Settings" subtitle="Your name, backups, importing, the app lock and privacy.">
      <input ref={fileRef} type="file" hidden />
      <div className="cards">
        <Card title="You">
          <label className="field settings-name">
            <span>Your first name</span>
            <input
              type="text"
              autoComplete="given-name"
              value={s.userName}
              onChange={(e) => setSettings((st) => ({ ...st, userName: e.target.value }))}
            />
          </label>
          <p className="muted">Pip uses your first name on the Dashboard. It stays on this computer.</p>
        </Card>
        <Card title="Getting started">
          <p className="muted">Replay the tour or open the Dashboard checklist.</p>
          <div className="settings-actions">
            {[true, false].map((tour) => (
              <button key={String(tour)} type="button" className="btn" onClick={() => {
                setSettings((st) => ({ ...st, gettingStarted: { calendarReviewed: !!st.gettingStarted?.calendarReviewed, hidden: false } }));
                go('dashboard', tour ? { tour: 'intro' } : undefined);
              }}>
                {tour ? 'Replay welcome tour' : 'Open setup guide'}
              </button>
            ))}
          </div>
        </Card>

        <Card title="Backup">
          <div className="settings-actions">
            <button type="button" className="btn" onClick={exportBackup} disabled={loadFailed}>
              Export backup (.json)
            </button>
            <button type="button" className="btn" onClick={restore} disabled={replacing}>
              Restore from backup
            </button>
            {window.desktop && (
              <button type="button" className="btn" onClick={() => void window.desktop?.openDataFolder()}>
                Open data folder
              </button>
            )}
          </div>
          {window.desktop && (
            <>
              <p className="muted">
                The <b>backups</b> folder keeps the latest 30 daily copies and 30 copies from before a restore, import or erase.
              </p>
              <p className="muted">
                Daily copies are made before your first change. To go back, choose a “slp-before-…” file in Restore from backup.
              </p>
            </>
          )}
          {localBackupFailed && (
            <p className="backup-warn" role="status">
              Today’s backup copy failed. Your work is still saved, and the planner tries again with your next change. Check
              free disk space.
            </p>
          )}
          {msg && <p role="status">{msg}</p>}
          {problemFrom('restore', 'export')}
          {s.backupFolder === '' && window.desktop && (
            <p className="muted">Turn on automatic backups to keep recent copies.</p>
          )}
        </Card>

        <Card title="Import from the Google Sheet planner">
          <p className="muted">
            <b>Import replaces your current planner.</b> Use the original SLP spreadsheet layout. It includes students,
            meetings, evaluations, dismissals, progress reports, contacts, staff, goals, sessions, availability, lists and
            colors.
          </p>
          {window.desktop && (
            <div className="import-link">
              <label className="field">
                <span>Google Sheets link</span>
                <input
                  type="url"
                  placeholder="https://docs.google.com/spreadsheets/d/…"
                  value={sheetUrl}
                  onChange={(e) => setSheetUrl(e.target.value)}
                />
              </label>
              <button type="button" className="btn btn-primary" disabled={!sheetUrl.trim() || busy} onClick={importLink}>
                {busy ? 'Downloading…' : 'Import from link'}
              </button>
              <p className="muted">Use a link only if the sheet already allows anyone with the link to view it.</p>
              <p className="muted">
                For a private sheet, choose File → Download → Microsoft Excel (.xlsx) in Google Sheets. Import the downloaded
                file below.
              </p>
            </div>
          )}
          <div className="settings-actions">
            <button ref={importButtonRef} type="button" className="btn" onClick={importXlsx}>
              Import .xlsx file…
            </button>
            {params.setup === 'import' && (
              <button type="button" className="btn btn-quiet" onClick={() => go('dashboard')}>Back to setup guide</button>
            )}
          </div>
          {importMsg && <p className="import-msg" role="status">{importMsg}</p>}
          {problemFrom('import')}
          {pendingImport && (
            <div
              className={`import-validation${!pendingImport.validation.ok ? ' is-error' : pendingImport.validation.warnings.length > 0 ? ' is-warn' : ' is-ok'}`}
              role="status"
            >
              <div className="import-val-head">
                {!pendingImport.validation.ok ? (
                  <>
                    <CircleAlert size={18} strokeWidth={2.3} className="tone-danger" aria-hidden />
                    <strong>Unable to import {pendingImport.name}</strong>
                  </>
                ) : pendingImport.imported ? (
                  <>
                    <CheckCircle2 size={18} strokeWidth={2.3} className="tone-success" aria-hidden />
                    <strong>Imported {pendingImport.name}</strong>
                  </>
                ) : pendingImport.validation.warnings.length > 0 ? (
                  <>
                    <AlertTriangle size={18} strokeWidth={2.3} className="tone-warning" aria-hidden />
                    <strong>
                      Ready to import {pendingImport.name} ({pendingImport.validation.warnings.length}{' '}
                      {pendingImport.validation.warnings.length === 1 ? 'warning' : 'warnings'})
                    </strong>
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={18} strokeWidth={2.3} className="tone-success" aria-hidden />
                    <strong>Ready to import {pendingImport.name}</strong>
                  </>
                )}
              </div>

              {pendingImport.validation.errors.length > 0 && (
                <ul className="import-val-list is-errors">
                  {pendingImport.validation.errors.map((err, i) => (
                    <li key={i}>{err}</li>
                  ))}
                </ul>
              )}

              {pendingImport.validation.counts.some((c) => c.count > 0) && (
                <ul className="import-val-counts">
                  {pendingImport.validation.counts
                    .filter((c) => c.count > 0)
                    .map((c) => (
                      <li key={c.label}>
                        <b>{c.count}</b> {c.label}
                      </li>
                    ))}
                </ul>
              )}

              {pendingImport.validation.warnings.length > 0 && (
                <div className="import-val-group">
                  <p className="import-val-label tone-warning">Review before importing</p>
                  <ul className="import-val-list">
                    {pendingImport.validation.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              {pendingImport.validation.notes.length > 0 && (
                <div className="import-val-group">
                  <p className="import-val-label muted">Notes</p>
                  <ul className="import-val-list muted">
                    {pendingImport.validation.notes.map((n, i) => (
                      <li key={i}>{n}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="import-val-actions">
                {pendingImport.validation.ok && !pendingImport.imported && (
                  <>
                    <button type="button" className="btn btn-primary" disabled={replacing} onClick={() => void confirmPendingImport()}>
                      Import spreadsheet
                    </button>
                    <button
                      type="button"
                      className="btn btn-subtle"
                      onClick={() => {
                        setPendingImport(null);
                        setImportMsg('Import cancelled.');
                        taskEnd('import', 'cancel');
                      }}
                    >
                      Cancel
                    </button>
                  </>
                )}
                {pendingImport.imported && (
                  <button type="button" className="btn btn-primary" onClick={() => go('dashboard')}>
                    Open Dashboard
                  </button>
                )}
                {!pendingImport.validation.ok && (
                  <button type="button" className="btn btn-subtle" onClick={() => setPendingImport(null)}>
                    Dismiss
                  </button>
                )}
              </div>
            </div>
          )}
        </Card>

        {window.desktop?.lock && <LockCard />}
        {window.desktop && <PrivacyCard />}
        {window.desktop && <AboutCard />}

        {window.desktop && <FolderBackupCard />}

        <Card title="School calendar & days off">
          <p className="muted">
            Set your school year start/end dates, indirect weeks, break weeks, and single days off (holidays and staff days) used for legal deadlines and planned sessions.
          </p>
          <div className="row">
            <button type="button" className="btn" onClick={() => go('tracker', {}, 'link')}>
              Open school calendar &amp; days off
            </button>
          </div>
        </Card>

        <Card title="Start over">
          <p className="muted">
            This erases all students, logs and settings. <b>Existing backups remain.</b>
            {window.desktop && ' The planner saves a final copy before erasing.'} Student records remain in these places:
          </p>
          <ul className="muted">
            {window.desktop && <li>the planner&apos;s own copies in the backups folder (Backup → Open data folder)</li>}
            {window.desktop && <li>your automatic backup folder, if you chose one, and anywhere it syncs to</li>}
            <li>files you exported, printed or shared</li>
          </ul>
          <p className="muted">
            Check your district&apos;s rules on keeping records before deleting those yourself. Type ERASE to confirm.
          </p>
          <div className="row erase-row">
            <input
              className="dlg-input"
              aria-label="Type ERASE to confirm"
              placeholder="ERASE"
              value={eraseText}
              onChange={(e) => setEraseText(e.target.value)}
            />
            <button
              type="button"
              className="btn btn-danger"
              disabled={eraseText !== 'ERASE' || replacing}
              onClick={() => void erase()}
            >
              Erase all data
            </button>
          </div>
          {eraseMsg && <p role="status">{eraseMsg}</p>}
          {problemFrom('erase')}
        </Card>
      </div>

    </Page>
  );
}

/** Daily automatic backups into a chosen folder — a Google Drive / OneDrive / iCloud folder puts them off the computer. */
function FolderBackupCard() {
  const { data, setSettings, loadFailed } = useStore();
  const desktop = window.desktop!;
  const folder = data.settings.backupFolder;
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [msg, setMsg] = useState('');
  const [problem, setProblem] = useState<Problem | null>(null);

  const refresh = useCallback(() => {
    if (folder) desktop.backupStatus(folder).then(setStatus, () => setStatus(null));
    else setStatus(null);
  }, [desktop, folder]);
  useEffect(refresh, [refresh]);

  const setFolder = (backupFolder: string) => setSettings((s) => ({ ...s, backupFolder }));
  const choose = async () => {
    const f = await desktop.chooseBackupFolder();
    if (f) setFolder(f);
  };
  const backupNow = async () => {
    try {
      const r = await desktop.writeBackup(folder, backupText(data));
      setMsg(`Saved ${r.name}`);
      setProblem(null);
    } catch (e) {
      logProblem('Backup not written', e);
      setMsg("That backup couldn't be saved. Check that the folder is still there and has room, then try again.");
      setProblem({ title: 'A backup could not be saved', error: e });
    }
    refresh();
  };

  return (
    <Card title="Automatic backups">
      <p className="muted">
        Choose a district-approved folder. The app saves one full backup daily and keeps the latest 30. Deleting a student
        or erasing the planner leaves those files intact.
      </p>
      <p className="muted">
        To keep a copy off this computer, use a synced folder in Google Drive for desktop, OneDrive or iCloud Drive.
      </p>
      {folder ? (
        <>
          <p className="backup-folder" title={folder}>
            {folder}
          </p>
          <p className={status && !status.ok ? 'backup-warn' : 'muted'}>
            {status === null
              ? 'Checking…'
              : !status.ok
                ? 'Folder unavailable. Check that your sync app is running.'
                : status.latest
                  ? `Last backup: ${new Date(status.latest.time).toLocaleString()}`
                  : 'No backups here yet.'}
          </p>
          <div className="settings-actions">
            <button type="button" className="btn btn-primary" onClick={backupNow} disabled={!status?.ok || loadFailed}>
              Back up now
            </button>
            <button type="button" className="btn" onClick={() => void desktop.openBackupFolder(folder)} disabled={!status?.ok}>
              Open folder
            </button>
            <button type="button" className="btn" onClick={choose}>
              Change folder…
            </button>
            <button type="button" className="btn btn-quiet" onClick={() => setFolder('')}>
              Turn off
            </button>
          </div>
        </>
      ) : (
        <div className="settings-actions">
          <button type="button" className="btn btn-primary" onClick={choose}>
            Choose backup folder…
          </button>
        </div>
      )}
      {msg && <p role="status">{msg}</p>}
      {problem && <ReportProblem problem={problem} />}
    </Card>
  );
}

/** App version and automatic updates. */
function AboutCard() {
  const reports = useReports();
  const desktop = window.desktop!;
  const [version, setVersion] = useState('');
  const [st, setSt] = useState<UpdateState | null>(null);
  useEffect(() => {
    desktop.appVersion().then(setVersion);
    desktop.updates.state().then(setSt);
    return desktop.updates.onState((s) => setSt((prev) => ({ ...prev, ...s })));
  }, [desktop]);

  const line =
    !st ? '' : st.status === 'available' ? `New version available (${st.version}).`
    : st.supported === false
      ? 'Automatic updates work in the installed app (not in development or the portable .exe).'
      : st.status === 'checking'
        ? 'Checking for updates…'
        : st.status === 'downloading'
          ? `Downloading version ${st.version}…`
          : st.status === 'ready'
            ? `Version ${st.version} is ready — it installs when you restart.`
            : st.status === 'error'
              ? `Couldn't check for updates (${st.error.slice(0, 120)}).`
              : st.status === 'current'
                ? "You're on the latest version."
                : 'Updates are checked automatically every few hours.';

  return (
    <Card title="About & updates">
      <p>
        <b>SLP Planner</b> {version && `version ${version}`}
      </p>
      <p className="muted">{line}</p>
      <div className="settings-actions">
        {st?.manualMac && (
          <button type="button" className="btn btn-primary" onClick={() => void desktop.openLink(`${REPO_URL}/releases/latest`)}>
            Open download page
          </button>
        )}
        {st && st.supported !== false && st.status !== 'ready' && (
          <button type="button" className="btn" disabled={st?.status === 'checking' || st?.status === 'downloading'} onClick={() => void desktop.updates.check()}>
            Check for updates
          </button>
        )}
        {st?.status === 'ready' && (
          <button type="button" className="btn btn-primary" onClick={() => void desktop.updates.install()}>
            Restart to update
          </button>
        )}
      </div>
      {st?.manualMac && (
        <ol>
          <li>Choose Export backup (.json) in Settings and save a copy.</li>
          <li>Download the Mac .dmg, then quit SLP Planner.</li>
          <li>Open the .dmg and replace SLP Planner in Applications.</li>
          <li>If macOS blocks the first launch, go to System Settings → Privacy &amp; Security → Open Anyway.</li>
        </ol>
      )}
      <div className="about-credits">
        <p>
          Made by <b>kbman99</b>, based on the SLP Planner Google Sheet. Free and open source.
        </p>
        <div className="settings-actions">
          <button type="button" className="btn" onClick={() => void desktop.openLink(REPO_URL)}>
            View on GitHub
          </button>
          <button type="button" className="btn" onClick={() => reports.open('bug')}>
            Report a bug
          </button>
          <button type="button" className="btn" onClick={() => reports.open('feedback')}>
            Send feedback
          </button>
        </div>
        <p className="muted small settings-credit">
          Built with Electron, React, SheetJS and Vite. Release notes:{' '}
          <a href={`${REPO_URL}/releases`} target="_blank" rel="noreferrer">
            GitHub Releases
          </a>
          .
        </p>
      </div>
    </Card>
  );
}

const REPO_URL = 'https://github.com/kbman99/slp-planner';

/** Anonymous usage data: one switch for all of it, what it includes, and exactly what's waiting to be sent. */
function PrivacyCard() {
  const desktop = window.desktop!;
  const [consent, setConsent] = useState<boolean | null>(null);
  const [pending, setPending] = useState<PendingUsage | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  useEffect(() => {
    void desktop.telemetry.consent().then((c) => setConsent(c.value));
  }, [desktop]);

  const toggle = async (on: boolean) => {
    setSaving(true);
    setSaveError('');
    try {
      const saved = await desktop.telemetry.setConsent(on);
      setConsent(on);
      setPending(null);
      if (!saved) {
        setSaveError(`Usage sharing is ${on ? 'on' : 'off'} for this session. The app couldn't save your choice and will keep trying.`);
      }
    } catch {
      setSaveError("Couldn't update usage sharing. Try again.");
    } finally {
      setSaving(false);
    }
  };
  const empty = pending && !Object.keys(pending.counts).length && !pending.sessionSteps.length;

  return (
    <Card title="Privacy & usage data">
      <label className="check">
        <input type="checkbox" checked={consent === true} disabled={saving} onChange={(e) => void toggle(e.target.checked)} />
        Share anonymous usage data
      </label>
      {saveError && <p className="banner error" role="alert">{saveError}</p>}
      <p className="muted">
        Usage data is sent every few minutes while the app is open. Turning this off stops sharing and deletes unsent data.
      </p>
      <p className="muted">
        You choose when to send feedback or bug reports. The app keeps recent errors locally for two weeks, with names and
        contacts removed.
      </p>
      <details className="privacy-details">
        <summary>Exactly what's included</summary>
        <WhatWeCollect />
      </details>
      {consent && (
        <div className="settings-actions">
          <button type="button" className="btn" onClick={() => void desktop.telemetry.pending().then(setPending)}>
            Show what's waiting to be sent
          </button>
        </div>
      )}
      {pending && <pre className="report-diag-pre">{empty ? 'Nothing yet.' : JSON.stringify(pending, null, 2)}</pre>}
    </Card>
  );
}
