import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, CircleAlert } from 'lucide-react';
import { useDialogs } from '../components/Dialog';
import { Card, Page } from '../components/Page';
import { BackupFileError, countsText, isSealedBackup, readBackup, recordCounts, replaceFailureMessage } from '../lib/backupFile';
import { emptyData } from '../lib/defaults';
import { todayISO } from '../lib/dates';
import { downloadTextFile } from '../lib/download';
import type { ImportValidation } from '../lib/importXlsx';
import { useStore, type BackupStatus, type PendingUsage, type ReplaceReason, type UpdateState } from '../lib/store';
import { useAppLock } from '../components/AppLock';
import type { AppData } from '../lib/types';
import { logProblem, type Problem } from '../lib/problems';
import { taskEnd, taskOpen, track } from '../lib/telemetry';
import { ReportProblem } from '../components/Problems';
import { useReports, WhatWeCollect } from '../components/Feedback';
import { SaveGate } from '../components/SaveGate';
import { useNav } from '../lib/nav';

/** Browser fallback for window.desktop.openFile. */
function pickFile(input: HTMLInputElement | null, accept: string): Promise<{ name: string; bytes: ArrayBuffer } | null> {
  // Promise.withResolvers is not in this project's TS lib target.
  return new Promise((resolve) => {
    if (!input) return resolve(null);
    input.accept = accept;
    input.value = '';
    input.onchange = () => {
      const f = input.files?.[0];
      if (!f) return resolve(null);
      void f.arrayBuffer().then((bytes) => resolve({ name: f.name, bytes }));
    };
    input.click();
  });
}

export default function Settings() {
  const { data, replaceAll, setSettings, loadFailed, localBackupFailed } = useStore();
  const { go, params } = useNav();
  const { confirm, password } = useDialogs();
  const s = data.settings;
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
  const [pendingImport, setPendingImport] = useState<{
    name: string;
    data: AppData | null;
    validation: ImportValidation;
    imported?: boolean;
  } | null>(null);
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

  const exportBackup = async () => {
    const name = `slp-planner-backup-${todayISO()}.json`;
    const text = JSON.stringify(data, null, 2);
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
          message: 'Enter the app-lock password that was in use when the backup was made.',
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
      message: `This backup has: ${countsText(restored, 'no student records (an empty planner)')}.\n\nIt replaces everything in the planner now: ${currentText}. A copy of that is saved on this computer first.`,
      confirmLabel: 'Restore',
      danger: true,
    });
    if (!ok) return;
    if (await replaceWith(restored, 'restore', `Restored from ${f.name}.`, setMsg)) track('feature', 'restore');
  };

  /** Validate a spreadsheet laid out like the original SLP planner Google Sheet and show a review before replacing data. */
  const importSheet = async (name: string, bytes: ArrayBuffer) => {
    setImportMsg('');
    let result: { data: AppData; validation: ImportValidation };
    try {
      // Code-split: SheetJS is large and only needed when importing, so keep it out of the startup bundle.
      const { importFromXlsx } = await import('../lib/importXlsx');
      result = importFromXlsx(bytes, s);
    } catch (e) {
      setPendingImport({
        name,
        data: null,
        validation: {
          ok: false,
          errors: [`Could not open ${name} as an Excel (.xlsx) workbook: ${String(e)}`],
          warnings: [],
          notes: [],
          counts: [],
          tabsFound: [],
          tabsMissing: [],
        },
      });
      taskEnd('import', 'error_unreadable');
      return;
    }
    if (!result.validation.ok) {
      setPendingImport({ name, data: null, validation: result.validation });
      taskEnd('import', 'error_invalid');
      return;
    }
    setPendingImport({ name, data: result.data, validation: result.validation });
  };

  const confirmPendingImport = async () => {
    if (!pendingImport?.data) return;
    const hasExisting = recordCounts(data).length > 0;
    if (
      hasExisting &&
      !(await confirm({
        title: `Replace current data with ${pendingImport.name}?`,
        message: `The spreadsheet replaces everything in the planner now: ${currentText}. A copy of that is saved on this computer first.`,
        confirmLabel: 'Replace and import',
        danger: true,
      }))
    ) {
      return;
    }
    // A failure leaves the review open, so Import can be pressed again.
    if (!(await replaceWith(pendingImport.data, 'import', `Imported ${pendingImport.name}. Your caseload is ready.`, setImportMsg))) return;
    taskEnd('import', 'done');
    setPendingImport({ ...pendingImport, data: null, imported: true });
  };

  const importXlsx = async () => {
    taskOpen('import', 'xlsx');
    const f = await openFile('xlsx');
    if (f) await importSheet(f.name, f.bytes);
    else taskEnd('import', 'cancel');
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
          <p className="muted">Pip uses it to say hello on the Dashboard. It stays on this computer.</p>
        </Card>
        <Card title="Getting started">
          <p className="muted">Replay the first-run tour or follow the Dashboard checklist at your own pace.</p>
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
            <p className="muted">
              The planner also keeps its own copies in the <b>backups</b> folder inside the data folder: one before the
              first change of each day, and one each time you restore, import or erase. It keeps the newest 30 of each.
              To go back to a “slp-before-…” file, choose it with Restore from backup.
            </p>
          )}
          {localBackupFailed && (
            <p className="backup-warn" role="status">
              Today&apos;s copy couldn&apos;t be made. Your changes are still being saved, and the planner will try the copy
              again with your next change. Check that this computer has free space.
            </p>
          )}
          {msg && <p role="status">{msg}</p>}
          {problemFrom('restore', 'export')}
          {s.backupFolder === '' && window.desktop && (
            <p className="muted">Tip: turn on automatic backups below so there's always a recent copy.</p>
          )}
        </Card>

        <Card title="Import from the Google Sheet planner">
          <p className="muted">
            Brings in everything from a spreadsheet laid out like the original SLP planner sheet: caseload, IEP meetings,
            evals, dismissals, progress reports, contacts, staff, goals, sessions, availability, dropdown lists and
            colors. It replaces the current data.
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
              <p className="muted">
                The link works when the sheet is shared as “Anyone with the link can view”. For a private sheet, use
                File → Download → Microsoft Excel (.xlsx) in Google Sheets and import the file:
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
                    <strong>Couldn’t import {pendingImport.name}</strong>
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
                  <p className="import-val-label tone-warning">Warnings to review</p>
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

        {window.desktop && <LockCard />}
        {window.desktop && <PrivacyCard />}
        {window.desktop && <AboutCard />}

        {window.desktop && <FolderBackupCard />}

        <Card title="Start over">
          <p className="muted">
            Empties the planner: every student, log and setting. <b>It doesn&apos;t delete backups.</b>
            {window.desktop && ' The planner saves one more copy of what is here now, then erases.'} Student records stay in:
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
      const r = await desktop.writeBackup(folder, JSON.stringify(data));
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
        Once a day the app saves a full backup file into this folder and keeps the newest 30. Deleting a student or erasing
        the planner doesn't change the files already there. Choose a folder inside{' '}
        <b>Google Drive</b> (with the Google Drive for desktop app), OneDrive or iCloud Drive and the backups are copied off
        this computer automatically. Check your district's rules on where student information may be stored.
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
                ? "Can't find this folder. Is Google Drive (or your sync app) running?"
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

