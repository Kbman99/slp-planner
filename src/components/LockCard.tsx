import { useState } from 'react';
import { useStore, type LockBackupResult } from '../lib/store';
import { logProblem, type Problem } from '../lib/problems';
import { useAppLock } from './AppLock';
import { useDialogs } from './Dialog';
import { Card, Modal } from './Page';
import { ReportProblem } from './Problems';
import { SaveGate } from './SaveGate';

const MIN_PASSWORD = 6;

const LOCAL_COPIES_NOTE = 'One new local copy replaces the planner’s earlier copies.';

/** What happened to the backup folder's backups after a lock change, as sentences after the main message. */
export function backupNote(result: LockBackupResult | void | false): string {
  const b = result ? result.backups : undefined;
  if (!b) return '';
  if (b.failed) {
    return ' The backups in your backup folder couldn’t be updated. Check that the folder is reachable. Only this planner’s unencrypted backups will be retried at the next automatic backup; backups already encrypted with an earlier password may still need that password.';
  }
  const done = b.resealed ? ` ${b.resealed === 1 ? '1 backup' : `${b.resealed} backups`} in your backup folder now use${b.resealed === 1 ? 's' : ''} this password.` : '';
  const left = b.skipped
    ? ` ${b.skipped === 1 ? '1 older backup' : `${b.skipped} older backups`} still need${b.skipped === 1 ? 's' : ''} the password ${b.skipped === 1 ? 'it was' : 'they were'} made with.`
    : '';
  const ioFailed = b.failedFiles
    ? ` ${b.failedFiles === 1 ? '1 backup' : `${b.failedFiles} backups`} in your backup folder couldn’t be updated and may still be unprotected. Only this planner’s unencrypted backups will be retried at the next automatic backup; files already encrypted with an earlier password may still need that password.`
    : '';
  const legacy = b.legacyUnencrypted
    ? ` ${b.legacyUnencrypted === 1 ? '1 older backup file' : `${b.legacyUnencrypted} older backup files`} in your backup folder may still be unencrypted and ${b.legacyUnencrypted === 1 ? 'was' : 'were'} left untouched (${b.legacyUnencrypted === 1 ? 'it' : 'they'} may be from an earlier version or another planner). Save and verify a new encrypted backup first, then remove only older copies that belong to this planner if you no longer need them.`
    : '';
  return done + left + ioFailed + legacy;
}

/** App lock: password on start + data encrypted on disk. */
export function LockCard({ onContinue }: { onContinue?: () => void }) {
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
        'The app will encrypt local data and ask for your password at startup. New backups will use this password.\n\nIf you lose the password, you can’t recover the encrypted data. Store it safely and keep backups.\n\n' +
        `${LOCAL_COPIES_NOTE} This planner’s automatic backups in your backup folder are encrypted too. Older backups from earlier versions and backups you exported yourself stay unprotected: export and verify a new encrypted backup first, then remove only your own older unprotected copies if you no longer need them.`,
      confirmLabel: 'Turn on lock',
    });
    if (!ok) return;
    setBusy(true);
    try {
      if (!(await savedFirst())) return;
      const result = await desktop.lock.enable(pw1, data.settings.backupFolder);
      await refresh();
      reset();
      setMsg(`The lock is on. Your data is encrypted.${backupNote(result)}`);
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
      const result = await desktop.lock.change(cur, pw1, data.settings.backupFolder);
      if (result) {
        await refresh();
        reset();
        setMsg(`Password changed.${backupNote(result)}`);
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
      message: `Student records on this computer and new backups will be unencrypted. Anyone using this computer account or holding a copy of those files can read them.\n\n${LOCAL_COPIES_NOTE} You’ll still need the old password to restore existing encrypted backups.\n\nEnter your password to turn off App lock.`,
      confirmLabel: 'Turn off lock',
    });
    if (!pw) return;
    setBusy(true);
    try {
      if (!(await savedFirst())) return;
      if (await desktop.lock.disable(pw)) {
        await refresh();
        setSettings((s) => ({ ...s, lockOfferSeen: true }));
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
        <span>Confirm password</span>
        <input type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} />
      </label>
      {pw1 !== '' && pw1.length < MIN_PASSWORD && <p className="muted">At least {MIN_PASSWORD} characters.</p>}
      {mismatch && <p className="backup-warn">Passwords don’t match.</p>}
    </>
  );

  const skip = async () => {
    if (busy || !onContinue) return;
    if (enabled || await confirm({
      title: 'Continue without App lock?',
      message: 'Your data and backups will stay unencrypted on this computer. You can turn on App lock later in Settings.',
      confirmLabel: 'Continue without lock',
      cancelLabel: 'Go back',
    })) onContinue();
  };

  const enableForm = (
    <>
      <p className="muted">
        Require a password at startup and encrypt data on this computer. Recommended for student records.
      </p>
      <div className="lock-form">{pwFields}</div>
      <div className="settings-actions">
        {onContinue && <button type="button" className="btn" disabled={busy} onClick={skip}>Skip for now</button>}
        <SaveGate form="lock" missing={pw1.length < MIN_PASSWORD ? "password_length" : pw1 !== pw2 ? "password_match" : null}>
          <button type="button" className="btn btn-primary" disabled={!valid || busy} onClick={turnOn}>
            Turn on lock
          </button>
        </SaveGate>
      </div>
    </>
  );

  if (onContinue) {
    return (
      <Modal labelledBy="setup-lock-title" onDismiss={skip}>
        <div className="dlg">
          <h2 id="setup-lock-title">{enabled ? 'App lock is on' : 'Protect student records'}</h2>
          {enabled ? (
            <>
              <p>{msg || 'Your data is encrypted. You’ll need your password each time the app opens.'}</p>
              <button className="btn btn-primary" type="button" disabled={busy} onClick={onContinue}>Continue</button>
            </>
          ) : (
            <>
              {enableForm}
              {msg && <p role="status">{msg}</p>}
              {problem && <ReportProblem problem={problem} />}
            </>
          )}
        </div>
      </Modal>
    );
  }

  return (
    <Card title="App lock">
      {cleanupPending && (
        <p className="backup-warn" role="status">
          Older local database copies may still be on this computer. The app will retry cleanup when it next opens.
        </p>
      )}
      {!enabled ? (
        enableForm
      ) : (
        <>
          <p>App lock is on. Your data is encrypted. Enter your password each time the app opens.</p>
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
              <option value={0}>Only when the app opens</option>
            </select>
          </label>
          {changing ? (
            <div className="lock-form">
              <label className="field">
                <span>Current password</span>
                <input type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} />
              </label>
              {pwFields}
              <p className="muted">Local backup copies are replaced with one new copy, and automatic backups in your backup folder switch to the new password. Backups you exported yourself keep the old password.</p>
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

/** Browsing an upgraded planner must not write anything until the user makes a choice. */
export function LockRecommendation() {
  const { enabled } = useAppLock();
  const { data: { settings }, setSettings, loadFailed } = useStore();
  const [setup, setSetup] = useState(false);
  const dismiss = () => {
    setSetup(false);
    setSettings((s) => ({ ...s, lockOfferSeen: true }));
  };

  if (setup) return <LockCard onContinue={dismiss} />;
  if (!window.desktop?.lock || enabled || loadFailed || !settings.tutorialSeen || settings.lockOfferSeen) return null;
  return (
    <Card className="lock-recommendation" title="Protect student records" actions={
      <>
        <button className="btn" type="button" onClick={dismiss}>Dismiss</button>
        <button className="btn btn-primary" type="button" onClick={() => setSetup(true)}>Set up App lock</button>
      </>
    }>
      <p className="muted">We recommend App lock. It encrypts your records and backups and asks for a password when you open the planner.</p>
    </Card>
  );
}