const MIN_PASSWORD = 6;

const LOCAL_COPIES_NOTE =
  "The planner's own copies on this computer are replaced with one new copy. Files you exported, and those in your automatic backup folder, stay as they are";

/** App lock: password on start + data encrypted on disk. */
function LockCard() {
  const { data, setSettings, flushNow } = useStore();
  const { confirm, password, alert } = useDialogs();
  const { enabled, cleanupPending, lockNow, refresh } = useAppLock();
  const desktop = window.desktop!;
  const [pw1, setPw1] = useState('');
  const [pw2, setPw2] = useState('');
  const [changing, setChanging] = useState(false);
  const [cur, setCur] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [problem, setProblem] = useState<Problem | null>(null);

  const mismatch = pw2 !== '' && pw1 !== pw2;
  const valid = pw1.length >= MIN_PASSWORD && pw1 === pw2;
  const reset = () => {
    setPw1('');
    setPw2('');
    setCur('');
    setChanging(false);
  };

  /** The lock isn't changed while the last edits can't be saved. */
  const savedFirst = async () => {
    const ok = await flushNow();
    if (!ok) setMsg("The lock wasn't changed, because your last changes couldn't be saved. Use Try again at the top of the page first.");
    return ok;
  };

  const turnOn = async () => {
    const ok = await confirm({
      title: 'Turn on the app lock?',
      message:
        "The app will ask for this password every time it opens, and all data is encrypted on this computer.\n\nIf the password is forgotten, the data CANNOT be recovered — not even by you or me. Write it down somewhere safe and keep backups.\n\nBackup files made from now on are protected with the same password.\n\n" +
        `${LOCAL_COPIES_NOTE}, so any made before now are still unprotected.`,
      confirmLabel: 'Turn on lock',
    });
    if (!ok) return;
    setBusy(true);
    try {
      if (!(await savedFirst())) return;
      await desktop.lock.enable(pw1);
      await refresh();
      reset();
      setMsg('The lock is on. Your data is encrypted.');
      setProblem(null);
    } catch (e) {
      logProblem('Lock not turned on', e);
      setMsg("The lock couldn't be turned on. Please try again.");
      setProblem({ title: 'The app lock could not be turned on', error: e });
    } finally {
      setBusy(false);
    }
  };

  const change = async () => {
    setBusy(true);
    try {
      if (!(await savedFirst())) return;
      if (await desktop.lock.change(cur, pw1)) {
        await refresh();
        reset();
        setMsg('Password changed.');
        setProblem(null);
      } else setMsg('The current password is not right.');
    } catch (e) {
      logProblem('App lock password not changed', e);
      setMsg("The password couldn't be changed. Please try again.");
      setProblem({ title: 'The app lock password could not be changed', error: e });
    } finally {
      setBusy(false);
    }
  };

  const turnOff = async () => {
    const pw = await password({
      title: 'Turn off the app lock?',
      message: `Enter the password. The data will be stored without encryption again.\n\n${LOCAL_COPIES_NOTE}.`,
      confirmLabel: 'Turn off lock',
    });
    if (!pw) return;
    setBusy(true);
    try {
      if (!(await savedFirst())) return;
      if (await desktop.lock.disable(pw)) {
        await refresh();
        setMsg('The lock is off.');
        setProblem(null);
      } else await alert({ title: 'Wrong password', message: 'The lock is still on.' });
    } catch (e) {
      logProblem('App lock not turned off', e);
      setMsg("The lock couldn't be turned off. Please try again.");
      setProblem({ title: 'The app lock could not be turned off', error: e });
    } finally {
      setBusy(false);
    }
  };

  const pwFields = (
    <>
      <label className="field">
        <span>{changing ? 'New password' : 'Password'}</span>
        <input type="password" autoComplete="new-password" value={pw1} onChange={(e) => setPw1(e.target.value)} />
      </label>
      <label className="field">
        <span>Type it again</span>
        <input type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} />
      </label>
      {pw1 !== '' && pw1.length < MIN_PASSWORD && <p className="muted">At least {MIN_PASSWORD} characters.</p>}
      {mismatch && <p className="backup-warn">The passwords don't match.</p>}
    </>
  );

  return (
    <Card title="App lock">
      {cleanupPending && (
        <p className="backup-warn" role="status">
          Older local database copies may still be on this computer. The app will retry cleanup when it next opens.
        </p>
      )}
      {!enabled ? (
        <>
          <p className="muted">
            Ask for a password when the app opens and keep the data encrypted on this computer — recommended for
            student records, especially on a shared or school laptop.
          </p>
          <div className="lock-form">{pwFields}</div>
          <div className="settings-actions">
            <SaveGate form="lock" missing={pw1.length < MIN_PASSWORD ? "password_length" : pw1 !== pw2 ? "password_match" : null}>
              <button type="button" className="btn btn-primary" disabled={!valid || busy} onClick={turnOn}>
                Turn on lock
              </button>
            </SaveGate>
          </div>
        </>
      ) : (
        <>
          <p>On. Data is encrypted and the app asks for the password when it opens.</p>
          <label className="field">
            <span>Lock automatically after</span>
            <select
              value={data.settings.autoLockMinutes}
              onChange={(e) => setSettings((s) => ({ ...s, autoLockMinutes: Number(e.target.value) }))}
            >
              <option value={5}>5 minutes idle</option>
              <option value={15}>15 minutes idle</option>
              <option value={30}>30 minutes idle</option>
              <option value={60}>1 hour idle</option>
              <option value={0}>Never (only when the app opens)</option>
            </select>
          </label>
          {changing ? (
            <div className="lock-form">
              <label className="field">
                <span>Current password</span>
                <input type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} />
              </label>
              {pwFields}
              <p className="muted">{LOCAL_COPIES_NOTE}, and still open with the password they were made with.</p>
              <div className="settings-actions">
                <button type="button" className="btn" onClick={reset}>
                  Cancel
                </button>
                <button type="button" className="btn btn-primary" disabled={!valid || !cur || busy} onClick={change}>
                  Change password
                </button>
              </div>
            </div>
          ) : (
            <div className="settings-actions">
              <button type="button" className="btn btn-primary" onClick={() => void lockNow()}>
                Lock now
              </button>
              <button type="button" className="btn" onClick={() => setChanging(true)}>
                Change password
              </button>
              <button type="button" className="btn btn-quiet" disabled={busy} onClick={turnOff}>
                Turn off
              </button>
            </div>
          )}
        </>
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
    !st || st.supported === false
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
        {st?.supported !== false && st?.status !== 'ready' && (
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
        Share anonymous usage data to help improve the app
      </label>
      {saveError && <p className="banner error" role="alert">{saveError}</p>}
      <p className="muted">
        Sent every few minutes while the app is open. This one switch covers all of it: turning it off stops sending
        and deletes anything not yet sent. Bug reports and feedback are only sent when you send one. Recent errors are kept
        on this computer for two weeks, with names and contacts removed, so a bug report can include them.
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
